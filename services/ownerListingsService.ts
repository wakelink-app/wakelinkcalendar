/**
 * Owner Listings Service
 * 
 * Manages owner listings (jet ski rental listings) in database for cross-device persistence
 * Server (Supabase) is source of truth - local storage is only a cache
 */

import { supabase } from '../utils/supabase';
import { classifyTier, type Tier, type TierStatus, type DamageLevel } from '../utils/tierClassification';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

function mapGoogleBusyRangesFromDb(raw: unknown): { start: string; end: string }[] | undefined {
  if (!raw || !Array.isArray(raw)) return undefined;
  const out: { start: string; end: string }[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object' && 'start' in item && 'end' in item) {
      const start = String((item as { start: unknown }).start);
      const end = String((item as { end: unknown }).end);
      if (start && end) out.push({ start, end });
    }
  }
  return out.length > 0 ? out : undefined;
}

export interface SpecialPackage {
  hours: string;
  price: string;
}

export interface OwnerListing {
  id: string;
  name: string;
  description: string;
  photos: string[];
  pricePerHour: string;
  specialPackages: SpecialPackage[];
  isOnline?: boolean;
  onlineStartedAt?: string;
  // Tier classification fields
  year?: number | null;
  make?: string | null;
  model?: string | null;
  seats?: number | null;
  lengthFt?: number | null;
  conditionRating?: number | null; // 1-5
  damageLevel?: DamageLevel | null;
  hin?: string | null; // Hull Identification Number
  registrationUrl?: string | null; // URL to uploaded registration document
  tier?: Tier;
  tierStatus?: TierStatus;
  /** Busy intervals synced from Google Calendar (server + map use). */
  googleCalendarBusyRanges?: { start: string; end: string }[];
  googleCalendarSyncedAt?: string;
}

/**
 * Get all listings for the current user
 */
export async function getOwnerListings(userId?: string): Promise<OwnerListing[]> {
  try {
    let targetUserId = userId;

    if (!targetUserId) {
      // getSession() reads local session — fast. getUser() can round-trip to the auth server.
      const { data: { session } } = await supabase.auth.getSession();
      if (session?.user) {
        targetUserId = session.user.id;
      } else {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          return [];
        }
        targetUserId = user.id;
      }
    }

    const { data, error } = await supabase
      .from('owner_listings')
      .select('*')
      .eq('owner_id', targetUserId)
      .order('created_at', { ascending: false });

    if (error) {
      if (__DEV__) {
        console.error('Error fetching listings from DB:', error);
      }
      return [];
    }

    // Transform database format to app format
    return (data || []).map(listing => ({
      id: listing.id,
      name: listing.name,
      description: listing.description,
      photos: listing.photos || [],
      pricePerHour: listing.price_per_hour,
      specialPackages: listing.special_packages || [],
      isOnline: listing.is_online || false,
      onlineStartedAt: listing.online_started_at || undefined,
      year: listing.year || null,
      make: listing.make || null,
      model: listing.model || null,
      seats: listing.seats || null,
      lengthFt: listing.length_ft || null,
      conditionRating: listing.condition_rating || null,
      damageLevel: listing.damage_level || null,
      hin: listing.hin || null,
      registrationUrl: listing.registration_url || null,
      tier: listing.tier || 'standard',
      tierStatus: listing.tier_status || 'none',
      googleCalendarBusyRanges: mapGoogleBusyRangesFromDb(listing.google_calendar_busy_ranges),
      googleCalendarSyncedAt: listing.google_calendar_synced_at || undefined,
    }));
  } catch (error) {
    if (__DEV__) {
      console.error('Error getting owner listings:', error);
    }
    return [];
  }
}

/**
 * Get a listing by ID (owner-scoped - only returns listings owned by the user)
 */
export async function getOwnerListingById(listingId: string, userId?: string): Promise<OwnerListing | null> {
  try {
    let targetUserId = userId;
    let sessionUser: any = null;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        if (__DEV__) {
          console.log('[getOwnerListingById] No user session, cannot fetch owner listing');
        }
        return null;
      }
      targetUserId = user.id;
      sessionUser = user;
    } else {
      // If userId provided, still get session for debug logging
      const { data: { user } } = await supabase.auth.getUser();
      sessionUser = user;
    }

    if (__DEV__) {
      console.log('[getOwnerListingById] Fetching listing', {
        listingId,
        targetUserId,
        sessionUserId: sessionUser?.id || 'none',
        filters: {
          id: listingId,
          owner_id: targetUserId,
        },
      });
    }

    const { data, error } = await supabase
      .from('owner_listings')
      .select('*')
      .eq('id', listingId)
      .eq('owner_id', targetUserId)
      .maybeSingle(); // Use maybeSingle() instead of single() to avoid PGRST116

    if (error) {
      if (__DEV__) {
        console.error('[getOwnerListingById] Supabase error:', {
          code: error.code,
          message: error.message,
          details: error.details,
          hint: error.hint,
        });
      }
      return null;
    }

    // .maybeSingle() returns null when no rows found (this is not an error)
    if (!data) {
      if (__DEV__) {
        console.log('[getOwnerListingById] No listing found', {
          listingId,
          targetUserId,
        });
      }
      return null;
    }

    if (__DEV__) {
      console.log('[getOwnerListingById] Found listing', {
        listingId: data.id,
        name: data.name,
        owner_id: data.owner_id,
      });
    }

    // Transform database format to app format
    return {
      id: data.id,
      name: data.name,
      description: data.description,
      photos: data.photos || [],
      pricePerHour: data.price_per_hour,
      specialPackages: data.special_packages || [],
      isOnline: data.is_online || false,
      onlineStartedAt: data.online_started_at || undefined,
      year: data.year || null,
      make: data.make || null,
      model: data.model || null,
      seats: data.seats || null,
      lengthFt: data.length_ft || null,
      conditionRating: data.condition_rating || null,
      damageLevel: data.damage_level || null,
      hin: data.hin || null,
      registrationUrl: data.registration_url || null,
      tier: data.tier || 'standard',
      tierStatus: data.tier_status || 'none',
      googleCalendarBusyRanges: mapGoogleBusyRangesFromDb(data.google_calendar_busy_ranges),
      googleCalendarSyncedAt: data.google_calendar_synced_at || undefined,
    };
  } catch (error) {
    if (__DEV__) {
      console.error('[getOwnerListingById] Unexpected error:', error);
    }
    return null;
  }
}

/**
 * Create a new listing
 */
export async function createOwnerListing(listing: OwnerListing, userId?: string): Promise<OwnerListing> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    // Auto-calculate tier based on listing attributes
    const tierResult = classifyTier({
      seats: listing.seats,
      lengthFt: listing.lengthFt,
      model: listing.model,
      hin: listing.hin,
      registrationUrl: listing.registrationUrl,
      photosCount: listing.photos?.length || 0,
      damageLevel: listing.damageLevel,
      year: listing.year,
      conditionRating: listing.conditionRating,
    });

    // Transform app format to database format
    const listingData = {
      id: listing.id,
      owner_id: targetUserId,
      name: listing.name,
      description: listing.description,
      photos: listing.photos || [],
      price_per_hour: listing.pricePerHour,
      special_packages: listing.specialPackages || [],
      year: listing.year || null,
      make: listing.make || null,
      model: listing.model || null,
      seats: listing.seats || null,
      length_ft: listing.lengthFt || null,
      condition_rating: listing.conditionRating || null,
      damage_level: listing.damageLevel || null,
      hin: listing.hin || null,
      registration_url: listing.registrationUrl || null,
      tier: tierResult.tier, // Auto-calculated, owners cannot set manually
      tier_status: tierResult.tierStatus,
    };

    const { data, error } = await supabase
      .from('owner_listings')
      .insert(listingData)
      .select()
      .single();

    if (error) {
      if (__DEV__) {
        console.error('Error creating listing in DB:', error);
      }
      throw error;
    }

    // Automatically set the listing to online when created
    // This ensures notifications work immediately without requiring a toggle
    // The set_listing_online function handles the constraint (1 per tier)
    try {
      await setListingOnline(data.id);
      if (__DEV__) {
        console.log(`[Owner Listings] Automatically set listing "${data.id}" to online`);
      }
    } catch (onlineError) {
      // Log but don't fail - listing was created successfully
      // The online status might fail if there's already a listing of the same tier online
      // In that case, the user can manually set it online later
      if (__DEV__) {
        console.warn('[Owner Listings] Failed to automatically set listing online:', onlineError);
      }
    }

    // Fetch the listing again to get the updated online status
    const { data: updatedData, error: fetchError } = await supabase
      .from('owner_listings')
      .select('*')
      .eq('id', data.id)
      .single();

    // Use updated data if available, otherwise fall back to original data
    const finalData = updatedData || data;

    // Transform database format to app format
    return {
      id: finalData.id,
      name: finalData.name,
      description: finalData.description,
      photos: finalData.photos || [],
      pricePerHour: finalData.price_per_hour,
      specialPackages: finalData.special_packages || [],
      isOnline: finalData.is_online || false,
      onlineStartedAt: finalData.online_started_at || undefined,
      year: finalData.year || null,
      make: finalData.make || null,
      model: finalData.model || null,
      seats: finalData.seats || null,
      lengthFt: finalData.length_ft || null,
      conditionRating: finalData.condition_rating || null,
      damageLevel: finalData.damage_level || null,
      hin: finalData.hin || null,
      registrationUrl: finalData.registration_url || null,
      tier: finalData.tier || 'standard',
      tierStatus: finalData.tier_status || 'none',
      googleCalendarBusyRanges: mapGoogleBusyRangesFromDb(finalData.google_calendar_busy_ranges),
      googleCalendarSyncedAt: finalData.google_calendar_synced_at || undefined,
    };
  } catch (error) {
    if (__DEV__) {
      console.error('Error creating owner listing:', error);
    }
    throw error;
  }
}

/**
 * Update an existing listing
 */
export async function updateOwnerListing(listing: OwnerListing, userId?: string): Promise<OwnerListing> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    // Auto-calculate tier based on listing attributes
    const tierResult = classifyTier({
      seats: listing.seats,
      lengthFt: listing.lengthFt,
      model: listing.model,
      hin: listing.hin,
      registrationUrl: listing.registrationUrl,
      photosCount: listing.photos?.length || 0,
      damageLevel: listing.damageLevel,
      year: listing.year,
      conditionRating: listing.conditionRating,
    });

    // Transform app format to database format
    const listingData = {
      name: listing.name,
      description: listing.description,
      photos: listing.photos || [],
      price_per_hour: listing.pricePerHour,
      special_packages: listing.specialPackages || [],
      year: listing.year || null,
      make: listing.make || null,
      model: listing.model || null,
      seats: listing.seats || null,
      length_ft: listing.lengthFt || null,
      condition_rating: listing.conditionRating || null,
      damage_level: listing.damageLevel || null,
      hin: listing.hin || null,
      registration_url: listing.registrationUrl || null,
      tier: tierResult.tier, // Auto-calculated, owners cannot set manually
      tier_status: tierResult.tierStatus,
    };

    const { data, error } = await supabase
      .from('owner_listings')
      .update(listingData)
      .eq('id', listing.id)
      .eq('owner_id', targetUserId)
      .select()
      .single();

    if (error) {
      if (__DEV__) {
        console.error('Error updating listing in DB:', error);
      }
      throw error;
    }

    // Transform database format to app format
    return {
      id: data.id,
      name: data.name,
      description: data.description,
      photos: data.photos || [],
      pricePerHour: data.price_per_hour,
      specialPackages: data.special_packages || [],
      isOnline: data.is_online || false,
      onlineStartedAt: data.online_started_at || undefined,
      year: data.year || null,
      make: data.make || null,
      model: data.model || null,
      seats: data.seats || null,
      lengthFt: data.length_ft || null,
      conditionRating: data.condition_rating || null,
      damageLevel: data.damage_level || null,
      hin: data.hin || null,
      registrationUrl: data.registration_url || null,
      tier: data.tier || 'standard',
      tierStatus: data.tier_status || 'none',
      googleCalendarBusyRanges: mapGoogleBusyRangesFromDb(data.google_calendar_busy_ranges),
      googleCalendarSyncedAt: data.google_calendar_synced_at || undefined,
    };
  } catch (error) {
    if (__DEV__) {
      console.error('Error updating owner listing:', error);
    }
    throw error;
  }
}

/**
 * Persist Google Calendar busy windows for a listing (owner-only via RLS).
 */
export async function updateListingGoogleCalendarBusyRanges(
  listingId: string,
  ranges: { start: string; end: string }[],
  userId?: string
): Promise<void> {
  let targetUserId = userId;
  if (!targetUserId) {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      throw new Error('User not authenticated');
    }
    targetUserId = user.id;
  }

  const syncedAt = new Date().toISOString();
  const { error } = await supabase
    .from('owner_listings')
    .update({
      google_calendar_busy_ranges: ranges,
      google_calendar_synced_at: syncedAt,
    })
    .eq('id', listingId)
    .eq('owner_id', targetUserId);

  if (error) {
    if (__DEV__) {
      console.error('[updateListingGoogleCalendarBusyRanges]', error);
    }
    throw error;
  }
}

/**
 * Delete a listing
 */
export async function deleteOwnerListing(listingId: string, userId?: string): Promise<void> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        throw new Error('User not authenticated');
      }
      targetUserId = user.id;
    }

    const { error } = await supabase
      .from('owner_listings')
      .delete()
      .eq('id', listingId)
      .eq('owner_id', targetUserId);

    if (error) {
      if (__DEV__) {
        console.error('Error deleting listing from DB:', error);
      }
      throw error;
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error deleting owner listing:', error);
    }
    throw error;
  }
}

/**
 * Migrate listings from AsyncStorage to Supabase (one-time migration)
 */
export async function migrateListingsFromStorage(): Promise<void> {
  try {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const LISTINGS_STORAGE_KEY = 'owner_listings';
    const MIGRATION_FLAG_KEY = 'owner_listings_migrated';
    
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return; // Can't migrate without user
    }

    // Check if migration has already been completed
    const migrationFlag = await AsyncStorage.getItem(MIGRATION_FLAG_KEY);
    if (migrationFlag === 'true') {
      // Already migrated, skip
      return;
    }

    // Try to load from AsyncStorage
    const storedData = await AsyncStorage.getItem(LISTINGS_STORAGE_KEY);
    if (!storedData) {
      // Mark as migrated even if there's nothing to migrate
      await AsyncStorage.setItem(MIGRATION_FLAG_KEY, 'true');
      return; // Nothing to migrate
    }

    const listings: OwnerListing[] = JSON.parse(storedData);
    
    // Upload each listing to Supabase
    let migratedCount = 0;
    for (const listing of listings) {
      try {
        await createOwnerListing(listing, user.id);
        migratedCount++;
      } catch (error) {
        if (__DEV__) {
          console.error('Error migrating listing:', listing.id, error);
        }
        // Continue with other listings
      }
    }

    // Clear AsyncStorage and mark migration as complete
    await AsyncStorage.removeItem(LISTINGS_STORAGE_KEY);
    await AsyncStorage.setItem(MIGRATION_FLAG_KEY, 'true');

    if (__DEV__) {
      console.log(`Migrated ${migratedCount} listings from AsyncStorage to Supabase`);
    }
  } catch (error) {
    if (__DEV__) {
      console.error('Error migrating listings:', error);
    }
    // Don't throw - migration is non-critical
  }
}

/**
 * Set a listing online (automatically turns all other owner listings offline)
 */
export async function setListingOnline(listingId: string): Promise<{ success: boolean; error?: string; listingName?: string }> {
  try {
    const { data, error } = await supabase.rpc('set_listing_online', {
      p_listing_id: listingId,
    });

    if (error) {
      if (__DEV__) {
        console.error('Error setting listing online:', error);
      }
      return { success: false, error: error.message };
    }

    if (!data || !data.success) {
      return { success: false, error: data?.error || 'Failed to set listing online' };
    }

    return {
      success: true,
      listingName: data.listing_name,
    };
  } catch (error) {
    if (__DEV__) {
      console.error('Error setting listing online:', error);
    }
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/**
 * Set a listing offline
 */
export async function setListingOffline(listingId: string): Promise<{ success: boolean; error?: string; listingName?: string }> {
  try {
    const { data, error } = await supabase.rpc('set_listing_offline', {
      p_listing_id: listingId,
    });

    if (error) {
      if (__DEV__) {
        console.error('Error setting listing offline:', error);
      }
      return { success: false, error: error.message };
    }

    if (!data || !data.success) {
      return { success: false, error: data?.error || 'Failed to set listing offline' };
    }

    return {
      success: true,
      listingName: data.listing_name,
    };
  } catch (error) {
    if (__DEV__) {
      console.error('Error setting listing offline:', error);
    }
    return { success: false, error: error instanceof Error ? error.message : 'Unknown error' };
  }
}

/**
 * Set all listings offline for an owner
 * Used when owner goes offline to ensure they don't receive booking requests
 */
export async function setAllListingsOffline(userId?: string): Promise<void> {
  try {
    let targetUserId = userId;
    
    if (!targetUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        console.warn('⚠️ [Owner Listings] No user found - cannot set listings offline');
        return;
      }
      targetUserId = user.id;
    }

    console.log(`🔄 [Owner Listings] Setting all listings offline for owner: ${targetUserId}`);
    
    // Get all listings for this owner
    const listings = await getOwnerListings(targetUserId);
    const onlineListings = listings.filter(l => l.isOnline);
    
    console.log(`📋 [Owner Listings] Found ${listings.length} total listings, ${onlineListings.length} online`);
    
    // Set each online listing to offline
    let successCount = 0;
    let failCount = 0;
    
    for (const listing of listings) {
      if (listing.isOnline) {
        try {
          await setListingOffline(listing.id);
          successCount++;
          console.log(`✅ [Owner Listings] Set listing "${listing.name}" (${listing.id}) offline`);
        } catch (error) {
          failCount++;
          console.error(`❌ [Owner Listings] Failed to set listing "${listing.name}" offline:`, error);
        }
      }
    }
    
    console.log(`✅ [Owner Listings] Completed: ${successCount} listings set offline, ${failCount} failed`);
    console.log(`🔴 [Owner Listings] Owner will NOT receive booking requests until going online again`);
  } catch (error) {
    console.error('❌ [Owner Listings] Error setting all listings offline:', error);
    // Silent fail - not critical
  }
}

