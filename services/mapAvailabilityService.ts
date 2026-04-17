import { supabase } from '../utils/supabase';

export interface AvailableListing {
  listing_id: string;
  name: string;
  tier: string;
  price_per_hour: string;
  photos: string[];
}

export interface AvailableOwner {
  owner_id: string;
  pickup_lat: number;
  pickup_lng: number;
  available_listings: AvailableListing[];
}

/**
 * Map / instant-book discovery via RPC `get_available_owners_for_map` (see migration 102).
 * Enforces: tier, listing online, owner online_status, schedule window contains rental,
 * no overlapping instant-book rows or blocking legacy booking_requests, active pickup pins.
 */
export async function getAvailableOwnersForMap(
  desiredStartAt: string, // ISO timestamp
  desiredEndAt: string, // ISO timestamp
  desiredType: 'standard' | 'lux' | 'grande' | null // Jet ski tier, or null for any
): Promise<AvailableOwner[]> {
  try {
    // Validate inputs - must be ISO timestamp strings
    if (!desiredStartAt || !desiredEndAt) {
      console.warn('[Map Availability] Missing required time parameters');
      return [];
    }

    // Validate that inputs are valid ISO timestamps
    if (isNaN(Date.parse(desiredStartAt))) {
      console.error('[Map Availability] Invalid startAt timestamp:', desiredStartAt);
      return [];
    }
    
    if (isNaN(Date.parse(desiredEndAt))) {
      console.error('[Map Availability] Invalid endAt timestamp:', desiredEndAt);
      return [];
    }

    const startDate = new Date(desiredStartAt);
    const endDate = new Date(desiredEndAt);

    if (isNaN(startDate.getTime())) {
      console.error('[Map Availability] Invalid startAt timestamp (NaN after parse):', desiredStartAt);
      return [];
    }
    
    if (isNaN(endDate.getTime())) {
      console.error('[Map Availability] Invalid endAt timestamp (NaN after parse):', desiredEndAt);
      return [];
    }

    if (endDate <= startDate) {
      console.warn('[Map Availability] End time must be after start time');
      return [];
    }

    // Ensure we're passing ISO strings to the RPC
    const startAtISO = startDate.toISOString();
    const endAtISO = endDate.toISOString();

    // Call RPC function
    const { data, error } = await supabase.rpc('get_available_owners_for_map', {
      p_desired_start_at: startAtISO,
      p_desired_end_at: endAtISO,
      p_desired_type: desiredType,
    });

    if (error) {
      console.error('[Map Availability] RPC error:', error);
      return [];
    }

    if (!data || !Array.isArray(data)) {
      return [];
    }

    // Transform and validate response
    const owners: AvailableOwner[] = data
      .filter((item: any) => {
        // Ensure required fields exist
        return (
          item.owner_id &&
          typeof item.pickup_lat === 'number' &&
          typeof item.pickup_lng === 'number' &&
          item.available_listings &&
          Array.isArray(item.available_listings) &&
          item.available_listings.length > 0
        );
      })
      .map((item: any) => ({
        owner_id: String(item.owner_id),
        pickup_lat: Number(item.pickup_lat),
        pickup_lng: Number(item.pickup_lng),
        available_listings: item.available_listings as AvailableListing[],
      }));

    return owners;
  } catch (error) {
    console.error('[Map Availability] Unexpected error:', error);
    return [];
  }
}

