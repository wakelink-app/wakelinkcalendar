import React, { useEffect, useRef } from 'react';
import { TouchableOpacity, StyleSheet, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { usePathname, useSegments } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { Theme } from '../constants/Theme';
import { triggerLightPress } from '../utils/haptics';

interface AdventureButtonProps {
  onPress?: () => void;
  disabled?: boolean;
}

export const AdventureButton: React.FC<AdventureButtonProps> = ({ onPress, disabled = false }) => {
  const handlePress = () => {
    if (!disabled && onPress) {
      triggerLightPress();
      onPress();
    }
  };
  const slamScale = useSharedValue(1);
  const bounceScale = useSharedValue(1);
  const glowOpacity = useSharedValue(0.5);
  const glowRadius = useSharedValue(15);
  const isFocused = useIsFocused();
  const pathname = usePathname();
  const segments = useSegments();
  const prevPathnameRef = useRef(pathname);
  const wasOnRewardsRef = useRef(false);

  // Track navigation to/from rewards screen
  useEffect(() => {
    const isOnRewards = pathname === '/rewards';
    const wasOnRewards = prevPathnameRef.current === '/rewards';
    const isOnHome = pathname === '/(tabs)' || pathname === '/(tabs)/' || pathname === '/' ||
                     (segments[0] === '(tabs)' && (segments.length === 1 || segments[segments.length - 1] === 'index'));
    
    // If we're navigating to/from rewards, set flag to prevent slam
    if (isOnRewards || (wasOnRewards && isOnHome)) {
      wasOnRewardsRef.current = true;
      // Reset flag after a short delay
      setTimeout(() => {
        wasOnRewardsRef.current = false;
      }, 500);
    }
    
    prevPathnameRef.current = pathname;
  }, [pathname, segments]);

  useEffect(() => {
    // Only trigger slam animation if we're focused AND not navigating to/from rewards
    if (isFocused && !wasOnRewardsRef.current) {
      slamScale.value = 1.5;
      slamScale.value = withSpring(1, { damping: 15, stiffness: 200, mass: 0.5 });
    }
  }, [isFocused]);

  useEffect(() => {
    // Slow bounce animation for the entire circle
    bounceScale.value = withRepeat(
      withSequence(
        withTiming(1.05, { duration: 2000 }),
        withTiming(1, { duration: 2000 })
      ),
      -1,
      false
    );
  }, []);

  useEffect(() => {
    // Subtle pulsing glow animation
    glowOpacity.value = withRepeat(
      withSequence(
        withTiming(0.6, { duration: 2000 }),
        withTiming(0.4, { duration: 2000 })
      ),
      -1,
      true
    );
    glowRadius.value = withRepeat(
      withSequence(
        withTiming(18, { duration: 2000 }),
        withTiming(15, { duration: 2000 })
      ),
      -1,
      true
    );
  }, []);

  const buttonStyle = useAnimatedStyle(() => ({
    transform: [{ scale: slamScale.value * bounceScale.value }],
    shadowOpacity: glowOpacity.value,
    shadowRadius: glowRadius.value,
  }));

  return (
    <View style={styles.wrapper}>
      <Animated.View style={[buttonStyle, styles.buttonContainer]}>
        <TouchableOpacity
          onPress={handlePress}
          activeOpacity={0.85}
          style={[styles.button, disabled && styles.buttonDisabled]}
          disabled={disabled}
        >
          <View style={styles.glassOverlay}>
            <Ionicons name="location-sharp" size={52} color="#FFFFFF" />
          </View>
        </TouchableOpacity>
      </Animated.View>
    </View>
  );
};

const BUTTON_SIZE = 200;

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  buttonContainer: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    borderRadius: BUTTON_SIZE / 2,
    alignSelf: 'center',
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: 0 },
    elevation: 15,
  },
  button: {
    width: '100%',
    height: '100%',
    borderRadius: BUTTON_SIZE / 2,
    overflow: 'hidden',
    backgroundColor: Theme.colors.glassWhite,
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
  },
  glassOverlay: {
    width: '100%',
    height: '100%',
    backgroundColor: 'rgba(0, 0, 0, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: BUTTON_SIZE / 2,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
});

