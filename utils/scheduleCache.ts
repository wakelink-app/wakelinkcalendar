import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from './auth';
import { getUserProfile } from '../services/profileService';
import { supabase } from './supabase';
import {
  getDeviceTimezone,
  normalizeScheduleBlockedDates,
  normalizeScheduleDayBlackouts,
} from './scheduleUtils';
import type { ScheduleConfig } from './scheduleUtils';

const SCHEDULE_STORAGE_KEY = 'owner_schedule_config';

// Cache schedule config in memory for instant display
let cachedScheduleConfig: ScheduleConfig | null = null;
let scheduleCacheInitialized = false;

/**
 * Preload schedule config from AsyncStorage and Supabase
 * Call this early in app initialization or when user navigates to profile/owner hub
 */
export async function preloadSchedule(): Promise<void> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      cachedScheduleConfig = null;
      scheduleCacheInitialized = true;
      return;
    }

    // Try to load from AsyncStorage first (fastest)
    const storageKey = await getUserStorageKey(SCHEDULE_STORAGE_KEY);
    const cached = await AsyncStorage.getItem(storageKey);
    
    if (cached) {
      try {
        const cachedConfig = JSON.parse(cached);
        cachedScheduleConfig = {
          enabled: cachedConfig.enabled || false,
          onTime: cachedConfig.onTime || '09:00',
          offTime: cachedConfig.offTime || '17:00',
          timezone: cachedConfig.timezone || getDeviceTimezone(),
          blockedDates: normalizeScheduleBlockedDates(cachedConfig.blockedDates),
          dayBlackouts: normalizeScheduleDayBlackouts(cachedConfig.dayBlackouts),
        };
        scheduleCacheInitialized = true;
        if (__DEV__) {
          console.log('📅 [Schedule Cache] Preloaded from AsyncStorage:', cachedScheduleConfig);
        }
        return; // Exit early - cache is ready
      } catch (e) {
        // Invalid cache, continue to load from Supabase
      }
    }

    // Load from Supabase (source of truth)
    const profile = await getUserProfile(user.id);
    if (profile) {
      const config: ScheduleConfig = {
        enabled: profile.schedule_enabled || false,
        onTime: profile.schedule_on_time || '09:00',
        offTime: profile.schedule_off_time || '17:00',
        timezone: profile.schedule_timezone || getDeviceTimezone(),
        blockedDates: normalizeScheduleBlockedDates(profile.schedule_blocked_dates),
        dayBlackouts: normalizeScheduleDayBlackouts(profile.schedule_day_blackouts),
      };
      
      cachedScheduleConfig = config;
      
      // Also save to AsyncStorage for next time
      await AsyncStorage.setItem(storageKey, JSON.stringify({
        enabled: config.enabled,
        onTime: config.onTime,
        offTime: config.offTime,
        timezone: config.timezone,
        blockedDates: config.blockedDates ?? [],
        dayBlackouts: config.dayBlackouts ?? {},
      }));
      
      if (__DEV__) {
        console.log('📅 [Schedule Cache] Preloaded from Supabase:', config);
      }
    } else {
      cachedScheduleConfig = {
        enabled: false,
        onTime: '09:00',
        offTime: '17:00',
        timezone: getDeviceTimezone(),
        blockedDates: [],
        dayBlackouts: {},
      };
    }
    
    scheduleCacheInitialized = true;
  } catch (error) {
    if (__DEV__) {
      console.error('❌ [Schedule Cache] Error preloading:', error);
    }
    cachedScheduleConfig = {
      enabled: false,
      onTime: '09:00',
      offTime: '17:00',
      timezone: getDeviceTimezone(),
      blockedDates: [],
      dayBlackouts: {},
    };
    scheduleCacheInitialized = true;
  }
}

/**
 * Get cached schedule config (synchronous, instant)
 */
export function getCachedScheduleConfig(): ScheduleConfig | null {
  return scheduleCacheInitialized ? cachedScheduleConfig : null;
}

/**
 * Update cached schedule config
 */
export function setCachedScheduleConfig(config: ScheduleConfig): void {
  cachedScheduleConfig = config;
  scheduleCacheInitialized = true;
}

/**
 * Check if cache is initialized
 */
export function isScheduleCacheInitialized(): boolean {
  return scheduleCacheInitialized;
}

