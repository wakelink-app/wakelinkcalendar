import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedScrollHandler,
  withTiming,
  withSpring,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { router, useNavigation } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import { useHapticPress } from '../hooks/useHapticPress';
import { s, ms } from '../utils/scale';

export default function BecomeOwnerInfoScreen() {
  const navigation = useNavigation();
  const [isAtBottom, setIsAtBottom] = useState(false);
  const scrollViewRef = useRef<Animated.ScrollView>(null);
  const screenOpacity = useSharedValue(0);
  const spin = useSharedValue(0);

  // Scroll-triggered reveal for each section (intro visible on load)
  const introOpacity = useSharedValue(1);
  const introTranslateY = useSharedValue(0);
  const featuresOpacity = useSharedValue(0);
  const featuresTranslateY = useSharedValue(24);
  const benefitsOpacity = useSharedValue(0);
  const benefitsTranslateY = useSharedValue(24);
  const ctaOpacity = useSharedValue(0);
  const ctaTranslateY = useSharedValue(24);

  const loopSpin = React.useCallback((nextTarget: number) => {
    spin.value = withTiming(
      nextTarget,
      { duration: 3000, easing: Easing.linear },
      (finished) => {
        if (finished) runOnJS(loopSpin)(nextTarget + 360);
      }
    );
  }, []);

  useEffect(() => {
    loopSpin(360);
  }, [loopSpin]);

  useEffect(() => {
    screenOpacity.value = withTiming(1, {
      duration: 400,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1),
    });
  }, []);

  const screenFadeStyle = useAnimatedStyle(() => ({
    opacity: screenOpacity.value,
  }));

  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotateY: `${spin.value}deg` }],
  }));

  const introStyle = useAnimatedStyle(() => ({
    opacity: introOpacity.value,
    transform: [{ translateY: introTranslateY.value }],
  }));
  const featuresStyle = useAnimatedStyle(() => ({
    opacity: featuresOpacity.value,
    transform: [{ translateY: featuresTranslateY.value }],
  }));
  const benefitsStyle = useAnimatedStyle(() => ({
    opacity: benefitsOpacity.value,
    transform: [{ translateY: benefitsTranslateY.value }],
  }));
  const ctaStyle = useAnimatedStyle(() => ({
    opacity: ctaOpacity.value,
    transform: [{ translateY: ctaTranslateY.value }],
  }));

  const handleBack = useHapticPress(() => router.back());

  const handleTakeMeThere = useHapticPress(() => {
    if (isAtBottom) {
      (navigation as any).reset({
        index: 2,
        routes: [
          { name: '(tabs)' as never, params: { screen: 'profile' } },
          { name: 'settings' as never },
          { name: 'owner-hub' as never, params: { from: 'become-owner' } },
        ],
      });
    }
  });

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => {
      const y = e.contentOffset.y;
      const h = e.layoutMeasurement.height;
      const ch = e.contentSize.height;

      runOnJS(setIsAtBottom)(ch <= h || y + h >= ch - 80);

      // Intro card ~220px
      if (y > 180) {
        introOpacity.value = withTiming(1, { duration: 400 });
        introTranslateY.value = withSpring(0, { damping: 18 });
      }
      // Features card - appear with slight scroll
      if (y > 50) {
        featuresOpacity.value = withTiming(1, { duration: 400 });
        featuresTranslateY.value = withSpring(0, { damping: 18 });
      }
      // Benefits card ~950px
      if (y > 820) {
        benefitsOpacity.value = withTiming(1, { duration: 400 });
        benefitsTranslateY.value = withSpring(0, { damping: 18 });
      }
      // CTA card ~1200px
      if (y > 1050) {
        ctaOpacity.value = withTiming(1, { duration: 400 });
        ctaTranslateY.value = withSpring(0, { damping: 18 });
      }
    },
  });

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />
        <Animated.View style={[styles.contentWrapper, screenFadeStyle]}>
          {/* Header - matches settings/profile */}
          <View style={styles.header}>
            <TouchableOpacity style={styles.backButton} onPress={handleBack} activeOpacity={0.8}>
              <Ionicons name="arrow-back" size={s(24)} color={Theme.colors.textPrimary} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Become an Owner</Text>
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
            {/* Hero - clean, matches OwnerCard */}
            <View style={styles.hero}>
              <Animated.View style={[styles.heroIconWrap, spinStyle]}>
                <Text style={styles.heroIcon}>$</Text>
              </Animated.View>
              <Text style={styles.heroTitle}>Own a jet ski?</Text>
              <Text style={styles.heroSubtitle}>
                Turn it into income when you're not riding.
              </Text>
            </View>

            {/* Intro card */}
            <Animated.View style={[styles.card, introStyle]}>
              <Text style={styles.cardText}>
                Wakelink lets you list your jet ski and connect with renters — while keeping you fully in control every step of the way.
              </Text>
            </Animated.View>

            {/* Feature rows - settings-style */}
            <Animated.View style={[styles.card, featuresStyle]}>
              <View style={styles.featureRow}>
                <View style={styles.featureIcon}>
                  <Ionicons name="cash" size={s(26)} color="#00D4FF" />
                </View>
                <View style={styles.featureContent}>
                  <Text style={styles.featureTitle}>Earn on Your Terms</Text>
                  <Text style={styles.featureBody}>
                    You decide when it's available, how much you charge, and which bookings you accept. Nothing happens without your approval.
                  </Text>
                </View>
              </View>
              <View style={styles.divider} />
              <View style={styles.featureRow}>
                <View style={styles.featureIcon}>
                  <Ionicons name="chatbubbles-outline" size={s(26)} color="#00D4FF" />
                </View>
                <View style={styles.featureContent}>
                  <Text style={styles.featureTitle}>Simple Back and Forth</Text>
                  <Text style={styles.featureBody}>
                    Streamlined booking flow — no phone calls. Everything happens right in the app.
                  </Text>
                </View>
              </View>
              <View style={styles.divider} />
              <View style={styles.featureRow}>
                <View style={styles.featureIcon}>
                  <Ionicons name="card-outline" size={s(26)} color="#00D4FF" />
                </View>
                <View style={styles.featureContent}>
                  <Text style={styles.featureTitle}>Get Paid Seamlessly</Text>
                  <Text style={styles.featureBody}>
                    Payments in-app. Track bookings and earnings from your owner dashboard.
                  </Text>
                </View>
              </View>
              <View style={styles.divider} />
              <View style={styles.featureRow}>
                <View style={styles.featureIcon}>
                  <Ionicons name="boat-outline" size={s(26)} color="#00D4FF" />
                </View>
                <View style={styles.featureContent}>
                  <Text style={styles.featureTitle}>Built for Real Owners</Text>
                  <Text style={styles.featureBody}>
                    Whether you ride every weekend or it mostly sits unused — list once, toggle availability anytime, pause whenever you want.
                  </Text>
                </View>
              </View>
            </Animated.View>

            {/* Benefits */}
            <Animated.View style={[styles.card, benefitsStyle]}>
              <Text style={styles.benefitsTitle}>Why Wakelink?</Text>
              <View style={styles.bulletRow}>
                <Ionicons name="checkmark-circle" size={s(20)} color="#00D4FF" style={styles.bulletIcon} />
                <Text style={styles.bulletText}>Earn from an asset you already own</Text>
              </View>
              <View style={styles.bulletRow}>
                <Ionicons name="checkmark-circle" size={s(20)} color="#00D4FF" style={styles.bulletIcon} />
                <Text style={styles.bulletText}>Full control over pricing and availability</Text>
              </View>
              <View style={styles.bulletRow}>
                <Ionicons name="checkmark-circle" size={s(20)} color="#00D4FF" style={styles.bulletIcon} />
                <Text style={styles.bulletText}>Clean, simple owner experience</Text>
              </View>
              <View style={styles.bulletRow}>
                <Ionicons name="checkmark-circle" size={s(20)} color="#00D4FF" style={styles.bulletIcon} />
                <Text style={styles.bulletText}>Designed for jet ski owners</Text>
              </View>
              <View style={styles.bulletRow}>
                <Ionicons name="checkmark-circle" size={s(20)} color="#00D4FF" style={styles.bulletIcon} />
                <Text style={styles.bulletText}>Separate from renter experience — no clutter</Text>
              </View>
            </Animated.View>

            {/* Subscribe now box */}
            <Animated.View style={[styles.subscribeCard, ctaStyle]}>
              <Text style={styles.subscribeTitle}>Subscribe Now</Text>
              <Text style={styles.subscribeSubtext}>
                Join the owner community and start earning from your jet ski. Set up in minutes.
              </Text>
            </Animated.View>

            <View style={styles.bottomSpacer} />
          </Animated.ScrollView>

          {/* Bottom button */}
          <View style={styles.buttonContainer}>
            {!isAtBottom && (
              <View style={styles.scrollHintWrap}>
                <Ionicons name="chevron-down" size={s(20)} color="#00D4FF" />
                <Text style={styles.scrollHint}>Scroll down to see more</Text>
              </View>
            )}
            <TouchableOpacity
              onPress={handleTakeMeThere}
              disabled={!isAtBottom}
              activeOpacity={isAtBottom ? 0.8 : 1}
              style={[styles.buttonWrapper, !isAtBottom && styles.buttonDisabled]}
            >
              <LinearGradient
                colors={isAtBottom ? ['#00D4FF', '#00B4DB', '#0083B0'] as [string, string, string] : ['rgba(0,212,255,0.2)', 'rgba(0,180,219,0.2)'] as [string, string]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.buttonGradient}
              >
                <Text style={[styles.buttonText, !isAtBottom && styles.buttonTextDisabled]}>
                  {isAtBottom ? "Let's Get Started" : 'Keep scrolling'}
                </Text>
              </LinearGradient>
            </TouchableOpacity>
          </View>
        </Animated.View>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  safeArea: { flex: 1 },
  contentWrapper: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: s(32),
    paddingTop: s(16),
    paddingBottom: s(12),
  },
  backButton: {
    width: s(40),
    height: s(40),
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitle: {
    fontSize: ms(20),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.3,
  },
  headerSpacer: { width: s(40) },
  scrollView: { flex: 1 },
  scrollContent: { paddingHorizontal: s(32), paddingTop: s(8) },
  hero: {
    alignItems: 'center',
    marginBottom: s(24),
  },
  heroIconWrap: {
    width: s(64),
    height: s(64),
    borderRadius: s(32),
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(16),
    ...Theme.shadows.glass,
  },
  heroIcon: {
    fontSize: ms(36),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  heroTitle: {
    fontSize: ms(28),
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    textAlign: 'center',
    marginBottom: s(8),
  },
  heroSubtitle: {
    fontSize: ms(16),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
  },
  card: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: s(28),
    marginBottom: s(20),
    ...Theme.shadows.glass,
  },
  cardText: {
    fontSize: ms(17),
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    lineHeight: 26,
    opacity: 0.95,
  },
  featureRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  featureIcon: {
    width: s(48),
    height: s(48),
    borderRadius: s(24),
    backgroundColor: 'rgba(0, 212, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: s(16),
  },
  featureContent: { flex: 1 },
  featureTitle: {
    fontSize: ms(18),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(6),
  },
  featureBody: {
    fontSize: ms(16),
    fontWeight: '400',
    color: Theme.colors.textSecondary,
    lineHeight: 24,
    opacity: 0.9,
  },
  divider: {
    height: 1,
    backgroundColor: Theme.colors.glassBorder,
    marginVertical: s(20),
    marginLeft: s(64),
  },
  benefitsTitle: {
    fontSize: ms(18),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    marginBottom: s(14),
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: s(12),
  },
  bulletIcon: { marginRight: s(12) },
  bulletText: {
    flex: 1,
    fontSize: ms(16),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    lineHeight: 22,
  },
  subscribeCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.5)',
    padding: s(28),
    marginBottom: s(20),
    alignItems: 'center',
    ...Theme.shadows.glass,
  },
  subscribeTitle: {
    fontSize: ms(20),
    fontWeight: '800',
    color: '#00D4FF',
    marginBottom: s(8),
  },
  subscribeSubtext: {
    fontSize: ms(16),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
    lineHeight: 24,
  },
  bottomSpacer: { height: s(100) },
  buttonContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: s(32),
    paddingBottom: s(40),
  },
  scrollHintWrap: {
    alignItems: 'center',
    marginBottom: s(28),
  },
  scrollHint: {
    fontSize: ms(14),
    fontWeight: '500',
    color: '#00D4FF',
    textAlign: 'center',
    marginTop: s(6),
  },
  buttonWrapper: {
    borderRadius: Theme.borderRadius.xl,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(0, 212, 255, 0.5)',
    ...Theme.shadows.button,
    shadowColor: '#00D4FF',
  },
  buttonDisabled: { opacity: 0.6 },
  buttonGradient: {
    paddingVertical: s(16),
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.white,
  },
  buttonTextDisabled: {
    color: Theme.colors.textSecondary,
  },
});
