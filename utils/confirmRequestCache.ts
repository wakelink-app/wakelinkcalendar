import { supabase } from './supabase';
import { getUserProfile } from '../services/profileService';
import { reverseGeocode } from './geocoding';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

interface ConfirmRequestCacheData {
  listing: any;
  userId: string;
  userName: string;
  address: string;
  pickupLocation: { latitude: number; longitude: number };
  timestamp: number;
}

// Cache confirm request data in memory
let cachedData: ConfirmRequestCacheData | null = null;
let cacheKey: string | null = null; // Store key to validate cache matches current request

/**
 * Preload confirm request data in background
 * Call this from view-listing page to speed up navigation
 */
export async function preloadConfirmRequestData(
  listingId: string,
  pickupLat: string,
  pickupLng: string
): Promise<void> {
  try {
    const key = `${listingId}_${pickupLat}_${pickupLng}`;
    
    // Skip if already cached for this exact request
    if (cachedData && cacheKey === key) {
      if (__DEV__) {
        console.log('[Confirm Request Cache] Already cached for this request');
      }
      return;
    }

    if (__DEV__) {
      console.log('[Confirm Request Cache] Preloading data...');
    }

    // Load data in parallel
    const [userResult, listingResult] = await Promise.allSettled([
      // Load user profile
      (async () => {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return { userId: '', userName: '' };
        
        const profile = await getUserProfile(user.id);
        return {
          userId: user.id,
          userName: profile?.full_name || '',
        };
      })(),
      // Load listing
      supabase
        .from('owner_listings')
        .select('*')
        .eq('id', listingId)
        .single(),
    ]);

    // Extract results
    let userId = '';
    let userName = '';
    let listing: any = null;

    if (userResult.status === 'fulfilled') {
      userId = userResult.value.userId;
      userName = userResult.value.userName;
    }

    if (listingResult.status === 'fulfilled' && listingResult.value.data) {
      listing = listingResult.value.data;
    }

    if (!listing) {
      if (__DEV__) {
        console.warn('[Confirm Request Cache] Failed to load listing');
      }
      return;
    }

    // Reverse geocode address using rate-limited utility
    let address = 'Loading address...';
    const pinLat = parseFloat(pickupLat);
    const pinLng = parseFloat(pickupLng);
    
    if (!isNaN(pinLat) && !isNaN(pinLng)) {
      try {
        address = await reverseGeocode(pinLat, pinLng);
      } catch (error) {
        if (__DEV__) {
          console.error('[Confirm Request Cache] Reverse geocode error:', error);
        }
        address = 'Address not available';
      }
    }

    // Cache the data
    cachedData = {
      listing,
      userId,
      userName,
      address,
      pickupLocation: {
        latitude: pinLat,
        longitude: pinLng,
      },
      timestamp: Date.now(),
    };
    cacheKey = key;

    if (__DEV__) {
      console.log('[Confirm Request Cache] Preloaded successfully');
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Confirm Request Cache] Error preloading:', error);
    }
  }
}

/**
 * Get cached confirm request data
 * Returns null if cache doesn't match current request or is stale
 */
export function getCachedConfirmRequestData(
  listingId: string,
  pickupLat: string,
  pickupLng: string
): ConfirmRequestCacheData | null {
  const key = `${listingId}_${pickupLat}_${pickupLng}`;
  
  // Check if cache matches and is recent (less than 30 seconds old)
  if (cachedData && cacheKey === key && Date.now() - cachedData.timestamp < 30000) {
    return cachedData;
  }
  
  return null;
}

/**
 * Clear the cache
 */
export function clearConfirmRequestCache(): void {
  cachedData = null;
  cacheKey = null;
}

