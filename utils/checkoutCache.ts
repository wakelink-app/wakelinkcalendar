import { supabase } from './supabase';
import { getUserProfile } from '../services/profileService';
import { getPaymentMethods, PaymentMethod } from '../services/paymentMethodService';
import { reverseGeocode as reverseGeocodeUtil } from './geocoding';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

export interface CheckoutOwnerPreview {
  full_name: string | null;
  photo_url: string | null;
  total_bookings: number;
  username?: string | null;
  vibe_emoji?: string | null;
  about_you?: string | null;
  created_at?: string | null;
  role?: string | null;
  online_status?: boolean;
  schedule_enabled?: boolean;
  schedule_on_time?: string | null;
  schedule_off_time?: string | null;
  schedule_timezone?: string | null;
  owner_subscription_active?: boolean;
}

interface CheckoutCacheData {
  listing: any;
  userId: string;
  userName: string;
  address: string;
  pickupLocation: { latitude: number; longitude: number };
  paymentMethods: PaymentMethod[];
  /** Preloaded host profile for checkout (same as `getUserProfile(listing.owner_id)`). */
  ownerPreview?: CheckoutOwnerPreview;
  timestamp: number;
}

// Cache checkout data in memory
let cachedData: CheckoutCacheData | null = null;
let cacheKey: string | null = null; // Store key to validate cache matches current request

/**
 * Preload checkout data in background
 * Call this from view-listing page to speed up navigation
 */
export async function preloadCheckoutData(
  listingId: string,
  pickupLat: string,
  pickupLng: string
): Promise<void> {
  try {
    const key = `${listingId}_${pickupLat}_${pickupLng}`;
    
    // Skip if already cached for this exact request
    if (cachedData && cacheKey === key) {
      if (__DEV__) {
        console.log('[Checkout Cache] Already cached for this request');
      }
      return;
    }

    if (__DEV__) {
      console.log('[Checkout Cache] Preloading data...');
    }

    // Load data in parallel
    const [userResult, listingResult, paymentMethodsResult] = await Promise.allSettled([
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
      // Load payment methods
      getPaymentMethods(),
    ]);

    // Extract results
    let userId = '';
    let userName = '';
    let listing: any = null;
    let paymentMethods: PaymentMethod[] = [];

    if (userResult.status === 'fulfilled') {
      userId = userResult.value.userId;
      userName = userResult.value.userName;
    }

    if (listingResult.status === 'fulfilled' && listingResult.value.data) {
      listing = listingResult.value.data;
    }

    if (paymentMethodsResult.status === 'fulfilled') {
      paymentMethods = paymentMethodsResult.value;
    }

    if (!listing) {
      if (__DEV__) {
        console.warn('[Checkout Cache] Failed to load listing');
      }
      return;
    }

    let ownerPreview: CheckoutOwnerPreview | undefined;
    if (listing.owner_id) {
      try {
        const op = await getUserProfile(listing.owner_id);
        if (op) {
          ownerPreview = {
            full_name: op.full_name,
            photo_url: op.photo_url,
            total_bookings: typeof op.total_bookings === 'number' ? op.total_bookings : 0,
            username: op.username,
            vibe_emoji: op.vibe_emoji,
            about_you: op.about_you,
            created_at: op.created_at,
            role: op.role ?? undefined,
            online_status: op.online_status,
            schedule_enabled: op.schedule_enabled,
            schedule_on_time: op.schedule_on_time,
            schedule_off_time: op.schedule_off_time,
            schedule_timezone: op.schedule_timezone,
            owner_subscription_active: !!op.owner_subscription_active,
          };
        }
      } catch {
        // non-fatal: checkout will fetch again
      }
    }

    // Reverse geocode address using rate-limited utility
    let address = 'Loading address...';
    const pinLat = parseFloat(pickupLat);
    const pinLng = parseFloat(pickupLng);
    
    if (!isNaN(pinLat) && !isNaN(pinLng)) {
      try {
        address = await reverseGeocodeUtil(pinLat, pinLng);
      } catch (geocodeError) {
        if (__DEV__) {
          console.warn('[Checkout Cache] Failed to reverse geocode:', geocodeError);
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
      paymentMethods,
      ownerPreview,
      timestamp: Date.now(),
    };
    cacheKey = key;

    if (__DEV__) {
      console.log('[Checkout Cache] Preloaded successfully');
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Checkout Cache] Error preloading:', error);
    }
  }
}

/**
 * Get cached checkout data
 * Returns null if cache is missing or expired
 */
export function getCachedCheckoutData(
  listingId: string,
  pickupLat: string,
  pickupLng: string
): CheckoutCacheData | null {
  const key = `${listingId}_${pickupLat}_${pickupLng}`;
  
  // Check if cache matches and is recent (within 2 minutes)
  if (cachedData && cacheKey === key) {
    const age = Date.now() - cachedData.timestamp;
    if (age < 120000) { // 2 minutes
      if (__DEV__) {
        console.log('[Checkout Cache] Using cached data');
      }
      return cachedData;
    }
  }

  return null;
}

/**
 * Clear checkout cache
 */
export function clearCheckoutCache(): void {
  cachedData = null;
  cacheKey = null;
}

