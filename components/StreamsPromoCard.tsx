import React, { useEffect } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withSequence,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../constants/Theme';
import { triggerLightPress } from '../utils/haptics';
import { s } from '../utils/scale';

interface StreamsPromoCardProps {
  onPress?: () => void;
}

/** Home CTA: same glass + pulse ring pattern as OwnerCard, stream-themed. */
export const StreamsPromoCard: React.FC<StreamsPromoCardProps> = ({ onPress }) => {
  const glowOpacity = useSharedValue(0.5);

  useEffect(() => {
    glowOpacity.value = withRepeat(
      withSequence(
        withTiming(0.85, { duration: 2000 }),
        withTiming(0.35, { duration: 2000 })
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
      accessibilityRole="button"
      accessibilityLabel="Open Streams"
    >
      <Animated.View style={[styles.glowRing, glowStyle]} />
      <View style={styles.iconContainer}>
        <Ionicons name="water" size={s(40)} color={Theme.colors.neonBlue} />
      </View>
      <Text style={styles.title}>Dive into Streams</Text>
      <Text style={styles.description}>
        Short-lived clips from the water. Tap in, swipe the reel, and share your own moments on the water.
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
    borderColor: Theme.colors.neonBlue,
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.9,
    shadowRadius: 10,
    elevation: 10,
  },
  iconContainer: {
    marginBottom: Theme.spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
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
