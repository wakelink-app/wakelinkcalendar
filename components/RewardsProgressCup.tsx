import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
  withTiming,
  withSequence,
  withRepeat,
  interpolate,
  Extrapolate,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import { JetSkiIcon } from './JetSkiIcon';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';

const AnimatedSvg = Animated.createAnimatedComponent(Svg);

interface RewardTier {
  name: string;
  description: string;
}

const REWARD_TIERS: RewardTier[] = [
  { name: 'First Wave', description: 'Welcome to Wakelink Rewards!' },
  { name: 'Ocean Explorer', description: '5 rides completed' },
  { name: 'Wave Rider', description: '10 rides completed' },
  { name: 'Sea Master', description: '20 rides completed' },
  { name: 'Ocean Legend', description: '50 rides completed' },
];

interface RewardsProgressCupProps {
  initialProgress?: number;
  initialTierIndex?: number;
}

export const RewardsProgressCup: React.FC<RewardsProgressCupProps> = ({
  initialProgress = 0,
  initialTierIndex = 0,
}) => {
  // State
  const [gasCanHeight, setGasCanHeight] = useState(0);
  const [progress, setProgress] = useState(initialProgress);
  const [tierIndex, setTierIndex] = useState(initialTierIndex);
  const [showUnlockBanner, setShowUnlockBanner] = useState(false);
  const isUnlockingRef = useRef(false);

  // Shared values
  const waterAnim = useSharedValue(initialProgress);
  const unlockPulse = useSharedValue(0);
  const bob = useSharedValue(0);
  const waveTranslateX = useSharedValue(0);
  const waveOpacity = useSharedValue(0.6);
  const bannerOpacity = useSharedValue(0);

  // Measure container height
  const handleGasCanLayout = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    if (height > 0) {
      setGasCanHeight(height);
    }
  };

  // Idle bob animation (sinusoidal)
  useEffect(() => {
    bob.value = withRepeat(
      withTiming(1, {
        duration: 1600,
        easing: Easing.inOut(Easing.sin),
      }),
      -1,
      true
    );
  }, []);

  // Wave surface animation
  useEffect(() => {
    waveTranslateX.value = withRepeat(
      withTiming(1, {
        duration: 3000,
        easing: Easing.linear,
      }),
      -1,
      false
    );

    waveOpacity.value = withRepeat(
      withSequence(
        withTiming(0.8, { duration: 1500 }),
        withTiming(0.4, { duration: 1500 })
      ),
      -1,
      true
    );
  }, []);

  // Sync waterAnim with progress
  useEffect(() => {
    waterAnim.value = withSpring(progress, {
      damping: 18,
      stiffness: 140,
    });
  }, [progress]);

  // Handle unlock sequence
  const triggerUnlock = () => {
    if (isUnlockingRef.current) return;
    isUnlockingRef.current = true;

    // Show banner
    setShowUnlockBanner(true);
    bannerOpacity.value = withSequence(
      withTiming(1, { duration: 300 }),
      withTiming(1, { duration: 1200 }),
      withTiming(0, { duration: 300 }, () => {
        runOnJS(setShowUnlockBanner)(false);
      })
    );

    // Pulse animation
    unlockPulse.value = withSequence(
      withTiming(1, { duration: 250 }),
      withTiming(0, { duration: 450 })
    );

    // Drain animation after banner
    setTimeout(() => {
      waterAnim.value = withTiming(0, {
        duration: 750,
        easing: Easing.out(Easing.cubic),
      });
      
      // Reset progress and advance tier
      setTimeout(() => {
        setProgress(0);
        setTierIndex((prev) => Math.min(prev + 1, REWARD_TIERS.length - 1));
        waterAnim.value = 0;
        isUnlockingRef.current = false;
      }, 750);
    }, 1800);
  };

  // Check for unlock when progress reaches 1
  useEffect(() => {
    if (progress >= 1 && !isUnlockingRef.current) {
      // Small delay to let waterAnim spring to 1 first
      const timer = setTimeout(() => {
        if (!isUnlockingRef.current) {
          triggerUnlock();
        }
      }, 300);
      
      return () => clearTimeout(timer);
    }
  }, [progress]);

  // Complete ride handler (for testing)
  const completeRide = () => {
    triggerLightPress();
    const newProgress = Math.min(progress + 0.2, 1);
    setProgress(newProgress);
    
    // Animate water fill
    waterAnim.value = withSpring(newProgress, {
      damping: 18,
      stiffness: 140,
    });
  };

  // Jet ski position calculation
  const jetSkiHalfHeight = s(30); // Half height of jet ski icon
  const jetSkiY = useDerivedValue(() => {
    if (gasCanHeight === 0) return 0;
    
    const waterTopY = gasCanHeight * (1 - waterAnim.value);
    const bobOffset = interpolate(
      bob.value,
      [0, 1],
      [-3, 3],
      Extrapolate.CLAMP
    );
    
    // Clamp to container bounds (accounting for handle area at top)
    const minY = jetSkiHalfHeight;
    const maxY = gasCanHeight - jetSkiHalfHeight;
    const calculatedY = waterTopY - jetSkiHalfHeight + bobOffset;
    
    return Math.max(minY, Math.min(maxY, calculatedY));
  }, [gasCanHeight]);

  // Animated styles
  const waterStyle = useAnimatedStyle(() => {
    if (gasCanHeight === 0) return { height: 0 };
    
    return {
      height: gasCanHeight * waterAnim.value,
    };
  });

  const jetSkiStyle = useAnimatedStyle(() => {
    return {
      transform: [
        {
          translateY: jetSkiY.value,
        },
      ],
    };
  });

  const islandStyle = useAnimatedStyle(() => {
    const glowIntensity = unlockPulse.value;
    const baseOpacity = progress >= 1 ? 1 : 0.3;
    
    return {
      opacity: baseOpacity + glowIntensity * 0.7,
      transform: [
        {
          scale: 1 + glowIntensity * 0.1,
        },
      ],
    };
  });

  const waveStyle = useAnimatedStyle(() => {
    const translateX = interpolate(
      waveTranslateX.value,
      [0, 1],
      [-20, 20],
      Extrapolate.CLAMP
    );
    
    return {
      transform: [{ translateX }],
      opacity: waveOpacity.value,
    };
  });

  const bannerStyle = useAnimatedStyle(() => {
    return {
      opacity: bannerOpacity.value,
    };
  });

  const currentTier = REWARD_TIERS[Math.min(tierIndex, REWARD_TIERS.length - 1)];
  const progressPercent = Math.round(progress * 100);

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.tierName}>{currentTier.name}</Text>
        <Text style={styles.progressText}>{progressPercent}%</Text>
      </View>

      {/* Gas Can Container */}
      <View
        style={styles.gasCanContainer}
        onLayout={handleGasCanLayout}
      >
        {/* Gas Can Handle */}
        <View style={styles.handleContainer}>
          <Svg width="100%" height={s(50)} viewBox="0 0 200 50" style={styles.handleSvg}>
            <Path
              d="M40 10 Q60 0 100 0 T160 10 L160 25 Q150 30 140 30 L60 30 Q50 30 40 25 Z"
              fill="none"
              stroke={Theme.colors.glassBorder}
              strokeWidth={s(3)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>

        {/* Gas Can Spout/Nozzle */}
        <View style={styles.spoutContainer}>
          <Svg width={s(30)} height={s(20)} viewBox="0 0 30 20" style={styles.spoutSvg}>
            <Path
              d="M5 0 L25 0 Q30 0 30 5 L30 15 Q30 20 25 20 L5 20 Q0 20 0 15 L0 5 Q0 0 5 0 Z"
              fill={Theme.colors.glassBorder}
              opacity={0.6}
            />
          </Svg>
        </View>

        {/* Island Silhouette at top (inside can) */}
        <Animated.View style={[styles.islandContainer, islandStyle]}>
          <Svg width="100%" height={s(50)} viewBox="0 0 200 50" style={styles.islandSvg}>
            <Path
              d="M0 50 Q50 35 100 40 T200 45 L200 50 Z"
              fill={Theme.colors.lightGold}
              opacity={0.6}
            />
            <Path
              d="M20 50 Q60 30 120 35 T200 45 L200 50 Z"
              fill={Theme.colors.softGold}
              opacity={0.4}
            />
          </Svg>
        </Animated.View>

        {/* Water Fill */}
        <Animated.View style={[styles.waterFill, waterStyle]}>
          <LinearGradient
            colors={[Theme.colors.secondaryBlue, Theme.colors.primaryBlue, Theme.colors.neonBlue]}
            style={StyleSheet.absoluteFill}
            start={{ x: 0, y: 1 }}
            end={{ x: 0, y: 0 }}
          />
          
          {/* Water Surface Wave - positioned at top of water fill */}
          <Animated.View
            style={[
              styles.waveSurface,
              waveStyle,
            ]}
            pointerEvents="none"
          >
            <Svg width="100%" height={s(16)} viewBox="0 0 200 16" style={styles.waveSvg}>
              <Path
                d="M0 8 Q50 4 100 8 T200 8 L200 16 L0 16 Z"
                fill={Theme.colors.neonBlue}
                opacity={0.5}
              />
            </Svg>
          </Animated.View>
        </Animated.View>

        {/* Jet Ski floating on water */}
        {gasCanHeight > 0 && (
          <Animated.View
            style={[
              styles.jetSkiContainer,
              jetSkiStyle,
            ]}
            pointerEvents="none"
          >
            <JetSkiIcon size={s(60)} />
          </Animated.View>
        )}

        {/* Gas Can Border/Glow */}
        <View style={styles.gasCanBorder} />
        
        {/* Gas Can Label Area (optional decorative element) */}
        <View style={styles.labelArea} />
      </View>

      {/* Unlock Banner */}
      {showUnlockBanner && (
        <Animated.View style={[styles.unlockBanner, bannerStyle]}>
          <Text style={styles.unlockTitle}>Unlocked!</Text>
          <Text style={styles.unlockSubtitle}>{currentTier.name}</Text>
        </Animated.View>
      )}

      {/* Test Button */}
      <TouchableOpacity
        style={styles.completeButton}
        onPress={completeRide}
        activeOpacity={0.7}
      >
        <Text style={styles.completeButtonText}>Complete Ride (+20%)</Text>
      </TouchableOpacity>

      {/* Tier Description */}
      <Text style={styles.tierDescription}>{currentTier.description}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingHorizontal: s(32),
    paddingVertical: s(24),
  },
  header: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: s(24),
  },
  tierName: {
    fontSize: ms(24),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  progressText: {
    fontSize: ms(20),
    fontWeight: '600',
    color: Theme.colors.lightGold,
  },
  gasCanContainer: {
    width: s(180),
    height: s(420),
    borderRadius: s(12), // More angular, less rounded
    borderTopLeftRadius: s(8), // Even sharper at top corners
    borderTopRightRadius: s(8),
    borderBottomLeftRadius: s(16), // Slightly more rounded at bottom
    borderBottomRightRadius: s(16),
    backgroundColor: 'rgba(0, 0, 0, 0.2)',
    borderWidth: s(2),
    borderColor: Theme.colors.glassBorder,
    overflow: 'hidden',
    position: 'relative',
    // Subtle glow
    shadowColor: Theme.colors.primaryBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.3,
    shadowRadius: s(20),
    elevation: 8,
  },
  gasCanBorder: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: s(12),
    borderTopLeftRadius: s(8),
    borderTopRightRadius: s(8),
    borderBottomLeftRadius: s(16),
    borderBottomRightRadius: s(16),
    borderWidth: s(2),
    borderColor: Theme.colors.primaryBlue,
    opacity: 0.4,
    pointerEvents: 'none',
  },
  handleContainer: {
    position: 'absolute',
    top: s(-15),
    left: s(20),
    right: s(20),
    height: s(50),
    zIndex: 20,
    pointerEvents: 'none',
  },
  handleSvg: {
    width: '100%',
    height: '100%',
  },
  spoutContainer: {
    position: 'absolute',
    top: s(8),
    right: s(15),
    width: s(30),
    height: s(20),
    zIndex: 15,
    pointerEvents: 'none',
  },
  spoutSvg: {
    width: '100%',
    height: '100%',
  },
  labelArea: {
    position: 'absolute',
    top: s(50),
    left: s(20),
    right: s(20),
    height: s(80),
    borderWidth: s(1),
    borderColor: Theme.colors.glassBorder,
    borderStyle: 'dashed',
    borderRadius: s(8),
    opacity: 0.2,
    pointerEvents: 'none',
  },
  waterFill: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    width: '100%',
    borderBottomLeftRadius: s(14), // Match gas can bottom radius
    borderBottomRightRadius: s(14),
    overflow: 'hidden',
  },
  waveSurface: {
    position: 'absolute',
    top: -s(8), // Position at top of water, slightly overlapping for smooth edge
    left: 0,
    right: 0,
    width: '100%',
    height: s(16),
  },
  waveSvg: {
    width: '100%',
    height: '100%',
  },
  jetSkiContainer: {
    position: 'absolute',
    left: '50%',
    width: s(60),
    height: s(60),
    marginLeft: -s(30),
    alignItems: 'center',
    justifyContent: 'center',
  },
  islandContainer: {
    position: 'absolute',
    top: s(30), // Below handle and spout
    left: 0,
    right: 0,
    height: s(50),
    zIndex: 10,
  },
  islandSvg: {
    width: '100%',
    height: '100%',
  },
  unlockBanner: {
    position: 'absolute',
    top: s(100),
    left: s(32),
    right: s(32),
    backgroundColor: 'rgba(0, 0, 0, 0.85)',
    borderRadius: s(20),
    padding: s(20),
    alignItems: 'center',
    borderWidth: s(2),
    borderColor: Theme.colors.lightGold,
    zIndex: 1000,
    // Glow effect
    shadowColor: Theme.colors.lightGold,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: s(20),
    elevation: 20,
  },
  unlockTitle: {
    fontSize: ms(28),
    fontWeight: '800',
    color: Theme.colors.lightGold,
    marginBottom: s(8),
    letterSpacing: -0.5,
  },
  unlockSubtitle: {
    fontSize: ms(18),
    fontWeight: '600',
    color: Theme.colors.textPrimary,
  },
  completeButton: {
    marginTop: s(32),
    backgroundColor: Theme.colors.primaryBlue,
    paddingHorizontal: s(32),
    paddingVertical: s(16),
    borderRadius: s(16),
    borderWidth: s(1),
    borderColor: Theme.colors.neonBlue,
    // Glow
    shadowColor: Theme.colors.primaryBlue,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: s(12),
    elevation: 8,
  },
  completeButtonText: {
    fontSize: ms(16),
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  tierDescription: {
    marginTop: s(16),
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    textAlign: 'center',
  },
});

