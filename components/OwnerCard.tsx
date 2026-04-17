import React, { useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withSequence,
} from 'react-native-reanimated';
import { Theme } from '../constants/Theme';
import { triggerLightPress } from '../utils/haptics';

interface OwnerCardProps {
  onPress?: () => void;
}

export const OwnerCard: React.FC<OwnerCardProps> = ({ onPress }) => {
  const glowOpacity = useSharedValue(0.5);

  useEffect(() => {
    glowOpacity.value = withRepeat(
      withSequence(
        withTiming(0.8, { duration: 2000 }),
        withTiming(0.4, { duration: 2000 })
      ),
      -1,
      false
    );
  }, []);

  const glowStyle = useAnimatedStyle(() => ({
    opacity: glowOpacity.value,
  }));

  const handlePress = () => {
    triggerLightPress();
    onPress?.();
  };

  return (
    <TouchableOpacity
      onPress={handlePress}
      activeOpacity={0.8}
      style={styles.container}
    >
      <Animated.View style={[styles.glowRing, glowStyle]} />
      <View style={styles.iconContainer}>
        <Text style={styles.dollarIcon}>$</Text>
      </View>
      <Text style={styles.title}>Become an owner today</Text>
      <Text style={styles.description}>
        Rent out your jet ski and make money while you're not using it. Set your own rates, choose your availability, and earn passive income.
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    alignItems: 'center',
    overflow: 'hidden',
    position: 'relative',
    ...Theme.shadows.glass,
  },
  glowRing: {
    position: 'absolute',
    top: -2,
    left: -2,
    right: -2,
    bottom: -2,
    borderRadius: Theme.borderRadius.lg + 2,
    borderWidth: 2,
    borderColor: '#00FF88',
    shadowColor: '#00FF88',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 1,
    shadowRadius: 8,
    elevation: 10,
  },
  iconContainer: {
    marginBottom: Theme.spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dollarIcon: {
    fontSize: 40,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
    color: Theme.colors.textPrimary,
    marginBottom: Theme.spacing.xs,
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  description: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    lineHeight: 24,
    opacity: 0.9,
    textAlign: 'center',
  },
});

