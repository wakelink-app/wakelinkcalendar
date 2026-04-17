import React, { useEffect, useRef } from 'react';
import { View, StyleSheet, InteractionManager } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import { Audio } from 'expo-av';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSequence,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { Theme } from '../constants/Theme';

const AnimatedImage = Animated.createAnimatedComponent(Image);
const AnimatedLinearGradient = Animated.createAnimatedComponent(LinearGradient);

interface SplashScreenProps {
  fadeOut?: boolean;
  onFadeOutComplete?: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ 
  fadeOut = false,
  onFadeOutComplete 
}) => {
  const scale = useSharedValue(1.3);
  const logoOpacity = useSharedValue(0);
  const containerOpacity = useSharedValue(1);
  const soundRef = useRef<Audio.Sound | null>(null);

  useEffect(() => {
    // Load and play underwater ambiance sound
    const loadAndPlaySound = async () => {
      try {
        // Set audio mode to respect silent ringer
        await Audio.setAudioModeAsync({
          playsInSilentModeIOS: false, // Respect silent mode - won't play when ringer is silent
          staysActiveInBackground: false,
          allowsRecordingIOS: false,
          shouldDuckAndroid: true,
        });

        const { sound } = await Audio.Sound.createAsync(
          require('../underwaterabience.mp3'),
          {
            shouldPlay: false, // Don't play immediately, we'll seek first
            isLooping: true,
            volume: 0.4, // Lower volume for ambient background
          }
        );
        
        soundRef.current = sound;
        
        // Start playback at 1 second
        await sound.setPositionAsync(1000); // 1000 milliseconds = 1 second
        await sound.playAsync();
      } catch (error) {
        console.error('Error loading sound:', error);
      }
    };

    // Defer decode/load until after first interactions so session + layout get the JS thread first.
    const interactionHandle = InteractionManager.runAfterInteractions(() => {
      loadAndPlaySound();
    }) as { cancel?: () => void };

    // Cinematic zoom-out reveal: start zoomed, zoom out and fade in
    scale.value = withSequence(
      // Hold at zoomed state briefly
      withTiming(1.3, { duration: 0 }),
      // Smooth zoom-out with elegant easing
      withTiming(1.0, {
        duration: 1400,
        easing: Easing.bezier(0.2, 0.0, 0.2, 1.0),
      })
    );

    // Fade in logo during zoom-out with smoother curve
    logoOpacity.value = withTiming(1, {
      duration: 1000,
      easing: Easing.out(Easing.cubic),
    });

    return () => {
      interactionHandle?.cancel?.();
      if (soundRef.current) {
        soundRef.current.unloadAsync().catch(console.error);
      }
    };
  }, []);

  useEffect(() => {
    if (fadeOut) {
      // Zoom into logo while fading out
      scale.value = withTiming(
        2.5,
        {
          duration: 500,
          easing: Easing.bezier(0.4, 0.0, 1, 1),
        }
      );

      // Smooth fade-out of entire container, slightly delayed to show zoom
      containerOpacity.value = withTiming(
        0,
        {
          duration: 500,
          easing: Easing.bezier(0.4, 0.0, 1, 1),
        },
        () => {
          if (onFadeOutComplete) {
            runOnJS(onFadeOutComplete)();
          }
        }
      );
    }
  }, [fadeOut]);

  const animatedImageStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: logoOpacity.value,
  }));

  const animatedContainerStyle = useAnimatedStyle(() => ({
    opacity: containerOpacity.value,
  }));

  return (
    <AnimatedLinearGradient
      colors={Theme.gradients.miamiOcean as [string, string, string]}
      style={[styles.container, animatedContainerStyle]}
    >
      <View style={styles.content}>
        <View style={styles.logoGlow}>
          <AnimatedImage
            source={require('../wakelinklogotransparentmain.png')}
            style={[styles.logo, animatedImageStyle]}
            contentFit="contain"
            transition={200}
          />
        </View>
      </View>
    </AnimatedLinearGradient>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  content: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoGlow: {
    shadowColor: '#FFFFFF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 50,
    elevation: 50,
  },
  logo: {
    width: 240,
    height: 240,
  },
});
