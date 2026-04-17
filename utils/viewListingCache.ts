import { supabase } from './supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

interface ViewListingCacheData {
  listing: {
    id: string;
    name: string;
    description: string;
    photos: string[];
    pricePerHour: number;
    tier: string;
    specialPackages?: any[];
  };
  listingDetail: {
    id: string;
    name: string;
    description: string;
    photos: string[];
    pricePerHour: number;
    tier: string;
    specialPackages: any[];
  };
  timestamp: number;
}

// Cache view listing data in memory
const cachedListings: Map<string, ViewListingCacheData> = new Map();
const CACHE_EXPIRY = 60000; // 60 seconds

/**
 * Preload view listing data in background
 * Call this from location-confirm page when listings are available
 */
export async function preloadViewListingData(listingId: string): Promise<void> {
  try {
    // Skip if already cached and recent
    const cached = cachedListings.get(listingId);
    if (cached && Date.now() - cached.timestamp < CACHE_EXPIRY) {
      if (__DEV__) {
        console.log('[View Listing Cache] Already cached for listing:', listingId);
      }
      return;
    }

    if (__DEV__) {
      console.log('[View Listing Cache] Preloading listing:', listingId);
    }

    // Load listing from Supabase
    const { data, error } = await supabase
      .from('owner_listings')
      .select('*')
      .eq('id', listingId)
      .single();

    if (error || !data) {
      if (__DEV__) {
        console.warn('[View Listing Cache] Failed to load listing:', error);
      }
      return;
    }

    // Format listing data
    const listingData = {
      id: data.id,
      name: data.name,
      description: data.description || '',
      photos: data.photos || [],
      pricePerHour: data.price_per_hour,
      tier: data.tier || 'standard',
    };

    const listingDetailData = {
      id: data.id,
      name: data.name,
      description: data.description || '',
      photos: data.photos || [],
      pricePerHour: data.price_per_hour,
      tier: data.tier || 'standard',
      specialPackages: data.special_packages || [],
    };

    // Cache the data
    cachedListings.set(listingId, {
      listing: listingData,
      listingDetail: listingDetailData,
      timestamp: Date.now(),
    });

    if (__DEV__) {
      console.log('[View Listing Cache] Preloaded successfully for listing:', listingId);
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[View Listing Cache] Error preloading:', error);
    }
  }
}

/**
 * Preload multiple listings at once
 * Useful when bottom sheet shows multiple listings
 */
export async function preloadMultipleListings(listingIds: string[]): Promise<void> {
  // Preload all listings in parallel
  await Promise.allSettled(
    listingIds.map(id => preloadViewListingData(id))
  );
}

/**
 * Get cached view listing data
 * Returns null if cache doesn't exist or is stale
 */
export function getCachedViewListingData(listingId: string): ViewListingCacheData | null {
  const cached = cachedListings.get(listingId);
  
  if (!cached) {
    return null;
  }

  // Check if cache is still valid
  if (Date.now() - cached.timestamp > CACHE_EXPIRY) {
    cachedListings.delete(listingId);
    return null;
  }

  return cached;
}

/**
 * Clear the cache for a specific listing
 */
export function clearViewListingCache(listingId?: string): void {
  if (listingId) {
    cachedListings.delete(listingId);
  } else {
    cachedListings.clear();
  }
}

