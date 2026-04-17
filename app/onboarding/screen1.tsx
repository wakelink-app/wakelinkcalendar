import React, { useMemo } from 'react';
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
import { WaveAnimation } from '../../components/WaveAnimation';
import { PrimaryButton } from '../../components/PrimaryButton';
import { WaveIcon } from '../../components/WaveIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';

// Base dimensions for iPhone 15 Pro
const BASE_WIDTH = 393;
const BASE_HEIGHT = 852;

export default function OnboardingScreen1() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  
  // Animation values for water-like transition
  const opacity = useSharedValue(1);
  const translateY = useSharedValue(0);
  const scale = useSharedValue(1);
  
  // Animated style for water-like fade out
  const animatedStyle = useAnimatedStyle(() => {
    return {
      opacity: opacity.value,
      transform: [
        { translateY: translateY.value },
        { scale: scale.value },
      ],
    };
  });
  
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
      alignItems: 'center',
      paddingHorizontal: s(32),
      // Adjust padding top for smaller screens
      paddingTop: height < 700 ? s(20) : s(28),
    },
    iconContainer: {
      // Reduce margin on smaller screens
      marginBottom: height < 700 ? s(24) : s(32),
    },
    title: {
      fontSize: ms(48),
      fontWeight: '900',
      color: Theme.colors.textPrimary,
      textAlign: 'center',
      marginBottom: s(24),
      letterSpacing: -1,
      lineHeight: ms(48) * 1.1,
      // Adjust for smaller screens
      ...(height < 700 && {
        fontSize: ms(40),
        lineHeight: ms(40) * 1.1,
        marginBottom: s(20),
      }),
      // Adjust for very small screens
      ...(height < 600 && {
        fontSize: ms(36),
        lineHeight: ms(36) * 1.1,
        marginBottom: s(16),
      }),
    },
    subtext: {
      fontSize: ms(18),
      fontWeight: '600',
      color: Theme.colors.textPrimary,
      textAlign: 'center',
      lineHeight: ms(18) * 1.44,
      paddingHorizontal: s(18),
      opacity: 0.95,
      // Adjust for smaller screens
      ...(height < 700 && {
        fontSize: ms(16),
        lineHeight: ms(16) * 1.44,
        paddingHorizontal: s(12),
      }),
    },
    buttonContainer: {
      width: '100%',
      paddingTop: s(28),
      // Reduce padding on smaller screens
      ...(height < 700 && {
        paddingTop: s(20),
      }),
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
  
  const handleGetStarted = () => {
    // Mark that we're navigating to screen 2
    AsyncStorage.setItem('fromOnboardingScreen1', 'true');
    
    // Water-like fade out with wave motion
    const config = {
      duration: 500,
      easing: Easing.bezier(0.4, 0.0, 0.2, 1), // Smooth water-like easing
    };
    
    // Fade out with subtle upward wave motion
    opacity.value = withTiming(0, config);
    translateY.value = withSequence(
      withTiming(-15, { duration: 250, easing: Easing.out(Easing.ease) }), // Wave up
      withTiming(-30, { duration: 250, easing: Easing.in(Easing.ease) }) // Continue up
    );
    scale.value = withTiming(0.95, config);
    
    // Navigate after animation completes (500ms duration)
    setTimeout(() => {
      router.push('/onboarding/screen2');
    }, 500);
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
            <View style={styles.iconContainer}>
              <WaveIcon size={s(120)} />
            </View>
            <Text style={styles.title}>
              RIDE THE WAVES.{'\n'}INSTANTLY.
            </Text>
            <Text style={styles.subtext}>
              Miami's fastest way to hit the water. Find, book, and ride speedy fast.
            </Text>
          </View>

          <View style={[styles.buttonContainer, { paddingBottom: Math.max(insets.bottom, s(28)) }]}>
            <PrimaryButton
              title="Get Started"
              onPress={handleGetStarted}
            />
          </View>
        </View>
        </Animated.View>
      </SafeAreaView>
    </LinearGradient>
  );
}
