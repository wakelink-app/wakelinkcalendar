import React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Path, Circle } from 'react-native-svg';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  withSequence,
} from 'react-native-reanimated';

const AnimatedSvg = Animated.createAnimatedComponent(Svg);

interface JetSkiIconProps {
  size?: number;
}

export const JetSkiIcon: React.FC<JetSkiIconProps> = ({ size = 100 }) => {
  const translateY = useSharedValue(0);
  const rotate = useSharedValue(0);

  React.useEffect(() => {
    translateY.value = withRepeat(
      withSequence(
        withTiming(-12, { duration: 2000 }),
        withTiming(0, { duration: 2000 })
      ),
      -1,
      false
    );
    
    rotate.value = withRepeat(
      withTiming(5, { duration: 3000 }),
      -1,
      true
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      transform: [
        { translateY: translateY.value },
        { rotate: `${rotate.value}deg` },
      ],
    };
  });

  const color = '#FFFFFF';
  const strokeWidth = 3;

  return (
    <AnimatedSvg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      style={[styles.icon, animatedStyle]}
    >
      {/* Jet Ski Body */}
      <Path
        d="M20 60 Q25 50 35 50 L65 50 Q75 50 80 60 L80 75 Q75 80 65 80 L35 80 Q25 80 20 75 Z"
        stroke={color}
        strokeWidth={strokeWidth}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Handlebar */}
      <Path
        d="M35 50 L35 40 M65 50 L65 40"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
      />
      {/* Water Splash */}
      <Path
        d="M15 70 Q20 65 25 70 M85 70 Q90 65 95 70"
        stroke={color}
        strokeWidth={strokeWidth * 0.8}
        strokeLinecap="round"
        opacity={0.7}
      />
      {/* Speed Lines */}
      <Path
        d="M10 60 L15 60 M10 65 L15 65"
        stroke={color}
        strokeWidth={strokeWidth * 0.6}
        strokeLinecap="round"
        opacity={0.6}
      />
    </AnimatedSvg>
  );
};

const styles = StyleSheet.create({
  icon: {
    alignSelf: 'center',
  },
});

