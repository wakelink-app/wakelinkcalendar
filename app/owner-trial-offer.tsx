import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  withRepeat,
  withSequence,
  withTiming,
  withSpring,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { useHapticPress } from '../hooks/useHapticPress';
import { supabase } from '../utils/supabase';
import { updateUserProfile, getUserProfile } from '../services/profileService';
import { updateCachedOwnerSubscriptionActive } from '../utils/profileCache';

export default function OwnerTrialOfferScreen() {
  const [isAtBottom, setIsAtBottom] = useState(false);
  const scrollViewRef = useRef<Animated.ScrollView>(null);
  const bounceY = useSharedValue(0);
  const rotation = useSharedValue(0);
  const scrollY = useSharedValue(0);

  // Animation triggers for each section
  const descCardOpacity = useSharedValue(0);
  const descCardTranslateY = useSharedValue(30);
  const section1Opacity = useSharedValue(0);
  const section1TranslateY = useSharedValue(30);
  const section2Opacity = useSharedValue(0);
  const section2TranslateY = useSharedValue(30);
  const benefitsOpacity = useSharedValue(0);
  const benefitsTranslateY = useSharedValue(30);
  const finalOpacity = useSharedValue(0);
  const finalTranslateY = useSharedValue(30);

  useEffect(() => {
    // Bounce animation
    bounceY.value = withRepeat(
      withSequence(
        withSpring(-8, { damping: 8, stiffness: 100 }),
        withSpring(0, { damping: 8, stiffness: 100 })
      ),
      -1,
      false
    );

    // Spin animation - smooth continuous rotation
    rotation.value = withRepeat(
      withTiming(360, { 
        duration: 3000,
        easing: Easing.linear 
      }),
      -1,
      false
    );
  }, []);

  // Scroll handler
  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
      const scrollPos = event.contentOffset.y;
      const contentHeight = event.contentSize.height;
      const viewportHeight = event.layoutMeasurement.height;
      
      // Check if user is near bottom (within 100px threshold)
      if (contentHeight > 0 && viewportHeight > 0) {
        const isNearBottom = scrollPos + viewportHeight >= contentHeight - 100;
        runOnJS(setIsAtBottom)(isNearBottom);
      }

      // Description card (starts at ~200px)
      if (scrollPos > 150) {
        descCardOpacity.value = withTiming(1, { duration: 500 });
        descCardTranslateY.value = withSpring(0, { damping: 15 });
      }

      // Section 1 - Try Risk-Free (starts at ~350px)
      if (scrollPos > 300) {
        section1Opacity.value = withTiming(1, { duration: 500 });
        section1TranslateY.value = withSpring(0, { damping: 15 });
      }

      // Section 2 - Full Access (starts at ~550px)
      if (scrollPos > 500) {
        section2Opacity.value = withTiming(1, { duration: 500 });
        section2TranslateY.value = withSpring(0, { damping: 15 });
      }

      // Benefits card (starts at ~750px)
      if (scrollPos > 700) {
        benefitsOpacity.value = withTiming(1, { duration: 500 });
        benefitsTranslateY.value = withSpring(0, { damping: 15 });
      }

      // Final section (starts at ~950px)
      if (scrollPos > 900) {
        finalOpacity.value = withTiming(1, { duration: 500 });
        finalTranslateY.value = withSpring(0, { damping: 15 });
      }
    },
  });

  const animatedIconStyle = useAnimatedStyle(() => {
    'worklet';
    const normalizedRotation = rotation.value - Math.floor(rotation.value / 360) * 360;
    return {
      transform: [
        { translateY: bounceY.value },
        { rotateY: `${normalizedRotation}deg` },
      ],
    };
  });

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/owner-hub');
    }
  };

  const handleStartTrial = useHapticPress(async () => {
    if (!isAtBottom) {
      return;
    }

    try {
      // Update cache immediately for instant access (optimistic update)
      updateCachedOwnerSubscriptionActive(true);
      
      // Navigate immediately for smooth transition
      router.push('/owner-hub');

      // Do async work in background after navigation
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          return;
        }

        // Check if user already has trial or subscription
        const profile = await getUserProfile(user.id);
        const trialStartDate = profile?.owner_trial_started_at;

        // If trial hasn't started, start it now
        if (!trialStartDate) {
          const now = new Date().toISOString();
          await updateUserProfile({
            owner_trial_started_at: now,
            owner_subscription_active: true, // Activate access during trial
          });
        }
      } catch (error) {
        console.error('Error updating trial status:', error);
        // Cache already updated, navigation already happened
      }
    } catch (error) {
      console.error('Error starting trial:', error);
      // Fallback navigation if push fails
      router.replace('/owner-hub');
    }
  });

  // Animated styles for each section
  const descCardAnimatedStyle = useAnimatedStyle(() => ({
    opacity: descCardOpacity.value,
    transform: [{ translateY: descCardTranslateY.value }],
  }));

  const section1AnimatedStyle = useAnimatedStyle(() => ({
    opacity: section1Opacity.value,
    transform: [{ translateY: section1TranslateY.value }],
  }));

  const section2AnimatedStyle = useAnimatedStyle(() => ({
    opacity: section2Opacity.value,
    transform: [{ translateY: section2TranslateY.value }],
  }));

  const benefitsAnimatedStyle = useAnimatedStyle(() => ({
    opacity: benefitsOpacity.value,
    transform: [{ translateY: benefitsTranslateY.value }],
  }));

  const finalAnimatedStyle = useAnimatedStyle(() => ({
    opacity: finalOpacity.value,
    transform: [{ translateY: finalTranslateY.value }],
  }));

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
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
          <Text style={styles.headerTitle}>20 Day Trial</Text>
          <View style={styles.headerSpacer} />
        </View>
        
        <Animated.ScrollView
          ref={scrollViewRef}
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          onScroll={scrollHandler}
          scrollEventThrottle={16}
        >
          <View style={styles.content}>
            {/* Hero Section */}
            <View style={styles.heroContainer}>
              <Animated.View style={[styles.iconCircle, animatedIconStyle]}>
                <Ionicons name="gift-outline" size={48} color={Theme.colors.lightGold} />
              </Animated.View>
              <Text style={styles.openingTitle}>20 Day Free Trial</Text>
              <Text style={styles.openingSubtitle}>
                Try Owner's Hub free for 20 days
              </Text>
            </View>

            {/* Description Card */}
            <Animated.View style={[styles.descriptionCard, descCardAnimatedStyle]}>
              <Text style={styles.description}>
                Start your 20-day free trial today. No credit card required to start. After 20 days, your subscription continues at $20/month. You can cancel anytime during the trial.
              </Text>
            </Animated.View>

            {/* Try Risk-Free */}
            <Animated.View style={[styles.sectionCard, section1AnimatedStyle]}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionIconContainer}>
                  <Ionicons name="shield-checkmark-outline" size={24} color={Theme.colors.lightGold} />
                </View>
                <Text style={styles.sectionTitle}>Try Risk-Free</Text>
              </View>
              <Text style={styles.sectionBody}>
                Experience all Owner's Hub features for 20 days completely free. No charges until after your trial period ends.
              </Text>
            </Animated.View>

            {/* Full Access During Trial */}
            <Animated.View style={[styles.sectionCard, section2AnimatedStyle]}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionIconContainer}>
                  <Ionicons name="lock-open-outline" size={24} color={Theme.colors.lightGold} />
                </View>
                <Text style={styles.sectionTitle}>Full Access During Trial</Text>
              </View>
              <Text style={styles.sectionBody}>
                Get complete access to all Owner's Hub features during your trial—manage listings, track bookings, view earnings, and more.
              </Text>
            </Animated.View>

            {/* Benefits */}
            <Animated.View style={[styles.benefitsCard, benefitsAnimatedStyle]}>
              <Text style={styles.benefitsTitle}>What's Included</Text>
              <View style={styles.bulletList}>
                <View style={styles.bulletRow}>
                  <Ionicons name="checkmark-circle" size={20} color={Theme.colors.lightGold} style={styles.bulletIcon} />
                  <Text style={styles.bulletPoint}>20 days completely free</Text>
                </View>
                <View style={styles.bulletRow}>
                  <Ionicons name="checkmark-circle" size={20} color={Theme.colors.lightGold} style={styles.bulletIcon} />
                  <Text style={styles.bulletPoint}>Full access to all Owner's Hub features</Text>
                </View>
                <View style={styles.bulletRow}>
                  <Ionicons name="checkmark-circle" size={20} color={Theme.colors.lightGold} style={styles.bulletIcon} />
                  <Text style={styles.bulletPoint}>No charges until after trial ends</Text>
                </View>
                <View style={styles.bulletRow}>
                  <Ionicons name="checkmark-circle" size={20} color={Theme.colors.lightGold} style={styles.bulletIcon} />
                  <Text style={styles.bulletPoint}>Cancel anytime during trial</Text>
                </View>
                <View style={styles.bulletRow}>
                  <Ionicons name="checkmark-circle" size={20} color={Theme.colors.lightGold} style={styles.bulletIcon} />
                  <Text style={styles.bulletPoint}>Then just $20/month after trial</Text>
                </View>
              </View>
            </Animated.View>

            {/* Ready to Start */}
            <Animated.View style={[styles.finalCard, finalAnimatedStyle]}>
              <Text style={styles.finalSection}>
                Ready to Start Your Trial?
              </Text>
              <Text style={styles.finalSubtext}>
                Begin your 20-day free trial and start earning from your jet ski today.
              </Text>
            </Animated.View>
          </View>
        </Animated.ScrollView>

        {/* Bottom Button */}
        <View style={styles.buttonContainer}>
          <TouchableOpacity
            onPress={handleStartTrial}
            disabled={!isAtBottom}
            activeOpacity={isAtBottom ? 0.8 : 1}
            style={[styles.buttonWrapper, !isAtBottom && styles.buttonDisabled]}
          >
            <LinearGradient
              colors={isAtBottom ? Theme.gradients.miamiNeon as [string, string] : ['rgba(255, 255, 255, 0.3)', 'rgba(255, 255, 255, 0.3)'] as [string, string]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={styles.buttonGradient}
            >
              <Text style={[styles.buttonText, !isAtBottom && styles.buttonTextDisabled]}>
                {isAtBottom ? 'Start 20 Day Free Trial' : 'Keep scrolling to learn more'}
              </Text>
            </LinearGradient>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: {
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
    paddingBottom: 120,
  },
  content: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.xl,
  },
  heroContainer: {
    alignItems: 'center',
    marginBottom: Theme.spacing.xl,
  },
  iconCircle: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 2,
    borderColor: Theme.colors.lightGold,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Theme.spacing.lg,
    ...Theme.shadows.glass,
  },
  openingTitle: {
    fontSize: 36,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: Theme.spacing.sm,
    letterSpacing: -0.5,
  },
  openingSubtitle: {
    fontSize: 22,
    fontWeight: '600',
    color: Theme.colors.lightGold,
    textAlign: 'center',
    opacity: 1,
  },
  descriptionCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    padding: Theme.spacing.lg,
    marginBottom: Theme.spacing.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  description: {
    fontSize: 17,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    textAlign: 'left',
    lineHeight: 26,
    opacity: 0.95,
  },
  sectionCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    padding: Theme.spacing.lg,
    marginBottom: Theme.spacing.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: Theme.spacing.md,
  },
  sectionIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(212, 175, 55, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: Theme.spacing.sm,
  },
  sectionTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
    flex: 1,
  },
  sectionBody: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: 24,
    opacity: 0.95,
  },
  benefitsCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    padding: Theme.spacing.lg,
    marginBottom: Theme.spacing.md,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    ...Theme.shadows.glass,
  },
  benefitsTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.md,
    letterSpacing: -0.3,
  },
  bulletList: {
    marginTop: Theme.spacing.xs,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: Theme.spacing.sm,
  },
  bulletIcon: {
    marginRight: Theme.spacing.sm,
    marginTop: 2,
  },
  bulletPoint: {
    fontSize: 16,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: 24,
    flex: 1,
    opacity: 0.95,
  },
  finalCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    padding: Theme.spacing.xl,
    marginBottom: Theme.spacing.lg,
    borderWidth: 1,
    borderColor: Theme.colors.lightGold,
    borderStyle: 'dashed',
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  finalSection: {
    fontSize: 26,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: Theme.spacing.sm,
    letterSpacing: -0.3,
  },
  finalSubtext: {
    fontSize: 17,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 24,
    opacity: 0.9,
  },
  buttonContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: Theme.spacing.lg,
    paddingBottom: Theme.spacing.xl + 8,
    backgroundColor: 'transparent',
  },
  buttonWrapper: {
    width: '100%',
    borderRadius: Theme.borderRadius.xl,
    overflow: 'hidden',
    ...Theme.shadows.button,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonGradient: {
    paddingVertical: Theme.spacing.md,
    paddingHorizontal: Theme.spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.white,
    letterSpacing: 0.5,
  },
  buttonTextDisabled: {
    color: Theme.colors.textSecondary,
  },
});

