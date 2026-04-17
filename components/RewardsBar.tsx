import React, { useEffect, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { BlurView } from 'expo-blur';
import { Ionicons } from '@expo/vector-icons';
import { router, usePathname, useSegments } from 'expo-router';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withSpring,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { Theme } from '../constants/Theme';
import { s, ms } from '../utils/scale';
import { useHapticPress } from '../hooks/useHapticPress';

interface OwnerHubBarProps {
  onPress?: () => void;
  isVisible?: boolean;
}

export const OwnerHubBar: React.FC<OwnerHubBarProps> = ({ onPress, isVisible = false }) => {
  const pathname = usePathname();
  const segments = useSegments();
  const prevPathnameRef = useRef(pathname);
  const isReturningFromOwnerHubRef = useRef(false);

  // Nav bar is at bottom: s(20) with height: s(70), so it goes from bottom: s(20) to s(90)
  // Owner hub bar is at bottom: s(102), so it's 12 points above nav bar top
  const opacity = useSharedValue(0);
  const scale = useSharedValue(0.85); // Start zoomed out for snap zoom effect

  // Navigation function that will be called after animation
  const performNavigation = () => {
    if (onPress) {
      onPress();
      return;
    }
    router.push('/owner-hub');
  };

  const handlePress = useHapticPress(() => {
    // Trigger snap zoom fade animation that coordinates with page transition
    // Quick zoom in, then zoom out and fade - page will zoom in from this position
    scale.value = withTiming(1.2, {
      duration: 150,
      easing: Easing.out(Easing.cubic),
    }, () => {
      // Zoom out and fade - this creates the "bar expanding into page" effect
      scale.value = withTiming(0.2, {
        duration: 250,
        easing: Easing.in(Easing.cubic),
      });
      opacity.value = withTiming(0, {
        duration: 200,
        easing: Easing.in(Easing.cubic),
      }, () => {
        // Navigate immediately - the page transition will continue the zoom effect
        runOnJS(performNavigation)();
      });
    });
  });

  useEffect(() => {
    // Detect if we're returning from owner hub screen
    const wasOnOwnerHub = prevPathnameRef.current === '/owner-hub';
    const isNowOnHome = pathname === '/(tabs)' || pathname === '/(tabs)/' || pathname === '/' || 
                        (segments[0] === '(tabs)' && (segments.length === 1 || segments[segments.length - 1] === 'index'));
    const isOnOwnerHub = pathname === '/owner-hub';
    
    // If opening owner hub, keep bar visible (just slightly fade it)
    if (isOnOwnerHub && opacity.value > 0) {
      // Slightly fade the bar when owner hub opens, but keep it visible
      opacity.value = withTiming(0.6, {
        duration: 200,
        easing: Easing.out(Easing.ease),
      });
    }
    
    // If returning from owner hub to home
    if (wasOnOwnerHub && isNowOnHome) {
      isReturningFromOwnerHubRef.current = true;
      // Reset scale to normal size and fade bar back to full opacity
      scale.value = withTiming(1, {
        duration: 300,
        easing: Easing.out(Easing.ease),
      });
      opacity.value = withTiming(1, {
        duration: 300,
        easing: Easing.out(Easing.ease),
      });
    }
    
    prevPathnameRef.current = pathname;
  }, [pathname, segments]);

  useEffect(() => {
    if (isVisible) {
      // Check if we're returning from owner hub screen
      if (isReturningFromOwnerHubRef.current) {
        // Bar should already be visible (just faded), so just ensure full opacity and normal scale
        // The fade-in and scale reset are handled in the pathname effect above
        isReturningFromOwnerHubRef.current = false;
        // Ensure scale is reset to 1 in case it wasn't already
        if (scale.value !== 1) {
          scale.value = 1;
        }
      } else {
        // Check if bar is already visible (opacity > 0.5 means it's showing)
        const isAlreadyVisible = opacity.value > 0.5;
        
        if (!isAlreadyVisible) {
          // Normal appearance - reset to starting state (zoomed out and transparent)
          opacity.value = 0;
          scale.value = 0.85;
          
          // Wait 2 seconds, then animate in with clean snap zoom fade-in
          const timer = setTimeout(() => {
            // Clean snap zoom with fade - snappy and smooth
            scale.value = withTiming(1, {
              duration: 350,
              easing: Easing.out(Easing.cubic), // Clean snap feel
            });
            opacity.value = withTiming(1, {
              duration: 350,
              easing: Easing.out(Easing.cubic), // Match zoom timing
            });
          }, 2000);

          return () => clearTimeout(timer);
        } else {
          // If already visible, ensure scale is at 1 (normal size)
          if (scale.value !== 1) {
            scale.value = withTiming(1, {
              duration: 200,
              easing: Easing.out(Easing.ease),
            });
          }
        }
      }
    } else {
      // Only animate out when actually switching tabs (not when owner hub opens)
      // Check if we're on owner hub page - if so, don't hide (just fade slightly)
      const isOnOwnerHub = pathname === '/owner-hub';
      
      if (!isOnOwnerHub) {
        // Actually switching tabs - animate out with zoom fade
        opacity.value = withTiming(0, {
          duration: 200,
          easing: Easing.in(Easing.ease),
        });
        scale.value = withTiming(0.85, {
          duration: 200,
          easing: Easing.in(Easing.ease),
        });
      }
      // If on owner hub page, bar stays visible (handled by isVisible being true)
    }
  }, [isVisible, pathname, segments]);

  const animatedStyle = useAnimatedStyle(() => {
    return {
      transform: [
        { scale: scale.value },
      ],
      opacity: opacity.value,
    };
  });

  return (
    <Animated.View style={[styles.container, animatedStyle]} pointerEvents="box-none">
      <TouchableOpacity
        onPress={handlePress}
        activeOpacity={0.85}
        style={styles.touchable}
      >
        <BlurView
          intensity={80}
          tint="dark"
          style={styles.blurView}
        >
          <View style={styles.content}>
            <Ionicons name="business-outline" size={s(14)} color="#FFFFFF" style={styles.icon} />
            <Text style={styles.title}>Owner Hub</Text>
          </View>
        </BlurView>
      </TouchableOpacity>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    alignSelf: 'center',
    width: '50%',
    bottom: s(102), // Tab bar is at bottom: s(20) with height: s(70), so this is s(20 + 70 + 12) for 12px gap
    zIndex: 5, // Lower than nav bar so it can slide from behind
  },
  touchable: {
    borderRadius: s(20),
    overflow: 'hidden',
  },
  blurView: {
    borderRadius: s(20),
    overflow: 'hidden',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.85)', // Black glass
    borderWidth: s(1.5),
    borderColor: '#00FF88', // Electric mint / Miami money green
    borderRadius: s(16),
    paddingVertical: s(8),
    paddingHorizontal: s(12),
    shadowColor: '#00FF88', // Electric mint green glow
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.85, // Strong glow at 85% opacity
    shadowRadius: s(10),
    elevation: 8,
  },
  icon: {
    marginRight: s(8),
  },
  title: {
    fontSize: ms(13),
    fontWeight: '700',
    color: '#FFFFFF', // White
  },
});
