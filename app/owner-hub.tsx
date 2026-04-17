import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  SafeAreaView,
  ScrollView,
  TouchableOpacity,
  Switch,
} from 'react-native';
import { alert } from '../utils/alert';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withDelay,
  Easing,
  runOnJS,
} from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Theme } from '../constants/Theme';
import { WaveAnimation } from '../components/WaveAnimation';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { rentalRequestService } from '../services/rentalRequestService';
import { supabase } from '../utils/supabase';
import { getUserStorageKey } from '../utils/auth';
import { getUserProfile, updateUserProfile } from '../services/profileService';
import { getOwnerListings, setListingOnline, setAllListingsOffline } from '../services/ownerListingsService';
import { preloadListings } from '../utils/listingsCache';
import { getCachedOwnerStatus, setCachedOwnerStatus, isCacheInitialized } from '../utils/ownerStatusCache';
import { useHapticPress } from '../hooks/useHapticPress';
import {
  shouldBeOnlineNow,
  getDeviceTimezone,
  normalizeScheduleBlockedDates,
  scheduleBlockedDatesKey,
  normalizeScheduleDayBlackouts,
  scheduleDayBlackoutsKey,
} from '../utils/scheduleUtils';
import type { ScheduleConfig } from '../utils/scheduleUtils';
import { getCachedScheduleConfig } from '../utils/scheduleCache';
import { getCurrentLocation } from '../utils/locationCache';
import { getCachedActivePickupLocationsCount, setCachedActivePickupLocationsCount, isPickupLocationsCacheInitialized } from '../utils/pickupLocationsCache';
import { prefetchEarnings } from '../services/earningsPrefetchService';
import { getCachedUserId, getCachedOwnerSubscriptionActive, getCachedHasUsedTrial, updateCachedOwnerSubscriptionActive, updateCachedHasUsedTrial } from '../utils/profileCache';
import { OwnerSubscriptionBottomSheet } from '../components/OwnerSubscriptionBottomSheet';

const OWNER_STATUS_KEY = 'owner_online_status';
const TRIAL_OVER_BANNER_DISMISSED_KEY = 'trial_over_banner_dismissed';
let isSavingStatus = false; // Flag to prevent reloading while saving
let lastScheduleEnforcement = 0; // Timestamp of last schedule enforcement to prevent overwriting
let isScheduleConfigUpdating = false; // Flag to prevent loadOwnerStatus when schedule config is updating
let lastEnforcedScheduleConfig: ScheduleConfig | null = null; // Track last schedule config that was enforced
let statusUpdateInProgress = false; // Flag to prevent concurrent status updates
let pendingStatusUpdate: boolean | null = null; // Queue for pending status updates

export default function OwnerHubScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ from?: string }>();
  const fromBecomeOwner = params.from === 'become-owner';
  
  // Fade-in animation
  const fadeOpacity = useSharedValue(0);
  const subscriptionBannerOpacity = useSharedValue(0);
  const trialOverBannerOpacity = useSharedValue(0);
  const hypeBannerOpacity = useSharedValue(0);
  
  useEffect(() => {
    // Fade in when component mounts
    fadeOpacity.value = withTiming(1, {
      duration: 400,
      easing: Easing.out(Easing.cubic),
    });
  }, []);
  
  const fadeAnimatedStyle = useAnimatedStyle(() => ({
    opacity: fadeOpacity.value,
  }));

  const subscriptionBannerFadeStyle = useAnimatedStyle(() => ({
    opacity: subscriptionBannerOpacity.value,
  }));

  const trialOverBannerFadeStyle = useAnimatedStyle(() => ({
    opacity: trialOverBannerOpacity.value,
  }));

  const hypeBannerFadeStyle = useAnimatedStyle(() => ({
    opacity: hypeBannerOpacity.value,
  }));

  const BANNER_FADE_IN = 300;
  const BANNER_FADE_OUT = 250;
  
  // Use cached status if available, otherwise default to false
  const [isOnline, setIsOnline] = useState(() => {
    const cached = getCachedOwnerStatus();
    return cached !== null ? cached : false;
  });
  const [todayRidesCount, setTodayRidesCount] = useState(0);
  const [nextRideTime, setNextRideTime] = useState<string | null>(null);
  const [weeklyEarnings, setWeeklyEarnings] = useState(0);
  // Auth check: show hub immediately if we have cached user (no subscription gate)
  const [authChecked, setAuthChecked] = useState(() => !!getCachedUserId());
  const [showFueledMessage, setShowFueledMessage] = useState(false);
  const [fueledChecked, setFueledChecked] = useState(false);
  // Initialize from cache to prevent glitch on mount
  const [scheduleConfig, setScheduleConfig] = useState<ScheduleConfig | null>(() => {
    return getCachedScheduleConfig();
  });
  // Initialize from cache for instant access
  const [pickupLocationsCount, setPickupLocationsCount] = useState<number>(() => {
    const cached = getCachedActivePickupLocationsCount();
    return cached !== null ? cached : 0;
  });
  const [showSubscriptionBanner, setShowSubscriptionBanner] = useState(false);
  const [showTrialOverBanner, setShowTrialOverBanner] = useState(false);
  const [trialOverBannerDismissed, setTrialOverBannerDismissed] = useState(false);
  const [showHypeBanner, setShowHypeBanner] = useState(false);
  const [showPaymentBottomSheet, setShowPaymentBottomSheet] = useState(false);
  const [hasSubscription, setHasSubscription] = useState<boolean | null>(() => getCachedOwnerSubscriptionActive() ? true : null);
  const [hasUsedTrial, setHasUsedTrial] = useState(() => getCachedHasUsedTrial());
  const [subscriptionCheckDone, setSubscriptionCheckDone] = useState(false);

  // Verify auth on mount (cache allows instant show when logged in)
  useEffect(() => {
    checkAuth();
    prefetchEarnings(); // Preload earnings so page shows instantly when navigated to
    void preloadListings().catch(() => {}); // Same for My Listings (runs in parallel with hub UI)
  }, []);

  // Check subscription status from Supabase (runs on mount and when screen gains focus)
  const checkSubscription = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setSubscriptionCheckDone(true);
        return;
      }

      const profile = await getUserProfile(user.id);
      if (!profile) {
        if (__DEV__) console.log('[Owner Hub] checkSubscription: no profile for user', user.id);
        setHasSubscription(false);
        setSubscriptionCheckDone(true);
        return;
      }

      // Bypass: admin-granted owner with owner_subscription_active = true never sees banner (no Stripe required)
      if (profile.role === 'owner' && profile.owner_subscription_active === true) {
        updateCachedOwnerSubscriptionActive(true);
        setHasSubscription(true);
        setSubscriptionCheckDone(true);
        return;
      }

      const hasPaidSubscription = profile.owner_subscription_active === true && profile.owner_subscription_stripe_subscription_id !== null;
      const expiresAt = profile.owner_subscription_expires_at ? new Date(profile.owner_subscription_expires_at) : null;
      const isExpired = expiresAt && expiresAt.getTime() < Date.now();
      if (hasPaidSubscription && !isExpired) {
        updateCachedOwnerSubscriptionActive(true);
        setHasSubscription(true);
        setSubscriptionCheckDone(true);
        return;
      }
      if (hasPaidSubscription && isExpired) {
        updateCachedOwnerSubscriptionActive(false);
        setHasSubscription(false);
        setSubscriptionCheckDone(true);
        return;
      }

      const trialStartDate = profile.owner_trial_started_at;
        if (trialStartDate) {
          setHasUsedTrial(true);
          updateCachedHasUsedTrial(true);
        const now = new Date();
        const trialStart = new Date(trialStartDate);
        const daysSinceTrialStart = Math.floor((now.getTime() - trialStart.getTime()) / (1000 * 60 * 60 * 24));
        if (daysSinceTrialStart < 20) {
          updateCachedOwnerSubscriptionActive(true);
          setHasSubscription(true);
          setSubscriptionCheckDone(true);
          return;
        }
        // Trial expired - ensure profile and cache reflect no active access
        if (profile.owner_subscription_active && !profile.owner_subscription_stripe_subscription_id) {
          await updateUserProfile({ owner_subscription_active: false });
          updateCachedOwnerSubscriptionActive(false);
        }
      }

      setHasSubscription(false);
      setSubscriptionCheckDone(true);
    } catch (error) {
      if (__DEV__) console.error('[Owner Hub] Error checking subscription:', error);
      setHasSubscription(false);
      setSubscriptionCheckDone(true);
    }
  }, []);

  useEffect(() => {
    if (!authChecked) return;
    checkSubscription();
  }, [authChecked, checkSubscription]);

  useFocusEffect(
    useCallback(() => {
      if (authChecked) {
        setSubscriptionCheckDone(false);
        checkSubscription();
      }
      return () => {
        // Hide all banners when navigating away so they don't persist behind other screens
        setShowSubscriptionBanner(false);
        setShowTrialOverBanner(false);
        setShowHypeBanner(false);
        setShowPaymentBottomSheet(false);
      };
    }, [authChecked, checkSubscription])
  );

  // Show banner only after subscription check has completed and result is no subscription (avoids showing from stale cache)
  useEffect(() => {
    if (!authChecked) return;
    if (hasSubscription === true) return;
    if (!subscriptionCheckDone) return;

    const timer = setTimeout(() => {
      setShowSubscriptionBanner(true);
    }, 400);
    return () => clearTimeout(timer);
  }, [authChecked, hasSubscription, subscriptionCheckDone]);

  // Hide banner if subscription check confirms subscribed (fade out for clean close)
  useEffect(() => {
    if (hasSubscription === true && showSubscriptionBanner) {
      subscriptionBannerOpacity.value = withTiming(0, { duration: BANNER_FADE_OUT, easing: Easing.in(Easing.quad) }, (finished) => {
        if (finished) {
          runOnJS(setShowSubscriptionBanner)(false);
          runOnJS(setShowTrialOverBanner)(false);
        }
      });
    } else if (hasSubscription === true) {
      setShowSubscriptionBanner(false);
      setShowTrialOverBanner(false);
    }
  }, [hasSubscription, showSubscriptionBanner]);

  // Load trial over banner dismissed state on mount
  useEffect(() => {
    const load = async () => {
      const key = await getUserStorageKey(TRIAL_OVER_BANNER_DISMISSED_KEY);
      const dismissed = await AsyncStorage.getItem(key);
      setTrialOverBannerDismissed(dismissed === 'true');
    };
    load();
  }, []);

  // Hide trial over banner if load reveals user already dismissed it
  useEffect(() => {
    if (trialOverBannerDismissed) {
      setShowTrialOverBanner(false);
    }
  }, [trialOverBannerDismissed]);

  // Show "trial over" small banner only after user has had time to see main banner (1s delay)
  // User must dismiss trial over (tap X) before it goes away - no overlapping auto-show
  useEffect(() => {
    if (!showSubscriptionBanner || !hasUsedTrial || trialOverBannerDismissed) return;

    const timer = setTimeout(() => {
      setShowTrialOverBanner(true);
    }, 1000);
    return () => clearTimeout(timer);
  }, [showSubscriptionBanner, hasUsedTrial, trialOverBannerDismissed]);

  const handleDismissTrialOverBanner = useCallback(async () => {
    trialOverBannerOpacity.value = withTiming(0, { duration: BANNER_FADE_OUT, easing: Easing.in(Easing.quad) }, (finished) => {
      if (finished) {
        runOnJS(setShowTrialOverBanner)(false);
        runOnJS(setTrialOverBannerDismissed)(true);
      }
    });
    const key = await getUserStorageKey(TRIAL_OVER_BANNER_DISMISSED_KEY);
    await AsyncStorage.setItem(key, 'true');
  }, []);

  // Fade in trial over banner when it appears
  useEffect(() => {
    if (!showTrialOverBanner || !hasUsedTrial) return;
    trialOverBannerOpacity.value = 0;
    trialOverBannerOpacity.value = withTiming(1, { duration: BANNER_FADE_IN, easing: Easing.out(Easing.quad) });
  }, [showTrialOverBanner, hasUsedTrial]);

  // Fade in hype banner when it appears
  useEffect(() => {
    if (!showHypeBanner) return;
    hypeBannerOpacity.value = 0;
    hypeBannerOpacity.value = withTiming(1, { duration: BANNER_FADE_IN, easing: Easing.out(Easing.quad) });
  }, [showHypeBanner]);

  // Animate banner fade-in when it appears (full opacity for clear visibility)
  useEffect(() => {
    if (!showSubscriptionBanner) return;
    subscriptionBannerOpacity.value = 0;
    subscriptionBannerOpacity.value = withTiming(1, { duration: BANNER_FADE_IN, easing: Easing.out(Easing.quad) });
  }, [showSubscriptionBanner]);

  const closeSubscriptionBanner = useCallback((onAfterClose?: () => void) => {
    subscriptionBannerOpacity.value = withTiming(0, { duration: BANNER_FADE_OUT, easing: Easing.in(Easing.quad) }, (finished) => {
      if (finished) {
        runOnJS(setShowSubscriptionBanner)(false);
        runOnJS(setShowTrialOverBanner)(false);
        if (onAfterClose) runOnJS(onAfterClose)();
      }
    });
  }, []);

  const closeHypeBanner = useCallback((onAfterClose?: () => void) => {
    hypeBannerOpacity.value = withTiming(0, { duration: BANNER_FADE_OUT, easing: Easing.in(Easing.quad) }, (finished) => {
      if (finished) {
        runOnJS(setShowHypeBanner)(false);
        onAfterClose && runOnJS(onAfterClose)();
      }
    });
  }, []);

  const handleStartTrial = async () => {
    closeSubscriptionBanner();
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const now = new Date().toISOString();
      await updateUserProfile({
        owner_trial_started_at: now,
        owner_subscription_active: true,
      });
      updateCachedOwnerSubscriptionActive(true);
      updateCachedHasUsedTrial(true);
      setHasSubscription(true);
      setHasUsedTrial(true);
    } catch (error) {
      if (__DEV__) console.error('[Owner Hub] Error starting trial:', error);
    }
  };

  // NOTE: Stripe Connect / bank setup lives in owner-hub-earnings only (single canonical flow)

  // Load active pickup locations count and update cache (optimized for speed)
  const loadPickupLocationsCount = async () => {
    try {
      // Use cached user ID if available for faster access
      const { getCachedUserId } = await import('../utils/profileCache');
      let userId = getCachedUserId();
      
      if (!userId) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
        userId = user.id;
      }

      // Use count query with head: true for fastest response (only returns count, not data)
      const { count, error } = await supabase
        .from('owner_pickup_locations')
        .select('*', { count: 'exact', head: true })
        .eq('owner_id', userId)
        .eq('is_active', true);

      if (error) {
        if (__DEV__) {
          console.error('[Owner Hub] Error loading pickup locations count:', error);
        }
        return;
      }

      const activeCount = count || 0;
      setPickupLocationsCount(activeCount);
      setCachedActivePickupLocationsCount(activeCount);
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Hub] Error loading pickup locations count:', error);
      }
    }
  };

  // Directly set online status without validation (used when auto-disabling)
  const setOnlineStatusDirectly = async (value: boolean): Promise<void> => {
    // Prevent concurrent updates
    if (statusUpdateInProgress) {
      if (__DEV__) {
        console.log('[Owner Hub] Direct set skipped - update in progress');
      }
      return;
    }

    console.log(`🔄 [Owner Hub] Directly setting online status: ${value}`);
    // Update cache and state immediately for instant UI update
    setCachedOwnerStatus(value);
    setIsOnline(value);
    isSavingStatus = true; // Set flag to prevent reloading while saving
    statusUpdateInProgress = true; // Prevent concurrent updates
    
    try {
      // Save to AsyncStorage - this is the source of truth
      const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
      const statusValue = value.toString();
      await AsyncStorage.setItem(statusKey, statusValue);
      console.log(`💾 [Owner Hub] Saved online status to AsyncStorage (direct): ${value}`);

      // Update Supabase in background
      const profileUpdates: any = { online_status: value };
      await updateUserProfile(profileUpdates);
      console.log(`💾 [Owner Hub] Updated Supabase online_status: ${value}`);
      
      // CRITICAL: When going offline, set all listings offline
      // This ensures owners don't receive booking requests when offline
      if (!value) {
        console.log('🔄 [Owner Hub] Setting all listings offline (direct)...');
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          await setAllListingsOffline(user.id);
          console.log('✅ [Owner Hub] All listings set offline (direct) - owner will NOT receive booking requests');
        }
      } else {
        console.log('🟢 [Owner Hub] Owner is online (direct) - will receive booking requests');
      }
    } catch (error) {
      console.error('❌ [Owner Status] Error saving owner status:', error);
      // On error, revert the state and cache
      setCachedOwnerStatus(!value);
      setIsOnline(!value);
    } finally {
      // Clear flags after save completes
      setTimeout(() => {
        isSavingStatus = false;
        statusUpdateInProgress = false;
      }, 200);
    }
  };

  // Automatically turn off online status and schedule when no active pickup locations
  const turnOffOnlineAndScheduleIfNoLocations = async (activeCount: number) => {
    // Only proceed if we actually have no active locations
    if (activeCount > 0) {
      return; // Has active locations, nothing to do
    }

    try {
      // If no active locations and owner is online, turn off online status directly (no validation)
      if (isOnline) {
        if (__DEV__) {
          console.log('[Owner Hub] No active pickup locations - turning off online status');
        }
        await setOnlineStatusDirectly(false);
      }

      // If no active locations and schedule is enabled, turn off schedule
      if (scheduleConfig?.enabled) {
        if (__DEV__) {
          console.log('[Owner Hub] No active pickup locations - turning off schedule');
        }
        const newConfig: ScheduleConfig = {
          ...scheduleConfig,
          enabled: false,
        };
        setScheduleConfig(newConfig);
        
        // Update cache
        const { setCachedScheduleConfig } = await import('../utils/scheduleCache');
        setCachedScheduleConfig(newConfig);
        
        // Update profile
        await updateUserProfile({
          schedule_enabled: false,
        });
      }
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Hub] Error turning off online/schedule:', error);
      }
    }
  };

  const checkAuth = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setAuthChecked(false);
        router.replace('/login');
        return;
      }
      setAuthChecked(true);
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Hub] Error checking auth:', error);
      }
      setAuthChecked(false);
      router.replace('/login');
    }
  };

  // Owner gate removed - no background verification needed

  // Load schedule config from profile (with cache fallback for instant display)
  const loadScheduleConfig = async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;

      const profile = await getUserProfile(user.id);
      if (!profile) return;

      const config: ScheduleConfig = {
        enabled: profile.schedule_enabled || false,
        onTime: profile.schedule_on_time || '09:00',
        offTime: profile.schedule_off_time || '17:00',
        timezone: profile.schedule_timezone || getDeviceTimezone(),
        blockedDates: normalizeScheduleBlockedDates(profile.schedule_blocked_dates),
        dayBlackouts: normalizeScheduleDayBlackouts(profile.schedule_day_blackouts),
      };

      // Only update if config actually changed (prevents unnecessary re-renders)
      if (!scheduleConfig || 
          scheduleConfig.enabled !== config.enabled ||
          scheduleConfig.onTime !== config.onTime ||
          scheduleConfig.offTime !== config.offTime ||
          scheduleConfig.timezone !== config.timezone ||
          scheduleBlockedDatesKey(scheduleConfig.blockedDates) !== scheduleBlockedDatesKey(config.blockedDates) ||
          scheduleDayBlackoutsKey(scheduleConfig.dayBlackouts) !== scheduleDayBlackoutsKey(config.dayBlackouts)) {
        setScheduleConfig(config);
        
        // Also update cache to keep it in sync
        const { setCachedScheduleConfig } = await import('../utils/scheduleCache');
        setCachedScheduleConfig(config);
      }
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Hub] Error loading schedule config:', error);
      }
    }
  };

  // Check schedule and enforce if needed
  const checkAndEnforceSchedule = async () => {
    if (!scheduleConfig) return;
    
    // Prevent concurrent enforcement
    if (statusUpdateInProgress) {
      if (__DEV__) {
        console.log('[Schedule] Enforcement skipped - update in progress');
      }
      return;
    }

    try {
      // Always check schedule when enabled - don't rely on "config changed" logic
      // This ensures it works correctly even after multiple changes
      if (scheduleConfig.enabled) {
        const shouldBeOnline = shouldBeOnlineNow(scheduleConfig, isOnline);
        
        // If schedule says we should be different, update status
        if (shouldBeOnline !== isOnline) {
          if (__DEV__) {
            console.log('[Schedule] Enforcing schedule:', {
              current: isOnline,
              shouldBe: shouldBeOnline,
              config: scheduleConfig,
            });
          }
          
          // Mark that we're enforcing schedule to prevent loadOwnerStatus from overwriting
          lastScheduleEnforcement = Date.now();
          isScheduleConfigUpdating = true; // Block loadOwnerStatus during enforcement
          statusUpdateInProgress = true; // Prevent concurrent updates
          
          try {
            // Update and wait for save to complete
            await toggleOnlineStatus(shouldBeOnline);
            
            // Update last enforced config
            lastEnforcedScheduleConfig = { ...scheduleConfig };
          } finally {
            // Clear flag after enforcement completes
            // Reduced delay since we're using better synchronization
            setTimeout(() => {
              isScheduleConfigUpdating = false;
              statusUpdateInProgress = false;
            }, 1500);
          }
        } else {
          // Status is already correct - just update tracking
          lastEnforcedScheduleConfig = { ...scheduleConfig };
          // Clear flag immediately since we're not changing anything
          isScheduleConfigUpdating = false;
        }
      } else {
        // Schedule disabled - clear tracking and flags immediately
        // This allows manual control and normal status loading
        lastEnforcedScheduleConfig = null;
        isScheduleConfigUpdating = false;
        lastScheduleEnforcement = 0; // Reset enforcement timestamp
        if (__DEV__) {
          console.log('[Schedule] Schedule disabled - allowing manual control');
        }
      }
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Hub] Error enforcing schedule:', error);
      }
      isScheduleConfigUpdating = false;
      statusUpdateInProgress = false;
    }
  };

  // Verify auth when screen regains focus
  useFocusEffect(
    useCallback(() => {
      const verifyAuthOnFocus = async () => {
        try {
          const { data: { user } } = await supabase.auth.getUser();
          if (!user) {
            router.replace('/login');
          }
        } catch (error) {
          if (__DEV__) {
            console.error('[Owner Hub] Error checking auth on focus:', error);
          }
        }
      };

      if (authChecked) {
        verifyAuthOnFocus();
      }
    }, [authChecked, router])
  );

  // Load status when screen comes into focus (includes mount) - but only after auth check
  useFocusEffect(
    useCallback(() => {
      if (authChecked) {
        void preloadListings().catch(() => {});

        // Immediately update from cache for instant toggle update (before any async operations)
        // Always check cache first to get latest values, especially when returning from schedule screen
        const cached = getCachedOwnerStatus();
        if (isCacheInitialized() && cached !== null && cached !== isOnline) {
          setIsOnline(cached);
        }
        
        // Immediately load pickup locations count from cache for instant validation
        const cachedPickupCount = getCachedActivePickupLocationsCount();
        if (isPickupLocationsCacheInitialized() && cachedPickupCount !== null && cachedPickupCount !== pickupLocationsCount) {
          setPickupLocationsCount(cachedPickupCount);
        }
        
        // Immediately load schedule config from cache for instant display
        // Always update from cache when screen comes into focus (not just if null)
        // This ensures immediate update when returning from schedule screen
        const cachedScheduleConfig = getCachedScheduleConfig();
        if (cachedScheduleConfig) {
          // Always update if cache exists and is different from current state
          // This ensures immediate UI update when returning from schedule screen
          if (!scheduleConfig || 
              scheduleConfig.enabled !== cachedScheduleConfig.enabled ||
              scheduleConfig.onTime !== cachedScheduleConfig.onTime ||
              scheduleConfig.offTime !== cachedScheduleConfig.offTime ||
              scheduleConfig.timezone !== cachedScheduleConfig.timezone ||
              scheduleBlockedDatesKey(scheduleConfig.blockedDates) !== scheduleBlockedDatesKey(cachedScheduleConfig.blockedDates) ||
              scheduleDayBlackoutsKey(scheduleConfig.dayBlackouts) !== scheduleDayBlackoutsKey(cachedScheduleConfig.dayBlackouts)) {
            setScheduleConfig(cachedScheduleConfig);
          }
        }
        
        // Prioritize loading pickup locations count first (quick check when returning from locations page)
        // Then load other data in parallel
        (async () => {
          // Load pickup locations count first for fast update when returning from locations page
          await loadPickupLocationsCount();
          
          // Get the updated count from cache (most up-to-date)
          const activeCount = getCachedActivePickupLocationsCount() ?? pickupLocationsCount;
          
          // Only check if we need to turn off online/schedule if count is actually 0
          // This prevents false positives when returning from locations page without changes
          if (activeCount === 0) {
            await turnOffOnlineAndScheduleIfNoLocations(activeCount);
          }
          
          // Reduced delay - only wait if schedule config is updating to prevent race conditions
          // Otherwise load immediately for faster updates
          if (isScheduleConfigUpdating) {
            await new Promise(resolve => setTimeout(resolve, 1500));
          } else {
            await new Promise(resolve => setTimeout(resolve, 500));
          }
          
          // Then load other data in parallel (non-blocking)
          Promise.all([
            loadScheduleConfig(),
            loadOwnerStatus(),
          ]).catch((error) => {
            if (__DEV__) {
              console.error('[Owner Hub] Error loading schedule/status:', error);
            }
          });
        })();
      }
    }, [authChecked, isOnline, scheduleConfig, pickupLocationsCount])
  );

  // Immediately enforce schedule and update online status when schedule config changes
  // This ensures instant UI update when returning from schedule screen
  useEffect(() => {
    if (!authChecked || !scheduleConfig) return;
    
    // Immediately read online status from cache (updated by schedule screen)
    const cachedStatus = getCachedOwnerStatus();
    if (isCacheInitialized() && cachedStatus !== null && cachedStatus !== isOnline) {
      setIsOnline(cachedStatus);
    }
    
    // If schedule is enabled, enforce it immediately
    if (scheduleConfig.enabled) {
      // Small delay to ensure state is updated first
      const timeoutId = setTimeout(() => {
        checkAndEnforceSchedule();
      }, 100);
      return () => clearTimeout(timeoutId);
    }
  }, [
    authChecked,
    scheduleConfig?.enabled,
    scheduleConfig?.onTime,
    scheduleConfig?.offTime,
    scheduleBlockedDatesKey(scheduleConfig?.blockedDates),
    scheduleDayBlackoutsKey(scheduleConfig?.dayBlackouts),
  ]);

  useEffect(() => {
    // Only load dashboard data after auth is verified
    if (authChecked) {
      loadDashboardData();
      
      // Poll every 3 seconds to update dashboard
      const dashboardInterval = setInterval(() => {
        loadDashboardData();
      }, 3000);

      // Check schedule at the top of every hour (when minute is 0)
      let lastEnforcedHour = new Date().getHours();
      const scheduleInterval = setInterval(() => {
        const now = new Date();
        const currentHour = now.getHours();
        const currentMinute = now.getMinutes();
        
        // Enforce at the top of the hour (minute === 0) but only once per hour
        if (currentMinute === 0 && currentHour !== lastEnforcedHour && scheduleConfig?.enabled) {
          lastEnforcedHour = currentHour;
          if (__DEV__) {
            console.log('[Schedule] Top of hour detected, enforcing schedule');
          }
          checkAndEnforceSchedule();
        }
      }, 60000); // Check every minute

      return () => {
        clearInterval(dashboardInterval);
        clearInterval(scheduleInterval);
      };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, authChecked, scheduleConfig]);

  // Note: Realtime subscription is now handled globally in app/_layout.tsx
  // via initializeRealtimeBookingService()
  // This allows owners to receive notifications from anywhere in the app

  // Update location in user_profiles when owner hub loads (if owner is online)
  useEffect(() => {
    const updateLocationIfOnline = async () => {
      // Only update location if owner is online
      if (!isOnline) {
        return;
      }
      
      try {
        const location = await getCurrentLocation();
        if (location && location.latitude && location.longitude) {
          await updateUserProfile({
            latitude: location.latitude,
            longitude: location.longitude,
          });
          if (__DEV__) {
            console.log('✅ [Owner Hub] Location updated on screen load:', location.latitude, location.longitude);
          }
        }
      } catch (error) {
        if (__DEV__) {
          console.warn('⚠️ [Owner Hub] Error updating location on screen load:', error);
        }
        // Silent fail - not critical
      }
    };
    
    // Update location when screen loads and owner is online
    updateLocationIfOnline();
  }, [isOnline]); // Re-run when online status changes

  const loadOwnerStatus = async () => {
    // Don't reload if we're currently saving (prevents race condition)
    if (isSavingStatus) {
      if (__DEV__) {
        console.log('[Owner Status] Skipping load - status is being saved');
      }
      return;
    }

    // Don't reload if status update is in progress (prevents race condition)
    if (statusUpdateInProgress) {
      if (__DEV__) {
        console.log('[Owner Status] Skipping load - status update in progress');
      }
      return;
    }

    // Don't reload if schedule config is being updated (prevents race condition when schedule changes)
    if (isScheduleConfigUpdating) {
      if (__DEV__) {
        console.log('[Owner Status] Skipping load - schedule config is being updated');
      }
      return;
    }

    // Don't overwrite if schedule was just enforced (within last 10 seconds)
    // But only if schedule is currently enabled
    // Reduced window since we have better synchronization now
    if (scheduleConfig?.enabled && lastScheduleEnforcement > 0) {
      const timeSinceScheduleEnforcement = Date.now() - lastScheduleEnforcement;
      if (timeSinceScheduleEnforcement < 10000) {
        if (__DEV__) {
          console.log('[Owner Status] Skipping load - schedule was just enforced', {
            timeSince: timeSinceScheduleEnforcement,
            isUpdating: isScheduleConfigUpdating,
          });
        }
        return;
      }
    }

    // Don't enforce schedule during loadOwnerStatus - only enforce on save button or top of hour

    try {
      // Always check cache first for instant update
      const cached = getCachedOwnerStatus();
      const currentState = isOnline; // Get current state to avoid unnecessary updates
      
      if (isCacheInitialized() && cached !== null) {
        // Only update state if it's different from current state (prevents flicker)
        if (cached !== currentState) {
          setIsOnline(cached);
        }
      }

      // Get user and storage key in parallel for faster loading
      const [{ data: { user } }, statusKey] = await Promise.all([
        supabase.auth.getUser(),
        getUserStorageKey(OWNER_STATUS_KEY)
      ]);
      
      if (!user) {
        if (currentState !== false) {
          setCachedOwnerStatus(false);
          setIsOnline(false);
        }
        return;
      }

      // Load from AsyncStorage - this is the source of truth
      const status = await AsyncStorage.getItem(statusKey);
      const storageStatus = status === 'true';
      
      // If no status is set (null), default to offline and save it
      if (status === null) {
        const offlineStatus = false;
        if (currentState !== offlineStatus) {
          setCachedOwnerStatus(offlineStatus);
          setIsOnline(offlineStatus);
        }
        // Save to AsyncStorage to persist the default
        await AsyncStorage.setItem(statusKey, 'false');
        // Also update Supabase to ensure backend knows they're offline
        updateUserProfile({ online_status: false }).catch(() => {
          // Silent fail - not critical
        });
      } else {
        // Only update if value actually changed (prevents flicker)
        // But don't overwrite if schedule was recently enforced
        if (storageStatus !== currentState) {
          // Check if cache was already set and matches storage (no change needed)
          if (!isCacheInitialized() || cached !== storageStatus) {
            setCachedOwnerStatus(storageStatus);
            setIsOnline(storageStatus);
          }
        }
        
        // CRITICAL: If owner is online, automatically set their listings to online
        // This ensures notifications work without requiring manual toggle
        if (storageStatus) {
          await ensureListingsAreOnline(user.id);
        }
      }
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Status] Error loading:', error);
      }
      if (!isCacheInitialized()) {
        setCachedOwnerStatus(false);
        setIsOnline(false);
      }
    }
  };

  // Ensure ALL listings are online when owner hub toggle is online
  const ensureListingsAreOnline = async (userId: string) => {
    try {
      const listings = await getOwnerListings(userId);
      
      if (!listings || listings.length === 0) {
        return; // No listings to set online
      }
      
      // Set ALL listings to online (no limits)
      for (const listing of listings) {
        // Only set online if it's not already online
        if (!listing.isOnline) {
          try {
            await setListingOnline(listing.id);
            if (__DEV__) {
              console.log(`[Owner Hub] Automatically set listing "${listing.name}" (${listing.tier || 'standard'}) to online`);
            }
          } catch (error) {
            // Silent fail - might fail if constraint prevents it (shouldn't happen now)
            if (__DEV__) {
              console.warn(`[Owner Hub] Failed to auto-set listing online:`, error);
            }
          }
        }
      }
      
      if (__DEV__) {
        console.log(`[Owner Hub] Ensured ${listings.length} listings are online`);
      }
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Hub] Error ensuring listings are online:', error);
      }
      // Silent fail - not critical
    }
  };

  const loadDashboardData = async () => {
    try {
      // Get current user ID
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setTodayRidesCount(0);
        setNextRideTime(null);
        setWeeklyEarnings(0);
        return;
      }

      // Load today's booked rides (exclude cancelled)
      const ownerRequests = await rentalRequestService.getOwnerRequests(user.id);
      const bookedRides = ownerRequests.filter(
        r => r.status !== 'cancelled' && (r.status === 'renter_confirmed' || r.status === 'details_sent' || r.status === 'completed')
      );
      
      // Get all upcoming booked rides (not completed)
      const upcomingRides = bookedRides
        .filter(ride => {
          if (!ride.startTime) return false;
          if (ride.status === 'completed') return false;
          const rideDate = new Date(ride.startTime);
          return rideDate >= new Date();
        })
        .sort((a, b) => {
          const timeA = a.startTime ? new Date(a.startTime).getTime() : 0;
          const timeB = b.startTime ? new Date(b.startTime).getTime() : 0;
          return timeA - timeB;
        });
      
      // Set total booked rides count (all upcoming, not completed)
      setTodayRidesCount(upcomingRides.length);
      
      // Get next ride time
      if (upcomingRides.length > 0 && upcomingRides[0].startTime) {
        const nextRideDate = new Date(upcomingRides[0].startTime);
        setNextRideTime(nextRideDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
      } else {
        setNextRideTime(null);
      }
      
      // Calculate weekly earnings from completed rides
      const completedRides = ownerRequests.filter(r => r.status === 'completed');
      const weeklyEarnings = completedRides.reduce((sum, ride) => {
        return sum + (ride.price || (ride.hours * 120));
      }, 0);
      setWeeklyEarnings(weeklyEarnings);
    } catch (error) {
      if (__DEV__) {
        console.error('[Owner Hub] Error loading dashboard:', error);
      }
    }
  };

  // Navigation handlers with haptic feedback
  const handleNotificationsPress = useHapticPress(() => {
    router.push('/owner-notifications');
  });

  const handleUpcomingRidesPress = useHapticPress(() => {
    router.push('/owner-hub-upcoming-rides');
  });

  const handleMyListingsPress = useHapticPress(() => {
    router.push('/owner-hub-my-listings');
  });

  const handleEarningsPress = useHapticPress(() => {
    router.push('/owner-hub-earnings');
  });

  const handleSchedulePress = useHapticPress(() => {
    // Use cached value for instant check
    const cachedCount = getCachedActivePickupLocationsCount();
    const currentCount = isPickupLocationsCacheInitialized() && cachedCount !== null ? cachedCount : pickupLocationsCount;
    
    if (currentCount === 0) {
      alert(
        'Active Pickup Location Required',
        'You need to have at least one active pickup location before you can use the schedule feature.',
        [
          {
            text: 'Manage Locations',
            onPress: () => router.push('/owner-pickup-locations'),
          },
          { text: 'Cancel', style: 'cancel' },
        ]
      );
      return;
    }
    
    // Verify in background (non-blocking) and update cache
    loadPickupLocationsCount();
    router.push('/owner-schedule');
  });

  const handlePickupLocationsPress = useHapticPress(() => {
    router.push('/owner-pickup-locations');
  });

  const toggleOnlineStatus = async (value: boolean): Promise<void> => {
    // If schedule is enabled, don't allow manual toggle - schedule controls the status
    if (scheduleConfig?.enabled) {
      if (__DEV__) {
        console.log('[Owner Hub] Manual toggle blocked - schedule is enabled');
      }
      // Don't allow manual toggle when schedule is enabled
      // The schedule will control the status automatically
      return;
    }

    // Prevent concurrent updates
    if (statusUpdateInProgress) {
      if (__DEV__) {
        console.log('[Owner Hub] Toggle skipped - update in progress');
      }
      return;
    }

      // Check if owner has at least 1 active pickup location before going online
      if (value) {
        // NOTE: We allow going online even if Stripe onboarding isn't complete
        // Owners can receive bookings and accumulate balance, but can only cash out when fully onboarded
        // This provides a better UX - they can start earning while Stripe verifies their payout details
        
        // Use cached value for instant check
        const cachedCount = getCachedActivePickupLocationsCount();
        const currentCount = isPickupLocationsCacheInitialized() && cachedCount !== null ? cachedCount : pickupLocationsCount;
        
        if (currentCount === 0) {
          alert(
            'Active Pickup Location Required',
            'You need to have at least one active pickup location before you can go online.',
            [
              {
                text: 'Manage Locations',
                onPress: () => router.push('/owner-pickup-locations'),
              },
              { text: 'Cancel', style: 'cancel' },
            ]
          );
          return;
        }
      
      // Verify in background (non-blocking)
      loadPickupLocationsCount().then(() => {
        const updatedCount = getCachedActivePickupLocationsCount();
        if (updatedCount !== null && updatedCount === 0 && isOnline) {
          // If count is actually 0, turn off online status
          setOnlineStatusDirectly(false);
        }
      });
    }
    
    // If toggling from offline to online, show the fueled message
    if (value && !isOnline) {
      setShowFueledMessage(true);
      setFueledChecked(false);
    }
    
    // CRITICAL: When going offline, set all listings offline first
    // This ensures owners don't receive booking requests when offline
    if (!value && isOnline) {
      console.log('🔄 [Owner Hub] Owner going OFFLINE - setting all listings offline...');
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        await setAllListingsOffline(user.id);
        console.log('✅ [Owner Hub] All listings set offline - owner will NOT receive booking requests');
      }
    }
    
    // Update cache and state immediately for instant UI update
    console.log(`🔄 [Owner Hub] Toggling online status: ${isOnline} → ${value}`);
    setCachedOwnerStatus(value);
    setIsOnline(value);
    isSavingStatus = true; // Set flag to prevent reloading while saving
    statusUpdateInProgress = true; // Prevent concurrent updates
    
    // Save to storage and return promise that resolves when save completes
    try {
      // Save to AsyncStorage - this is the source of truth
      const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
      const statusValue = value.toString();
      await AsyncStorage.setItem(statusKey, statusValue);
      console.log(`💾 [Owner Hub] Saved online status to AsyncStorage: ${value}`);

      // Also try to save to Supabase in background (for backend notifications)
      // This is CRITICAL - renters need to see this in Supabase to find owners
      // When going online, also set role='owner' to ensure notifications work
      const profileUpdates: any = { online_status: value };
      if (value) {
        profileUpdates.role = 'owner';
        console.log('🟢 [Owner Hub] Owner going ONLINE - will receive booking requests');
      } else {
        console.log('🔴 [Owner Hub] Owner going OFFLINE - will NOT receive booking requests');
      }
      
      // Update profile first, then force re-register push token with role='owner'
      // CRITICAL: Force role='owner' to ensure token is saved with correct role
      // This fixes tokens that were saved with role='renter' before owner set their role
      if (value) {
        try {
          // CRITICAL: Get current location and save it to user_profiles
          try {
            const location = await getCurrentLocation();
            if (location && location.latitude && location.longitude) {
              profileUpdates.latitude = location.latitude;
              profileUpdates.longitude = location.longitude;
              if (__DEV__) {
                console.log('✅ [Owner Hub] Location captured:', location.latitude, location.longitude);
              }
            } else {
              if (__DEV__) {
                console.warn('⚠️ [Owner Hub] Could not get location');
              }
            }
          } catch (locationError) {
            if (__DEV__) {
              console.warn('⚠️ [Owner Hub] Error getting location:', locationError);
            }
            // Continue without location - owner can still go online
          }
          
          await updateUserProfile(profileUpdates);
          console.log('✅ [Owner Hub] Profile updated in Supabase:', {
            online_status: value,
            role: 'owner',
            hasLocation: !!profileUpdates.latitude
          });
          
          // CRITICAL: Force re-register push token with role='owner'
          // This ensures the token is saved with role='owner' even if profile update hasn't propagated
          const { registerPushToken } = await import('../services/pushNotificationService');
          const tokenRegistered = await registerPushToken('owner');
          if (tokenRegistered) {
            if (__DEV__) {
              console.log('✅ [Owner Hub] Push token force-updated with role=owner');
            }
          } else {
            if (__DEV__) {
              console.warn('⚠️ [Owner Hub] Push token registration failed - notifications may not work');
            }
          }
          
          // CRITICAL: Automatically set listings to online when owner goes online
          // This ensures notifications work without requiring manual toggle
          const { data: { user } } = await supabase.auth.getUser();
          if (user) {
            await ensureListingsAreOnline(user.id);
          }
        } catch (error) {
          if (__DEV__) {
            console.error('❌ [Owner Hub] Error updating profile or registering token:', error);
          }
        }
        loadDashboardData();
      } else {
        // Just update profile when going offline (no need to re-register token)
        updateUserProfile(profileUpdates)
          .catch((supabaseError) => {
            console.error('[Owner Status] Failed to save to Supabase:', supabaseError?.message);
          });
      }
    } catch (error) {
      console.error('❌ [Owner Status] Error saving owner status:', error);
      // On error, revert the state and cache
      setCachedOwnerStatus(!value);
      setIsOnline(!value);
      throw error; // Re-throw so caller knows it failed
    } finally {
      // Clear flags after save completes (with small delay to ensure AsyncStorage write is committed)
      setTimeout(() => {
        isSavingStatus = false;
        statusUpdateInProgress = false;
      }, 200);
    }
  };

  // Don't render until auth is verified (instant when cached user exists)
  if (!authChecked) {
    return null;
  }

  return (
    <Animated.View style={[{ flex: 1 }, fadeAnimatedStyle]}>
      <LinearGradient
        colors={Theme.gradients.miamiOcean as [string, string, string]}
        style={styles.container}
      >
        <SafeAreaView style={styles.safeArea}>
        <WaveAnimation />

        <View style={styles.header}>
          <View style={styles.headerTop}>
            <TouchableOpacity
              style={styles.backButton}
              onPress={() => {
                if (fromBecomeOwner) {
                  router.back();
                } else if (router.canGoBack()) {
                  router.back();
                } else {
                  router.replace('/settings');
                }
              }}
              activeOpacity={0.8}
            >
              <View style={styles.backButtonGlass}>
                <View style={styles.backButtonInner}>
                  <Ionicons name="arrow-back" size={22} color={Theme.colors.textPrimary} />
                </View>
              </View>
            </TouchableOpacity>
            <Text style={styles.title}>Owner Hub</Text>
          </View>
          <View style={styles.statusRow}>
            <Text style={styles.statusLabel}>{isOnline ? 'Online' : 'Offline'}</Text>
            <View style={[styles.switchContainer, isOnline && styles.switchGlow]}>
              <Switch
                value={isOnline}
                onValueChange={toggleOnlineStatus}
                disabled={scheduleConfig?.enabled === true}
                trackColor={{ false: 'rgba(255, 255, 255, 0.3)', true: '#4ADE80' }}
                thumbColor="#FFFFFF"
                ios_backgroundColor="rgba(255, 255, 255, 0.3)"
              />
            </View>
            <TouchableOpacity
              style={[
                styles.scheduleButton,
                scheduleConfig?.enabled && styles.scheduleButtonActive
              ]}
              onPress={handleSchedulePress}
              activeOpacity={0.8}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="time-outline" size={16} color={Theme.colors.textSecondary} />
              <Text style={styles.scheduleButtonText}>Schedule</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.locationButton}
              onPress={handlePickupLocationsPress}
              activeOpacity={0.8}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="location-outline" size={16} color={Theme.colors.textSecondary} />
              <Text style={styles.locationButtonText}>Location</Text>
            </TouchableOpacity>
          </View>
        </View>

        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Fueled Message */}
          {showFueledMessage && (
            <View style={styles.fueledMessageContainer}>
              <Text style={styles.fueledMessageText}>Jet skis are fueled and ready</Text>
              <TouchableOpacity
                style={styles.checkboxContainer}
                onPress={() => {
                  setFueledChecked(true);
                  // Hide message after a brief moment to show the checkmark
                  setTimeout(() => setShowFueledMessage(false), 200);
                }}
                activeOpacity={0.8}
              >
                <View style={[styles.checkbox, fueledChecked && styles.checkboxChecked]}>
                  {fueledChecked && (
                    <Ionicons name="checkmark" size={18} color={Theme.colors.textPrimary} />
                  )}
                </View>
              </TouchableOpacity>
            </View>
          )}

          {/* Quick Actions Section */}
          <View style={styles.quickActionsSection}>
            {/* Owner Notifications */}
            <TouchableOpacity
              style={styles.actionCard}
              onPress={handleNotificationsPress}
              activeOpacity={0.8}
            >
              <View style={styles.actionIconContainer}>
                <Ionicons name="notifications" size={26} color="#FFFFFF" />
              </View>
              <View style={styles.actionContent}>
                <Text style={styles.actionTitle}>Owner Notifications</Text>
                <Text style={styles.actionSubtitle}>View your notifications</Text>
              </View>
              <Ionicons name="chevron-forward" size={22} color="rgba(255, 255, 255, 0.4)" />
            </TouchableOpacity>

            {/* Upcoming Rides */}
            <TouchableOpacity
              style={styles.actionCard}
              onPress={handleUpcomingRidesPress}
              activeOpacity={0.8}
            >
              <View style={styles.actionIconContainer}>
                <Ionicons name="calendar" size={26} color="#FFFFFF" />
              </View>
              <View style={styles.actionContent}>
                <Text style={styles.actionTitle}>Upcoming Rides</Text>
                <Text style={styles.actionSubtitle}>
                  {nextRideTime ? `Next ride at ${nextRideTime}` : 'No upcoming rides'}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={22} color="rgba(255, 255, 255, 0.4)" />
            </TouchableOpacity>

            {/* My Listings */}
            <TouchableOpacity
              style={styles.actionCard}
              onPress={handleMyListingsPress}
              activeOpacity={0.8}
            >
              <View style={styles.actionIconContainer}>
                <Ionicons name="list" size={26} color="#FFFFFF" />
              </View>
              <View style={styles.actionContent}>
                <Text style={styles.actionTitle}>My Listings</Text>
                <Text style={styles.actionSubtitle}>Manage your jet ski listings</Text>
              </View>
              <Ionicons name="chevron-forward" size={22} color="rgba(255, 255, 255, 0.4)" />
            </TouchableOpacity>

            {/* Earnings */}
            <TouchableOpacity
              style={styles.actionCard}
              onPress={handleEarningsPress}
              activeOpacity={0.8}
            >
              <View style={styles.actionIconContainer}>
                <Ionicons name="cash" size={26} color="#FFFFFF" />
              </View>
              <View style={styles.actionContent}>
                <Text style={styles.actionTitle}>Earnings</Text>
                <Text style={styles.actionSubtitle}>View payouts and earnings history</Text>
              </View>
              <Ionicons name="chevron-forward" size={22} color="rgba(255, 255, 255, 0.4)" />
            </TouchableOpacity>
          </View>
        </ScrollView>

        {/* Subscription prompt banner - shows 0.5s after load when not subscribed */}
        {showSubscriptionBanner && (
          <Animated.View style={[styles.subscriptionBannerOverlay, subscriptionBannerFadeStyle]}>
            <View style={styles.subscriptionBannerBackdrop} />
            <View style={styles.subscriptionBannerStack}>
              {showTrialOverBanner && hasUsedTrial && (
                <Animated.View style={[styles.trialOverBanner, trialOverBannerFadeStyle]}>
                  <Text style={styles.trialOverBannerText}>20 day free trial over</Text>
                  <TouchableOpacity
                    style={styles.trialOverBannerClose}
                    onPress={handleDismissTrialOverBanner}
                    hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  >
                    <Ionicons name="close" size={20} color="#FFD700" />
                  </TouchableOpacity>
                </Animated.View>
              )}
              <View style={styles.subscriptionBanner} pointerEvents="box-none">
              <View style={styles.subscriptionBannerIconWrap}>
                <Ionicons name="business" size={40} color="#00B4DB" />
              </View>
              <Text style={styles.subscriptionBannerTitle}>Unlock Owner Hub</Text>
              <ScrollView
                style={styles.subscriptionBannerScroll}
                contentContainerStyle={styles.subscriptionBannerScrollContent}
                showsVerticalScrollIndicator={true}
                indicatorStyle="white"
                bounces={false}
              >
                <Text style={styles.subscriptionBannerText}>
                  Owner Hub gives you everything you need to rent out your jet skis and earn.
                </Text>
                <View style={styles.subscriptionBannerFeature}>
                  <Ionicons name="radio" size={18} color="#00B4DB" />
                  <Text style={styles.subscriptionBannerFeatureText}>Go online/offline to control when you receive booking requests</Text>
                </View>
                <View style={styles.subscriptionBannerFeature}>
                  <Ionicons name="list" size={18} color="#00B4DB" />
                  <Text style={styles.subscriptionBannerFeatureText}>Manage your jet ski listings with photos and details</Text>
                </View>
                <View style={styles.subscriptionBannerFeature}>
                  <Ionicons name="calendar" size={18} color="#00B4DB" />
                  <Text style={styles.subscriptionBannerFeatureText}>View and manage upcoming rides in one place</Text>
                </View>
                <View style={styles.subscriptionBannerFeature}>
                  <Ionicons name="cash" size={18} color="#00B4DB" />
                  <Text style={styles.subscriptionBannerFeatureText}>Track earnings and get payouts to your bank</Text>
                </View>
                <View style={styles.subscriptionBannerFeature}>
                  <Ionicons name="time-outline" size={18} color="#00B4DB" />
                  <Text style={styles.subscriptionBannerFeatureText}>Set your schedule and pickup locations</Text>
                </View>
              </ScrollView>
              <View style={styles.subscriptionBannerScrollIndicator}>
                <Ionicons name="chevron-down" size={20} color="rgba(255, 255, 255, 0.6)" />
                <Text style={styles.subscriptionBannerScrollIndicatorText}>Scroll for more</Text>
              </View>
              <TouchableOpacity
                style={styles.subscriptionBannerButton}
                onPress={() => {
                  closeSubscriptionBanner(() => setShowHypeBanner(true));
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.subscriptionBannerButtonText}>Sign up</Text>
              </TouchableOpacity>
              {!hasUsedTrial && (
                <TouchableOpacity
                  style={styles.subscriptionBannerTrialButton}
                  onPress={handleStartTrial}
                  activeOpacity={0.85}
                >
                  <Text style={styles.subscriptionBannerTrialButtonText}>20-day free trial</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.subscriptionBannerNoThanks}
                onPress={() => {
                  closeSubscriptionBanner(() => router.back());
                }}
                activeOpacity={0.7}
              >
                <Text style={styles.subscriptionBannerNoThanksText}>No thanks, take me back</Text>
              </TouchableOpacity>
            </View>
            </View>
          </Animated.View>
        )}

        {/* Hype banner - shows 0.5s after Sign up is pressed */}
        {showHypeBanner && (
          <Animated.View style={[styles.subscriptionBannerOverlay, hypeBannerFadeStyle]}>
            <View style={styles.subscriptionBannerBackdrop} />
            <View style={styles.hypeBanner}>
              <TouchableOpacity
                style={styles.hypeBannerBack}
                onPress={() => {
                  closeHypeBanner(() => setTimeout(() => setShowSubscriptionBanner(true), 250));
                }}
                hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              >
                <Ionicons name="arrow-back" size={18} color="#00B4DB" />
                <Text style={styles.hypeBannerBackText}>Back</Text>
              </TouchableOpacity>
              <View style={styles.hypeBannerIconWrap}>
                <Ionicons name="rocket" size={44} color="#00B4DB" />
              </View>
              <Text style={styles.hypeBannerTitle}>Rocket into earnings</Text>
              <Text style={styles.hypeBannerText}>
                Owner Hub lets you earn from your jet skis on your schedule. List once, get matched with renters, and get paid. It's that simple.
              </Text>
              <TouchableOpacity
                style={styles.hypeBannerButton}
                onPress={() => {
                  closeHypeBanner(() => setTimeout(() => setShowPaymentBottomSheet(true), 300));
                }}
                activeOpacity={0.85}
              >
                <Text style={styles.hypeBannerButtonText}>Let's go</Text>
              </TouchableOpacity>
            </View>
          </Animated.View>
        )}

        <OwnerSubscriptionBottomSheet
          visible={showPaymentBottomSheet}
          onClose={(reason) => {
            setShowPaymentBottomSheet(false);
            if (reason !== 'trial' && reason !== 'card_selected') {
              setTimeout(() => setShowSubscriptionBanner(true), 450);
            }
          }}
          hasUsedTrial={hasUsedTrial}
          onTrialStarted={() => {
            setHasSubscription(true);
            setHasUsedTrial(true);
          }}
          onSubscriptionStarted={() => setHasSubscription(true)}
        />
      </SafeAreaView>

      </LinearGradient>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  header: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: Theme.spacing.sm,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.md,
    marginBottom: 8,
  },
  backButton: {
    alignSelf: 'flex-start',
  },
  backButtonGlass: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: 24,
    borderWidth: 1.5,
    borderColor: Theme.colors.glassBorder,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 12,
    elevation: 6,
    width: 48,
    height: 48,
  },
  backButtonInner: {
    backgroundColor: Theme.colors.glassOverlay,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    height: '100%',
  },
  headerBottom: {
    marginBottom: 8,
    alignSelf: 'flex-start',
  },
  title: {
    fontSize: 36,
    fontWeight: '900',
    color: Theme.colors.textPrimary,
    letterSpacing: -0.5,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    alignSelf: 'flex-start',
  },
  statusLabel: {
    fontSize: 13,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.65,
  },
  switchContainer: {
    transform: [{ scale: 0.85 }],
  },
  scheduleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  scheduleButtonActive: {
    borderColor: '#4ADE80',
    borderWidth: 2,
  },
  scheduleButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  locationButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: Theme.colors.neonBlue,
    paddingHorizontal: 12,
    paddingVertical: 6,
    shadowColor: Theme.colors.neonBlue,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
    elevation: 4,
  },
  locationButtonText: {
    fontSize: 12,
    fontWeight: '600',
    color: Theme.colors.textSecondary,
    opacity: 0.8,
  },
  switchGlow: {
    shadowColor: '#4ADE80',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
    elevation: 4,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: Theme.spacing.lg,
    paddingTop: Theme.spacing.md,
    paddingBottom: 120,
  },
  quickActionsSection: {
    gap: Theme.spacing.md,
  },
  actionCard: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    paddingVertical: 21.6,
    paddingHorizontal: Theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.md,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
    elevation: 6,
  },
  actionIconContainer: {
    width: 59,
    height: 59,
    borderRadius: Theme.borderRadius.md,
    backgroundColor: 'rgba(0, 180, 219, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  actionContent: {
    flex: 1,
    gap: 4,
  },
  actionTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: Theme.colors.textPrimary,
  },
  actionSubtitle: {
    fontSize: 13,
    fontWeight: '500',
    color: Theme.colors.textSecondary,
    opacity: 0.72,
  },
  fueledMessageContainer: {
    backgroundColor: Theme.colors.glassWhite,
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: Theme.colors.glassBorder,
    padding: Theme.spacing.md,
    marginBottom: Theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    ...Theme.shadows.glass,
  },
  fueledMessageText: {
    fontSize: 16,
    fontWeight: '600',
    color: Theme.colors.textPrimary,
    flex: 1,
  },
  checkboxContainer: {
    marginLeft: Theme.spacing.sm,
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: Theme.colors.glassBorder,
    backgroundColor: Theme.colors.glassOverlay,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxChecked: {
    backgroundColor: Theme.colors.primaryBlue,
    borderColor: Theme.colors.neonBlue,
  },
  stripeWarningCard: {
    backgroundColor: 'rgba(255, 215, 0, 0.15)',
    borderRadius: Theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 215, 0, 0.4)',
    padding: Theme.spacing.md,
    marginBottom: Theme.spacing.md,
    ...Theme.shadows.glass,
  },
  stripeWarningHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Theme.spacing.xs,
    marginBottom: Theme.spacing.xs,
  },
  stripeWarningTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#FFD700',
  },
  stripeWarningText: {
    fontSize: 14,
    fontWeight: '500',
    color: Theme.colors.textPrimary,
    opacity: 0.9,
    marginBottom: Theme.spacing.sm,
    lineHeight: 20,
  },
  stripeOnboardingButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFD700',
    borderRadius: Theme.borderRadius.md,
    paddingVertical: Theme.spacing.sm,
    paddingHorizontal: Theme.spacing.md,
    gap: Theme.spacing.xs,
    ...Theme.shadows.button,
  },
  stripeOnboardingButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#000000',
  },
  subscriptionBannerOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Theme.spacing.xl,
    zIndex: 9999,
  },
  subscriptionBannerStack: {
    alignItems: 'center',
    width: '100%',
    maxWidth: 360,
  },
  trialOverBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(0, 180, 219, 0.5)',
    paddingVertical: 12,
    paddingHorizontal: 16,
    marginBottom: 12,
    width: '100%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
  trialOverBannerText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFD700',
  },
  trialOverBannerClose: {
    padding: 4,
  },
  subscriptionBannerBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  subscriptionBanner: {
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(0, 180, 219, 0.5)',
    padding: Theme.spacing.xl,
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.3,
    shadowRadius: 24,
    elevation: 12,
  },
  subscriptionBannerIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Theme.spacing.md,
  },
  subscriptionBannerTitle: {
    fontSize: 24,
    fontWeight: '800',
    color: '#00B4DB',
    marginBottom: Theme.spacing.sm,
    textAlign: 'center',
  },
  subscriptionBannerScroll: {
    maxHeight: 220,
    width: '100%',
  },
  subscriptionBannerScrollContent: {
    paddingBottom: Theme.spacing.sm,
  },
  subscriptionBannerText: {
    fontSize: 15,
    fontWeight: '500',
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: 22,
    opacity: 0.95,
    marginBottom: Theme.spacing.md,
  },
  subscriptionBannerFeature: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: Theme.spacing.sm,
  },
  subscriptionBannerFeatureText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
    color: 'rgba(255, 255, 255, 0.9)',
    lineHeight: 20,
  },
  subscriptionBannerScrollIndicator: {
    alignItems: 'center',
    marginTop: Theme.spacing.sm,
    marginBottom: Theme.spacing.lg,
    gap: 4,
  },
  subscriptionBannerScrollIndicatorText: {
    fontSize: 12,
    color: 'rgba(255, 255, 255, 0.6)',
    fontWeight: '500',
  },
  subscriptionBannerButton: {
    backgroundColor: '#00B4DB',
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 32,
    width: '100%',
    alignItems: 'center',
    marginBottom: Theme.spacing.sm,
  },
  subscriptionBannerButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  subscriptionBannerTrialButton: {
    paddingVertical: 12,
    paddingHorizontal: 24,
    marginTop: Theme.spacing.xs,
  },
  subscriptionBannerTrialButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: 'rgba(255, 255, 255, 0.9)',
  },
  subscriptionBannerNoThanks: {
    paddingVertical: Theme.spacing.xs,
    paddingHorizontal: Theme.spacing.md,
    marginTop: 4,
  },
  subscriptionBannerNoThanksText: {
    fontSize: 13,
    color: 'rgba(255, 255, 255, 0.5)',
    fontWeight: '500',
  },
  hypeBanner: {
    position: 'relative',
    backgroundColor: 'rgba(0, 0, 0, 0.92)',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(0, 180, 219, 0.5)',
    padding: Theme.spacing.xl,
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.3,
    shadowRadius: 24,
    elevation: 12,
  },
  hypeBannerBack: {
    position: 'absolute',
    top: 20,
    left: Theme.spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    zIndex: 1,
  },
  hypeBannerBackText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#00B4DB',
  },
  hypeBannerIconWrap: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(0, 180, 219, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Theme.spacing.md,
  },
  hypeBannerTitle: {
    fontSize: 26,
    fontWeight: '800',
    color: '#00B4DB',
    marginBottom: Theme.spacing.sm,
    textAlign: 'center',
  },
  hypeBannerText: {
    fontSize: 16,
    fontWeight: '500',
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: 24,
    opacity: 0.95,
    marginBottom: Theme.spacing.lg,
  },
  hypeBannerButton: {
    backgroundColor: '#00B4DB',
    borderRadius: 16,
    paddingVertical: 16,
    paddingHorizontal: 32,
    width: '100%',
    alignItems: 'center',
  },
  hypeBannerButtonText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});

