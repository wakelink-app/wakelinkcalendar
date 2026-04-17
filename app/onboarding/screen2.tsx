import React, { useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  useWindowDimensions,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSequence,
  Easing,
} from 'react-native-reanimated';
import { Theme } from '../../constants/Theme';
import { PrimaryButton } from '../../components/PrimaryButton';
import { WaveAnimation } from '../../components/WaveAnimation';
import { SimpleIcon } from '../../components/SimpleIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Base dimensions for iPhone 15 Pro
const BASE_WIDTH = 393;
const BASE_HEIGHT = 852;

export default function OnboardingScreen2() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  
  // Animation values for smooth transition
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);
  const translateY = useSharedValue(0);
  const blackOverlayOpacity = useSharedValue(0);
  
  // Animated style for smooth fade out transition
  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { scale: scale.value },
        { translateY: translateY.value },
      ],
      opacity: opacity.value,
    };
  });
  
  // Black overlay style for split-second black screen effect
  const blackOverlayStyle = useAnimatedStyle(() => {
    return {
      opacity: blackOverlayOpacity.value,
    };
  });
  
  // Check if coming from screen 1 and animate in with water effect
  useEffect(() => {
    const checkAndAnimate = async () => {
      const fromScreen1 = await AsyncStorage.getItem('fromOnboardingScreen1');
      if (fromScreen1 === 'true') {
        // Clear the flag
        AsyncStorage.removeItem('fromOnboardingScreen1');
        
        // Set initial values for water-like fade in
        scale.value = 0.95;
        opacity.value = 0;
        translateY.value = 30; // Start from below
        
        // Small delay to ensure initial values are set, then animate
        requestAnimationFrame(() => {
          // Water-like fade in with wave motion
          const config = {
            duration: 500,
            easing: Easing.bezier(0.4, 0.0, 0.2, 1), // Smooth water-like easing
          };
          
          opacity.value = withTiming(1, config);
          scale.value = withTiming(1, config);
          
          // Wave motion: come up with a slight overshoot then settle
          translateY.value = withSequence(
            withTiming(-5, { duration: 300, easing: Easing.out(Easing.ease) }), // Wave up slightly
            withTiming(0, { duration: 200, easing: Easing.in(Easing.ease) }) // Settle
          );
        });
      }
    };
    
    checkAndAnimate();
  }, []);
  
  // Dynamic styles that update with dimensions
  const styles = useMemo(() => {
    // Dynamic scaling functions based on current dimensions
    const scaleWidth = width / BASE_WIDTH;
    const scaleHeight = height / BASE_HEIGHT;
    
    // Use width-based scaling for spacing (maintains proportions)
    const s = (n: number) => n * scaleWidth;
    
    // Font sizes with moderate scaling and min/max clamping for readability
    const ms = (n: number) => {
      const scaled = n * Math.min(scaleWidth, 1.1); // Don't scale up too much
      return Math.max(12, Math.min(72, scaled)); // Clamp between 12 and 72
    };
    
    return StyleSheet.create({
    container: {
      flex: 1,
    },
    safeArea: {
      flex: 1,
    },
    content: {
      flex: 1,
      justifyContent: 'space-between',
      paddingHorizontal: s(32),
    },
    textContainer: {
      flex: 1,
      justifyContent: 'center',
      paddingTop: s(28),
      // Add extra padding on smaller screens like iPhone SE
      ...(height < 700 && {
        paddingTop: s(60),
      }),
      // Ensure content doesn't overflow
      minHeight: 0,
    },
    titleContainer: {
      width: '100%',
      paddingHorizontal: s(8),
    },
    title: {
      fontSize: ms(44),
      fontWeight: '900',
      color: Theme.colors.textPrimary,
      textAlign: 'center',
      marginBottom: s(40),
      letterSpacing: -0.8,
      lineHeight: ms(44) * 1.1,
      // Auto-adjust font size to fit while maintaining proportions
      adjustsFontSizeToFit: true,
      numberOfLines: 1,
      minFontSize: ms(24),
      maxFontSize: ms(44),
    },
    featuresList: {
      paddingHorizontal: s(18),
    },
    featureItem: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      marginBottom: s(28),
    },
    featureText: {
      flex: 1,
      paddingTop: s(5),
      marginLeft: s(22),
    },
    featureTitle: {
      fontSize: ms(20),
      fontWeight: '800',
      color: Theme.colors.textPrimary,
      marginBottom: s(5),
      lineHeight: ms(20) * 1.3,
      letterSpacing: 0.3,
    },
    featureSubtext: {
      fontSize: ms(16),
      fontWeight: '500',
      color: Theme.colors.textSecondary,
      lineHeight: ms(16) * 1.47,
      opacity: 0.9,
    },
    buttonContainer: {
      width: '100%',
      paddingTop: s(28),
    },
  });
  }, [width, height]);
  
  // Scaling functions for use in JSX (recreated based on current dimensions)
  const scaleWidth = width / BASE_WIDTH;
  const s = (n: number) => n * scaleWidth;
  const ms = (n: number) => {
    const scaled = n * Math.min(scaleWidth, 1.1);
    return Math.max(12, Math.min(72, scaled));
  };
  
  const handleStartSearching = () => {
    // Mark that we're navigating from onboarding
    AsyncStorage.setItem('fromOnboarding', 'true');
    
    // Smooth fade out with subtle scale
    const config = {
      duration: 350,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1), // Smooth ease-in-out curve
    };
    
    scale.value = withTiming(0.96, config);
    opacity.value = withTiming(0, config);
    
    // Black overlay fades in quickly (split-second black screen effect)
    blackOverlayOpacity.value = withTiming(1, {
      duration: 200,
      easing: Easing.out(Easing.ease),
    });
    
    // Navigate after animation starts
    setTimeout(() => {
      router.replace('/(tabs)');
    }, 200);
  };

  return (
    <LinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={styles.container}
    >
      <SafeAreaView style={[styles.safeArea, { paddingTop: insets.top }]}>
        <Animated.View style={[{ flex: 1 }, animatedStyle]}>
          <WaveAnimation />
          <View style={styles.content}>
          <View style={styles.textContainer}>
            <View style={styles.titleContainer}>
              <Text style={styles.title}>
                TAP. MATCH. RIDE.
              </Text>
            </View>
            
            <View style={styles.featuresList}>
              <View style={styles.featureItem}>
                <SimpleIcon type="location" delay={200} size={s(42)} />
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>FIND OWNERS INSTANTLY</Text>
                  <Text style={styles.featureSubtext}>Jet skis ready near you right now</Text>
                </View>
              </View>

              <View style={styles.featureItem}>
                <SimpleIcon type="lightning" delay={400} size={s(42)} />
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>LIGHTNING FAST BOOKING</Text>
                  <Text style={styles.featureSubtext}>Book in seconds, ride in minutes</Text>
                </View>
              </View>

              <View style={styles.featureItem}>
                <SimpleIcon type="rocket" delay={600} size={s(42)} />
                <View style={styles.featureText}>
                  <Text style={styles.featureTitle}>ZERO HASSLE APPROVAL</Text>
                  <Text style={styles.featureSubtext}>Instant confirmations, no waiting</Text>
                </View>
              </View>
            </View>
          </View>

          <View style={[styles.buttonContainer, { paddingBottom: Math.max(insets.bottom, s(28)) }]}>
            <PrimaryButton
              title="Start Searching"
              onPress={handleStartSearching}
            />
          </View>
        </View>
        </Animated.View>
        {/* Black overlay for split-second black screen effect */}
        <Animated.View
          style={[
            {
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: '#000000',
            },
            blackOverlayStyle,
          ]}
          pointerEvents="none"
        />
      </SafeAreaView>
    </LinearGradient>
  );
}
