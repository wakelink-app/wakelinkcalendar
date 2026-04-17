import React, { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSequence,
  withDelay,
  withRepeat,
} from 'react-native-reanimated';

interface SimpleIconProps {
  type: 'location' | 'lightning' | 'rocket';
  delay?: number;
  size?: number;
  pulse?: boolean;
}

export const SimpleIcon: React.FC<SimpleIconProps> = ({ 
  type, 
  delay = 0,
  size = 32,
  pulse = false
}) => {
  const scale = useSharedValue(0);
  const opacity = useSharedValue(0);
  const pulseScale = useSharedValue(1);

  useEffect(() => {
    opacity.value = withDelay(delay, withTiming(1, { duration: 500 }));
    scale.value = withDelay(
      delay,
      withSequence(
        withTiming(1.15, { duration: 300 }),
        withTiming(1, { duration: 200 })
      )
    );

    if (pulse) {
      pulseScale.value = withRepeat(
        withSequence(
          withTiming(1.25, { duration: 1000 }),
          withTiming(1, { duration: 1000 })
        ),
        -1,
        false
      );
    }
  }, [delay, pulse]);

  const animatedStyle = useAnimatedStyle(() => {
    'worklet';
    const finalScale = pulse ? pulseScale.value * scale.value : scale.value;
    return {
      transform: [{ scale: finalScale }],
      opacity: opacity.value,
    };
  });

  const renderIcon = () => {
    const color = '#FFFFFF';
    const strokeWidth = 2.5;

    switch (type) {
      case 'location':
        return (
          <Svg 
            width={size} 
            height={size} 
            viewBox="0 0 24 24" 
            fill="none"
          >
            <Path
              d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"
              fill={color}
            />
            <Circle 
              cx="12" 
              cy="9" 
              r="3" 
              fill="#00B4DB"
            />
          </Svg>
        );
      case 'lightning':
        return (
          <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
              d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill={color}
            />
          </Svg>
        );
      case 'rocket':
        return (
          <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            <Path
              d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <Path
              d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"
              stroke={color}
              strokeWidth={strokeWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        );
      default:
        return null;
    }
  };

  return (
    <View style={styles.wrapper}>
      <Animated.View style={[styles.container, animatedStyle]}>
        {renderIcon()}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
});

