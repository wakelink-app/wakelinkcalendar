import React, { useCallback, useState, useEffect } from 'react';
import { Tabs, usePathname, useRouter, useSegments } from 'expo-router';
import { View } from 'react-native';
import { Theme } from '../../constants/Theme';
import { alert } from '../../utils/alert';
import Svg, { Path, Circle } from 'react-native-svg';
import { BlurView } from 'expo-blur';
import { useScrollToTop } from '../../contexts/ScrollToTopContext';
import { triggerLightPress } from '../../utils/haptics';
import { s, ms } from '../../utils/scale';
import { OwnerHubBar } from '../../components/RewardsBar';
import { supabase } from '../../utils/supabase';
import { isProfileComplete, getCachedOwnerSubscriptionActive } from '../../utils/profileCache';
import { getCachedBoatingLicense } from '../../utils/licensesCache';
import { getCachedPaymentMethodsCount } from '../../utils/paymentMethodCache';
import { OnboardingGuideOverlay } from '../../components/OnboardingGuideOverlay';
import { useOnboardingGuide } from '../../contexts/OnboardingGuideContext';
import AsyncStorage from '@react-native-async-storage/async-storage';

export default function TabsLayout() {
  const { scrollToTop } = useScrollToTop();
  const pathname = usePathname();
  const segments = useSegments();
  const router = useRouter();
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [hasOwnerHubAccess, setHasOwnerHubAccess] = useState(false);
  const onboardingGuide = useOnboardingGuide();

  // Re-check subscription/trial when logged in or when navigating (cache updates after subscribe)
  useEffect(() => {
    if (!isLoggedIn) {
      setHasOwnerHubAccess(false);
      return;
    }
    setHasOwnerHubAccess(getCachedOwnerSubscriptionActive());
    const t = setTimeout(() => setHasOwnerHubAccess(getCachedOwnerSubscriptionActive()), 600);
    return () => clearTimeout(t);
  }, [isLoggedIn, pathname]);

  // Check if we're on the home page or owner hub page (owner hub is a modal, so keep bar visible)
  const isHomePage = React.useMemo(() => {
    // If on owner hub page, consider it as "home" for bar visibility
    if (pathname === '/owner-hub') {
      return true;
    }
    
    if (segments[0] === '(tabs)') {
      if (segments.length >= 2) {
        return segments[segments.length - 1] === 'index';
      }
      return true; // Default to home if no specific tab
    }
    return pathname === '/(tabs)' || pathname === '/(tabs)/' || pathname === '/';
  }, [segments, pathname]);

  // Check authentication state
  useEffect(() => {
    const checkAuth = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setIsLoggedIn(!!session);
    };

    checkAuth();

    // Listen to auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsLoggedIn(!!session);
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // When landing on tabs from onboarding, start the guide
  useEffect(() => {
    AsyncStorage.getItem('fromOnboarding').then((v) => {
      if (v === 'true' && onboardingGuide) {
        onboardingGuide.setStep('profile');
      }
    });
  }, [onboardingGuide]);

  const handleTabPress = useCallback((routeName: string, e: any) => {
    triggerLightPress();
    
    // Get current tab from segments (more reliable than pathname parsing)
    // segments will be like ['(tabs)', 'index'] or ['(tabs)', 'bookings'], etc.
    let currentTab: string | undefined;
    
    // Check segments first (most reliable)
    if (segments[0] === '(tabs)') {
      if (segments.length >= 2) {
        // Safe to access segments[1] because we checked length >= 2
        currentTab = segments[segments.length - 1] as string;
      } else {
        currentTab = 'index';
      }
    } else {
      // Fallback to pathname parsing
      if (pathname === '/(tabs)' || pathname === '/(tabs)/' || pathname === '/') {
        currentTab = 'index';
      } else {
        const match = pathname?.match(/\(tabs\)\/([^/]+)/);
        currentTab = match?.[1];
      }
    }
    
    // If we're tapping the already active tab, scroll to top
    if (currentTab === routeName) {
      e.preventDefault();
      scrollToTop(routeName);
      return;
    }

    // Check if we're navigating away from profile tab
    if (currentTab === 'profile' && routeName !== 'profile') {
      if (isLoggedIn) {
        // Onboarding: block tab switch until license + payment complete
        if (onboardingGuide?.shouldShowGuide && onboardingGuide?.step === 'licenses') {
          const hasLicense = getCachedBoatingLicense() !== null;
          const hasPayment = getCachedPaymentMethodsCount() > 0;
          if (!hasLicense || !hasPayment) {
            e.preventDefault();
            alert(
              'Almost there',
              'Add your boating license and payment method in Command before browsing.',
              [{ text: 'OK' }]
            );
            return;
          }
        }
        // General profile completeness (name, username, etc.)
        const profileCheck = isProfileComplete();
        if (!profileCheck.complete) {
          e.preventDefault();
          const missingFieldsText = profileCheck.missingFields.join(', ');
          alert(
            'Profile Incomplete',
            `Please complete your profile before navigating away. Missing fields: ${missingFieldsText}. Go to Edit Profile to fill in the required information.`,
            [{ text: 'OK' }]
          );
          return;
        }
      }
    }
    
    // If no current tab detected, navigate to the target tab
    if (!currentTab) {
      e.preventDefault();
      const targetPath = routeName === 'index' ? '/(tabs)' : `/(tabs)/${routeName}`;
      router.push(targetPath as any);
    }
  }, [pathname, segments, router, scrollToTop, isLoggedIn, onboardingGuide]);

  return (
    <View style={{ flex: 1, backgroundColor: Theme.colors.backgroundTinge }}>
      <Tabs
        screenOptions={{
          headerShown: false,
          /** Keep tabs mounted so Home/Bookings/Profile do not remount → no splash-style fades or white frames. */
          lazy: false,
          tabBarBackground: () => (
            <BlurView
              intensity={80}
              tint="dark"
              style={{
                flex: 1,
                borderRadius: s(32),
                overflow: 'hidden',
              }}
            />
          ),
          tabBarStyle: {
            backgroundColor: 'rgba(0, 0, 0, 0.3)',
            borderTopWidth: 0,
            height: s(70),
            paddingBottom: s(12),
            paddingTop: s(8),
            position: 'absolute',
            bottom: s(20),
            marginHorizontal: s(32),
            borderRadius: s(32),
            borderWidth: s(1),
            borderColor: Theme.colors.glassBorder,
            overflow: 'hidden',
            ...Theme.shadows.glass,
          },
          tabBarActiveTintColor: '#FFFFFF',
          tabBarInactiveTintColor: 'rgba(255, 255, 255, 0.6)',
          tabBarLabelStyle: {
            fontSize: ms(11),
            fontWeight: '700',
            marginTop: s(4),
          },
          tabBarItemStyle: {
            paddingVertical: s(4),
          },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: 'Home',
            tabBarIcon: ({ color, focused }) => (
              <TabIcon name="home" color={color} focused={focused} />
            ),
          }}
          listeners={{
            tabPress: (e) => handleTabPress('index', e),
          }}
        />
        <Tabs.Screen
          name="bookings"
          options={{
            title: 'Bookings',
            tabBarIcon: ({ color, focused }) => (
              <TabIcon name="calendar" color={color} focused={focused} />
            ),
          }}
          listeners={{
            tabPress: (e) => handleTabPress('bookings', e),
          }}
        />
        <Tabs.Screen
          name="profile"
          options={{
            title: 'Profile',
            tabBarIcon: ({ color, focused }) => (
              <TabIcon name="user" color={color} focused={focused} />
            ),
          }}
          listeners={{
            tabPress: (e) => handleTabPress('profile', e),
          }}
        />
      </Tabs>
      <OwnerHubBar isVisible={isLoggedIn && isHomePage && hasOwnerHubAccess} />
      <OnboardingGuideOverlay />
    </View>
  );
}

// Tab icon component - memoized for performance
const TabIcon = React.memo(({ name, color, focused }: { name: string; color: string; focused?: boolean }) => {
  const size = s(24);
  const strokeWidth = focused ? 3 : 2;
  
  // Simple SVG icons for tabs
  if (name === 'home') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Path
          d="M9 22V12h6v10"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  
  if (name === 'calendar') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M19 4H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM16 2v4M8 2v4M3 10h18"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    );
  }
  
  if (name === 'user') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle
          cx="12"
          cy="7"
          r="4"
          stroke={color}
          strokeWidth={strokeWidth}
        />
      </Svg>
    );
  }
  
  return null;
});

