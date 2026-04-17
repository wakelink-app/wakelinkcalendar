import { useEffect, useState, useRef } from 'react';
import { Redirect } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../utils/supabase';
import { SplashScreen } from '../components/SplashScreen';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export default function Index() {
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const [fadeOut, setFadeOut] = useState(false);
  const [shouldRedirect, setShouldRedirect] = useState(false);
  const sessionCheckedRef = useRef(false);
  const minDisplayTimeRef = useRef(false);
  const minSplashTimerScheduledRef = useRef(false);
  const bootstrapCalledRef = useRef(false);
  const bootstrapCompletedRef = useRef(false);
  const preloadCompletedRef = useRef(false);
  const hasSessionRef = useRef<boolean | null>(null);

  useEffect(() => {
    hasSessionRef.current = hasSession;
  }, [hasSession]);

  useEffect(() => {
    // Check if user has an existing session
    const checkSession = async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        const hasValidSession = !!session;
        setHasSession(hasValidSession);

        // Shorter minimum for guests (nothing to bootstrap); returning users keep a bit more hold for polish.
        if (!minSplashTimerScheduledRef.current) {
          minSplashTimerScheduledRef.current = true;
          const minMs = hasValidSession ? 760 : 500;
          setTimeout(() => {
            minDisplayTimeRef.current = true;
            tryFadeOut();
          }, minMs);
        }
        
        // Bootstrap user data if session exists (cold start)
        // Wait for bootstrap to complete before allowing fade out
        if (hasValidSession && session?.user && !bootstrapCalledRef.current) {
          bootstrapCalledRef.current = true;
          const { bootstrapUserData } = await import('../services/bootstrapService');
          
          try {
            // Bootstrap loads renter+owner bookings + profile, then awaits earnings + upcoming rides warm (still on splash).
            await bootstrapUserData(session.user.id);
            
            bootstrapCompletedRef.current = true;
            preloadCompletedRef.current = true;

            if (__DEV__) {
              console.log('✅ [Splash] Bootstrap completed - app ready');
            }
          } catch (error) {
            if (__DEV__) {
              console.error('Error bootstrapping user data on cold start:', error);
            }
            // Still mark as completed even on error to allow app to continue
            bootstrapCompletedRef.current = true;
            preloadCompletedRef.current = true;
          }
          // Try fade out after bootstrap completes
          tryFadeOut();
        } else {
          // No session, mark bootstrap as completed (nothing to load)
          bootstrapCompletedRef.current = true;
          preloadCompletedRef.current = true;
        }
        
        sessionCheckedRef.current = true;
        tryFadeOut();
      } catch (error) {
        console.error('Error checking session:', error);
        setHasSession(false);
        sessionCheckedRef.current = true;
        bootstrapCompletedRef.current = true;
        preloadCompletedRef.current = true;
        if (!minSplashTimerScheduledRef.current) {
          minSplashTimerScheduledRef.current = true;
          setTimeout(() => {
            minDisplayTimeRef.current = true;
            tryFadeOut();
          }, 500);
        } else {
          tryFadeOut();
        }
      }
    };

    // Start checking session immediately
    checkSession();
  }, []);

  const tryFadeOut = () => {
    // Only fade out when:
    // 1. Session is checked
    // 2. Minimum time has passed
    // 3. Bootstrap has completed (if there was a session)
    // 4. Preload has completed (bookings and profile are ready)
    if (sessionCheckedRef.current && minDisplayTimeRef.current && bootstrapCompletedRef.current && preloadCompletedRef.current && !fadeOut) {
      setFadeOut(true);
    }
  };

  const handleFadeOutComplete = async () => {
    try {
      // Home reads this for a smooth fade-in after splash (see app/(tabs)/index.tsx).
      if (hasSessionRef.current === true) {
        await AsyncStorage.setItem('fromSplash', 'true');
      }
    } catch {
      // Still navigate if storage fails
    }
    setShouldRedirect(true);
  };

  // Show splash screen while checking session or fading out
  if (hasSession === null || !shouldRedirect) {
    return <SplashScreen fadeOut={fadeOut} onFadeOutComplete={handleFadeOutComplete} />;
  }

  // Redirect to appropriate screen based on session
  return <Redirect href={hasSession ? '/(tabs)' : '/onboarding/screen1'} />;
}

