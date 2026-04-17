import React, { useEffect } from 'react';
import { View, StyleSheet } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Animated, {
  cancelAnimation,
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

const AnimatedView = Animated.createAnimatedComponent(View);

export const WaveAnimation = ({ active = true }: { active?: boolean }) => {
  const offset1 = useSharedValue(0);
  const offset2 = useSharedValue(0);
  const offset3 = useSharedValue(0);

  useEffect(() => {
    if (!active) {
      cancelAnimation(offset1);
      cancelAnimation(offset2);
      cancelAnimation(offset3);
      return;
    }
    offset1.value = withRepeat(withTiming(100, { duration: 4000 }), -1, true);
    offset2.value = withRepeat(withTiming(100, { duration: 3500 }), -1, true);
    offset3.value = withRepeat(withTiming(100, { duration: 4500 }), -1, true);
    return () => {
      cancelAnimation(offset1);
      cancelAnimation(offset2);
      cancelAnimation(offset3);
    };
  }, [active]);

  const waveStyle1 = useAnimatedStyle(() => ({
    transform: [{ translateX: offset1.value }],
  }));

  const waveStyle2 = useAnimatedStyle(() => ({
    transform: [{ translateX: offset2.value }],
  }));

  const waveStyle3 = useAnimatedStyle(() => ({
    transform: [{ translateX: offset3.value }],
  }));

  return (
    <View style={styles.container} pointerEvents="none">
      <AnimatedView style={[styles.waveContainer, waveStyle1]}>
        <Svg width="400" height="200" viewBox="0 0 400 200" preserveAspectRatio="none" style={styles.wave}>
          <Path d="M0,100 Q100,50 200,100 T400,100 L400,200 L0,200 Z" fill="rgba(255, 255, 255, 0.12)" />
        </Svg>
      </AnimatedView>
      <AnimatedView style={[styles.waveContainer, waveStyle2, { opacity: 0.7, bottom: -20 }]}>
        <Svg width="400" height="200" viewBox="0 0 400 200" preserveAspectRatio="none" style={styles.wave}>
          <Path d="M0,120 Q150,70 300,120 T400,120 L400,200 L0,200 Z" fill="rgba(255, 255, 255, 0.1)" />
        </Svg>
      </AnimatedView>
      <AnimatedView style={[styles.waveContainer, waveStyle3, { opacity: 0.5, bottom: -40 }]}>
        <Svg width="400" height="200" viewBox="0 0 400 200" preserveAspectRatio="none" style={styles.wave}>
          <Path d="M0,110 Q120,60 250,110 T400,110 L400,200 L0,200 Z" fill="rgba(255, 255, 255, 0.08)" />
        </Svg>
      </AnimatedView>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 300,
    overflow: 'hidden',
  },
  waveContainer: {
    position: 'absolute',
    bottom: 0,
    left: -100,
  },
  wave: {
    position: 'absolute',
  },
});

