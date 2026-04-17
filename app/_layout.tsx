import { Stack, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, useRef } from 'react';
import { AppState, AppStateStatus, View, Easing, InteractionManager } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

// Complete auth session when app opens from Stripe/payment deep link (critical for return flow)
WebBrowser.maybeCompleteAuthSession();
import { preloadOwnerStatus } from '../utils/ownerStatusCache';
import { preloadLicenses } from '../utils/licensesCache';
import { preloadPaymentMethods, clearPaymentMethodsCache } from '../utils/paymentMethodCache';
import { alert } from '../utils/alert';
import { preloadProfile } from '../utils/profileCache';
import { preloadLocation } from '../utils/locationCache';
import { preloadWeather, preloadBannerData } from '../utils/weatherCache';
import { preloadSchedule } from '../utils/scheduleCache';
import { preloadQuickPicks } from '../utils/quickPicksCache';
import { preloadStreamsSession, resetStreamsSession } from '../utils/streamsSessionStore';
import { getCachedProfileData } from '../services/cacheService';
import { getUserProfile, UserProfile } from '../services/profileService';
import { supabase } from '../utils/supabase';
import { ScrollToTopProvider } from '../contexts/ScrollToTopContext';
import { OnboardingGuideProvider } from '../contexts/OnboardingGuideContext';
import { AlertProvider } from '../contexts/AlertContext';
import { Theme } from '../constants/Theme';
import { logApiConfigDebug } from '../constants/apiConfig';
import { createLogger } from '../utils/logger';
import { createBookingRequestReceivedListener, createBookingRequestResponseListener } from '../utils/notificationHandlers';
import type { StackCardStyleInterpolator } from '@react-navigation/stack';

const logger = createLogger('Layout');

// Snap transition for onboarding to home - incoming screen
// Snaps in with scale 0.85 -> 1.05 -> 1 (overshoot for snap feel) and slight translate
const snapTransitionIn: StackCardStyleInterpolator = ({ current }) => {
  const progress = current.progress;
  
  return {
    cardStyle: {
      opacity: progress.interpolate({
        inputRange: [0, 0.3, 1],
        outputRange: [0, 0.8, 1],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: progress.interpolate({
            inputRange: [0, 0.5, 0.8, 1],
            outputRange: [0.85, 1.05, 0.98, 1],
            extrapolate: 'clamp',
          }),
        },
        {
          translateY: progress.interpolate({
            inputRange: [0, 0.5, 1],
            outputRange: [20, -5, 0],
            extrapolate: 'clamp',
          }),
        },
      ],
    },
  };
};

// Zoom-in snap transition for plan-your-ride page
// Zooms in from center with a snap effect
const zoomSnapTransition: StackCardStyleInterpolator = ({ current }) => {
  const progress = current.progress;
  
  return {
    cardStyle: {
      opacity: progress.interpolate({
        inputRange: [0, 0.2, 1],
        outputRange: [0, 0.9, 1],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: progress.interpolate({
            inputRange: [0, 0.4, 0.7, 1],
            outputRange: [0.75, 1.08, 0.96, 1],
            extrapolate: 'clamp',
          }),
        },
      ],
    },
  };
};

// Teleport transition: snap in/out like instant jump to admin review
const teleportTransitionIn: StackCardStyleInterpolator = ({ current }) => {
  const progress = current.progress;
  return {
    cardStyle: {
      opacity: progress.interpolate({
        inputRange: [0, 0.25, 1],
        outputRange: [0, 1, 1],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: progress.interpolate({
            inputRange: [0, 0.35, 0.6, 1],
            outputRange: [0.88, 1.04, 0.99, 1],
            extrapolate: 'clamp',
          }),
        },
      ],
    },
  };
};

const teleportTransitionOut: StackCardStyleInterpolator = ({ current }) => {
  const progress = current.progress;
  return {
    cardStyle: {
      opacity: progress.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: [1, 0.4, 0],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [1, 0.94],
            extrapolate: 'clamp',
          }),
        },
      ],
    },
  };
};

// Slap down transition from bar to owner hub
// Page slaps down from above with a bounce/snap effect
const ownerHubBarZoomTransition: StackCardStyleInterpolator = ({ current }) => {
  const progress = current.progress;
  
  return {
    cardStyle: {
      opacity: progress.interpolate({
        inputRange: [0, 0.2, 1],
        outputRange: [0, 0.95, 1],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          translateY: progress.interpolate({
            inputRange: [0, 0.4, 0.7, 0.85, 1],
            outputRange: [-800, 50, -20, 5, 0], // Start way above, slap down, bounce up slightly, settle
            extrapolate: 'clamp',
          }),
        },
        {
          scale: progress.interpolate({
            inputRange: [0, 0.4, 0.7, 1],
            outputRange: [0.95, 1.02, 0.99, 1], // Slight scale bounce for slap effect
            extrapolate: 'clamp',
          }),
        },
      ],
    },
  };
};

// Snap transition for onboarding to home - outgoing screen
// Snaps out with scale 1 -> 0.9 and fade
const snapTransitionOut: StackCardStyleInterpolator = ({ current }) => {
  const progress = current.progress;
  
  return {
    cardStyle: {
      opacity: progress.interpolate({
        inputRange: [0, 0.4, 1],
        outputRange: [1, 0.6, 0],
        extrapolate: 'clamp',
      }),
      transform: [
        {
          scale: progress.interpolate({
            inputRange: [0, 0.5, 1],
            outputRange: [1, 0.95, 0.9],
            extrapolate: 'clamp',
          }),
        },
        {
          translateY: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, -30],
            extrapolate: 'clamp',
          }),
        },
      ],
    },
  };
};

export default function RootLayout() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [session, setSession] = useState<any>(null);

  // Log API config after first interactions — avoids competing with splash/session on cold start.
  useEffect(() => {
    const handle = InteractionManager.runAfterInteractions(() => {
      logApiConfigDebug('app startup');
    }) as { cancel?: () => void };
    return () => handle?.cancel?.();
  }, []);

  // Auth session listener - handles OAuth completion and session changes
  useEffect(() => {
    // Get initial session
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session?.user) {
        /** Start immediately: deferring with `runAfterInteractions` delayed first reel load after QR cold start. */
        queueMicrotask(() => {
          preloadStreamsSession().catch(() => {});
        });
      }
    });

    // Listen for auth state changes (OAuth completion, sign in/out, etc.)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (!session) {
        resetStreamsSession();
      } else {
        queueMicrotask(() => {
          preloadStreamsSession().catch(() => {});
        });
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Load profile and initialize services in background (non-blocking)
  useEffect(() => {
    const initApp = async () => {
      try {
        // Phase 1a: Session + location only — avoids contending with permission dialogs,
        // push registration, and realtime on the critical path to first paint.
        const [userResult] = await Promise.allSettled([
          supabase.auth.getUser(),
          preloadLocation(),
        ]);

        const user = userResult.status === 'fulfilled' ? userResult.value.data.user : null;

        // Preload weather for instant home screen. Defer banner (hourly/sea) until after first paint.
        preloadWeather().catch(() => {});
        setTimeout(() => preloadBannerData().catch(() => {}), 2000);

        // Phase 1b: Push + realtime after transitions — dynamic import defers parsing until idle.
        InteractionManager.runAfterInteractions(() => {
          void (async () => {
            try {
              const [pushMod, realtimeMod] = await Promise.all([
                import('../services/pushNotificationService'),
                import('../services/realtimeBookingService'),
              ]);
              await Promise.allSettled([
                pushMod.requestPushNotificationPermissions(),
                pushMod.registerNotificationCategories(),
                pushMod.registerPushToken(),
                realtimeMod.initializeRealtimeBookingService(),
              ]);
            } catch {
              // ignore
            }
          })();
        });

        // Phase 2: User cache warm + profile for layout listeners — after first paint so cold
        // bootstrap (splash/index) wins the network thread first; avoids duplicate contention.
        if (user) {
          InteractionManager.runAfterInteractions(() => {
            const cachedFullProfile = getCachedProfileData();
            Promise.allSettled([
              cachedFullProfile
                ? preloadProfile(cachedFullProfile)
                : preloadProfile(),
              preloadOwnerStatus(),
              preloadLicenses(),
              preloadPaymentMethods(),
              preloadSchedule(),
              preloadQuickPicks(),
              getUserProfile(user.id).then(setProfile),
            ]).catch(() => {});
          });
        }
      } catch (e) {
        logger.error('Error during app initialization:', e);
      }
    };

    initApp();
  }, []);

  // Handle app resume - bootstrap user data when app comes to foreground
  const appState = useRef(AppState.currentState);
  useEffect(() => {
    const handleAppStateChange = async (nextAppState: AppStateStatus) => {
      if (
        appState.current.match(/inactive|background/) &&
        nextAppState === 'active'
      ) {
        // Refresh location when returning (user may have moved) – needed for accurate drive times
        preloadLocation().catch(() => {});
        // App has come to foreground - bootstrap user data
        try {
          const { data: { session } } = await supabase.auth.getSession();
          if (session?.user) {
            const { bootstrapUserData } = await import('../services/bootstrapService');
            bootstrapUserData(session.user.id).catch((error) => {
              logger.error('Error bootstrapping user data on app resume:', error);
            });
          }
        } catch (error) {
          logger.error('Error checking session on app resume:', error);
        }
      }

      appState.current = nextAppState;
    };

    const subscription = AppState.addEventListener('change', handleAppStateChange);

    return () => {
      subscription?.remove();
    };
  }, []);

  // CRITICAL: Only register booking request notification listeners for owners
  // Renters should NOT have these listeners registered to prevent seeing notification banners
  useEffect(() => {
    if (profile?.role !== 'owner') return;

    logger.debug('Registering booking request notification handlers for owner');

    const receivedSub = createBookingRequestReceivedListener();
    const responseSub = createBookingRequestResponseListener();

    return () => {
      receivedSub.remove();
      responseSub.remove();
    };
  }, [profile?.role]);

  // Handle OAuth deep link callbacks for Google/Apple/Facebook login
  useEffect(() => {
    // Helper to parse OAuth params from URL fragment (#access_token=...&refresh_token=...)
    const parseFragmentParams = (url: string): Record<string, string> => {
      const hashIndex = url.indexOf("#");
      if (hashIndex === -1) return {};

      const fragment = url.slice(hashIndex + 1); // after #
      const pairs = fragment.split("&");
      const params: Record<string, string> = {};

      for (const pair of pairs) {
        const [k, v] = pair.split("=");
        if (!k) continue;
        params[decodeURIComponent(k)] = decodeURIComponent(v ?? "");
      }

      return params;
    };

    // Helper to extract code and error from URL (handles both query params and fragment)
    const extractParamsFromURL = (url: string): { 
      code: string | null; 
      error: string | null;
      access_token: string | null;
      refresh_token: string | null;
    } => {
      // First check fragment params (#access_token=...)
      const fragmentParams = parseFragmentParams(url);
      if (fragmentParams.access_token && fragmentParams.refresh_token) {
        return {
          code: fragmentParams.code || null,
          error: fragmentParams.error || null,
          access_token: fragmentParams.access_token,
          refresh_token: fragmentParams.refresh_token,
        };
      }
      
      // Fallback to query params (?code=...)
      try {
        // Try using URL constructor (works for http/https)
        const urlObj = new URL(url);
        return {
          code: urlObj.searchParams.get('code'),
          error: urlObj.searchParams.get('error'),
          access_token: null,
          refresh_token: null,
        };
      } catch {
        // For custom schemes, parse manually
        const codeMatch = url.match(/[?&#]code=([^&?#]+)/);
        const errorMatch = url.match(/[?&#]error=([^&?#]+)/);
        return {
          code: codeMatch ? decodeURIComponent(codeMatch[1]) : null,
          error: errorMatch ? decodeURIComponent(errorMatch[1]) : null,
          access_token: null,
          refresh_token: null,
        };
      }
    };

    /** Google Calendar sync uses `?code=` too — must not run Supabase `exchangeCodeForSession` on it. */
    const isGoogleCalendarOAuthReturn = (u: string) =>
      typeof u === 'string' && u.includes('google-calendar-sync');

    // Process OAuth callback URL
    const processOAuthCallback = async (url: string, source: string) => {
      if (__DEV__) console.log(`[OAuth] Processing callback from ${source}:`, url);
      
      const { code, error: oauthError, access_token, refresh_token } = extractParamsFromURL(url);
      
      if (oauthError) {
        console.error(`[OAuth] OAuth error in callback:`, oauthError);
        return;
      }
      
      // Prefer fragment-based auth (access_token/refresh_token) over code exchange
      if (access_token && refresh_token) {
        if (__DEV__) console.log(`[OAuth] Found access_token and refresh_token in fragment, setting session...`);
        try {
          const { data, error } = await supabase.auth.setSession({
            access_token,
            refresh_token,
          });
          
          if (error) {
            console.error(`[OAuth] Error setting session:`, error);
            return;
          }
          
          if (data.session) {
            if (__DEV__) console.log(`[OAuth] ✅ Session set successfully from fragment params`);
            // The auth state change listener will handle navigation and post-login
          } else {
            if (__DEV__) console.warn(`[OAuth] setSession returned no session`);
          }
        } catch (error) {
          console.error(`[OAuth] Exception setting session:`, error);
        }
        return;
      }
      
      // Fallback to code exchange if no tokens in fragment
      if (code) {
        try {
          if (__DEV__) console.log(`[OAuth] Exchanging code for session...`);
          const { data, error } = await supabase.auth.exchangeCodeForSession(code);
          
          if (error) {
            console.error(`[OAuth] Error exchanging code:`, error);
            return;
          }
          
          if (data.session) {
            if (__DEV__) console.log(`[OAuth] ✅ Session exchange successful`);
            // The auth state change listener will handle navigation and post-login
          } else {
            if (__DEV__) console.warn(`[OAuth] Session exchange returned no session`);
          }
        } catch (error) {
          console.error(`[OAuth] Exception during code exchange:`, error);
        }
        return;
      }
      
      if (__DEV__) console.warn(`[OAuth] No access_token/refresh_token or code found in callback URL`);
    };

    // Handle payment-success deep link (add card done → return to app, refresh payments)
    const handlePaymentSuccessDeepLink = (url: string) => {
      if (!url || !url.includes('payment-success')) return false;
      if (__DEV__) console.log('[DeepLink] Payment success → /payments');
      clearPaymentMethodsCache();
      router.replace('/payments');
      alert('Done!', 'Card connected');
      return true;
    };

    // Handle subscription-success deep link (Checkout 3DS flow done → verify session, update profile)
    const handleSubscriptionSuccessDeepLink = async (url: string): Promise<boolean> => {
      if (!url || !url.includes('subscription-success')) return false;
      const sessionIdMatch = url.match(/session_id=([^&]+)/);
      const sessionId = sessionIdMatch?.[1];
      const { data: { user } } = await supabase.auth.getUser();
      if (!user || !sessionId) {
        router.replace('/owner-hub');
        alert('Done!', 'Subscription active ✅');
        return true;
      }
      try {
        const { buildApiUrl } = await import('../constants/apiConfig');
        const apiUrl = buildApiUrl('/api/stripe/complete-owner-subscription-checkout');
        if (apiUrl) {
          const res = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId, userId: user.id }),
          });
          if (res.ok) {
            const { updateCachedOwnerSubscriptionActive } = await import('../utils/profileCache');
            updateCachedOwnerSubscriptionActive(true);
          }
        }
      } catch (e) {
        if (__DEV__) console.warn('[DeepLink] Complete subscription error:', e);
      }
      router.replace('/owner-hub');
      alert('Done!', 'Subscription active ✅');
      return true;
    };

    // Handle payment-cancel / subscription-cancel (just return to app, no alert)
    const handleCancelDeepLink = (url: string) => {
      if (!url) return false;
      if (url.includes('payment-cancel')) {
        router.replace('/payments');
        return true;
      }
      if (url.includes('subscription-cancel')) {
        router.replace('/owner-hub');
        return true;
      }
      return false;
    };

    // Handle stripe/return and stripe/refresh (Stripe Connect onboarding return → owner-hub-earnings)
    const handleStripeConnectReturnDeepLink = (url: string) => {
      if (!url) return false;
      if (url.includes('stripe/return') || url.includes('stripe/refresh')) {
        if (__DEV__) console.log('[DeepLink] Stripe Connect return → /owner-hub-earnings');
        router.replace('/owner-hub-earnings');
        return true;
      }
      return false;
    };

    // Handle initial URL when app opens from OAuth or payment deep link
    const handleInitialURL = async () => {
      try {
        const initialUrl = await Linking.getInitialURL();
        if (__DEV__) console.log('[DeepLink] Checking initial URL:', initialUrl);
        if (!initialUrl) return;
        if (handlePaymentSuccessDeepLink(initialUrl)) return;
        if (await handleSubscriptionSuccessDeepLink(initialUrl)) return;
        if (handleCancelDeepLink(initialUrl)) return;
        if (handleStripeConnectReturnDeepLink(initialUrl)) return;
        if (isGoogleCalendarOAuthReturn(initialUrl)) {
          if (__DEV__) {
            console.log('[DeepLink] Google Calendar OAuth return — leaving code for in-app WebBrowser flow');
          }
          return;
        }
        // Check for OAuth params in both fragment (#access_token=) and query (?code=)
        if (
          initialUrl.includes('#access_token=') || 
          initialUrl.includes('#code=') || 
          initialUrl.includes('?code=') || 
          initialUrl.includes('error=')
        ) {
          if (__DEV__) console.log('[OAuth] Found OAuth callback in initial URL');
          await processOAuthCallback(initialUrl, 'initial URL');
        } else if (__DEV__) {
          console.log('[DeepLink] Initial URL exists but no OAuth/payment params:', initialUrl);
        }
      } catch (error) {
        console.error('[DeepLink] Error handling initial URL:', error);
      }
    };

    // Handle future URL events (when app is already open)
    const handleURL = async ({ url }: { url: string }) => {
      if (__DEV__) console.log('[DeepLink] URL event received:', url);
      if (!url) return;
      if (handlePaymentSuccessDeepLink(url)) return;
      if (await handleSubscriptionSuccessDeepLink(url)) return;
      if (handleCancelDeepLink(url)) return;
      if (handleStripeConnectReturnDeepLink(url)) return;
      if (isGoogleCalendarOAuthReturn(url)) {
        if (__DEV__) {
          console.log('[DeepLink] Google Calendar OAuth return — skip Supabase exchange');
        }
        return;
      }
      // Check for OAuth params
      if (
        url.includes('#access_token=') || 
        url.includes('#code=') || 
        url.includes('?code=') || 
        url.includes('error=')
      ) {
        if (__DEV__) console.log('[OAuth] Found OAuth callback in URL event');
        await processOAuthCallback(url, 'URL event');
      } else if (__DEV__) {
        console.log('[DeepLink] URL event but no OAuth/payment params:', url);
      }
    };

    // Check initial URL
    handleInitialURL();

    // Subscribe to future URL events
    const subscription = Linking.addEventListener('url', handleURL);

    // Cleanup
    return () => {
      subscription.remove();
    };
  }, [router]);

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ScrollToTopProvider>
        <OnboardingGuideProvider>
        <AlertProvider>
        <StatusBar style="light" hidden={false} />
        <View style={{ flex: 1, backgroundColor: Theme.colors.backgroundTinge }}>
        <Stack 
          screenOptions={{ 
            headerShown: false,
            headerBackTitle: '',
            headerBackTitleVisible: false,
            headerBackVisible: false,
            animation: 'none',
            gestureEnabled: false,
            contentStyle: { backgroundColor: 'transparent' },
          }}
        >
          <Stack.Screen name="index" options={{ gestureEnabled: false }} />
          <Stack.Screen 
            name="onboarding" 
            options={{
              cardStyleInterpolator: snapTransitionOut,
              transitionSpec: {
                open: {
                  animation: 'timing',
                  config: {
                    duration: 200,
                    easing: Easing.out(Easing.ease),
                  },
                },
                close: {
                  animation: 'spring',
                  config: {
                    damping: 15,
                    mass: 0.8,
                    stiffness: 200,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
              },
            } as any}
          />
          <Stack.Screen 
            name="login" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="signup" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen name="verify-email" />
          <Stack.Screen name="setup-profile" />
          <Stack.Screen 
            name="forgot-password" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen name="verify-reset-code" />
          <Stack.Screen name="change-password" />
          <Stack.Screen 
            name="(tabs)" 
            options={{ 
              gestureEnabled: false,
              cardStyleInterpolator: snapTransitionIn,
              transitionSpec: {
                open: {
                  animation: 'spring',
                  config: {
                    damping: 15,
                    mass: 0.8,
                    stiffness: 200,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 200,
                    easing: Easing.out(Easing.ease),
                  },
                },
              },
            } as any} 
          />
          <Stack.Screen 
            name="plan-your-ride" 
            options={{ 
              gestureEnabled: false,
              cardStyleInterpolator: zoomSnapTransition,
              transitionSpec: {
                open: {
                  animation: 'spring',
                  config: {
                    damping: 18,
                    mass: 1.0,
                    stiffness: 180,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 200,
                    easing: Easing.out(Easing.ease),
                  },
                },
              },
            } as any} 
          />
          <Stack.Screen 
            name="rental-duration" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="date-time-selection" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="jet-ski-selection" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="location-confirm" 
            options={{ 
              gestureEnabled: false,
              cardStyleInterpolator: zoomSnapTransition,
              transitionSpec: {
                open: {
                  animation: 'spring',
                  config: {
                    damping: 18,
                    mass: 1.0,
                    stiffness: 180,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 200,
                    easing: Easing.out(Easing.ease),
                  },
                },
              },
            } as any} 
          />
          <Stack.Screen 
            name="view-listing" 
            options={{ 
              gestureEnabled: false,
              cardStyleInterpolator: zoomSnapTransition,
              transitionSpec: {
                open: {
                  animation: 'spring',
                  config: {
                    damping: 18,
                    mass: 1.0,
                    stiffness: 180,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 200,
                    easing: Easing.out(Easing.ease),
                  },
                },
              },
            } as any} 
          />
          <Stack.Screen 
            name="confirm-request" 
            options={{ 
              gestureEnabled: false,
              cardStyleInterpolator: zoomSnapTransition,
              transitionSpec: {
                open: {
                  animation: 'spring',
                  config: {
                    damping: 18,
                    mass: 1.0,
                    stiffness: 180,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 200,
                    easing: Easing.out(Easing.ease),
                  },
                },
              },
            } as any} 
          />
          <Stack.Screen 
            name="renter-booking-details" 
            options={{ 
              gestureEnabled: true,
              animation: 'slide_from_right',
              headerShown: false,
              headerBackTitle: '',
              headerBackTitleVisible: false,
            }} 
          />
          <Stack.Screen 
            name="notifications" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          {/* Owner Hub */}
          <Stack.Screen 
            name="owner-trial-offer" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="owner-hub" 
            options={{
              gestureEnabled: false,
              cardStyleInterpolator: ownerHubBarZoomTransition,
              transitionSpec: {
                open: {
                  animation: 'spring',
                  config: {
                    damping: 15,
                    mass: 0.8,
                    stiffness: 200,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 300,
                    easing: Easing.in(Easing.ease),
                  },
                },
              },
              headerShown: false,
              headerTitle: '',
              headerBackVisible: false,
              headerLeft: () => null,
            } as any} 
          />
          <Stack.Screen name="owner-hub-new-requests" />
          <Stack.Screen 
            name="owner-notifications" 
            options={{ 
              animation: 'slide_from_right',
              gestureEnabled: false,
            }} 
          />
          <Stack.Screen 
            name="owner-hub-upcoming-rides" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen name="owner-hub-ride-details" />
          <Stack.Screen name="owner-hub-booking-timer" />
          <Stack.Screen 
            name="owner-hub-my-listings" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: true,
              headerShown: false,
              // iOS native stack: shorter push when supported (ignored elsewhere).
              animationDuration: 260,
            } as any}
          />
          <Stack.Screen name="owner-hub-my-jetski" />
          <Stack.Screen 
            name="owner-hub-earnings" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="owner-schedule" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="owner-pickup-locations" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="owner-pickup-location-editor" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          {/* Settings & Profile */}
          <Stack.Screen 
            name="settings" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="payments" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen name="add-payment-method" />
          <Stack.Screen 
            name="apply-promo-code"
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="licenses" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="edit-profile" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="support" 
            options={{
              animation: 'slide_from_right',
              gestureEnabled: false,
            }}
          />
          <Stack.Screen 
            name="become-owner-info" 
            options={{ 
              gestureEnabled: false,
              cardStyleInterpolator: zoomSnapTransition,
              transitionSpec: {
                open: {
                  animation: 'spring',
                  config: {
                    damping: 18,
                    mass: 1.0,
                    stiffness: 180,
                    overshootClamping: false,
                    restDisplacementThreshold: 0.01,
                    restSpeedThreshold: 0.01,
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 250,
                    easing: Easing.out(Easing.ease),
                  },
                },
              },
            } as any} 
          />
          <Stack.Screen 
            name="admin-hub"
            options={{
              animation: 'slide_from_right',
              gestureEnabled: true,
            }}
          />
          <Stack.Screen
            name="admin-affiliate-dashboard"
            options={{
              animation: 'slide_from_right',
              gestureEnabled: true,
            }}
          />
          <Stack.Screen
            name="admin-review-issues" 
            options={{
              gestureEnabled: true,
              cardStyleInterpolator: teleportTransitionIn,
              transitionSpec: {
                open: {
                  animation: 'timing',
                  config: {
                    duration: 220,
                    easing: Easing.out(Easing.cubic),
                  },
                },
                close: {
                  animation: 'timing',
                  config: {
                    duration: 180,
                    easing: Easing.in(Easing.cubic),
                  },
                },
              },
            } as any}
          />
          <Stack.Screen 
            name="rewards" 
            options={{
              animation: 'none',
              gestureEnabled: false,
              presentation: 'transparentModal',
            }}
          />
          <Stack.Screen
            name="streams"
            options={{
              animation: 'slide_from_bottom',
              /** Off so horizontal reel swipes never trigger iOS “swipe back”. */
              gestureEnabled: false,
              contentStyle: { backgroundColor: '#000000' },
            }}
          />
          <Stack.Screen
            name="stream-create"
            options={{
              animation: 'slide_from_right',
              gestureEnabled: true,
              contentStyle: { backgroundColor: '#000000' },
            }}
          />
          <Stack.Screen
            name="stream-media-debug"
            options={{
              animation: 'fade',
              gestureEnabled: true,
              contentStyle: { backgroundColor: '#000000' },
            }}
          />
        </Stack>
      </View>
        </AlertProvider>
        </OnboardingGuideProvider>
    </ScrollToTopProvider>
    </GestureHandlerRootView>
  );
}

