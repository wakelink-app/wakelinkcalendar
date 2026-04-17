import AsyncStorage from '@react-native-async-storage/async-storage';
import { getAvailableOwnersForMap, AvailableListing } from '../services/mapAvailabilityService';
import {
  fetchConflictingListingIds,
  fetchRenterListingIdsBlockedForWindow,
} from '../services/listingTimeConflicts';
import { getCachedLocation, getCurrentLocation, isLocationFresh } from './locationCache';
import { calculateDistance } from './location';
import { supabase } from './supabase';
import { SkiCardData } from '../components/SkiCard';
import { reverseGeocode } from './geocoding';
import { getUserProfile } from '../services/profileService';
import { sameSupabaseUserId } from './auth';

const QUICK_PICKS_CACHE_KEY = 'cached_quick_picks';
const CACHE_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const QUICK_PICKS_WINDOW_MS = 60 * 60 * 1000; // must match map RPC window (now → +1h)

/** Drop cards whose listing is booked/hold for the Quick Picks time window. */
export async function filterQuickPicksByTimeWindow<T extends { listingId?: string }>(
  cards: T[]
): Promise<T[]> {
  if (!cards.length) return [];
  const now = new Date();
  const end = new Date(now.getTime() + QUICK_PICKS_WINDOW_MS);
  const startISO = now.toISOString();
  const endISO = end.toISOString();
  const ids = cards.map((c) => c.listingId).filter((id): id is string => !!id);
  if (!ids.length) return [];
  const conflicts = await fetchConflictingListingIds(ids, startISO, endISO);
  return cards.filter((c) => c.listingId && !conflicts.has(c.listingId));
}

interface CachedQuickPicks {
  data: SkiCardData[];
  timestamp: number;
}

// Helper to transform AvailableListing to SkiCardData
const transformListingToSkiCard = async (
  listing: AvailableListing,
  ownerLat: number,
  ownerLng: number,
  userLat: number,
  userLng: number,
  ownerId: string
): Promise<SkiCardData> => {
  const distance = calculateDistance(userLat, userLng, ownerLat, ownerLng);
  
  // Create unique ID by combining listing_id with owner_id and location
  const uniqueId = `${listing.listing_id}_${ownerId}_${ownerLat.toFixed(4)}_${ownerLng.toFixed(4)}`;
  
  // Try to get address from owner_pickup_locations table first
  let address: string | undefined;
  try {
    const { data: pickupLocations } = await supabase
      .from('owner_pickup_locations')
      .select('address, name, lat, lng')
      .eq('owner_id', ownerId)
      .eq('is_active', true);
    
    // Find the pickup location that matches these coordinates (within small tolerance)
    const pickupLocation = pickupLocations?.find((loc) => {
      const latDiff = Math.abs(loc.lat - ownerLat);
      const lngDiff = Math.abs(loc.lng - ownerLng);
      // Allow 0.0001 degree tolerance (approximately 11 meters)
      return latDiff < 0.0001 && lngDiff < 0.0001;
    });
    
    if (pickupLocation?.address) {
      address = pickupLocation.address;
    } else if (pickupLocation?.name) {
      address = pickupLocation.name;
    } else {
      // Fallback to reverse geocoding
      try {
        address = await reverseGeocode(ownerLat, ownerLng);
      } catch (error) {
        // If reverse geocoding fails, leave address undefined
        console.warn('[Quick Picks] Failed to get address for', ownerLat, ownerLng);
      }
    }
  } catch (error) {
    // If database query fails, try reverse geocoding
    try {
      address = await reverseGeocode(ownerLat, ownerLng);
    } catch (geocodeError) {
      console.warn('[Quick Picks] Failed to get address:', geocodeError);
    }
  }
  
  // Fetch owner's name, photo, and total bookings
  let ownerName: string | undefined;
  let ownerPhotoUrl: string | undefined;
  let ownerTotalBookings: number | undefined;
  try {
    const ownerProfile = await getUserProfile(ownerId);
    if (ownerProfile?.full_name) {
      ownerName = ownerProfile.full_name;
    }
    if (ownerProfile?.photo_url) {
      ownerPhotoUrl = ownerProfile.photo_url;
    }
    if (ownerProfile?.total_bookings !== undefined) {
      ownerTotalBookings = ownerProfile.total_bookings;
    }
  } catch (error) {
    console.warn('[Quick Picks] Failed to get owner profile:', error);
  }
  
  return {
    id: uniqueId,
    listingId: listing.listing_id,
    name: listing.name || 'Jet Ski',
    pricePerHour: parseFloat(listing.price_per_hour) || 0,
    distance: Math.round(distance * 10) / 10,
    address: address,
    pickupLat: ownerLat,
    pickupLng: ownerLng,
    rating: 4.9, // Default rating
    tier: (listing.tier?.toLowerCase() as 'standard' | 'lux' | 'grande') || 'standard',
    photos: listing.photos && listing.photos.length > 0 ? listing.photos : undefined,
    ownerId: ownerId,
    ownerName: ownerName,
    ownerPhotoUrl: ownerPhotoUrl,
    ownerTotalBookings: ownerTotalBookings,
  };
};

/**
 * Preload Quick Picks data during app initialization
 * Fetches 3 random available listings and caches them
 */
export async function preloadQuickPicks(): Promise<void> {
  try {
    // Get current user location (fresh if available, otherwise cached)
    // Use fresh location if cache is older than 30 seconds
    let userLocation;
    if (isLocationFresh()) {
      userLocation = getCachedLocation();
    } else {
      // Get fresh location for accurate distance
      userLocation = await getCurrentLocation();
    }
    
    if (!userLocation.latitude || !userLocation.longitude) {
      return;
    }

    // Get current user ID to exclude own listings
    const { data: { user } } = await supabase.auth.getUser();
    const currentUserId = user?.id;

    const now = new Date();
    const oneHourLater = new Date(now.getTime() + 60 * 60 * 1000);
    const startAtISO = now.toISOString();
    const endAtISO = oneHourLater.toISOString();

    let bookedListingIds = new Set<string>();
    if (currentUserId) {
      try {
        bookedListingIds = await fetchRenterListingIdsBlockedForWindow(
          currentUserId,
          startAtISO,
          endAtISO
        );
      } catch (error) {
        console.warn('[Quick Picks Cache] Error fetching renter blocks for window:', error);
      }
    }

    // Fetch all available listings (any tier)
    const owners = await getAvailableOwnersForMap(
      startAtISO,
      endAtISO,
      null // Any tier
    );

    // Flatten all listings with owner location info, excluding user's own listings
    const allListings: Array<{
      listing: AvailableListing;
      ownerLat: number;
      ownerLng: number;
      ownerId: string;
    }> = [];

    owners.forEach((owner) => {
      if (sameSupabaseUserId(owner.owner_id, currentUserId)) {
        return;
      }
      
      owner.available_listings.forEach((listing) => {
        // Skip if user already has a booking for this jet ski
        if (bookedListingIds.has(listing.listing_id)) {
          return;
        }
        
        allListings.push({
          listing,
          ownerLat: owner.pickup_lat,
          ownerLng: owner.pickup_lng,
          ownerId: owner.owner_id,
        });
      });
    });

    if (allListings.length === 0) {
      // Cache empty array
      await AsyncStorage.setItem(
        QUICK_PICKS_CACHE_KEY,
        JSON.stringify({ data: [], timestamp: Date.now() })
      );
      return;
    }

    // Deduplicate by listing_id
    const seenListingIds = new Set<string>();
    const uniqueListings = allListings.filter(({ listing }) => {
      if (seenListingIds.has(listing.listing_id)) {
        return false;
      }
      seenListingIds.add(listing.listing_id);
      return true;
    });

    const sorted = [...uniqueListings].sort((a, b) => {
      const da = calculateDistance(
        userLocation.latitude,
        userLocation.longitude,
        a.ownerLat,
        a.ownerLng
      );
      const db = calculateDistance(
        userLocation.latitude,
        userLocation.longitude,
        b.ownerLat,
        b.ownerLng
      );
      return da - db;
    });
    const selected = sorted.slice(0, Math.min(3, sorted.length));

    // Transform to SkiCardData format (with addresses)
    let quickPicksData = await Promise.all(
      selected.map(({ listing, ownerLat, ownerLng, ownerId }) =>
        transformListingToSkiCard(
          listing,
          ownerLat,
          ownerLng,
          userLocation.latitude,
          userLocation.longitude,
          ownerId
        )
      )
    );

    quickPicksData = await filterQuickPicksByTimeWindow(quickPicksData);

    // Cache the data
    await AsyncStorage.setItem(
      QUICK_PICKS_CACHE_KEY,
      JSON.stringify({
        data: quickPicksData,
        timestamp: Date.now(),
      })
    );
  } catch (error) {
    // Silent fail - preloading is non-critical
    console.error('[Quick Picks Cache] Error preloading:', error);
  }
}

/**
 * Get cached Quick Picks data
 * Returns null if cache is expired or doesn't exist
 */
export function getCachedQuickPicks(): SkiCardData[] | null {
  try {
    // This is synchronous, but we'll need to check AsyncStorage
    // For now, return null and let the component fetch
    return null;
  } catch {
    return null;
  }
}

/**
 * Get cached Quick Picks data asynchronously
 */
export async function getCachedQuickPicksAsync(): Promise<SkiCardData[] | null> {
  try {
    const cached = await AsyncStorage.getItem(QUICK_PICKS_CACHE_KEY);
    if (!cached) {
      return null;
    }

    const parsed: CachedQuickPicks = JSON.parse(cached);
    const now = Date.now();

    // Check if cache is expired (older than 5 minutes)
    if (now - parsed.timestamp > CACHE_EXPIRY_MS) {
      return null;
    }

    const filtered = await filterQuickPicksByTimeWindow(parsed.data);
    if (parsed.data.length > 0 && filtered.length === 0) {
      await AsyncStorage.removeItem(QUICK_PICKS_CACHE_KEY);
      return null;
    }
    return filtered;
  } catch {
    return null;
  }
}

/**
 * Clear the Quick Picks cache
 * Call this when a booking is confirmed to ensure booked items are removed from quick picks
 */
export async function clearQuickPicksCache(): Promise<void> {
  try {
    await AsyncStorage.removeItem(QUICK_PICKS_CACHE_KEY);
  } catch (error) {
    console.error('[Quick Picks Cache] Error clearing cache:', error);
  }
}

