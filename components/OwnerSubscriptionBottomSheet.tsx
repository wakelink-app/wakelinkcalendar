/**
 * Bottom sheet for owner subscription / trial signup.
 * Shown when user taps "Let's go" on the hype banner.
 * If user has saved cards, shows them to tap; otherwise navigates to add payment.
 */
import React, { useRef, useMemo, useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  Animated,
  PanResponder,
  Dimensions,
  Easing,
  ScrollView,
} from 'react-native';
import { alert } from '../utils/alert';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';
import { useHapticPress } from '../hooks/useHapticPress';
import { supabase } from '../utils/supabase';
import { getUserProfile, updateUserProfile } from '../services/profileService';
import { updateCachedOwnerSubscriptionActive, updateCachedHasUsedTrial } from '../utils/profileCache';
import { getPaymentMethods, PaymentMethod } from '../services/paymentMethodService';
import { createOwnerSubscription } from '../services/ownerSubscriptionService';
import { AnimatedLoadingSpinner } from './AnimatedLoadingSpinner';
import * as WebBrowser from 'expo-web-browser';

const ANIMATION_DURATION_OPEN = 500;
const ANIMATION_DURATION_CLOSE = 250;
const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const SHEET_HEIGHT = Math.min(SCREEN_HEIGHT * 0.62, 480);
const SWIPE_THRESHOLD = 80;

export type OwnerSubscriptionCloseReason = 'dismiss' | 'trial' | 'add_payment' | 'card_selected';

interface OwnerSubscriptionBottomSheetProps {
  visible: boolean;
  onClose: (reason?: OwnerSubscriptionCloseReason) => void;
  hasUsedTrial: boolean;
  onTrialStarted?: () => void;
  onCardSelected?: (method: PaymentMethod) => void;
  onSubscriptionStarted?: () => void;
}

export function OwnerSubscriptionBottomSheet({
  visible,
  onClose,
  hasUsedTrial,
  onTrialStarted,
  onCardSelected,
  onSubscriptionStarted,
}: OwnerSubscriptionBottomSheetProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const slideAnim = useRef(new Animated.Value(0)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const panY = useRef(new Animated.Value(0)).current;
  const lastPanY = useRef(0);
  const [trialLoading, setTrialLoading] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [loadingPaymentMethods, setLoadingPaymentMethods] = useState(false);
  const [selectedCard, setSelectedCard] = useState<PaymentMethod | null>(null);
  const [subscribeLoading, setSubscribeLoading] = useState(false);

  const loadPaymentMethods = useCallback(async () => {
    if (!visible) return;
    setLoadingPaymentMethods(true);
    try {
      const methods = await getPaymentMethods();
      setPaymentMethods(methods);
    } catch (error) {
      console.error('[OwnerSubscriptionBottomSheet] Error loading payment methods:', error);
      setPaymentMethods([]);
    } finally {
      setLoadingPaymentMethods(false);
    }
  }, [visible]);

  useEffect(() => {
    if (visible) {
      loadPaymentMethods();
    } else {
      setPaymentMethods([]);
      setSelectedCard(null);
    }
  }, [visible, loadPaymentMethods]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dy) > 5,
        onPanResponderGrant: () => {
          panY.setOffset(lastPanY.current);
          panY.setValue(0);
        },
        onPanResponderMove: (_, g) => {
          if (g.dy > 0) panY.setValue(g.dy);
        },
        onPanResponderRelease: (_, g) => {
          panY.flattenOffset();
          if (g.dy > SWIPE_THRESHOLD || g.vy > 0.5) {
            triggerLightPress();
            panY.stopAnimation();
            slideAnim.stopAnimation();
            opacityAnim.stopAnimation();
            Animated.parallel([
              Animated.timing(slideAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true, easing: Easing.in(Easing.ease) }),
              Animated.timing(opacityAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true }),
            ]).start(() => {
              panY.setValue(0);
              slideAnim.setValue(0);
              opacityAnim.setValue(0);
              lastPanY.current = 0;
              onClose('dismiss');
            });
          } else {
            Animated.spring(panY, { toValue: 0, useNativeDriver: true, tension: 50, friction: 8 }).start();
            lastPanY.current = 0;
          }
        },
      }),
    [onClose]
  );

  const handleClose = (reason?: OwnerSubscriptionCloseReason) => {
    triggerLightPress();
    panY.stopAnimation();
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    Animated.parallel([
      Animated.timing(slideAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true, easing: Easing.in(Easing.ease) }),
      Animated.timing(opacityAnim, { toValue: 0, duration: ANIMATION_DURATION_CLOSE, useNativeDriver: true }),
    ]).start(() => {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
      onClose(reason);
    });
  };

  const handleStartTrial = useHapticPress(async () => {
    if (trialLoading || hasUsedTrial) return;
    setTrialLoading(true);
    try {
      updateCachedOwnerSubscriptionActive(true);
      updateCachedHasUsedTrial(true);
      onTrialStarted?.();
      handleClose('trial');
      // Delay so Wakelink alert appears after sheet closes (avoids Modal stacking)
      setTimeout(() => alert('Trial started!', 'Your 20-day free trial has begun. Welcome to Owner Hub!'), 300);

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const profile = await getUserProfile(user.id);
      const trialStartDate = profile?.owner_trial_started_at;

      if (!trialStartDate) {
        const now = new Date().toISOString();
        await updateUserProfile({
          owner_trial_started_at: now,
          owner_subscription_active: true,
        });
      }
    } catch (error) {
      console.error('[OwnerSubscriptionBottomSheet] Error starting trial:', error);
    } finally {
      setTrialLoading(false);
    }
  });

  const handleSelectCard = useHapticPress((method: PaymentMethod) => {
    if (__DEV__) console.log('[OwnerSubscription] selected payment method', method.id?.slice(0, 15));
    setSelectedCard((prev) => (prev?.id === method.id ? null : method));
  });

  const handleSubscribe = useHapticPress(async () => {
    if (__DEV__) console.log('[OwnerSubscription] button pressed');
    if (!selectedCard || subscribeLoading) {
      if (__DEV__) console.log('[OwnerSubscription] early return', { hasCard: !!selectedCard, loading: subscribeLoading });
      return;
    }

    setSubscribeLoading(true);
    try {
      const { isApiConfigured } = await import('../constants/apiConfig');
      if (!isApiConfigured()) {
        if (__DEV__) console.log('[OwnerSubscription] API not configured');
        handleClose('dismiss');
        setTimeout(() => alert('Not Configured', 'Payment API is not configured. Set EXPO_PUBLIC_API_URL in .env'), 300);
        return;
      }

      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        if (__DEV__) console.log('[OwnerSubscription] not signed in');
        handleClose('dismiss');
        setTimeout(() => alert('Sign In Required', 'Please sign in to subscribe.'), 300);
        return;
      }

      if (__DEV__) console.log('[OwnerSubscription] creating subscription', { pmId: selectedCard.id?.slice(0, 15) });
      const result = await createOwnerSubscription(selectedCard.id);
      if (__DEV__) console.log('[OwnerSubscription] backend response', { success: result.success, requiresCheckout: result.requiresCheckout, error: result.error });

      if (result.success && result.subscriptionId) {
        if (__DEV__) console.log('[OwnerSubscription] success', result.subscriptionId);
        await updateUserProfile({
          owner_subscription_active: true,
          owner_subscription_stripe_subscription_id: result.subscriptionId,
        });
        updateCachedOwnerSubscriptionActive(true);
        onSubscriptionStarted?.();
        onCardSelected?.(selectedCard);
        handleClose('card_selected');
        setTimeout(() => alert('You\'re subscribed!', 'Welcome to Owner Hub. You now have full access.'), 300);
        return;
      }

      if (result.requiresCheckout && result.checkoutUrl) {
        if (__DEV__) console.log('[OwnerSubscription] requires_action - opening checkout');
        handleClose('card_selected');
        setTimeout(() => alert(
          'Verification Required',
          'Your card needs verification. Tap OK to open secure checkout in your browser.',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'OK',
              onPress: async () => {
                try {
                  if (__DEV__) console.log('[OwnerSubscription] confirming payment - opening browser');
                  const browserResult = await WebBrowser.openAuthSessionAsync(result.checkoutUrl!, 'wakelink://');
                  if (__DEV__) console.log('[OwnerSubscription] browser result', browserResult.type, browserResult.url?.slice(0, 50));
                  const { data: { user: u } } = await supabase.auth.getUser();
                  if (browserResult.type === 'success' && browserResult.url?.includes('subscription-success') && u) {
                    const m = browserResult.url.match(/session_id=([^&]+)/);
                    const sessionId = m?.[1];
                    if (sessionId) {
                      const { buildApiUrl } = await import('../constants/apiConfig');
                      const apiUrl = buildApiUrl('/api/stripe/complete-owner-subscription-checkout');
                      if (apiUrl) {
                        const res = await fetch(apiUrl, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ sessionId, userId: u.id }),
                        });
                        if (res.ok) {
                          if (__DEV__) console.log('[OwnerSubscription] checkout complete - success');
                          updateCachedOwnerSubscriptionActive(true);
                          onSubscriptionStarted?.();
                          alert('You\'re subscribed!', 'Welcome to Owner Hub.');
                        } else {
                          if (__DEV__) console.log('[OwnerSubscription] checkout complete - backend error', res.status);
                          alert('Error', 'Could not complete subscription. Please try again.');
                        }
                      } else {
                        alert('Error', 'Could not complete subscription. Please try again.');
                      }
                    } else {
                      alert('Verification Incomplete', 'Complete verification in the browser to activate your subscription.');
                    }
                  } else {
                    if (__DEV__) console.log('[OwnerSubscription] verification incomplete', browserResult.type);
                    alert('Verification Incomplete', 'Complete verification in the browser to activate your subscription.');
                  }
                } catch (e) {
                  if (__DEV__) console.error('[OwnerSubscription] checkout flow error', e);
                  alert('Error', 'Something went wrong. Please try again.');
                }
              },
            },
          ]
        ), 300);
        return;
      }

      const err = result.error || 'Subscription failed. Please try again.';
      const title = err.toLowerCase().includes('declined') ? 'Card Declined' :
        err.toLowerCase().includes('insufficient') ? 'Insufficient Funds' :
        err.toLowerCase().includes('expired') ? 'Card Expired' :
        err.toLowerCase().includes('network') ? 'Network Error' :
        err.toLowerCase().includes('timeout') ? 'Subscription Timed Out' :
        err.toLowerCase().includes('not configured') ? 'Not Configured' :
        err.toLowerCase().includes('payment') ? 'Payment Failed' : 'Subscription Failed';
      if (__DEV__) console.log('[OwnerSubscription] error', title, err);
      handleClose('dismiss');
      setTimeout(() => alert(title, err), 300);
    } catch (error) {
      if (__DEV__) console.error('[OwnerSubscription] exception', error);
      const msg = error instanceof Error ? error.message : 'Something went wrong. Please try again.';
      handleClose('dismiss');
      setTimeout(() => alert('Subscription Failed', msg), 300);
    } finally {
      setSubscribeLoading(false);
      if (__DEV__) console.log('[OwnerSubscription] loading reset');
    }
  });

  const handleAddPaymentMethod = useHapticPress(() => {
    handleClose('add_payment');
    setTimeout(() => router.push('/payments'), 300);
  });

  useEffect(() => {
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    panY.stopAnimation();
    if (visible) {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
      Animated.parallel([
        Animated.timing(slideAnim, { toValue: 1, duration: ANIMATION_DURATION_OPEN, useNativeDriver: true, easing: Easing.out(Easing.cubic) }),
        Animated.timing(opacityAnim, { toValue: 1, duration: ANIMATION_DURATION_OPEN, useNativeDriver: true }),
      ]).start();
    } else {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
    }
  }, [visible]);

  const translateY = slideAnim.interpolate({ inputRange: [0, 1], outputRange: [SHEET_HEIGHT, 0] });
  const sheetHeight = SHEET_HEIGHT + insets.bottom;
  const animatedStyles = {
    overlay: { opacity: opacityAnim },
    bottomSheet: {
      transform: [{ translateY: Animated.add(translateY, panY) }],
      height: sheetHeight,
    },
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={() => handleClose('dismiss')} statusBarTranslucent>
      <View style={styles.modalContainer}>
        <Animated.View style={[styles.overlay, animatedStyles.overlay]}>
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => handleClose('dismiss')} />
        </Animated.View>

        <Animated.View style={[styles.bottomSheetContainer, animatedStyles.bottomSheet]}>
          <LinearGradient colors={Theme.gradients.miamiOcean as [string, string, string]} style={[styles.bottomSheet, { paddingBottom: insets.bottom + s(24) }]}>
            <View style={styles.contentWrapper}>
              <View style={styles.handleContainer} {...panResponder.panHandlers}>
                <View style={styles.handleBar} />
              </View>

              <View style={styles.header}>
                <View style={styles.iconWrap}>
                  <Ionicons name="card-outline" size={28} color="#00B4DB" />
                </View>
                <Text style={styles.headerTitle}>Get Started</Text>
                <Text style={styles.headerSubtitle}>
                  Add a payment method or start your free trial to access Owner Hub.
                </Text>
              </View>

              <ScrollView style={styles.optionsScroll} contentContainerStyle={styles.optionsScrollContent} showsVerticalScrollIndicator={false}>
                {!hasUsedTrial && (
                  <TouchableOpacity
                    style={[styles.optionButton, styles.optionPrimary]}
                    onPress={handleStartTrial}
                    disabled={trialLoading}
                    activeOpacity={0.85}
                  >
                    {trialLoading ? (
                      <AnimatedLoadingSpinner size={s(24)} color="#000" />
                    ) : (
                      <>
                        <Ionicons name="gift-outline" size={22} color="#000" />
                        <Text style={styles.optionPrimaryText}>Start 20-day free trial</Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

                {loadingPaymentMethods ? (
                  <View style={[styles.optionButton, styles.optionSecondary, styles.optionLoading]}>
                    <AnimatedLoadingSpinner size={s(20)} color="#00B4DB" />
                    <Text style={styles.optionSecondaryText}>Loading cards...</Text>
                  </View>
                ) : paymentMethods.length > 0 ? (
                  <>
                    {paymentMethods.map((method) => {
                      const isSelected = selectedCard?.id === method.id;
                      return (
                        <TouchableOpacity
                          key={method.id}
                          style={[styles.optionButton, styles.optionCard, isSelected && styles.optionCardSelected]}
                          onPress={() => handleSelectCard(method)}
                          activeOpacity={0.85}
                        >
                          <Ionicons name="card-outline" size={22} color="#00B4DB" />
                          <Text style={styles.optionSecondaryText}>
                            {method.card.brand.toUpperCase()} •••• {method.card.last4}
                          </Text>
                          <Ionicons name={isSelected ? 'checkmark-circle' : 'ellipse-outline'} size={20} color={isSelected ? '#00B4DB' : 'rgba(255,255,255,0.4)'} />
                        </TouchableOpacity>
                      );
                    })}
                    <TouchableOpacity
                      style={[styles.optionButton, styles.optionSecondary]}
                      onPress={handleAddPaymentMethod}
                      activeOpacity={0.85}
                    >
                      <Ionicons name="add-circle-outline" size={22} color="#00B4DB" />
                      <Text style={styles.optionSecondaryText}>Add new card</Text>
                      <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.6)" />
                    </TouchableOpacity>
                  </>
                ) : (
                  <TouchableOpacity
                    style={[styles.optionButton, styles.optionSecondary]}
                    onPress={handleAddPaymentMethod}
                    activeOpacity={0.85}
                  >
                    <Ionicons name="card-outline" size={22} color="#00B4DB" />
                    <Text style={styles.optionSecondaryText}>Add payment method</Text>
                    <Ionicons name="chevron-forward" size={18} color="rgba(255,255,255,0.6)" />
                  </TouchableOpacity>
                )}
              </ScrollView>

              {selectedCard && (
                <TouchableOpacity
                  style={[styles.subscribeButton, subscribeLoading && styles.subscribeButtonDisabled]}
                  onPress={handleSubscribe}
                  disabled={subscribeLoading}
                  activeOpacity={0.85}
                >
                  {subscribeLoading ? (
                    <AnimatedLoadingSpinner size={s(24)} color="#000" />
                  ) : (
                    <Text style={styles.subscribeButtonText}>Subscribe — $20/month</Text>
                  )}
                </TouchableOpacity>
              )}

              <Text style={styles.footerNote}>
                {hasUsedTrial
                  ? 'Add a payment method to subscribe at $20/month.'
                  : 'No credit card required for trial. $20/month after 20 days.'}
              </Text>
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
  contentWrapper: { flex: 1, paddingHorizontal: s(24) },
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
    alignItems: 'center',
    marginBottom: s(24),
  },
  iconWrap: {
    width: s(56),
    height: s(56),
    borderRadius: s(28),
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(12),
  },
  headerTitle: {
    fontSize: ms(22),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(8),
  },
  headerSubtitle: {
    fontSize: ms(15),
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 22,
  },
  optionsScroll: {
    maxHeight: s(220),
    marginBottom: s(12),
  },
  optionsScrollContent: {
    gap: s(12),
    paddingBottom: s(4),
  },
  optionCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    justifyContent: 'space-between',
    paddingHorizontal: s(16),
  },
  optionCardSelected: {
    borderColor: '#00B4DB',
    borderWidth: 2,
  },
  optionLoading: {
    justifyContent: 'center',
  },
  optionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: s(10),
    paddingVertical: s(16),
    borderRadius: s(14),
  },
  optionPrimary: {
    backgroundColor: '#00B4DB',
  },
  optionPrimaryText: {
    fontSize: ms(17),
    fontWeight: '600',
    color: '#000',
  },
  optionSecondary: {
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    justifyContent: 'space-between',
    paddingHorizontal: s(16),
  },
  optionSecondaryText: {
    fontSize: ms(16),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  subscribeButton: {
    backgroundColor: '#00B4DB',
    borderRadius: s(14),
    paddingVertical: s(16),
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(16),
  },
  subscribeButtonDisabled: {
    opacity: 0.7,
  },
  subscribeButtonText: {
    fontSize: ms(17),
    fontWeight: '600',
    color: '#000',
  },
  footerNote: {
    fontSize: ms(13),
    color: Theme.colors.textTertiary,
    textAlign: 'center',
    lineHeight: 18,
  },
});
