import React from 'react';
import {
  TouchableOpacity,
  StyleSheet,
  View,
  Platform,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { StreamsUiColors, streamsNeonHalo } from '../constants/streamsUiColors';

const S = StreamsUiColors;

type Props = {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  /** Slightly larger for primary actions (e.g. +) */
  iconSize?: number;
};

const BTN = 46;
const RADIUS = BTN / 2;

/**
 * Frosted circular control — neon halo outside, clipped blur inside.
 */
export function StreamOverlayIconButton({
  icon,
  onPress,
  accessibilityLabel,
  style,
  iconSize = 22,
}: Props) {
  const U = StreamsUiColors;
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.88}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      style={[styles.touchOuter, streamsNeonHalo, style]}
    >
      <View style={styles.touchClip}>
        <BlurView
          intensity={Platform.OS === 'ios' ? 42 : 28}
          tint="dark"
          style={styles.blur}
        >
          <View style={[styles.borderRing, { borderColor: U.borderSoft }]} pointerEvents="none" />
          <Ionicons name={icon} size={iconSize} color={U.textTitle} />
        </BlurView>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  touchOuter: {
    width: BTN,
    height: BTN,
    borderRadius: RADIUS,
  },
  touchClip: {
    width: BTN,
    height: BTN,
    borderRadius: RADIUS,
    overflow: 'hidden',
    backgroundColor: S.chromeFallback,
  },
  blur: {
    width: BTN,
    height: BTN,
    borderRadius: RADIUS,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  borderRing: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: RADIUS,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
