import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  Linking,
} from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing, runOnJS } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { triggerNotification } from '../utils/haptics';

const HOLD_DURATION_MS = 3000;

const ZOOM_OUT_DURATION = 200;

export default function SupportScreen() {
  const router = useRouter();
  const screenOpacity = useSharedValue(1);
  const screenScale = useSharedValue(1);

  // Fade-in and bounce animation for support button box
  const supportButtonOpacity = useSharedValue(0);
  const supportButtonScale = useSharedValue(0.8);

  const goToAdminHub = () => router.push('/admin-hub');
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleAdminReviewPressIn = () => {
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      triggerNotification('success');
      handleOpenAdminHub();
    }, HOLD_DURATION_MS);
  };

  const handleAdminReviewPressOut = () => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
      }
    };
  }, []);

  const handleOpenAdminHub = () => {
    screenOpacity.value = withTiming(0, { duration: ZOOM_OUT_DURATION, easing: Easing.in(Easing.cubic) });
    screenScale.value = withTiming(0.4, { duration: ZOOM_OUT_DURATION, easing: Easing.in(Easing.cubic) }, () => {
      'worklet';
      runOnJS(goToAdminHub)();
    });
  };

  // When returning from Admin Review, zoom in (scale 0.4 → 1, opacity 0 → 1). First time on Support, values are 1 so no visible change.
  const ZOOM_IN_DURATION = 220;
  useFocusEffect(
    React.useCallback(() => {
      screenOpacity.value = withTiming(1, { duration: ZOOM_IN_DURATION, easing: Easing.out(Easing.cubic) });
      screenScale.value = withTiming(1, { duration: ZOOM_IN_DURATION, easing: Easing.out(Easing.cubic) });
    }, [])
  );

  useEffect(() => {
    // Fade in and bounce on mount
    supportButtonOpacity.value = withTiming(1, {
      duration: 400,
      easing: Easing.out(Easing.ease),
    });
    
    // Bounce scale: 0.8 -> 1.1 -> 1.0
    supportButtonScale.value = withTiming(1.1, {
      duration: 300,
      easing: Easing.out(Easing.ease),
    }, () => {
      supportButtonScale.value = withTiming(1.0, {
        duration: 200,
        easing: Easing.out(Easing.ease),
      });
    });
  }, []);

  const supportButtonStyle = useAnimatedStyle(() => ({
    opacity: supportButtonOpacity.value,
    transform: [{ scale: supportButtonScale.value }],
  }));

  const screenTeleportStyle = useAnimatedStyle(() => ({
    opacity: screenOpacity.value,
    transform: [{ scale: screenScale.value }],
  }));

  const handleEmailSupport = async () => {
    const subject = encodeURIComponent('Support Request');
    const to = encodeURIComponent('support@wakelinkapp.com');
    const gmailUrl = `googlegmail://co?to=${to}&subject=${subject}`;
    const fallbackMailto = `mailto:support@wakelinkapp.com?subject=${subject}`;

    try {
      const canOpenGmail = await Linking.canOpenURL(gmailUrl);
      if (canOpenGmail) {
        await Linking.openURL(gmailUrl);
        return;
      }
    } catch {
      // Fall back to default mail app if Gmail deep link fails.
    }

    await Linking.openURL(fallbackMailto);
  };

  const handleBack = () => {
    router.back();
  };

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <Animated.View style={[styles.screenWrap, screenTeleportStyle]}>
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />
        
        {/* Header */}
        <View style={styles.header}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={handleBack}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={24} color={Theme.colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Support</Text>
          <View style={styles.headerSpacer} />
        </View>
        
        <View style={[styles.scrollView, styles.scrollContent]}>
          <View style={styles.contentSection}>
            <Text style={styles.sectionTitle}>Get Help</Text>
            <Text style={styles.sectionDescription}>
              Got a problem? Email us and we'll get back to you as soon as possible.
            </Text>

            <Animated.View style={supportButtonStyle}>
              <TouchableOpacity
                style={styles.supportButton}
                onPress={handleEmailSupport}
                activeOpacity={0.8}
              >
                <View style={styles.supportButtonContent}>
                  <Ionicons name="mail-outline" size={24} color={Theme.colors.textPrimary} />
                  <View style={styles.supportButtonTextContainer}>
                    <Text style={styles.supportButtonTitle}>Email Support</Text>
                    <Text style={styles.supportButtonSubtitle}>support@wakelinkapp.com</Text>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={20} color="rgba(255, 255, 255, 0.5)" />
              </TouchableOpacity>
            </Animated.View>

            {/* Secret: hold 3 seconds to open admin issue review; hitSlop enlarges tap area */}
            <TouchableOpacity
              style={styles.secretButton}
              onPressIn={handleAdminReviewPressIn}
              onPressOut={handleAdminReviewPressOut}
              activeOpacity={1}
              accessibilityLabel={undefined}
              hitSlop={{ top: 40, bottom: 40, left: 40, right: 40 }}
            />
          </View>
        </View>
      </SafeAreaView>
      </Animated.View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  screenWrap: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  backButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
    textAlign: 'center',
    flex: 1,
  },
  headerSpacer: {
    width: 36,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: Theme.spacing.xl,
    paddingBottom: 120,
  },
  contentSection: {
    paddingHorizontal: Theme.spacing.lg,
    gap: Theme.spacing.lg,
  },
  sectionTitle: {
    fontSize: 24,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs,
  },
  sectionDescription: {
    fontSize: 16,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: 24,
  },
  supportButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.lg,
    marginTop: Theme.spacing.md,
    ...Theme.shadows.glass,
  },
  supportButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: Theme.spacing.md,
  },
  supportButtonTextContainer: {
    flex: 1,
    gap: 2,
  },
  supportButtonTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  supportButtonSubtitle: {
    fontSize: 14,
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    marginTop: 2,
  },
  // Small, subtle button for admin issue review (deliberately low-profile)
  secretButton: {
    alignSelf: 'center',
    width: 20,
    height: 20,
    marginTop: 280,
    marginBottom: 24,
    borderRadius: 10,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    opacity: 0.12,
  },
});

