import React, { useEffect } from 'react';
import { StyleSheet, Dimensions } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  Easing,
  interpolate,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Stop, RadialGradient } from 'react-native-svg';

interface OrbitingRingProps {
  bookingCount: number;
  size: number; // Size of the profile photo container
  /**
   * Ring/SVG draws larger than the avatar. When the ring sits inside another pressable,
   * touches on the ring hit the SVG first and the parent never gets `onPress`. Set true so
   * the ring does not claim hits (e.g. Quick Picks host row, Meet host photo tap).
   */
  passThroughTouches?: boolean;
}

export type RingTier = {
  name: string;
  threshold: number;
  colors: string[];
  glowIntensity: number;
  speed: number;
};

export const RING_TIERS: RingTier[] = [
  {
    name: 'Water',
    threshold: 0,
    colors: ['#5DD5FF', '#00B4DB', '#0083B0'],
    glowIntensity: 0.8,
    speed: 3000,
  },
  {
    name: 'Plant',
    threshold: 3,
    colors: ['#00FF88', '#00CC6A', '#00AA55'],
    glowIntensity: 0.8,
    speed: 2800,
  },
  {
    name: 'Firework',
    threshold: 10,
    colors: ['#FF4500', '#FF6347', '#FF8C00'],
    glowIntensity: 0.9,
    speed: 2500,
  },
  {
    name: 'Gold',
    threshold: 25,
    colors: ['#FFD700', '#FFA500', '#FF8C00'],
    glowIntensity: 1.0,
    speed: 2200,
  },
  {
    name: 'Hurricane',
    threshold: 50,
    colors: ['#00CED1', '#808080', '#48D1CC'],
    glowIntensity: 1.2,
    speed: 1800,
  },
  {
    name: 'Ultraviolet',
    threshold: 100,
    colors: ['#8B00FF', '#000000', '#4169E1'],
    glowIntensity: 1.1,
    speed: 2000,
  },
  {
    name: 'Cosmic',
    threshold: 250,
    colors: ['#FF1493', '#00FFFF', '#FF00FF'],
    glowIntensity: 1.3,
    speed: 1500,
  },
  {
    name: 'Nebula',
    threshold: 500,
    colors: ['#000000', '#AA00FF', '#FF00FF', '#00BFFF'],
    glowIntensity: 1.5,
    speed: 1200,
  },
];

/** Public helper for UI that shows the same tier name/colors as the orbiting ring. */
export const getRingTierForBookings = (bookingCount: number): RingTier => {
  for (let i = RING_TIERS.length - 1; i >= 0; i--) {
    if (bookingCount >= RING_TIERS[i].threshold) {
      return RING_TIERS[i];
    }
  }
  return RING_TIERS[0];
};

export const OrbitingRing: React.FC<OrbitingRingProps> = ({
  bookingCount,
  size,
  passThroughTouches = false,
}) => {
  const rotation = useSharedValue(0);
  const bounce = useSharedValue(0.98);
  const ringTier = getRingTierForBookings(bookingCount);
  
  // Size prop is already scaled via s(140), so we use percentages directly
  // These percentages are calibrated to look good on iPhone 15 Pro and scale proportionally
  const offset = size * 0.085; // 8.5% spacing around profile picture (increased to fix top-left tightness)
  const ringThickness = size * 0.057; // 5.7% ring thickness  
  const outerGlowThickness = size * 0.007; // 0.7% outer glow thickness
  const outerGlowOffset = size * 0.014; // 1.4% outer glow radius offset
  
  const ringRadius = size / 2 + offset;
  const ringSize = size + (offset * 2) + (size * 0.375);
  // Mathematically perfect centering:
  // Profile picture center is at (size/2, size/2) in photoContainer coordinates
  // Ring container is positioned at ((size - ringSize)/2, (size - ringSize)/2)
  // SVG center must be at (ringSize/2, ringSize/2) within the SVG
  // This ensures: (size - ringSize)/2 + ringSize/2 = size/2 (perfect alignment)
  const profileCenter = size / 2;
  const center = ringSize / 2; // This will align with profileCenter when positioned correctly

  useEffect(() => {
    // Smooth continuous rotation
    rotation.value = withRepeat(
      withTiming(360, { 
        duration: 2000, // Slightly slower for smoother appearance
        easing: Easing.linear,
      }),
      -1,
      false
    );
    
    // Bounce in and out animation - smoother easing to not interfere with rotation
    bounce.value = withRepeat(
      withTiming(1.02, { 
        duration: 2500,
        easing: Easing.inOut(Easing.ease),
      }),
      -1,
      true
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { scale: bounce.value },
        { rotate: `${rotation.value}deg` },
      ],
    };
  });

  const renderRing = () => {
    const primaryColor = ringTier.colors[0];
    const secondaryColor = ringTier.colors[1] || primaryColor;
    const tertiaryColor = ringTier.colors[2] || secondaryColor;
    const quaternaryColor = ringTier.colors[3] || tertiaryColor;

    return (
      <Svg width={ringSize} height={ringSize} style={styles.svg}>
        <Defs>
          {/* Main gradient for the ring - simplified for smoother transitions */}
          <LinearGradient id={`ringGradient-${ringTier.name}`} x1="0%" y1="0%" x2="100%" y2="100%">
            {ringTier.colors.length === 4 ? (
              // For 4-color rings (Nebula), use smoother gradient with black on both sides
              [
                <Stop key="0" offset="0%" stopColor={primaryColor} stopOpacity="1" />,
                <Stop key="30" offset="30%" stopColor={secondaryColor} stopOpacity="1" />,
                <Stop key="60" offset="60%" stopColor={tertiaryColor} stopOpacity="1" />,
                <Stop key="90" offset="90%" stopColor={quaternaryColor} stopOpacity="1" />,
                <Stop key="100" offset="100%" stopColor={primaryColor} stopOpacity="1" />,
              ]
            ) : (
              // For 3-color rings, use standard gradient
              [
                <Stop key="0" offset="0%" stopColor={primaryColor} stopOpacity="1" />,
                <Stop key="50" offset="50%" stopColor={secondaryColor} stopOpacity="1" />,
                <Stop key="100" offset="100%" stopColor={tertiaryColor} stopOpacity="1" />,
              ]
            )}
          </LinearGradient>
        </Defs>
        
        {/* Subtle outer glow */}
        <Circle
          cx={center}
          cy={center}
          r={ringRadius + outerGlowOffset}
          fill="none"
          stroke={primaryColor}
          strokeWidth={outerGlowThickness}
          strokeLinecap="round"
          opacity={ringTier.glowIntensity * 0.25}
        />
        
        {/* Main ring with gradient - cleaner and smoother */}
        <Circle
          cx={center}
          cy={center}
          r={ringRadius}
          fill="none"
          stroke={`url(#ringGradient-${ringTier.name})`}
          strokeWidth={ringThickness}
          strokeLinecap="round"
          opacity={ringTier.glowIntensity}
        />
      </Svg>
    );
  };

  // Mathematically perfect centering calculation
  // Profile picture center: (size/2, size/2)
  // Ring container position: ((size - ringSize)/2, (size - ringSize)/2)
  // SVG center within container: (ringSize/2, ringSize/2)
  // Result: ring center = (size - ringSize)/2 + ringSize/2 = size/2 (matches profile center)
  const containerTop = (size - ringSize) / 2;
  const containerLeft = (size - ringSize) / 2;

  return (
    <Animated.View 
      pointerEvents={passThroughTouches ? 'none' : 'auto'}
      style={[
        styles.container, 
        { 
          width: ringSize, 
          height: ringSize,
          top: containerTop,
          left: containerLeft,
        }, 
        animatedStyle
      ]}
    >
      {renderRing()}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  svg: {
    width: '100%',
    height: '100%',
    position: 'absolute',
    top: 0,
    left: 0,
  },
  ringContainer: {
    position: 'absolute',
    backgroundColor: 'transparent',
  },
});

