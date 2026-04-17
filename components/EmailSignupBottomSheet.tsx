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
  ActivityIndicator,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { isValidEmail, isValidPhoneNumber, formatPhoneNumber } from '../utils/validation';
import { triggerLightPress } from '../utils/haptics';

interface EmailSignupBottomSheetProps {
  visible: boolean;
  onClose: () => void;
  email: string;
  username: string;
  phoneNumber: string;
  password: string;
  showPassword: boolean;
  loading: boolean;
  emailError: string | null;
  isCheckingEmail: boolean;
  onEmailChange: (email: string) => void;
  onUsernameChange: (username: string) => void;
  onPhoneNumberChange: (phoneNumber: string) => void;
  onPasswordChange: (password: string) => void;
  onTogglePasswordVisibility: () => void;
  onSignup: () => void;
}

const ANIMATION_DURATION_OPEN = 400;
const ANIMATION_DURATION_CLOSE = 250;
const { height: SCREEN_HEIGHT } = Dimensions.get('window');
const SHEET_HEIGHT = SCREEN_HEIGHT * 0.75; // 75% of screen height for more fields
const SWIPE_THRESHOLD = 100; // Minimum swipe distance to close

export function EmailSignupBottomSheet({
  visible,
  onClose,
  email,
  username,
  phoneNumber,
  password,
  showPassword,
  loading,
  emailError,
  isCheckingEmail,
  onEmailChange,
  onUsernameChange,
  onPhoneNumberChange,
  onPasswordChange,
  onTogglePasswordVisibility,
  onSignup,
}: EmailSignupBottomSheetProps) {
  const insets = useSafeAreaInsets();
  const slideAnim = useRef(new Animated.Value(0)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const panY = useRef(new Animated.Value(0)).current;
  const lastPanY = useRef(0);
  const scrollViewRef = useRef<ScrollView>(null);
  const passwordInputRef = useRef<TextInput>(null);
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  // PanResponder for swipe-down gesture
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !isKeyboardOpen, // Disable when keyboard is open
        onMoveShouldSetPanResponder: (_, gestureState) => {
          return !isKeyboardOpen && gestureState.dy > 5;
        },
        onPanResponderGrant: () => {
          if (isKeyboardOpen) return; // Don't allow pan when keyboard is open
          panY.setOffset(lastPanY.current);
          panY.setValue(0);
        },
        onPanResponderMove: (_, gestureState) => {
          if (isKeyboardOpen) return; // Don't allow pan when keyboard is open
          if (gestureState.dy > 0) {
            panY.setValue(gestureState.dy);
          }
        },
        onPanResponderRelease: (_, gestureState) => {
          if (isKeyboardOpen) return; // Don't allow close when keyboard is open
          panY.flattenOffset();
          const currentY = gestureState.dy;

          if (currentY > SWIPE_THRESHOLD || gestureState.vy > 0.5) {
            // Trigger haptic feedback when swiping away
            triggerLightPress();
            
            // Stop any running animations
            panY.stopAnimation();
            slideAnim.stopAnimation();
            opacityAnim.stopAnimation();
            
            // Get current absolute position
            const currentSlideValue = slideAnim.__getValue();
            const currentAbsoluteY = SHEET_HEIGHT * (1 - currentSlideValue) + currentY;
            
            // Calculate new slideAnim value based on current position
            const newSlideValue = Math.max(0, Math.min(1, 1 - (currentAbsoluteY / SHEET_HEIGHT)));
            
            // Set both animations to current position
            slideAnim.setValue(newSlideValue);
            panY.setValue(0);
            lastPanY.current = 0;
            
            // Start close animation from current position
            Animated.parallel([
              Animated.timing(slideAnim, {
                toValue: 0,
                duration: ANIMATION_DURATION_CLOSE,
                useNativeDriver: true,
                easing: Easing.in(Easing.ease),
              }),
              Animated.timing(opacityAnim, {
                toValue: 0,
                duration: ANIMATION_DURATION_CLOSE,
                useNativeDriver: true,
              }),
            ]).start(() => {
              panY.setValue(0);
              slideAnim.setValue(0);
              opacityAnim.setValue(0);
              lastPanY.current = 0;
              onClose();
            });
          } else {
            // Spring back to original position
            Animated.spring(panY, {
              toValue: 0,
              useNativeDriver: true,
              tension: 50,
              friction: 8,
            }).start();
            lastPanY.current = 0;
          }
        },
      }),
    [isKeyboardOpen]
  );

  const handleClose = () => {
    // Trigger haptic feedback when closing
    triggerLightPress();
    
    // Stop any running animations first
    panY.stopAnimation();
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    
    // Reset panY immediately
    panY.setValue(0);
    lastPanY.current = 0;
    
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: ANIMATION_DURATION_CLOSE,
        useNativeDriver: true,
        easing: Easing.in(Easing.ease),
      }),
      Animated.timing(opacityAnim, {
        toValue: 0,
        duration: ANIMATION_DURATION_CLOSE,
        useNativeDriver: true,
      }),
    ]).start(() => {
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
      onClose();
    });
  };

  useEffect(() => {
    // Stop any running animations first
    slideAnim.stopAnimation();
    opacityAnim.stopAnimation();
    panY.stopAnimation();

    if (visible) {
      // Reset values
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
      
      Animated.parallel([
        Animated.spring(slideAnim, {
          toValue: 1,
          useNativeDriver: true,
          tension: 50,
          friction: 8,
        }),
        Animated.timing(opacityAnim, {
          toValue: 1,
          duration: ANIMATION_DURATION_OPEN,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      // Reset when hidden
      panY.setValue(0);
      slideAnim.setValue(0);
      opacityAnim.setValue(0);
      lastPanY.current = 0;
    }
  }, [visible]);

  // Listen for keyboard events
  useEffect(() => {
    const keyboardWillShow = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => {
        setIsKeyboardOpen(true);
      }
    );
    
    const keyboardWillHide = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => {
        setIsKeyboardOpen(false);
        // Scroll to top when keyboard is dismissed
        setTimeout(() => {
          scrollViewRef.current?.scrollTo({ y: 0, animated: true });
        }, 100);
      }
    );

    return () => {
      keyboardWillShow.remove();
      keyboardWillHide.remove();
    };
  }, []);

  const translateY = slideAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [SHEET_HEIGHT, 0],
  });

  const animatedStyles = {
    overlay: {
      opacity: opacityAnim,
    },
    bottomSheet: {
      transform: [
        { translateY: Animated.add(translateY, panY) },
      ],
    },
  };

  const sheetHeight = SHEET_HEIGHT + insets.bottom;

  const handlePhoneNumberBlur = () => {
    // Format phone number when user leaves the field
    if (phoneNumber.trim() && isValidPhoneNumber(phoneNumber.trim())) {
      const formatted = formatPhoneNumber(phoneNumber.trim());
      onPhoneNumberChange(formatted);
    }
  };

  const isFormValid = 
    username.trim() &&
    email.trim() &&
    isValidEmail(email.trim()) &&
    phoneNumber.trim() &&
    isValidPhoneNumber(phoneNumber.trim()) &&
    password.trim() &&
    password.length >= 6 &&
    emailError !== 'already in use' &&
    !isCheckingEmail;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <View style={styles.modalContainer}>
        <Animated.View style={[styles.overlay, animatedStyles.overlay]}>
          <TouchableOpacity
            style={StyleSheet.absoluteFill}
            activeOpacity={1}
            onPress={() => {
              if (!isKeyboardOpen) {
                handleClose();
              } else {
                // Dismiss keyboard first
                Keyboard.dismiss();
              }
            }}
          />
        </Animated.View>

        <Animated.View
          style={[styles.bottomSheetContainer, { height: sheetHeight }, animatedStyles.bottomSheet]}
        >
          <LinearGradient
            colors={Theme.gradients.miamiOcean as [string, string, string]}
            style={[styles.bottomSheet, { paddingBottom: insets.bottom + s(20) }]}
          >
            <View style={styles.contentWrapper}>
              <View style={styles.handleContainer} {...panResponder.panHandlers}>
                <View style={styles.handleBar} />
              </View>

              <View style={styles.header}>
                <Text style={styles.headerTitle}>Create Account</Text>
              </View>

              <ScrollView
                ref={scrollViewRef}
                style={styles.scrollView}
                contentContainerStyle={styles.scrollContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="interactive"
                scrollEnabled={isKeyboardOpen}
              >
                <View style={styles.inputContainer}>
                  <Text style={styles.inputLabel}>Username</Text>
                  <TextInput
                    style={styles.input}
                    keyboardAppearance="dark"
                    value={username}
                    onChangeText={onUsernameChange}
                    placeholder="Enter your username"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    autoCapitalize="none"
                    autoCorrect={false}
                    includeFontPadding={false}
                  />
                </View>

                <View style={styles.inputContainer}>
                  <Text style={styles.inputLabel}>Email</Text>
                  <View style={styles.emailInputWrapper}>
                    <TextInput
                      style={[
                        styles.input,
                        email.trim() && !isValidEmail(email.trim()) && styles.inputError,
                        emailError === 'already in use' && styles.inputError,
                      ]}
                      keyboardAppearance="dark"
                      value={email}
                      onChangeText={onEmailChange}
                      placeholder="Enter your email"
                      placeholderTextColor="rgba(255, 255, 255, 0.5)"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      autoCorrect={false}
                      includeFontPadding={false}
                    />
                    {isCheckingEmail && email.trim() && isValidEmail(email.trim()) && (
                      <View style={styles.checkingIndicator}>
                        <ActivityIndicator size="small" color={Theme.colors.textSecondary} />
                      </View>
                    )}
                  </View>
                  {email.trim() && !isValidEmail(email.trim()) && (
                    <Text style={styles.errorText}>Please enter a valid email address</Text>
                  )}
                  {emailError === 'already in use' && (
                    <Text style={styles.errorText}>already in use</Text>
                  )}
                </View>

                <View style={styles.inputContainer}>
                  <Text style={styles.inputLabel}>Phone Number</Text>
                  <TextInput
                    style={[
                      styles.input,
                      phoneNumber.trim() && !isValidPhoneNumber(phoneNumber.trim()) && styles.inputError,
                    ]}
                    keyboardAppearance="dark"
                    value={phoneNumber}
                    onChangeText={onPhoneNumberChange}
                    onBlur={handlePhoneNumberBlur}
                    placeholder="Enter your phone number"
                    placeholderTextColor="rgba(255, 255, 255, 0.5)"
                    keyboardType="phone-pad"
                    autoCapitalize="none"
                    autoCorrect={false}
                    includeFontPadding={false}
                  />
                  {phoneNumber.trim() && !isValidPhoneNumber(phoneNumber.trim()) && (
                    <Text style={styles.errorText}>Please enter a valid phone number</Text>
                  )}
                </View>

                <View style={styles.inputContainer}>
                  <Text style={styles.inputLabel}>Password</Text>
                  <View style={styles.passwordInputWrapper}>
                    <TextInput
                      ref={passwordInputRef}
                      style={styles.passwordInput}
                      keyboardAppearance="dark"
                      value={password}
                      onChangeText={onPasswordChange}
                      placeholder="Enter your password"
                      placeholderTextColor="rgba(255, 255, 255, 0.5)"
                      secureTextEntry={!showPassword}
                      autoCapitalize="none"
                      includeFontPadding={false}
                      onFocus={() => {
                        // Scroll to password input when focused
                        setTimeout(() => {
                          scrollViewRef.current?.scrollToEnd({ animated: true });
                        }, 300);
                      }}
                    />
                    <TouchableOpacity
                      style={styles.eyeButton}
                      onPress={onTogglePasswordVisibility}
                      activeOpacity={0.7}
                    >
                      <Ionicons
                        name={showPassword ? "eye-off-outline" : "eye-outline"}
                        size={22}
                        color="rgba(255, 255, 255, 0.7)"
                      />
                    </TouchableOpacity>
                  </View>
                  {password.trim() && password.length < 6 && (
                    <Text style={styles.errorText}>Password must be at least 6 characters</Text>
                  )}
                </View>

                <TouchableOpacity
                  style={[styles.signupButton, (!isFormValid || loading) && styles.signupButtonDisabled]}
                  onPress={onSignup}
                  activeOpacity={0.8}
                  disabled={!isFormValid || loading}
                >
                  {loading ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={styles.signupButtonText}>Create Account</Text>
                  )}
                </TouchableOpacity>
              </ScrollView>
            </View>
          </LinearGradient>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalContainer: {
    flex: 1,
  },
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
  bottomSheet: {
    flex: 1,
    width: '100%',
  },
  contentWrapper: {
    flex: 1,
    width: '100%',
  },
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
    justifyContent: 'center',
    paddingHorizontal: s(24),
    paddingBottom: s(20),
    borderBottomWidth: s(1),
    borderBottomColor: Theme.colors.glassBorder,
  },
  headerTitle: {
    fontSize: ms(24),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: s(24),
    paddingTop: s(24),
    paddingBottom: s(200),
  },
  inputContainer: {
    marginBottom: s(24),
  },
  inputLabel: {
    fontSize: ms(13),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginBottom: s(10),
    opacity: 0.9,
    lineHeight: ms(13) * 1.4,
  },
  input: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(16),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    paddingVertical: s(18),
    paddingHorizontal: s(20),
    fontSize: ms(16),
    color: Theme.colors.textPrimary,
    lineHeight: ms(20),
    textAlignVertical: 'center',
  },
  emailInputWrapper: {
    position: 'relative',
  },
  checkingIndicator: {
    position: 'absolute',
    right: s(20),
    top: '50%',
    transform: [{ translateY: -10 }],
  },
  inputError: {
    borderColor: '#FF6B6B',
    borderWidth: s(1),
  },
  errorText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: '#FF6B6B',
    marginTop: s(8),
    marginLeft: s(8),
    lineHeight: ms(14) * 1.4,
  },
  passwordInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: s(16),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
  },
  passwordInput: {
    flex: 1,
    paddingVertical: s(18),
    paddingHorizontal: s(20),
    fontSize: ms(16),
    color: Theme.colors.textPrimary,
    lineHeight: ms(20),
    textAlignVertical: 'center',
  },
  eyeButton: {
    padding: s(18),
    paddingRight: s(20),
  },
  signupButton: {
    width: '100%',
    backgroundColor: Theme.colors.primaryBlue,
    borderRadius: s(16),
    paddingVertical: s(20),
    paddingHorizontal: s(32),
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: s(56),
    marginTop: s(8),
  },
  signupButtonDisabled: {
    opacity: 0.5,
  },
  signupButtonText: {
    fontSize: ms(17),
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.3,
    lineHeight: ms(17) * 1.2,
  },
});

