import React, { useEffect, useState, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import Animated, { useSharedValue, useAnimatedStyle, withDelay, withRepeat, withSequence, withTiming, Easing } from 'react-native-reanimated';
import { useOnboardingGuide } from '../contexts/OnboardingGuideContext';
import { getCachedBoatingLicense } from '../utils/licensesCache';
import { getCachedPaymentMethodsCount } from '../utils/paymentMethodCache';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';

export function OnboardingGuideOverlay() {
  const { step, setStep, advanceStep, shouldShowGuide } = useOnboardingGuide();
  const segments = useSegments();
  const insets = useSafeAreaInsets();
  const [readyToShow, setReadyToShow] = useState(false);
  const [licensesReadyToShow, setLicensesReadyToShow] = useState(false);
  const [goToHomeReadyToShow, setGoToHomeReadyToShow] = useState(false);
  const [acknowledgmentChecked, setAcknowledgmentChecked] = useState(false);
  const bounceY = useSharedValue(0);
  const pulseScale = useSharedValue(1);
  const slideUp = useSharedValue(80);
  const slideDownFromTop = useSharedValue(-80);
  const howItWorksOpacity = useSharedValue(0);
  const acknowledgmentOpacity = useSharedValue(0);

  const lastSegment = segments[segments.length - 1];
  const isOnProfile = lastSegment === 'profile';
  const isOnHome = lastSegment === 'index' || (segments[0] === '(tabs)' && segments.length === 1);
  const isOnAuthScreen = lastSegment === 'login' || lastSegment === 'signup';
  const prevSegmentRef = useRef<string | null>(null);

  useEffect(() => {
    if (!shouldShowGuide || !step || step === 'done') return;
    if (step === 'profile') {
      setReadyToShow(false);
      const t = setTimeout(() => setReadyToShow(true), 500);
      return () => clearTimeout(t);
    }
    setReadyToShow(true);
  }, [shouldShowGuide, step]);

  // Only advance to "You're all set" when ON profile with license + payment (never while on settings)
  useEffect(() => {
    if (!shouldShowGuide || !isOnProfile) {
      prevSegmentRef.current = lastSegment;
      return;
    }
    prevSegmentRef.current = lastSegment;
    if (step === 'licenses') {
      const hasLicense = getCachedBoatingLicense() !== null;
      const hasPayment = getCachedPaymentMethodsCount() > 0;
      if (hasLicense && hasPayment) {
        setStep('action_banner');
      }
    }
  }, [shouldShowGuide, step, isOnProfile, lastSegment, setStep]);

  // Licenses ("Almost there") banner: show on profile only. Hide when navigating to settings.
  useEffect(() => {
    if (!shouldShowGuide || step !== 'licenses' || !isOnProfile || lastSegment === 'settings') {
      setLicensesReadyToShow(false);
      prevSegmentRef.current = lastSegment;
      return;
    }
    const cameFromSettings = prevSegmentRef.current === 'settings';
    prevSegmentRef.current = lastSegment;
    if (cameFromSettings) {
      setLicensesReadyToShow(true); // Show immediately when returning from settings (until they complete)
      return;
    }
    setLicensesReadyToShow(false);
    const t = setTimeout(() => setLicensesReadyToShow(true), 3000);
    return () => clearTimeout(t);
  }, [shouldShowGuide, step, isOnProfile, lastSegment]);

  // "Go to Home" banner: only show when on profile (never on settings). Immediate when returning from settings, 2 sec delay otherwise.
  useEffect(() => {
    if (!shouldShowGuide || step !== 'action_banner' || !isOnProfile || lastSegment === 'settings') {
      setGoToHomeReadyToShow(false);
      if (!isOnProfile || lastSegment === 'settings') prevSegmentRef.current = lastSegment;
      return;
    }
    const cameFromSettings = prevSegmentRef.current === 'settings';
    prevSegmentRef.current = lastSegment;
    if (cameFromSettings) {
      setGoToHomeReadyToShow(true); // Show immediately when returning from settings
      return;
    }
    setGoToHomeReadyToShow(false);
    const t = setTimeout(() => setGoToHomeReadyToShow(true), 2000);
    return () => clearTimeout(t);
  }, [shouldShowGuide, step, isOnProfile, lastSegment]);

  // Trigger slide-up when banner becomes visible (profile: when readyToShow; others: when step matches)
  const isBannerVisible =
    (step === 'profile' && readyToShow && !isOnProfile && !isOnAuthScreen) ||
    (step === 'action_banner' && isOnProfile && goToHomeReadyToShow) ||
    (step === 'action_banner' && isOnHome) ||
    step === 'acknowledgment';
  useEffect(() => {
    if (!isBannerVisible) return;
    slideUp.value = 100;
    slideUp.value = withTiming(0, { duration: 400, easing: Easing.out(Easing.cubic) });
  }, [isBannerVisible]);

  // "How it works" banner: fade in after 0.5s when on home
  const isHowItWorksBanner = step === 'action_banner' && isOnHome;
  useEffect(() => {
    if (!isHowItWorksBanner) {
      howItWorksOpacity.value = 0;
      return;
    }
    howItWorksOpacity.value = 0;
    howItWorksOpacity.value = withDelay(250, withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic) }));
  }, [isHowItWorksBanner]);

  // Acknowledgment ("Important to remember") banner: fade in 0.5s after How it works is dismissed
  const isAcknowledgmentBanner = step === 'acknowledgment';
  useEffect(() => {
    if (!isAcknowledgmentBanner) {
      acknowledgmentOpacity.value = 0;
      return;
    }
    acknowledgmentOpacity.value = 0;
    acknowledgmentOpacity.value = withDelay(250, withTiming(1, { duration: 400, easing: Easing.out(Easing.cubic) }));
  }, [isAcknowledgmentBanner]);

  // Licenses banner: slide down from top of page (hidden when on settings)
  const isLicensesBannerVisible = step === 'licenses' && isOnProfile && lastSegment !== 'settings' && licensesReadyToShow;
  useEffect(() => {
    if (!isLicensesBannerVisible) return;
    slideDownFromTop.value = -80;
    slideDownFromTop.value = withTiming(0, { duration: 400, easing: Easing.out(Easing.cubic) });
  }, [isLicensesBannerVisible]);

  useEffect(() => {
    if (!shouldShowGuide || !step) return;
    bounceY.value = withRepeat(
      withSequence(
        withTiming(4, { duration: 600, easing: Easing.inOut(Easing.ease) }),
        withTiming(0, { duration: 600, easing: Easing.inOut(Easing.ease) })
      ),
      -1,
      true
    );
    pulseScale.value = withRepeat(
      withSequence(
        withTiming(1.08, { duration: 800, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 800, easing: Easing.inOut(Easing.ease) })
      ),
      -1,
      true
    );
    return () => {
      bounceY.value = 0;
      pulseScale.value = 1;
    };
  }, [shouldShowGuide, step]);

  const arrowStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: bounceY.value }, { scale: pulseScale.value }],
  }));

  const slideUpStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: slideUp.value }],
  }));

  const slideDownFromTopStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: slideDownFromTop.value }],
  }));

  const howItWorksFadeStyle = useAnimatedStyle(() => ({
    opacity: howItWorksOpacity.value,
  }));

  const acknowledgmentFadeStyle = useAnimatedStyle(() => ({
    opacity: acknowledgmentOpacity.value,
  }));

  if (!shouldShowGuide || !step || step === 'done') return null;
  if (step === 'profile' && !readyToShow) return null;

  // Step: profile - show when not on profile or auth screens (hide when on profile or login/signup)
  if (step === 'profile' && !isOnProfile && !isOnAuthScreen) {
    return (
      <View style={[styles.overlay, styles.overlayBottom]} pointerEvents="box-none">
        <Animated.View style={[styles.banner, styles.bannerAboveNav, slideUpStyle]}>
          <Text style={styles.bannerTitle}>Get started</Text>
          <Text style={styles.bannerText}>Go to Profile to create an account or sign in</Text>
          <Animated.View style={[styles.arrowDown, arrowStyle]}>
            <Ionicons name="chevron-down" size={32} color="#00B4DB" />
          </Animated.View>
          <Text style={styles.tapHint}>Tap the Profile tab below ↓</Text>
        </Animated.View>
      </View>
    );
  }

  // Step: licenses - on profile page, point to settings button for licenses & payment (2 sec delay, slides down from top)
  // Use pointerEvents="box-none" so the "I'll add later" button is tappable; rest passes through to settings
  if (step === 'licenses' && isOnProfile && licensesReadyToShow) {
    return (
      <View style={styles.overlay} pointerEvents="box-none">
        <Animated.View style={[styles.licensesStack, { top: insets.top + 56 }, slideDownFromTopStyle]}>
          <View style={styles.tapSettingsRow}>
            <Text style={styles.arrowToSettingsLabel}>Tap Settings</Text>
            <Ionicons name="chevron-up" size={16} color="#00B4DB" />
          </View>
          <View style={[styles.banner, styles.bannerUnderButton]}>
            <Text style={styles.bannerTitle}>Almost there</Text>
            <Text style={styles.bannerText}>Go to Licenses and add both licenses, then go to Payments and connect a card</Text>
            <TouchableOpacity
              style={styles.addLaterButton}
              onPress={() => advanceStep()}
              activeOpacity={0.7}
            >
              <Text style={styles.addLaterButtonText}>I'll add later</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </View>
    );
  }

  // Step: action_banner - on profile, tell user to go to Home (2 sec delay, slides up from bottom like first banner)
  if (step === 'action_banner' && isOnProfile && goToHomeReadyToShow) {
    return (
      <View style={[styles.overlay, styles.overlayBottom]} pointerEvents="box-none">
        <Animated.View style={[styles.banner, styles.bannerAboveNav, slideUpStyle]}>
          <Text style={styles.bannerTitle}>You're all set</Text>
          <Text style={styles.bannerText}>Go to Home to browse jetskis and start your first ride</Text>
          <Animated.View style={[styles.arrowDown, arrowStyle]}>
            <Ionicons name="chevron-down" size={32} color="#00B4DB" />
          </Animated.View>
          <Text style={styles.tapHint}>Tap the Home tab below ↓</Text>
        </Animated.View>
      </View>
    );
  }

  // Step: action_banner - on home, explain action button and booking (fades in after 0.5s)
  if (step === 'action_banner' && isOnHome) {
    return (
      <View style={[styles.overlay, styles.overlayCenter]} pointerEvents="box-none">
        <Animated.View style={[styles.banner, styles.bannerCenter, slideUpStyle, howItWorksFadeStyle]}>
          <Text style={styles.bannerTitle}>How it works</Text>
          <Text style={styles.bannerText}>
            Tap the floating action button to start a ride. Pick a jetski, choose your time, book and hit the water!
          </Text>
          <View style={styles.buttonRow}>
            <TouchableOpacity style={styles.primaryButton} onPress={() => advanceStep()} activeOpacity={0.8}>
              <Text style={styles.primaryButtonText}>Got it</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </View>
    );
  }

  // Step: acknowledgment - must check box before continuing (fades in 0.5s after "Got it")
  if (step === 'acknowledgment') {
    return (
      <View style={[styles.overlay, styles.overlayCenter]} pointerEvents="box-none">
        <Animated.View style={[styles.banner, styles.bannerCenter, slideUpStyle, acknowledgmentFadeStyle]}>
          <View style={styles.acknowledgmentHeader}>
            <View style={styles.documentIconWrap}>
              <Ionicons name="document-text-outline" size={40} color="#00B4DB" />
            </View>
            <Text style={styles.bannerTitle}>Important to remember</Text>
            <View style={styles.headerLine} />
          </View>
          {/* Document placeholder - when ready: add Image to imports, then replace View below with:
              <Image source={require('../assets/your-document.png')} style={styles.documentImage} resizeMode="contain" /> */}
          <View style={styles.documentPlaceholder} />
          <Text style={styles.bannerText}>
            You're responsible for following all local boating laws and safety guidelines. Always wear a life jacket and operate within your skill level.
          </Text>
          <TouchableOpacity
            style={styles.checkboxRow}
            onPress={() => setAcknowledgmentChecked((v) => !v)}
            activeOpacity={0.8}
          >
            <View style={[styles.checkbox, acknowledgmentChecked && styles.checkboxChecked]}>
              {acknowledgmentChecked && <Ionicons name="checkmark" size={18} color="#FFFFFF" />}
            </View>
            <Text style={styles.checkboxLabel}>I understand and agree</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.primaryButton, !acknowledgmentChecked && styles.primaryButtonDisabled]}
            onPress={() => acknowledgmentChecked && advanceStep()}
            activeOpacity={0.8}
            disabled={!acknowledgmentChecked}
          >
            <Text style={styles.primaryButtonText}>Continue</Text>
          </TouchableOpacity>
        </Animated.View>
      </View>
    );
  }

  return null;
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 9999,
    justifyContent: 'flex-start',
    alignItems: 'center',
    pointerEvents: 'box-none',
  },
  overlayBottom: {
    justifyContent: 'flex-end',
  },
  overlayCenter: {
    justifyContent: 'center',
  },
  bannerCenter: {
    marginTop: 0,
  },
  banner: {
    ...Theme.banner,
    marginTop: Theme.spacing.xl,
  },
  bannerTop: {
    marginTop: Theme.spacing.xl + 20,
  },
  licensesStack: {
    position: 'absolute',
    left: Theme.spacing.lg,
    right: Theme.spacing.lg,
    alignItems: 'flex-end',
    zIndex: 10000,
  },
  tapSettingsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-end',
    marginRight: 12,
    marginTop: 12,
    gap: 4,
  },
  arrowToSettingsLabel: {
    fontSize: ms(12),
    fontWeight: '700',
    color: '#00B4DB',
  },
  bannerUnderButton: {
    marginTop: Theme.spacing.sm,
    alignSelf: 'stretch',
    paddingVertical: 12,
  },
  bannerAboveNav: {
    marginBottom: s(100),
    marginTop: 0,
  },
  bannerTitle: {
    fontSize: ms(18),
    fontWeight: '800',
    color: '#00B4DB',
    marginBottom: Theme.spacing.sm,
    textAlign: 'center',
  },
  bannerText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: 22,
    opacity: 0.95,
  },
  bannerSubtext: {
    fontSize: ms(12),
    color: 'rgba(255, 255, 255, 0.7)',
    textAlign: 'center',
    marginTop: Theme.spacing.sm,
  },
  arrowDown: {
    alignSelf: 'center',
    marginTop: Theme.spacing.md,
  },
  tapHint: {
    fontSize: ms(12),
    color: 'rgba(255, 255, 255, 0.8)',
    textAlign: 'center',
    marginTop: Theme.spacing.xs,
  },
  buttonRow: {
    flexDirection: 'column',
    gap: Theme.spacing.sm,
    marginTop: Theme.spacing.lg,
    alignItems: 'stretch',
  },
  primaryButton: {
    backgroundColor: '#00B4DB',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.md,
    alignItems: 'center',
  },
  primaryButtonDisabled: {
    backgroundColor: 'rgba(0, 180, 219, 0.4)',
    opacity: 0.8,
  },
  primaryButtonText: {
    fontSize: ms(15),
    fontWeight: '700',
    color: '#FFFFFF',
  },
  acknowledgmentHeader: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Theme.spacing.sm,
  },
  documentIconWrap: {
    marginBottom: Theme.spacing.xs,
  },
  headerLine: {
    width: '100%',
    height: 1,
    backgroundColor: 'rgba(0, 180, 219, 0.5)',
    marginTop: Theme.spacing.sm,
  },
  documentPlaceholder: {
    width: '100%',
    height: 120,
    backgroundColor: 'rgba(0, 180, 219, 0.15)',
    borderRadius: Theme.borderRadius.md,
    borderWidth: 1,
    borderColor: 'rgba(0, 180, 219, 0.4)',
    borderStyle: 'dashed',
    marginBottom: Theme.spacing.lg,
  },
  documentImage: {
    width: '100%',
    height: 120,
    borderRadius: Theme.borderRadius.md,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: Theme.spacing.lg,
    marginBottom: Theme.spacing.md,
    gap: Theme.spacing.sm,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: 'rgba(255, 255, 255, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: '#00B4DB',
    borderColor: '#00B4DB',
  },
  checkboxLabel: {
    fontSize: ms(14),
    fontWeight: '600',
    color: '#FFFFFF',
    flex: 1,
  },
  dismissButton: {
    paddingVertical: Theme.spacing.sm,
    alignItems: 'center',
  },
  dismissButtonText: {
    fontSize: ms(13),
    color: 'rgba(255, 255, 255, 0.6)',
  },
  addLaterButton: {
    marginTop: Theme.spacing.md,
    paddingVertical: Theme.spacing.sm,
    alignItems: 'center',
  },
  addLaterButtonText: {
    fontSize: ms(12),
    color: '#00B4DB',
    fontWeight: '500',
  },
});
