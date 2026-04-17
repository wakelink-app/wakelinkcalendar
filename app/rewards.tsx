import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  Modal,
  Dimensions,
  Text,
} from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withRepeat,
  withSequence,
  withDelay,
  runOnJS,
  interpolate,
  Extrapolate,
  Easing,
} from 'react-native-reanimated';
import { Image } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';

const REWARDS_IMAGE_CACHE_KEY = '@rewards_image_cached';
const rewardsImageSource = require('../wakelinkrewardspagepage.png');
const buoysImageSource = require('../wakelinkrewardsbouys.png');
const jetSkiImageSource = require('../wakelinkrewardsjetskimainssss.png');

const { width: SCREEN_WIDTH, height: SCREEN_HEIGHT } = Dimensions.get('window');

// Bar position constants (matching RewardsBar exactly)
const BAR_BOTTOM = s(102); // Matches RewardsBar bottom position
const BAR_WIDTH = SCREEN_WIDTH * 0.5; // Matches RewardsBar width: '50%'
const BAR_HEIGHT = s(36); // Approximate: paddingVertical s(8) * 2 + text height ~s(20) = ~s(36)
const BAR_X = (SCREEN_WIDTH - BAR_WIDTH) / 2; // Centered (alignSelf: 'center')
// Pill shape: border radius should be half the height for perfect pill
const PILL_BORDER_RADIUS = BAR_HEIGHT / 2; // Perfect pill shape (half of height)
const FULL_SCREEN_BORDER_RADIUS = s(24); // Rounded corners when full screen

// Jet ski starting position (pinned reference point)
// Set to stop 1 position
// Location: bottom s(45), left SCREEN_WIDTH * 0.03
// Rotation: 45deg (pointing right)
const JET_SKI_STARTING = {
  bottom: s(45),
  left: SCREEN_WIDTH * 0.03,
  width: s(170),
  height: s(85),
  rotation: '45deg', // Pointing right
};

// Jet ski stop 1 position
// Location: bottom s(45), left SCREEN_WIDTH * 0.03
// Rotation: 45deg (pointing right)
const JET_SKI_STOP_1 = {
  bottom: s(45),
  left: SCREEN_WIDTH * 0.03,
  width: s(170),
  height: s(85),
  rotation: '45deg', // Pointing right
};

export default function RewardsScreen() {
  const [visible, setVisible] = useState(true);
  const insets = useSafeAreaInsets();

  // Animation values - start from bar position
  // Bar center position - RewardsBar is positioned from bottom
  // bottom: s(102) means bottom edge is 102 points from screen bottom
  const barCenterX = BAR_X + BAR_WIDTH / 2; // Horizontally centered
  const barCenterY = SCREEN_HEIGHT - BAR_BOTTOM - BAR_HEIGHT / 2; // Center Y from bottom position
  
  // Separate scales for pill shape collapse
  // Width scales from BAR_WIDTH to SCREEN_WIDTH
  const initialScaleX = BAR_WIDTH / SCREEN_WIDTH;
  // Height scales from BAR_HEIGHT to SCREEN_HEIGHT  
  const initialScaleY = BAR_HEIGHT / SCREEN_HEIGHT;
  
  const scaleX = useSharedValue(initialScaleX);
  const scaleY = useSharedValue(initialScaleY);
  const translateX = useSharedValue(barCenterX - SCREEN_WIDTH / 2);
  const translateY = useSharedValue(barCenterY - SCREEN_HEIGHT / 2);
  const borderRadius = useSharedValue(PILL_BORDER_RADIUS);
  const opacity = useSharedValue(0); // Start transparent for fade-in effect
  const overlayOpacity = useSharedValue(1); // Semi-transparent overlay visible immediately
  const blackOverlayOpacity = useSharedValue(0); // No black overlay during opening
  
  // Indicator animation values
  const indicatorOpacity = useSharedValue(0);
  const indicatorTranslateY = useSharedValue(0);
  
  // Buoy animation values - 5 buoys with different floating patterns
  const buoy1Y = useSharedValue(0);
  const buoy2Y = useSharedValue(0);
  const buoy3Y = useSharedValue(0);
  const buoy4Y = useSharedValue(0);
  const buoy5Y = useSharedValue(0);
  
  // Buoy X-axis wobble animation values
  const buoy1X = useSharedValue(0);
  const buoy2X = useSharedValue(0);
  const buoy3X = useSharedValue(0);
  const buoy4X = useSharedValue(0);
  const buoy5X = useSharedValue(0);
  
  // Jet ski animation value
  const jetSkiY = useSharedValue(0);
  
  // Gesture values
  const isDismissing = useSharedValue(false);

  const closeModal = () => {
    setVisible(false);
    router.back();
  };

  // Preload and cache image for offline use
  React.useEffect(() => {
    const preloadImage = async () => {
      try {
        // Check if already cached
        const cached = await AsyncStorage.getItem(REWARDS_IMAGE_CACHE_KEY);
        if (cached === 'true') {
          return; // Already cached
        }

        // Preload the image
        const imageUri = Image.resolveAssetSource(rewardsImageSource).uri;
        if (imageUri) {
          await Image.prefetch(imageUri);
          // Mark as cached
          await AsyncStorage.setItem(REWARDS_IMAGE_CACHE_KEY, 'true');
        }
      } catch {
        // Silently fail - image will still load normally
      }
    };

    preloadImage();
  }, []);

  // Animate in on mount - instant start, no delay
  React.useEffect(() => {
    // Start with black overlay visible for fade-in effect
    overlayOpacity.value = 1; // Semi-transparent overlay visible immediately
    
    // Start animation immediately - no delay
    // Ultra-smooth spring configuration for buttery opening
    const springConfig = {
      damping: 25,
      stiffness: 120,
      mass: 0.8,
      overshootClamping: false, // Allow slight overshoot for satisfaction
    };
    
    // Expand from pill to full screen - separate X and Y scales for proper pill shape
    scaleX.value = withSpring(1, springConfig);
    scaleY.value = withSpring(1, springConfig);
    translateX.value = withSpring(0, springConfig);
    translateY.value = withSpring(0, springConfig);
    borderRadius.value = withSpring(FULL_SCREEN_BORDER_RADIUS, springConfig);
    
    // Fade in content opacity - transparent to visible with ultra-smooth easing
    opacity.value = withTiming(1, {
      duration: 600,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1), // Ultra-smooth bezier curve
    });
    
    // Indicator fade in with smooth easing
    indicatorOpacity.value = withTiming(1, {
      duration: 600,
      easing: Easing.bezier(0.25, 0.1, 0.25, 1), // Ultra-smooth bezier curve
    });
    
    // Subtle pulsing animation for indicator
    indicatorTranslateY.value = withRepeat(
      withSequence(
        withTiming(4, {
          duration: 1500,
          easing: Easing.inOut(Easing.ease),
        }),
        withTiming(0, {
          duration: 1500,
          easing: Easing.inOut(Easing.ease),
        })
      ),
      -1,
      false
    );
    
    // Buoy floating animations - disabled (no bouncing)
    buoy1Y.value = 0;
    buoy2Y.value = 0;
    buoy3Y.value = 0;
    buoy4Y.value = 0;
    buoy5Y.value = 0;
    
    // Buoy left-to-right wobble animations - wave sync effect (bottom to top)
    // Bottom buoy starts first, then each subsequent buoy follows in wave pattern
    buoy1X.value = withDelay(
      0, // Bottom buoy - starts immediately
      withRepeat(
        withSequence(
          withTiming(s(4), {
            duration: 2000,
            easing: Easing.inOut(Easing.ease),
          }),
          withTiming(s(-4), {
            duration: 2000,
            easing: Easing.inOut(Easing.ease),
          })
        ),
        -1,
        true
      )
    );
    
    buoy2X.value = withDelay(
      200, // Second buoy - slight delay after bottom
      withRepeat(
        withSequence(
          withTiming(s(-3.5), {
            duration: 2200,
            easing: Easing.inOut(Easing.ease),
          }),
          withTiming(s(3.5), {
            duration: 2200,
            easing: Easing.inOut(Easing.ease),
          })
        ),
        -1,
        true
      )
    );
    
    buoy3X.value = withDelay(
      400, // Third buoy - follows second
      withRepeat(
        withSequence(
          withTiming(s(4.5), {
            duration: 2400,
            easing: Easing.inOut(Easing.ease),
          }),
          withTiming(s(-4.5), {
            duration: 2400,
            easing: Easing.inOut(Easing.ease),
          })
        ),
        -1,
        true
      )
    );
    
    buoy4X.value = withDelay(
      600, // Fourth buoy - follows third
      withRepeat(
        withSequence(
          withTiming(s(-3), {
            duration: 2100,
            easing: Easing.inOut(Easing.ease),
          }),
          withTiming(s(3), {
            duration: 2100,
            easing: Easing.inOut(Easing.ease),
          })
        ),
        -1,
        true
      )
    );
    
    buoy5X.value = withDelay(
      800, // Top buoy - follows fourth
      withRepeat(
        withSequence(
          withTiming(s(4.5), {
            duration: 2300,
            easing: Easing.inOut(Easing.ease),
          }),
          withTiming(s(-4.5), {
            duration: 2300,
            easing: Easing.inOut(Easing.ease),
          })
        ),
        -1,
        true
      )
    );
    
    // Jet ski floating animation - disabled (no bouncing)
    jetSkiY.value = 0;
  }, []);

  const handleClose = () => {
    if (isDismissing.value) return;
    isDismissing.value = true;
    
    // Fade in black overlay smoothly (split-second effect)
    blackOverlayOpacity.value = withTiming(1, {
      duration: 220,
      easing: Easing.in(Easing.cubic),
    });
    
    // Airbnb-level smooth spring for collapse - perfectly tuned
    const springConfig = {
      damping: 20,
      stiffness: 90,
      mass: 1.3,
      overshootClamping: false,
    };
    
    // Animate out - collapse back to pill shape with premium feel
    scaleX.value = withSpring(initialScaleX, springConfig);
    scaleY.value = withSpring(initialScaleY, springConfig);
    translateX.value = withSpring(barCenterX - SCREEN_WIDTH / 2, springConfig);
    translateY.value = withSpring(barCenterY - SCREEN_HEIGHT / 2, springConfig);
    borderRadius.value = withSpring(PILL_BORDER_RADIUS, springConfig);
    
    // Opacity animations with smooth bezier easing
    opacity.value = withTiming(0, {
      duration: 360,
      easing: Easing.bezier(0.4, 0, 1, 1), // Smooth ease-in
    });
    overlayOpacity.value = withTiming(0, {
      duration: 360,
      easing: Easing.bezier(0.4, 0, 1, 1),
    }, () => {
      runOnJS(closeModal)();
    });
  };

  // Swipe down gesture
  const panGesture = Gesture.Pan()
    .activeOffsetY(10) // Require 10px downward movement before activating
    .failOffsetX([-20, 20]) // Fail if horizontal movement is too large
    .onUpdate((event) => {
      // Only allow downward swipes
      if (event.translationY > 0) {
        // Calculate progress (0 to 1) - use a smaller threshold for smoother feel
        const progress = Math.min(event.translationY / (SCREEN_HEIGHT * 0.4), 1);
        
        // Interpolate scale, translate, and borderRadius based on swipe progress
        // This smoothly transitions back to pill shape
        scaleX.value = interpolate(
          progress,
          [0, 1],
          [1, initialScaleX],
          Extrapolate.CLAMP
        );
        scaleY.value = interpolate(
          progress,
          [0, 1],
          [1, initialScaleY],
          Extrapolate.CLAMP
        );
        
        // Translate back to button center position
        translateY.value = interpolate(
          progress,
          [0, 1],
          [0, barCenterY - SCREEN_HEIGHT / 2],
          Extrapolate.CLAMP
        );
        
        translateX.value = interpolate(
          progress,
          [0, 1],
          [0, barCenterX - SCREEN_WIDTH / 2],
          Extrapolate.CLAMP
        );
        
        borderRadius.value = interpolate(
          progress,
          [0, 1],
          [FULL_SCREEN_BORDER_RADIUS, PILL_BORDER_RADIUS],
          Extrapolate.CLAMP
        );
        
        opacity.value = interpolate(
          progress,
          [0, 1],
          [1, 0],
          Extrapolate.CLAMP
        );
        
        overlayOpacity.value = interpolate(
          progress,
          [0, 1],
          [1, 0],
          Extrapolate.CLAMP
        );
        
        blackOverlayOpacity.value = interpolate(
          progress,
          [0, 1],
          [0, 1],
          Extrapolate.CLAMP
        );
        
        // Fade indicator as user swipes
        indicatorOpacity.value = interpolate(
          progress,
          [0, 0.3],
          [1, 0],
          Extrapolate.CLAMP
        );
      }
    })
    .onEnd((event) => {
      // Dismiss if swiped down significantly or with high velocity
      const shouldDismiss = event.translationY > SCREEN_HEIGHT * 0.15 || event.velocityY > 400;
      
      if (shouldDismiss) {
        // Complete dismissal
        isDismissing.value = true;
        
        // Fade in black overlay smoothly
        blackOverlayOpacity.value = withTiming(1, {
          duration: 220,
          easing: Easing.in(Easing.cubic),
        });
        
        // Airbnb-level smooth spring for collapse
        const springConfig = {
          damping: 20,
          stiffness: 90,
          mass: 1.3,
          overshootClamping: false,
        };
        
        scaleX.value = withSpring(initialScaleX, springConfig);
        scaleY.value = withSpring(initialScaleY, springConfig);
        translateX.value = withSpring(barCenterX - SCREEN_WIDTH / 2, springConfig);
        translateY.value = withSpring(barCenterY - SCREEN_HEIGHT / 2, springConfig);
        borderRadius.value = withSpring(PILL_BORDER_RADIUS, springConfig);
        opacity.value = withTiming(0, {
          duration: 360,
          easing: Easing.bezier(0.4, 0, 1, 1),
        });
        overlayOpacity.value = withTiming(0, {
          duration: 360,
          easing: Easing.bezier(0.4, 0, 1, 1),
        }, () => {
          runOnJS(closeModal)();
        });
      } else {
        // Spring back to full screen with premium Airbnb feel
        const springConfig = {
          damping: 20,
          stiffness: 90,
          mass: 1.3,
          overshootClamping: false,
        };
        
        scaleX.value = withSpring(1, springConfig);
        scaleY.value = withSpring(1, springConfig);
        translateX.value = withSpring(0, springConfig);
        translateY.value = withSpring(0, springConfig);
        borderRadius.value = withSpring(FULL_SCREEN_BORDER_RADIUS, springConfig);
        opacity.value = withSpring(1, springConfig);
        overlayOpacity.value = withSpring(1, springConfig);
        blackOverlayOpacity.value = withSpring(0, {
          damping: 20,
          stiffness: 90,
          mass: 1.3,
        });
        indicatorOpacity.value = withSpring(1, springConfig);
      }
    });

  const animatedContainerStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { scaleX: scaleX.value },
        { scaleY: scaleY.value },
      ],
      borderRadius: borderRadius.value,
      opacity: opacity.value,
    };
  });

  const animatedOverlayStyle = useAnimatedStyle(() => {
    return {
      opacity: overlayOpacity.value,
    };
  });

  const animatedBlackOverlayStyle = useAnimatedStyle(() => {
    return {
      opacity: blackOverlayOpacity.value,
    };
  });

  const animatedIndicatorStyle = useAnimatedStyle(() => {
    return {
      opacity: indicatorOpacity.value,
      transform: [
        { translateY: indicatorTranslateY.value },
      ],
    };
  });

  // Buoy animated styles
  const buoy1Style = useAnimatedStyle(() => {
    return {
      transform: [
        { translateY: buoy1Y.value },
        { translateX: buoy1X.value },
      ],
    };
  });

  const buoy2Style = useAnimatedStyle(() => {
    return {
      transform: [
        { translateY: buoy2Y.value },
        { translateX: buoy2X.value },
      ],
    };
  });

  const buoy3Style = useAnimatedStyle(() => {
    return {
      transform: [
        { translateY: buoy3Y.value },
        { translateX: buoy3X.value },
      ],
    };
  });

  const buoy4Style = useAnimatedStyle(() => {
    return {
      transform: [
        { translateY: buoy4Y.value },
        { translateX: buoy4X.value },
      ],
    };
  });

  const buoy5Style = useAnimatedStyle(() => {
    return {
      transform: [
        { translateY: buoy5Y.value },
        { translateX: buoy5X.value },
      ],
    };
  });

  // Jet ski animated style
  const jetSkiStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { translateY: jetSkiY.value },
        { rotate: JET_SKI_STARTING.rotation }, // Point downward
      ],
    };
  });

  if (!visible) return null;

  // Buoy positions - creatively placed from bottom to top, not in a straight line
  // Bottom buoy: slightly left of center
  // Second buoy: right side, higher up
  // Third buoy: left side, even higher
  // Fourth buoy: center-right, higher
  // Top buoy: left-center, near the top
  const buoyPositions = [
    { bottom: SCREEN_HEIGHT * 0.10, left: SCREEN_WIDTH * 0.35, size: s(100) }, // Bottom - moved down a bit and to left
    { bottom: SCREEN_HEIGHT * 0.35, left: SCREEN_WIDTH * 0.38, size: s(90) }, // Second - moved up a bit and to left
    { bottom: SCREEN_HEIGHT * 0.48, left: SCREEN_WIDTH * 0.48, size: s(95) }, // Third - moved a tiny bit more to left
    { bottom: SCREEN_HEIGHT * 0.64, left: SCREEN_WIDTH * 0.52, size: s(92) }, // Fourth - moved to left
    { bottom: SCREEN_HEIGHT * 0.77, left: SCREEN_WIDTH * 0.22, size: s(98) }, // Top - moved a tiny tiny bit more to left
  ];

  return (
    <Modal
      visible={visible}
      transparent={true}
      animationType="none"
      onRequestClose={handleClose}
      statusBarTranslucent
    >
      <Animated.View style={[styles.overlay, animatedOverlayStyle]}>
        <GestureDetector gesture={panGesture}>
          <Animated.View style={[styles.container, animatedContainerStyle]}>
            <Image
              source={rewardsImageSource}
              style={styles.backgroundImage}
              resizeMode="cover"
              fadeDuration={0}
            />
            {/* Black overlay for cleaner animation */}
            <Animated.View
              style={[
                styles.blackOverlay,
                animatedBlackOverlayStyle,
              ]}
              pointerEvents="none"
            />
            {/* Swipe down indicator */}
            <Animated.View
              style={[
                styles.indicatorContainer,
                { paddingTop: insets.top + s(16) },
                animatedIndicatorStyle,
              ]}
              pointerEvents="none"
            >
              <View style={styles.indicatorHandle} />
              <Text style={styles.indicatorText}>Swipe down to close</Text>
            </Animated.View>
            {/* Buoys - creatively positioned along the river */}
            <Animated.View
              style={[
                styles.buoyImage,
                {
                  bottom: buoyPositions[0].bottom,
                  left: buoyPositions[0].left,
                  width: buoyPositions[0].size,
                  height: buoyPositions[0].size,
                },
                buoy1Style,
              ]}
              pointerEvents="none"
            >
              <Image source={buoysImageSource} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
            </Animated.View>
            <Animated.View
              style={[
                styles.buoyImage,
                {
                  bottom: buoyPositions[1].bottom,
                  left: buoyPositions[1].left,
                  width: buoyPositions[1].size,
                  height: buoyPositions[1].size,
                },
                buoy2Style,
              ]}
              pointerEvents="none"
            >
              <Image source={buoysImageSource} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
            </Animated.View>
            <Animated.View
              style={[
                styles.buoyImage,
                {
                  bottom: buoyPositions[2].bottom,
                  left: buoyPositions[2].left,
                  width: buoyPositions[2].size,
                  height: buoyPositions[2].size,
                },
                buoy3Style,
              ]}
              pointerEvents="none"
            >
              <Image source={buoysImageSource} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
            </Animated.View>
            <Animated.View
              style={[
                styles.buoyImage,
                {
                  bottom: buoyPositions[3].bottom,
                  left: buoyPositions[3].left,
                  width: buoyPositions[3].size,
                  height: buoyPositions[3].size,
                },
                buoy4Style,
              ]}
              pointerEvents="none"
            >
              <Image source={buoysImageSource} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
            </Animated.View>
            <Animated.View
              style={[
                styles.buoyImage,
                {
                  bottom: buoyPositions[4].bottom,
                  left: buoyPositions[4].left,
                  width: buoyPositions[4].size,
                  height: buoyPositions[4].size,
                },
                buoy5Style,
              ]}
              pointerEvents="none"
            >
              <Image source={buoysImageSource} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
            </Animated.View>
            {/* Jet ski at bottom */}
            <Animated.View style={[styles.jetSki, jetSkiStyle]} pointerEvents="none">
              <Image source={jetSkiImageSource} style={styles.jetSkiImage} resizeMode="contain" />
            </Animated.View>
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.25)',
  },
  blackOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000000',
    zIndex: 1,
  },
  container: {
    width: SCREEN_WIDTH,
    height: SCREEN_HEIGHT,
    overflow: 'hidden',
    backgroundColor: '#000000', // Prevent white flash
  },
  backgroundImage: {
    width: '100%',
    height: '100%',
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
  },
  indicatorContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 10,
  },
  indicatorHandle: {
    width: s(40),
    height: s(4),
    borderRadius: s(2),
    backgroundColor: 'rgba(255, 255, 255, 0.4)',
    marginBottom: s(8),
  },
  indicatorText: {
    fontSize: ms(12),
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.6)',
    letterSpacing: 0.5,
  },
  buoyImage: {
    position: 'absolute',
    zIndex: 5,
    shadowColor: Theme.colors.primaryBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: s(15),
    elevation: 10,
  },
  jetSki: {
    position: 'absolute',
    bottom: JET_SKI_STARTING.bottom,
    left: JET_SKI_STARTING.left,
    width: JET_SKI_STARTING.width,
    height: JET_SKI_STARTING.height,
    zIndex: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jetSkiImage: {
    width: '100%',
    height: '100%',
  },
});
