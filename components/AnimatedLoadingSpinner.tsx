import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
  interpolate,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Stop, RadialGradient } from 'react-native-svg';

interface AnimatedLoadingSpinnerProps {
  size?: number;
  color?: string;
}

export const AnimatedLoadingSpinner: React.FC<AnimatedLoadingSpinnerProps> = ({
  size = 64,
  color = '#FFFFFF',
}) => {
  // Multiple rotation values for different rings
  const rotation1 = useSharedValue(0);
  const rotation2 = useSharedValue(0);
  const rotation3 = useSharedValue(0);
  const pulseScale = useSharedValue(1);
  const glowOpacity = useSharedValue(0.6);

  useEffect(() => {
    // Outer ring - clockwise, faster
    rotation1.value = withRepeat(
      withTiming(360, {
        duration: 1200,
        easing: Easing.linear,
      }),
      -1,
      false
    );

    // Middle ring - counter-clockwise, medium speed
    rotation2.value = withRepeat(
      withTiming(-360, {
        duration: 1500,
        easing: Easing.linear,
      }),
      -1,
      false
    );

    // Inner ring - clockwise, slower
    rotation3.value = withRepeat(
      withTiming(360, {
        duration: 2000,
        easing: Easing.linear,
      }),
      -1,
      false
    );

    // Pulsing scale animation
    pulseScale.value = withRepeat(
      withTiming(1.08, {
        duration: 1500,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true
    );

    // Glow opacity animation
    glowOpacity.value = withRepeat(
      withTiming(1, {
        duration: 1500,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true
    );
  }, []);

  const outerRingStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ rotate: `${rotation1.value}deg` }],
    };
  });

  const middleRingStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ rotate: `${rotation2.value}deg` }],
    };
  });

  const innerRingStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ rotate: `${rotation3.value}deg` }],
    };
  });

  const containerStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [{ scale: pulseScale.value }],
    };
  });

  const glowStyle = useAnimatedStyle(() => {
    'worklet';
    const opacity = interpolate(
      glowOpacity.value,
      [0.6, 1],
      [0.5, 0.9]
    );
    return {
      opacity,
    };
  });

  const center = size / 2;
  const outerRadius = size * 0.4;
  const middleRadius = size * 0.32;
  const innerRadius = size * 0.24;
  const strokeWidth = size * 0.05;

  // Determine gradient colors based on input color
  const getGradientColors = () => {
    if (color === '#FFFFFF' || color === '#ffffff') {
      // White - use ocean blue gradient
      return {
        primary: '#5DD5FF',
        secondary: '#00B4DB',
        tertiary: '#0083B0',
      };
    }
    // Use provided color with variations
    return {
      primary: color,
      secondary: color,
      tertiary: color,
    };
  };

  const gradientColors = getGradientColors();
  const gradientId = `spinnerGradient-${size}`;
  const glowGradientId = `spinnerGlow-${size}`;

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      <Animated.View style={[styles.spinnerContainer, containerStyle]}>
        {/* Glow layer */}
        <Animated.View style={[styles.glowLayer, glowStyle, { width: size, height: size }]}>
          <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
              <RadialGradient id={glowGradientId} cx="50%" cy="50%">
                <Stop offset="0%" stopColor={gradientColors.primary} stopOpacity="0.6" />
                <Stop offset="50%" stopColor={gradientColors.secondary} stopOpacity="0.3" />
                <Stop offset="100%" stopColor={gradientColors.tertiary} stopOpacity="0" />
              </RadialGradient>
            </Defs>
            <Circle
              cx={center}
              cy={center}
              r={outerRadius + strokeWidth}
              fill={`url(#${glowGradientId})`}
            />
          </Svg>
        </Animated.View>

        {/* Outer ring - rotating clockwise */}
        <Animated.View style={[styles.ringContainer, outerRingStyle, { width: size, height: size }]}>
          <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
              <LinearGradient id={`${gradientId}-outer`} x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor={gradientColors.primary} stopOpacity="1" />
                <Stop offset="50%" stopColor={gradientColors.secondary} stopOpacity="0.9" />
                <Stop offset="100%" stopColor={gradientColors.tertiary} stopOpacity="0.8" />
              </LinearGradient>
            </Defs>
            <Circle
              cx={center}
              cy={center}
              r={outerRadius}
              fill="none"
              stroke={`url(#${gradientId}-outer)`}
              strokeWidth={strokeWidth}
              strokeDasharray={`${2 * Math.PI * outerRadius * 0.3} ${2 * Math.PI * outerRadius * 0.7}`}
              strokeDashoffset={0}
              strokeLinecap="round"
            />
          </Svg>
        </Animated.View>

        {/* Middle ring - rotating counter-clockwise */}
        <Animated.View style={[styles.ringContainer, middleRingStyle, { width: size, height: size }]}>
          <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
              <LinearGradient id={`${gradientId}-middle`} x1="100%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0%" stopColor={gradientColors.secondary} stopOpacity="1" />
                <Stop offset="50%" stopColor={gradientColors.primary} stopOpacity="0.9" />
                <Stop offset="100%" stopColor={gradientColors.tertiary} stopOpacity="0.8" />
              </LinearGradient>
            </Defs>
            <Circle
              cx={center}
              cy={center}
              r={middleRadius}
              fill="none"
              stroke={`url(#${gradientId}-middle)`}
              strokeWidth={strokeWidth * 0.85}
              strokeDasharray={`${2 * Math.PI * middleRadius * 0.25} ${2 * Math.PI * middleRadius * 0.75}`}
              strokeDashoffset={0}
              strokeLinecap="round"
            />
          </Svg>
        </Animated.View>

        {/* Inner ring - rotating clockwise */}
        <Animated.View style={[styles.ringContainer, innerRingStyle, { width: size, height: size }]}>
          <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            <Defs>
              <LinearGradient id={`${gradientId}-inner`} x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor={gradientColors.primary} stopOpacity="1" />
                <Stop offset="100%" stopColor={gradientColors.secondary} stopOpacity="0.9" />
              </LinearGradient>
            </Defs>
            <Circle
              cx={center}
              cy={center}
              r={innerRadius}
              fill="none"
              stroke={`url(#${gradientId}-inner)`}
              strokeWidth={strokeWidth * 0.7}
              strokeDasharray={`${2 * Math.PI * innerRadius * 0.2} ${2 * Math.PI * innerRadius * 0.8}`}
              strokeDashoffset={0}
              strokeLinecap="round"
            />
          </Svg>
        </Animated.View>

        {/* Center dot */}
        <View style={[styles.centerDot, { 
          width: size * 0.12, 
          height: size * 0.12,
          borderRadius: size * 0.06,
          backgroundColor: gradientColors.primary,
          shadowColor: gradientColors.primary,
        }]} />
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  spinnerContainer: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  glowLayer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringContainer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerDot: {
    position: 'absolute',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 8,
    elevation: 8,
  },
});
