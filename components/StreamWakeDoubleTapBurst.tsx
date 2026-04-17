import React, { useEffect, useId, useMemo } from 'react';
import { Dimensions, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, RadialGradient, Stop } from 'react-native-svg';

const { width: SCREEN_W, height: SCREEN_H } = Dimensions.get('window');

/** Ring at rest — animated `scale` grows it to this diameter. */
const RING_BASE = 56;

const RIPPLE_END_SCALE = Math.min(SCREEN_W, SCREEN_H) * 1.05 / RING_BASE;

const RIPPLE_DURATION = 700;

/** Stagger between each ring (successive water ripples). */
const STAGGER_MS = [0, 95, 190] as const;

type RippleRingProps = {
  burstKey: number;
  staggerMs: number;
  /** Slightly different tint per wave so it stacks like real water. */
  layerIndex: 0 | 1 | 2;
};

function RippleRing({ burstKey, staggerMs, layerIndex }: RippleRingProps) {
  const rid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const fillGradId = `wrFill_${layerIndex}_${rid}`;
  const strokeGradId = `wrStroke_${layerIndex}_${rid}`;
  const glowGradId = `wrGlow_${layerIndex}_${rid}`;

  const scale = useSharedValue(0.06);
  const opacity = useSharedValue(0);

  const c = RING_BASE / 2;

  useEffect(() => {
    if (!burstKey) return;
    cancelAnimation(scale);
    cancelAnimation(opacity);

    scale.value = 0.05;
    opacity.value = 0;

    scale.value = withDelay(
      staggerMs,
      withTiming(RIPPLE_END_SCALE, {
        duration: RIPPLE_DURATION,
        easing: Easing.out(Easing.cubic),
      }),
    );

    opacity.value = withDelay(
      staggerMs,
      withSequence(
        withTiming(0.58, { duration: 100, easing: Easing.out(Easing.quad) }),
        withTiming(0, {
          duration: RIPPLE_DURATION - 80,
          easing: Easing.out(Easing.cubic),
        }),
      ),
    );
  }, [burstKey, staggerMs]);

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ scale: scale.value }],
  }));

  /** Inner “lens” + outer soft bloom + crisp crest — reads as water, not UI chrome. */
  const rLens = 19 - layerIndex * 1.2;
  const rGlow = 24.5;
  const rEdge = 24.5;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ringWrap,
        {
          width: RING_BASE,
          height: RING_BASE,
        },
        animatedStyle,
      ]}
    >
      <Svg width={RING_BASE} height={RING_BASE} viewBox={`0 0 ${RING_BASE} ${RING_BASE}`}>
        <Defs>
          <RadialGradient id={fillGradId} cx="40%" cy="34%" r="58%" gradientUnits="objectBoundingBox">
            <Stop offset="0%" stopColor="#E8F8FF" stopOpacity="0.55" />
            <Stop offset="45%" stopColor="#4FC3F7" stopOpacity="0.28" />
            <Stop offset="100%" stopColor="#0277BD" stopOpacity="0" />
          </RadialGradient>
          <RadialGradient id={glowGradId} cx="50%" cy="50%" r="50%">
            <Stop offset="70%" stopColor="#29B6F6" stopOpacity="0" />
            <Stop offset="92%" stopColor="#81D4FA" stopOpacity="0.35" />
            <Stop offset="100%" stopColor="#B3E5FC" stopOpacity="0.5" />
          </RadialGradient>
          <LinearGradient id={strokeGradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor="#E1F5FE" stopOpacity="0.95" />
            <Stop offset="35%" stopColor="#4FC3F7" stopOpacity="1" />
            <Stop offset="70%" stopColor="#0288D1" stopOpacity="0.95" />
            <Stop offset="100%" stopColor="#01579B" stopOpacity="0.85" />
          </LinearGradient>
        </Defs>
        {/* soft under-glow (thick translucent stroke) */}
        <Circle
          cx={c}
          cy={c}
          r={rGlow}
          fill="none"
          stroke={`url(#${glowGradId})`}
          strokeWidth={9}
          opacity={0.85}
        />
        {/* shallow water highlight in the center */}
        <Circle cx={c} cy={c} r={rLens} fill={`url(#${fillGradId})`} />
        {/* crisp wave-crest ring */}
        <Circle
          cx={c}
          cy={c}
          r={rEdge}
          fill="none"
          stroke={`url(#${strokeGradId})`}
          strokeWidth={2.75}
          strokeLinecap="round"
        />
      </Svg>
    </Animated.View>
  );
}

export type StreamWakeDoubleTapBurstProps = {
  /** Change to replay (e.g. `Date.now()`). */
  burstKey: number;
  /** Ripple center in parent coordinates. */
  x: number;
  y: number;
};

/**
 * Double-tap feedback: **water ripples** — aqua/teal rings + soft radial “pool” shine.
 */
export function StreamWakeDoubleTapBurst({ burstKey, x, y }: StreamWakeDoubleTapBurstProps) {
  const pad = useMemo(() => Math.ceil((RING_BASE * RIPPLE_END_SCALE) / 2), []);

  return (
    <View
      pointerEvents="none"
      style={[
        styles.anchor,
        {
          left: x - pad,
          top: y - pad,
          width: pad * 2,
          height: pad * 2,
        },
      ]}
    >
      <View style={styles.stack} pointerEvents="none">
        {STAGGER_MS.map((stagger, i) => (
          <View key={`${burstKey}-slot-${i}`} style={styles.ringSlot} pointerEvents="none">
            <RippleRing burstKey={burstKey} staggerMs={stagger} layerIndex={i as 0 | 1 | 2} />
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: 'absolute',
    zIndex: 220,
    elevation: 220,
    overflow: 'visible',
  },
  stack: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ringSlot: {
    ...StyleSheet.absoluteFillObject,
    justifyContent: 'center',
    alignItems: 'center',
  },
  ringWrap: {
    position: 'absolute',
    backgroundColor: 'transparent',
  },
});
