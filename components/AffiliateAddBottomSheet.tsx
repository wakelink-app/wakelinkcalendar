/**
 * Bottom sheet for adding affiliates and assigning owners.
 * Matches EmailLoginBottomSheet / OwnerListingsBottomSheet style.
 */
import React, { useRef, useMemo, useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  Animated,
  PanResponder,
  Dimensions,
  ScrollView,
  Easing,
  Keyboard,
  Platform,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';
import { AnimatedLoadingSpinner } from './AnimatedLoadingSpinner';

const isValidEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

const ANIMATION_DURATION_OPEN = 400;
const ANIMATION_DURATION_CLOSE = 250;
const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const SHEET_HEIGHT = Math.min(SCREEN_HEIGHT * 0.75, 600);
const SWIPE_THRESHOLD = 80;
const MAX_EXPAND = Math.max(0, SCREEN_HEIGHT - SHEET_HEIGHT - 80);

type Affiliate = { id: string; full_name: string; email: string | null };
interface AffiliateAddBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  affiliateName: string;
  affiliateEmail: string;
  ownerEmail: string;
  assignError: string | null;
  assignSuccess: string | null;
  assignLoading?: boolean;
  onAssignErrorClear?: () => void;
  onAffiliateNameChange: (v: string) => void;
  onAffiliateEmailChange: (v: string) => void;
  onOwnerEmailChange: (v: string) => void;
  onAssign: () => void;
}

export function AffiliateAddBottomSheet({
  visible,
  onClose,
  affiliateName,
  affiliateEmail,
  ownerEmail,
  assignError,
  assignSuccess,
  assignLoading = false,
  onAssignErrorClear,
  onAffiliateNameChange,
  onAffiliateEmailChange,
  onOwnerEmailChange,
  onAssign,
}: AffiliateAddBottomSheetProps) {
  const insets = useSafeAreaInsets();
  const slideAnim = useRef(new Animated.Value(0)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const panY = useRef(new Animated.Value(0)).current;
  const lastPanY = useRef(0);
  const expandRef = useRef(0);
  const closePanRef = useRef(0);
  const prevDyRef = useRef(0);
  const scrollViewRef = useRef<ScrollView>(null);
  const ownerSectionYRef = useRef(0);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [expandedHeight, setExpandedHeight] = useState(0);

  const scrollOwnerAboveKeyboard = () => {
    setTimeout(() => {
      scrollViewRef.current?.scrollTo({
        y: Math.max(0, ownerSectionYRef.current - 60),
        animated: true,
      });
    }, 100);
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !isKeyboardOpen,
        onMoveShouldSetPanResponder: (_, g) => !isKeyboardOpen && (Math.abs(g.dy) > 5),
        onPanResponderGrant: () => {
          if (isKeyboardOpen) return;
          panY.setOffset(lastPanY.current);
          panY.setValue(0);
          closePanRef.current = 0;
          prevDyRef.current = 0;
        },
        onPanResponderMove: (_, g) => {
          if (isKeyboardOpen) return;
          const delta = g.dy - prevDyRef.current;
          prevDyRef.current = g.dy;
          if (delta < 0) {
            closePanRef.current = 0;
            expandRef.current = Math.min(MAX_EXPAND, expandRef.current + (-delta));
            setExpandedHeight(expandRef.current);
          } else if (delta > 0 && expandRef.current > 0) {
            const reduce = Math.min(expandRef.current, delta);
            expandRef.current -= reduce;
            setExpandedHeight(expandRef.current);
            closePanRef.current += delta - reduce;
            panY.setValue(closePanRef.current);
          } else if (delta > 0) {
            closePanRef.current += delta;
            panY.setValue(closePanRef.current);
          }
        },
        onPanResponderRelease: (_, g) => {
          if (isKeyboardOpen) return;
          panY.flattenOffset();
          if (g.dy > SWIPE_THRESHOLD || g.vy > 0.5) {
            triggerLightPress();
            panY.stopAnimation();
            slideAnim.stopAnimation();
            opacityAnim.stopAnimation();
            setExpandedHeight(0);
            expandRef.current = 0;
            panY.setValue(0);
            lastPanY.current = 0;
            Animated.parallel([
              Animated.timing(slideAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true, easing: Easing.in(Easing.ease) }),
              Animated.timing(opacityAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true }),
            ]).start(() => {
              panY.setValue(0);
              slideAnim.setValue(0);
              opacityAnim.setValue(0);
              setExpandedHeight(0);
              expandRef.current = 0;
              lastPanY.current = 0;
              onClose();
            });
          } else {
            Animated.spring(panY, { toValue: 0, useNativeDriver: true, tension: 50, friction: 8 }).start();
            lastPanY.current = 0;
          }
        },
      }),
    [isKeyboardOpen, onClose]
  );

  const handleClose = () => {
    triggerLightPress();
    panY.stopAnimation();
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    panY.setValue(0);
    setExpandedHeight(0);
    lastPanY.current = 0;
    expandRef.current = 0;
    Animated.parallel([
      Animated.timing(slideAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true, easing: Easing.in(Easing.ease) }),
      Animated.timing(opacityAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true }),
    ]).start(() => {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
      onClose();
    });
  };

  useEffect(() => {
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    panY.stopAnimation();
    if (visible) {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      setExpandedHeight(0);
      lastPanY.current = 0;
      expandRef.current = 0;
      Animated.parallel([
        Animated.spring(slideAnim, { toValue: 1, useNativeDriver: true, tension: 50, friction: 8 }),
        Animated.timing(opacityAnim, { toValue: 1, duration: ANIMATION_DURATION_OPEN, useNativeDriver: true }),
      ]).start();
    } else {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      setExpandedHeight(0);
      lastPanY.current = 0;
      expandRef.current = 0;
    }
  }, [visible]);

  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setIsKeyboardOpen(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => {
      setIsKeyboardOpen(false);
      setTimeout(() => scrollViewRef.current?.scrollTo({ y: 0, animated: true }), 100);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const translateY = slideAnim.interpolate({ inputRange: [0, 1], outputRange: [SHEET_HEIGHT, 0] });
  const sheetHeight = SHEET_HEIGHT + insets.bottom + expandedHeight;
  const animatedStyles = {
    overlay: { opacity: opacityAnim },
    bottomSheet: {
      transform: [{ translateY: Animated.add(translateY, panY) }],
      height: sheetHeight,
    },
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={handleClose} statusBarTranslucent>
      <View style={styles.modalContainer}>
        <Animated.View style={[styles.overlay, animatedStyles.overlay]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => (isKeyboardOpen ? Keyboard.dismiss() : handleClose())}
          />
        </Animated.View>

        <Animated.View style={[styles.bottomSheetContainer, animatedStyles.bottomSheet]}>
          <LinearGradient colors={Theme.gradients.miamiOcean as [string, string, string]} style={styles.bottomSheet}>
            <View style={styles.contentWrapper}>
              <View style={styles.handleContainer} {...panResponder.panHandlers}>
                <View style={styles.handleBar} />
              </View>

              <View style={styles.header}>
                <Text style={styles.headerTitle}>Assign Owner</Text>
              </View>

              <ScrollView
                ref={scrollViewRef}
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="interactive"
              >
                <View style={styles.section}>
                  <Text style={styles.sectionTitle}>Marketer</Text>
                  <TextInput style={styles.input} placeholder="Marketer name" placeholderTextColor={Theme.colors.textTertiary} value={affiliateName} onChangeText={(t) => { onAffiliateNameChange(t); onAssignErrorClear?.(); }} />
                  <TextInput style={[styles.input, styles.inputLast]} placeholder="Email (optional)" placeholderTextColor={Theme.colors.textTertiary} value={affiliateEmail} onChangeText={onAffiliateEmailChange} keyboardType="email-address" autoCapitalize="none" />
                </View>

                <View style={styles.section} onLayout={(e) => { ownerSectionYRef.current = e.nativeEvent.layout.y; }}>
                  <Text style={styles.sectionTitle}>Owner</Text>
                  <TextInput style={[styles.input, styles.inputLast]} placeholder="Owner email" placeholderTextColor={Theme.colors.textTertiary} value={ownerEmail} onChangeText={onOwnerEmailChange} keyboardType="email-address" autoCapitalize="none" onFocus={scrollOwnerAboveKeyboard} />
                  {assignSuccess && <Text style={styles.successText}>{assignSuccess}</Text>}
                  {assignError && <Text style={styles.errorText}>{assignError}</Text>}
                </View>
              </ScrollView>

              <View style={[styles.footer, { paddingBottom: insets.bottom + s(16) }]}>
                {(() => {
                  const hasAffiliate = affiliateName.trim();
                  const hasOwner = ownerEmail.trim();
                  const ownerValid = isValidEmail(ownerEmail);
                  const canAssign = hasAffiliate && hasOwner && ownerValid;
                  const isDisabled = !canAssign || assignLoading;
                  return (
                    <TouchableOpacity style={[styles.footerButton, isDisabled && styles.footerButtonDisabled]} onPress={onAssign} disabled={isDisabled} activeOpacity={0.8}>
                      {assignLoading ? (
                        <View style={styles.loadingButtonContent}>
                          <AnimatedLoadingSpinner size={s(24)} color="#000" />
                        </View>
                      ) : (
                        <Text style={styles.footerButtonText}>Assign</Text>
                      )}
                    </TouchableOpacity>
                  );
                })()}
              </View>
            </View>
          </LinearGradient>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: { flex: 1 },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  bottomSheetContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: s(24),
    borderTopRightRadius: s(24),
    overflow: 'hidden',
    ...Theme.shadows.glass,
  },
  bottomSheet: { flex: 1, width: '100%' },
  contentWrapper: { flex: 1, width: '100%' },
  handleContainer: {
    paddingVertical: s(12),
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleBar: {
    width: s(40),
    height: s(4),
    backgroundColor: 'rgba(255, 255, 255, 0.3)',
    borderRadius: s(2),
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(24),
    paddingBottom: s(16),
    borderBottomWidth: 1,
    borderBottomColor: Theme.colors.glassBorder,
  },
  headerTitle: {
    fontSize: ms(20),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  scrollView: { flex: 1 },
  scrollContent: {
    paddingHorizontal: s(24),
    paddingTop: s(24),
    paddingBottom: s(24),
  },
  footer: {
    paddingHorizontal: s(24),
    paddingTop: s(16),
    gap: s(12),
    borderTopWidth: 1,
    borderTopColor: Theme.colors.glassBorder,
  },
  footerButton: {
    backgroundColor: Theme.colors.neonBlue,
    borderRadius: s(14),
    paddingVertical: s(16),
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerButtonSecondary: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
  },
  footerButtonDisabled: {
    opacity: 0.5,
  },
  footerButtonText: {
    fontSize: ms(17),
    fontWeight: '600',
    color: '#000',
  },
  loadingButtonContent: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: ms(24),
  },
  footerButtonTextSecondary: {
    fontSize: ms(17),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  section: { marginBottom: s(24) },
  sectionTitle: {
    fontSize: ms(15),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    marginBottom: s(12),
  },
  input: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(12),
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(14),
    paddingHorizontal: s(16),
    fontSize: ms(16),
    color: Theme.colors.textPrimary,
    marginBottom: s(12),
  },
  inputLast: { marginBottom: s(16) },
  primaryButton: {
    backgroundColor: Theme.colors.neonBlue,
    borderRadius: s(12),
    paddingVertical: s(14),
    alignItems: 'center',
  },
  primaryButtonText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: '#000',
  },
  successText: {
    fontSize: ms(14),
    color: Theme.colors.lightGold,
    marginTop: s(8),
  },
  errorText: {
    fontSize: ms(14),
    color: '#FF6B6B',
    marginTop: s(8),
  },
  pickerWrap: { marginBottom: s(16) },
  pickerLabel: {
    fontSize: ms(13),
    color: Theme.colors.textSecondary,
    marginBottom: s(8),
  },
  hintSmall: {
    fontSize: ms(12),
    color: Theme.colors.textTertiary,
    marginBottom: s(6),
  },
  pickerScroll: { maxHeight: 44 },
  chip: {
    paddingHorizontal: s(14),
    paddingVertical: s(8),
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginRight: s(8),
  },
  chipSelected: {
    backgroundColor: Theme.colors.neonBlue,
  },
  chipText: {
    fontSize: ms(14),
    color: Theme.colors.textPrimary,
  },
  chipTextSelected: {
    color: '#000',
    fontWeight: '600',
  },
});
