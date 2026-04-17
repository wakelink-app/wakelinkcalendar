import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  LayoutChangeEvent,
  Dimensions,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withSequence,
  withRepeat,
  interpolate,
  Extrapolate,
  Easing,
  runOnJS,
  useDerivedValue,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Path, Circle } from 'react-native-svg';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { triggerLightPress } from '../utils/haptics';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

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

interface RewardsWaterGaugeProps {
  initialProgress?: number;
  initialTierIndex?: number;
}

export const RewardsWaterGauge: React.FC<RewardsWaterGaugeProps> = ({
  initialProgress = 0,
  initialTierIndex = 0,
}) => {
  // State
  const [gaugeSize, setGaugeSize] = useState(0);
  const [progress, setProgress] = useState(initialProgress);
  const [tierIndex, setTierIndex] = useState(initialTierIndex);
  const [showUnlockBanner, setShowUnlockBanner] = useState(false);
  const isUnlockingRef = useRef(false);

  // Shared values
  const waterLevel = useSharedValue(initialProgress);
  const handRotation = useSharedValue(initialProgress); // 0 to 1 maps to 180° to 0°
  const unlockPulse = useSharedValue(0);
  const waveOffset = useSharedValue(0);
  const waveOpacity = useSharedValue(0.6);
  const bannerOpacity = useSharedValue(0);
  const rippleScale = useSharedValue(1);

  // Measure gauge container
  const handleGaugeLayout = (event: LayoutChangeEvent) => {
    const { width } = event.nativeEvent.layout;
    if (width > 0) {
      setGaugeSize(width);
    }
  };

  // Wave animation (continuous)
  useEffect(() => {
    waveOffset.value = withRepeat(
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

  // Ripple effect when water level changes
  useEffect(() => {
    rippleScale.value = withSequence(
      withTiming(1.1, { duration: 300, easing: Easing.out(Easing.ease) }),
      withTiming(1, { duration: 300, easing: Easing.in(Easing.ease) })
    );
  }, [progress]);

  // Sync waterLevel and handRotation with progress
  useEffect(() => {
    waterLevel.value = withSpring(progress, {
      damping: 18,
      stiffness: 140,
    });
    handRotation.value = withSpring(progress, {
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
      waterLevel.value = withTiming(0, {
        duration: 750,
        easing: Easing.out(Easing.cubic),
      });
      
      // Reset progress and advance tier
      setTimeout(() => {
        setProgress(0);
        setTierIndex((prev) => Math.min(prev + 1, REWARD_TIERS.length - 1));
        waterLevel.value = 0;
        handRotation.value = 0;
        isUnlockingRef.current = false;
      }, 750);
    }, 1800);
  };

  // Check for unlock when progress reaches 1
  useEffect(() => {
    if (progress >= 1 && !isUnlockingRef.current) {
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
    
    // Animate water fill and hand rotation
    waterLevel.value = withSpring(newProgress, {
      damping: 18,
      stiffness: 140,
    });
    handRotation.value = withSpring(newProgress, {
      damping: 18,
      stiffness: 140,
    });
  };

  // Gauge dimensions
  const GAUGE_SIZE = Math.min(SCREEN_WIDTH * 0.75, s(320));
  const CENTER_X = GAUGE_SIZE / 2;
  const CENTER_Y = GAUGE_SIZE / 2;
  const RADIUS = GAUGE_SIZE * 0.4;
  const STROKE_WIDTH = s(12);
  const SEMI_CIRCLE_HEIGHT = GAUGE_SIZE * 0.5;

  // Calculate hand rotation angle
  // Semi-circle arc goes from left (180°) to right (0°)
  // Hand should follow this arc: start at left (180°) when progress is 0, end at right (0°) when progress is 1
  const handAngle = useDerivedValue(() => {
    // Interpolate from Math.PI (180°, left) to 0 (0°, right)
    return Math.PI - (Math.PI * handRotation.value);
  });

  // Calculate water fill height based on hand position
  // Water fills from bottom up to where the hand is pointing
  // The hand rotates along the semi-circle arc, and water fills proportionally
  const waterFillHeight = useDerivedValue(() => {
    // Water fills based on progress: 0% = empty, 100% = full
    // The semi-circle is at CENTER_Y, water container is below it
    // Water should fill from bottom (CENTER_Y + RADIUS) up proportionally
    return SEMI_CIRCLE_HEIGHT * waterLevel.value;
  });

  // Calculate water surface Y position (from bottom of semi-circle)
  const waterSurfaceY = useDerivedValue(() => {
    return CENTER_Y + SEMI_CIRCLE_HEIGHT - waterFillHeight.value;
  });

  // Animated styles
  const waterFillStyle = useAnimatedStyle(() => {
    const height = waterFillHeight.value;
    const top = waterSurfaceY.value;
    
    return {
      height: height,
      top: top,
      opacity: waterLevel.value > 0 ? 1 : 0,
    };
  });

  const waveStyle = useAnimatedStyle(() => {
    const translateX = interpolate(
      waveOffset.value,
      [0, 1],
      [-30, 30],
      Extrapolate.CLAMP
    );
    
    return {
      transform: [{ translateX }],
      opacity: waveOpacity.value,
    };
  });

  const gaugePulseStyle = useAnimatedStyle(() => {
    const pulse = unlockPulse.value;
    return {
      transform: [{ scale: 1 + pulse * 0.05 }],
      opacity: 1 - pulse * 0.2,
    };
  });

  const rippleStyle = useAnimatedStyle(() => {
    return {
      transform: [{ scale: rippleScale.value }],
    };
  });

  // Hand rotation style
  const handStyle = useAnimatedStyle(() => {
    const angle = handAngle.value;
    return {
      transform: [
        { translateX: CENTER_X },
        { translateY: CENTER_Y },
        { rotate: `${angle}rad` },
        { translateX: -CENTER_X },
        { translateY: -CENTER_Y },
      ],
    };
  });

  const bannerStyle = useAnimatedStyle(() => {
    return {
      opacity: bannerOpacity.value,
    };
  });

  const currentTier = REWARD_TIERS[Math.min(tierIndex, REWARD_TIERS.length - 1)];
  const progressPercent = Math.round(progress * 100);

  // Semi-circle path for gauge
  const gaugePath = `M ${CENTER_X - RADIUS} ${CENTER_Y} A ${RADIUS} ${RADIUS} 0 0 1 ${CENTER_X + RADIUS} ${CENTER_Y}`;

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.tierName}>{currentTier.name}</Text>
        <Text style={styles.progressText}>{progressPercent}%</Text>
      </View>

      {/* Gauge Container */}
      <View
        style={[styles.gaugeContainer, { width: GAUGE_SIZE, height: GAUGE_SIZE }]}
        onLayout={handleGaugeLayout}
      >
        <Svg width={GAUGE_SIZE} height={GAUGE_SIZE} style={styles.gaugeSvg}>
          {/* Background gauge track (semi-circle) */}
          <Path
            d={gaugePath}
            fill="none"
            stroke="rgba(255, 255, 255, 0.1)"
            strokeWidth={STROKE_WIDTH}
            strokeLinecap="round"
          />

          {/* Progress markers (decorative ticks) */}
          {[0, 0.25, 0.5, 0.75, 1].map((marker, index) => {
            const angle = Math.PI - (Math.PI * marker);
            const x1 = CENTER_X + (RADIUS - STROKE_WIDTH / 2 - s(8)) * Math.cos(angle);
            const y1 = CENTER_Y + (RADIUS - STROKE_WIDTH / 2 - s(8)) * Math.sin(angle);
            const x2 = CENTER_X + (RADIUS + STROKE_WIDTH / 2 + s(4)) * Math.cos(angle);
            const y2 = CENTER_Y + (RADIUS + STROKE_WIDTH / 2 + s(4)) * Math.sin(angle);
            
            return (
              <Path
                key={index}
                d={`M ${x1} ${y1} L ${x2} ${y2}`}
                stroke={Theme.colors.glassBorder}
                strokeWidth={s(1.5)}
                opacity={0.3}
                strokeLinecap="round"
              />
            );
          })}
        </Svg>

        {/* Gauge border (semi-circle) - animated pulse - separate layer */}
        <Animated.View style={[StyleSheet.absoluteFill, gaugePulseStyle]} pointerEvents="none">
          <Svg width={GAUGE_SIZE} height={GAUGE_SIZE}>
            <Path
              d={gaugePath}
              fill="none"
              stroke={Theme.colors.primaryBlue}
              strokeWidth={STROKE_WIDTH}
              strokeLinecap="round"
              opacity={0.6}
            />
          </Svg>
        </Animated.View>

        {/* Center circle (pivot point) - separate layer */}
        <Animated.View style={[StyleSheet.absoluteFill, rippleStyle]} pointerEvents="none">
          <Svg width={GAUGE_SIZE} height={GAUGE_SIZE}>
            <Circle
              cx={CENTER_X}
              cy={CENTER_Y}
              r={s(8)}
              fill={Theme.colors.lightGold}
              opacity={0.8}
            />
          </Svg>
        </Animated.View>

        {/* Hand/Pointer - rotates based on progress */}
        <Animated.View style={[StyleSheet.absoluteFill, handStyle]} pointerEvents="none">
          <Svg width={GAUGE_SIZE} height={GAUGE_SIZE}>
            {/* Hand shape - realistic pointing hand */}
            {/* Pointer finger - extends outward */}
            <Path
              d={`M ${CENTER_X + s(8)} ${CENTER_Y - s(5)} L ${CENTER_X + RADIUS * 0.7} ${CENTER_Y - s(8)} L ${CENTER_X + RADIUS * 0.8} ${CENTER_Y - s(12)} L ${CENTER_X + RADIUS * 0.85} ${CENTER_Y - s(16)} L ${CENTER_X + RADIUS * 0.82} ${CENTER_Y - s(18)} L ${CENTER_X + RADIUS * 0.75} ${CENTER_Y - s(16)} L ${CENTER_X + RADIUS * 0.65} ${CENTER_Y - s(10)} Z`}
              fill={Theme.colors.lightGold}
              stroke={Theme.colors.softGold}
              strokeWidth={s(1.5)}
              strokeLinejoin="round"
            />
            {/* Thumb - curves inward */}
            <Path
              d={`M ${CENTER_X - s(5)} ${CENTER_Y + s(8)} Q ${CENTER_X + s(2)} ${CENTER_Y + s(5)} ${CENTER_X + s(6)} ${CENTER_Y - s(2)}`}
              fill="none"
              stroke={Theme.colors.softGold}
              strokeWidth={s(2)}
              strokeLinecap="round"
            />
            {/* Hand base/palm - centered at pivot */}
            <Circle
              cx={CENTER_X}
              cy={CENTER_Y}
              r={s(12)}
              fill={Theme.colors.lightGold}
              opacity={0.9}
            />
            {/* Hand outline for definition */}
            <Circle
              cx={CENTER_X}
              cy={CENTER_Y}
              r={s(12)}
              fill="none"
              stroke={Theme.colors.softGold}
              strokeWidth={s(1.5)}
              opacity={0.7}
            />
          </Svg>
        </Animated.View>

        {/* Water fill - positioned absolutely within semi-circle bounds */}
        <View
          style={[
            styles.waterContainer,
            {
              width: RADIUS * 2,
              height: SEMI_CIRCLE_HEIGHT,
              left: CENTER_X - RADIUS,
              top: CENTER_Y,
              borderRadius: RADIUS,
              borderTopLeftRadius: 0,
              borderTopRightRadius: 0,
            },
          ]}
          pointerEvents="none"
        >
          <Animated.View style={[styles.waterFill, waterFillStyle]}>
            <LinearGradient
              colors={[Theme.colors.secondaryBlue, Theme.colors.primaryBlue, Theme.colors.neonBlue]}
              style={StyleSheet.absoluteFill}
              start={{ x: 0, y: 1 }}
              end={{ x: 0, y: 0 }}
            />
            
            {/* Wave effect at water surface */}
            <Animated.View
              style={[
                styles.waveSurface,
                waveStyle,
                {
                  top: -s(8),
                },
              ]}
              pointerEvents="none"
            >
              <Svg width={RADIUS * 2} height={s(20)} viewBox={`0 0 ${RADIUS * 2} 20`}>
                <Path
                  d={`M 0 10 Q ${RADIUS} 6 ${RADIUS * 2} 10 L ${RADIUS * 2} 20 L 0 20 Z`}
                  fill={Theme.colors.neonBlue}
                  opacity={0.5}
                />
              </Svg>
            </Animated.View>
          </Animated.View>
        </View>

        {/* Center text showing progress */}
        <View style={styles.centerTextContainer}>
          <Text style={styles.centerProgressText}>{progressPercent}%</Text>
          <Text style={styles.centerLabelText}>Complete</Text>
        </View>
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
    marginBottom: s(32),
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
  gaugeContainer: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: s(24),
  },
  gaugeSvg: {
    position: 'absolute',
  },
  waterContainer: {
    position: 'absolute',
    overflow: 'hidden',
  },
  waterFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    width: '100%',
    borderBottomLeftRadius: s(160),
    borderBottomRightRadius: s(160),
  },
  waveSurface: {
    position: 'absolute',
    left: 0,
    right: 0,
    width: '100%',
    height: s(20),
  },
  centerTextContainer: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    top: '50%',
    marginTop: -s(30),
  },
  centerProgressText: {
    fontSize: ms(36),
    fontWeight: '800',
    color: Theme.colors.lightGold,
    letterSpacing: -1,
  },
  centerLabelText: {
    fontSize: ms(14),
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    marginTop: s(4),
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
