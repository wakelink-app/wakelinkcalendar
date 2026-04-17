import React, { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Rect } from 'react-native-svg';

const AnimatedRect = Animated.createAnimatedComponent(Rect);

type Props = {
  width: number;
  height: number;
  borderRadius: number;
  /** Brand sapphire; defaults to streams accent */
  color?: string;
  /** Full loop duration (ms) — larger = slower */
  durationMs?: number;
};

function roundedRectPerimeter(w: number, h: number, r: number): number {
  const rx = Math.min(r, w / 2, h / 2);
  const straight = 2 * (w - 2 * rx) + 2 * (h - 2 * rx);
  return straight + 2 * Math.PI * rx;
}

/** Wide → narrow strokes for a soft outer bloom + faint traveling core */
const GLOW_LAYERS: { strokeWidth: number; opacity: number }[] = [
  { strokeWidth: 14, opacity: 0.07 },
  { strokeWidth: 9, opacity: 0.1 },
  { strokeWidth: 4.5, opacity: 0.16 },
  { strokeWidth: 2, opacity: 0.32 },
];

/**
 * Two soft traveling highlights on the same rounded-rect path, always half a lap apart
 * (reads as opposite corners / diagonally on the frame while orbiting).
 */
export function StreamsTravelingBorderGlow({
  width,
  height,
  borderRadius,
  color = '#2088E8',
  durationMs = 14000,
}: Props) {
  const dashOffset = useSharedValue(0);

  const maxSw = GLOW_LAYERS[0]!.strokeWidth;
  const x = maxSw / 2;
  const y = maxSw / 2;
  const innerW = Math.max(0, width - maxSw);
  const innerH = Math.max(0, height - maxSw);
  const rx = Math.min(borderRadius, innerW / 2, innerH / 2);
  const perimeter = roundedRectPerimeter(innerW, innerH, rx);
  const halfPerimeter = perimeter * 0.5;

  const dashLen = useMemo(
    () => Math.max(20, Math.min(48, perimeter * 0.12)),
    [perimeter]
  );
  const dashGap = Math.max(0, perimeter - dashLen);

  useEffect(() => {
    if (perimeter <= 0) return;
    dashOffset.value = 0;
    dashOffset.value = withRepeat(
      withTiming(perimeter, { duration: durationMs, easing: Easing.linear }),
      -1,
      false
    );
  }, [perimeter, durationMs, dashOffset]);

  const animatedPropsA = useAnimatedProps(() => ({
    strokeDashoffset: dashOffset.value,
  }));

  const animatedPropsB = useAnimatedProps(() => ({
    strokeDashoffset: dashOffset.value + halfPerimeter,
  }));

  if (width <= 1 || height <= 1 || perimeter <= 0) return null;

  const dashArray = `${dashLen} ${dashGap}`;

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFillObject, styles.wrap]}>
      <Svg width={width} height={height} style={styles.svg}>
        {GLOW_LAYERS.map((layer, i) => (
          <AnimatedRect
            key={`A-${i}`}
            x={x}
            y={y}
            width={innerW}
            height={innerH}
            rx={rx}
            ry={rx}
            fill="none"
            stroke={color}
            strokeWidth={layer.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={layer.opacity}
            strokeDasharray={dashArray}
            animatedProps={animatedPropsA}
          />
        ))}
        {GLOW_LAYERS.map((layer, i) => (
          <AnimatedRect
            key={`B-${i}`}
            x={x}
            y={y}
            width={innerW}
            height={innerH}
            rx={rx}
            ry={rx}
            fill="none"
            stroke={color}
            strokeWidth={layer.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={layer.opacity}
            strokeDasharray={dashArray}
            animatedProps={animatedPropsB}
          />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  /** Above media thumbnail (opaque cover); touches pass through via pointerEvents="none". */
  wrap: { zIndex: 2 },
  svg: { overflow: 'visible' },
});
