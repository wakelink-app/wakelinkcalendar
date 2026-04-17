// Cache for active pickup locations count
// Provides instant synchronous access to pickup locations count

import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from './auth';
import { supabase } from './supabase';
import { getCachedUserId } from './profileCache';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

interface PickupLocation {
  id: string;
  owner_id: string;
  name: string | null;
  address: string | null;
  lat: number;
  lng: number;
  radius_m: number;
  is_active: boolean;
  created_at: string;
}

let cachedActivePickupLocationsCount: number | null = null;
let cachedPickupLocations: PickupLocation[] | null = null;
let pickupLocationsCacheInitialized = false;

/**
 * Preload pickup locations from Supabase and cache to AsyncStorage
 * Call this early in app initialization or when user navigates to profile
 */
export async function preloadPickupLocations(): Promise<void> {
  try {
    const userId = getCachedUserId();
    if (!userId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        return;
      }
      // If we don't have cached user ID, we can't preload
      // This is fine - the page will load it when needed
      return;
    }

    // Fetch pickup locations from Supabase
    const { data, error } = await supabase
      .from('owner_pickup_locations')
      .select('id, owner_id, name, address, lat, lng, radius_m, is_active, created_at')
      .eq('owner_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      if (__DEV__) {
        console.error('❌ [Pickup Locations Cache] Error fetching:', error);
      }
      return;
    }

    const locations = data || [];
    
    // Update in-memory cache
    cachedPickupLocations = locations;
    const activeCount = locations.filter(loc => loc.is_active).length;
    cachedActivePickupLocationsCount = activeCount;
    pickupLocationsCacheInitialized = true;
    
    // Cache to AsyncStorage for instant loading on next app start
    if (locations.length > 0) {
      const cacheKey = await getUserStorageKey('cached_pickup_locations');
      await AsyncStorage.setItem(cacheKey, JSON.stringify(locations));
      
      if (__DEV__) {
        console.log('📦 [Pickup Locations Cache] Preloaded and cached', locations.length, 'locations');
      }
    }
  } catch (error) {
    if (__DEV__) {
      console.error('❌ [Pickup Locations Cache] Error preloading:', error);
    }
    // Ignore errors - not critical
  }
}

/**
 * Get cached pickup locations (synchronous, instant)
 */
export function getCachedPickupLocations(): PickupLocation[] | null {
  return pickupLocationsCacheInitialized ? cachedPickupLocations : null;
}

/**
 * Get cached active pickup locations count (synchronous, instant)
 */
export function getCachedActivePickupLocationsCount(): number | null {
  return pickupLocationsCacheInitialized ? cachedActivePickupLocationsCount : null;
}

/**
 * Update cached active pickup locations count
 */
export function setCachedActivePickupLocationsCount(count: number): void {
  cachedActivePickupLocationsCount = count;
  pickupLocationsCacheInitialized = true;
}

/**
 * Update cached pickup locations
 */
export function setCachedPickupLocations(locations: PickupLocation[]): void {
  cachedPickupLocations = locations;
  const activeCount = locations.filter(loc => loc.is_active).length;
  cachedActivePickupLocationsCount = activeCount;
  pickupLocationsCacheInitialized = true;
}

/**
 * Check if cache is initialized
 */
export function isPickupLocationsCacheInitialized(): boolean {
  return pickupLocationsCacheInitialized;
}

/**
 * Clear the cache (useful for logout)
 */
export function clearPickupLocationsCache(): void {
  cachedActivePickupLocationsCount = null;
  cachedPickupLocations = null;
  pickupLocationsCacheInitialized = false;
}
