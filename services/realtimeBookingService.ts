/**
 * Global Realtime Booking Request Service
 * Manages Supabase Realtime subscription for booking requests
 * Works from anywhere in the app, not just Owner Hub
 */

import { supabase } from '../utils/supabase';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { getCachedOwnerStatus } from '../utils/ownerStatusCache';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { getUserProfile } from './profileService';
import { isOwnerEligibleByPickupLocation } from '../utils/location';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const OWNER_STATUS_KEY = 'owner_online_status';

let realtimeChannel: ReturnType<typeof supabase.channel> | null = null;
let currentUserId: string | null = null;
let isSubscribed = false;
let lastLoggedStatus: boolean | null = null; // Track last logged status to avoid duplicate logs

/**
 * Initialize the Realtime subscription service
 * Call this from app/_layout.tsx
 */
export async function initializeRealtimeBookingService(): Promise<void> {
  // Get current user ID
  const { data: { user } } = await supabase.auth.getUser();
  currentUserId = user?.id || null;

  // Check initial online status
  await checkAndUpdateSubscription();

  // Listen for owner status changes
  // Poll every 2 seconds to check if owner status changed
  setInterval(async () => {
    await checkAndUpdateSubscription();
  }, 2000);
}

/**
 * Check owner online status and update subscription accordingly
 * CRITICAL: Only subscribes if user is an owner
 */
async function checkAndUpdateSubscription(): Promise<void> {
  try {
    // CRITICAL: Check if user is an owner before subscribing
    if (currentUserId) {
      const profile = await getUserProfile(currentUserId);
      const userRole = profile ? (profile as any).role : null;
      if (userRole !== 'owner') {
        // User is not an owner - unsubscribe if subscribed and return
        if (isSubscribed) {
          await unsubscribeFromBookingRequests();
        }
        return;
      }
    } else {
      // No user - unsubscribe if subscribed
      if (isSubscribed) {
        await unsubscribeFromBookingRequests();
      }
      return;
    }

    // Get current owner status
    const cachedStatus = getCachedOwnerStatus();
    let isOnline = cachedStatus !== null ? cachedStatus : false;

    // Also check AsyncStorage as source of truth
    if (currentUserId) {
      const statusKey = await getUserStorageKey(OWNER_STATUS_KEY);
      const status = await AsyncStorage.getItem(statusKey);
      isOnline = status === 'true';
    }

    // Only log when status changes or when action is taken (not on every poll)
    const statusChanged = lastLoggedStatus !== isOnline;
    const actionTaken = (isOnline && !isSubscribed) || (!isOnline && isSubscribed);

    // Subscribe if online and not already subscribed (only for owners)
    if (isOnline && !isSubscribed) {
      console.log('🟢 [Realtime] Owner is ONLINE - subscribing to booking requests');
      await subscribeToBookingRequests();
      lastLoggedStatus = isOnline;
    }
    // Unsubscribe if offline and currently subscribed
    else if (!isOnline && isSubscribed) {
      console.log('🔴 [Realtime] Owner is OFFLINE - unsubscribing from booking requests');
      await unsubscribeFromBookingRequests();
      lastLoggedStatus = isOnline;
    }
    // Only log status check if status changed (not on every poll)
    else if (statusChanged && __DEV__) {
      console.log(`🔍 [Realtime] Owner status changed:`, {
        userId: currentUserId,
        previousStatus: lastLoggedStatus,
        currentStatus: isOnline,
        isSubscribed,
        willReceiveRequests: isOnline
      });
      lastLoggedStatus = isOnline;
    }
  } catch (error) {
    console.error('Error checking owner status for Realtime subscription:', error);
  }
}

/**
 * Handle booking request notification (shared logic for INSERT and UPDATE events)
 */
async function handleBookingRequestNotification(newRequest: any): Promise<void> {
  try {
    console.log('📥 [Realtime] Processing booking request notification', {
      requestId: newRequest.id,
      renterId: newRequest.renter_id,
      renterName: newRequest.renter_name,
      hours: newRequest.hours,
      status: newRequest.status,
    });

    // CRITICAL: Check if user is an owner before showing notification
    // This prevents renters from receiving booking request notifications
    if (currentUserId) {
      const profile = await getUserProfile(currentUserId);
      const userRole = profile ? (profile as any).role : null;
      // Only show notification if user has role='owner'
      // If role is null/undefined/anything else, don't show notification
      if (userRole !== 'owner') {
        console.log('🚫 [Realtime] Ignoring booking request - user is not an owner', { 
          hasProfile: !!profile, 
          role: userRole,
          currentUserId,
        });
        return; // Don't show notification for non-owners
      }
    } else {
      // No user ID - don't show notification
      console.log('🚫 [Realtime] Ignoring booking request - no user ID');
      return;
    }

    // CRITICAL: Filter out requests where renter_id matches current user
    // This prevents renters from receiving their own booking requests
    const renterIdStr = String(newRequest.renter_id || '');
    const currentUserIdStr = String(currentUserId || '');

    if (renterIdStr === currentUserIdStr) {
      console.log('🚫 [Realtime] Ignoring own booking request', {
        renterId: renterIdStr,
        currentUserId: currentUserIdStr,
      });
      return; // Don't show notification for own requests
    }

    // CRITICAL: Check if request is already claimed
    if (newRequest.claimed_by_owner_id) {
      console.log('🚫 [Realtime] Request already claimed - not sending notification');
      return;
    }

    // CRITICAL: Check if owner has matching tier listing before sending notification
    // This ensures owners only get notifications for requests matching their listing tier
    const jetSkiType = (newRequest as any).jet_ski_type;
    if (jetSkiType && jetSkiType !== 'two-skis') {
      // Determine requested tier
      let requestedTier: string | null = null;
      if (jetSkiType === 'wakelink-lux') {
        requestedTier = 'lux';
      } else if (jetSkiType === 'wakelink-grande') {
        requestedTier = 'grande';
      } else if (jetSkiType === 'wakelink') {
        requestedTier = 'standard';
      }
      
      if (requestedTier) {
        const tier = requestedTier.toLowerCase().trim();
        console.log(`🔍 [Realtime] Checking if owner has matching tier "${tier}" listing...`);
        
        // Query owner's online listings to check tier
        const { data: ownerListings, error: listingsError } = await supabase
          .from('owner_listings')
          .select('id, tier, is_online')
          .eq('owner_id', currentUserId)
          .eq('is_online', true);
        
        if (listingsError) {
          console.error('[Realtime] Error checking owner listings:', listingsError);
          // On error, don't send notification to be safe
          return;
        }
        
        if (!ownerListings || ownerListings.length === 0) {
          console.log(`🚫 [Realtime] Owner has no online listings - not sending notification`);
          return;
        }
        
        // Check if owner has at least one listing with matching tier
        const hasMatchingTier = ownerListings.some((listing: any) => {
          if (!listing.tier) return false;
          const listingTier = String(listing.tier).toLowerCase().trim();
          return listingTier === tier;
        });
        
        if (!hasMatchingTier) {
          const tiers = ownerListings.map((l: any) => l.tier).filter(Boolean);
          console.log(`🚫 [Realtime] Owner does NOT have tier "${tier}" listing. Owner's tiers: ${JSON.stringify(tiers)} - not sending notification`);
          return;
        }
        
        console.log(`✓ [Realtime] Owner has matching tier "${tier}" listing - proceeding with notification`);
      }
    }

    // ============================================================================
    // CRITICAL: RADIUS CHECK for realtime notifications
    // Uses owner's SAVED PICKUP LOCATIONS (NOT device GPS) to determine eligibility
    // MUST read from persisted DB fields only - no client memory/state/navigation params
    // ============================================================================
    const pickupLat = (newRequest as any).pickup_latitude;
    const pickupLng = (newRequest as any).pickup_longitude;
    const radiusMilesFromDb = (newRequest as any).radius_miles; // Read from DB row
    
    let shouldSendNotification = true;
    let distanceText = '';
    let distanceMiles: number | undefined = undefined;
    
    // Only check radius if pickup location is provided
    if (pickupLat && pickupLng && currentUserId) {
      const MILES_TO_METERS = 1609.34;
      const RADIUS_MILES = 10; // Single 10-mile radius
      
      // Read radius_miles from DB row (primary source)
      // Fallback to 10 miles if missing (backwards compatibility)
      const radiusMiles = radiusMilesFromDb ?? RADIUS_MILES;
      const radiusMeters = radiusMiles * MILES_TO_METERS;
      
      try {
        // Get owner's active pickup locations (NOT device GPS)
        const bookingPickupLat = Number(pickupLat);
        const bookingPickupLng = Number(pickupLng);
        
        // Validate booking pickup coordinates
        if (isNaN(bookingPickupLat) || isNaN(bookingPickupLng)) {
          console.error(`[RADIUS_CHECK] [Realtime] ownerId=${currentUserId} bookingPickup=(INVALID,INVALID) ownerPickup=(MISSING) radiusMiles=${radiusMiles} DECISION=SKIPPED_MISSING_COORDS`);
          shouldSendNotification = false;
        } else {
          // CRITICAL: Only fetch ACTIVE pickup locations (is_active = true)
          // If owner toggles pickup location off, they will NOT receive notifications
          
          // First check total pickup locations (including inactive) for logging
          const { data: allPickupLocations } = await supabase
            .from('owner_pickup_locations')
            .select('id, is_active')
            .eq('owner_id', currentUserId);
          
          const totalPickupLocations = allPickupLocations?.length || 0;
          const activePickupLocations = allPickupLocations?.filter(loc => loc.is_active === true).length || 0;
          const inactivePickupLocations = totalPickupLocations - activePickupLocations;
          
          if (inactivePickupLocations > 0) {
            console.log(`🚫 [RADIUS_CHECK] [Realtime] ownerId=${currentUserId} has ${inactivePickupLocations} inactive pickup location(s) (is_active=false) - these will be excluded from radius check`);
          }
          
          const { data: pickupLocations } = await supabase
            .from('owner_pickup_locations')
            .select('lat, lng, name')
            .eq('owner_id', currentUserId)
            .eq('is_active', true); // Only active pickup locations
          
          if (!pickupLocations || pickupLocations.length === 0) {
            const reason = totalPickupLocations > 0 
              ? `all ${totalPickupLocations} pickup location(s) are inactive (is_active=false)` 
              : 'no pickup locations exist';
            console.log(`🚫 [RADIUS_CHECK] [Realtime] ownerId=${currentUserId} bookingPickup=(${bookingPickupLat},${bookingPickupLng}) ownerPickup=(NO_ACTIVE_PICKUP_LOCATIONS) totalLocations=${totalPickupLocations} activeLocations=0 reason=${reason} radiusMiles=${radiusMiles} DECISION=SKIPPED_NO_PICKUP_LOCATIONS`);
            shouldSendNotification = false;
          } else {
            // Convert to format expected by helper
            const ownerPickups = pickupLocations.map(loc => ({
              lat: Number(loc.lat),
              lng: Number(loc.lng),
              name: loc.name || null,
            })).filter(loc => !isNaN(loc.lat) && !isNaN(loc.lng));
            
            // Use helper function to check eligibility
            const eligibility = isOwnerEligibleByPickupLocation(
              { lat: bookingPickupLat, lng: bookingPickupLng },
              ownerPickups,
              radiusMeters
            );
            
            distanceMiles = eligibility.closestDistanceMeters 
              ? eligibility.closestDistanceMeters / MILES_TO_METERS 
              : undefined;
            
            const ownerPickupStr = eligibility.passedPickupLocation
              ? `(${eligibility.passedPickupLocation.lat},${eligibility.passedPickupLocation.lng})`
              : `(closest: ${eligibility.closestDistanceMeters ? (eligibility.closestDistanceMeters / MILES_TO_METERS).toFixed(2) + 'mi' : 'N/A'})`;
            
            console.log(`[RADIUS_CHECK] [Realtime] ownerId=${currentUserId} bookingPickup=(${bookingPickupLat},${bookingPickupLng}) ownerPickup=${ownerPickupStr} pickupLocationsCount=${ownerPickups.length} radiusMiles=${radiusMiles} radiusMeters=${radiusMeters.toFixed(0)} distanceMeters=${eligibility.closestDistanceMeters ? eligibility.closestDistanceMeters.toFixed(2) : 'null'} DECISION=${eligibility.eligible ? 'PASSED' : 'SKIPPED_OUT_OF_RADIUS'}`);
            
            if (!eligibility.eligible) {
              console.log(`[RADIUS_CHECK] [Realtime] 🚫 REJECTED: ownerId=${currentUserId} closest pickup location is ${distanceMiles ? distanceMiles.toFixed(2) : 'N/A'} miles away (radius=${radiusMiles} miles) - expected behavior`);
              shouldSendNotification = false;
            } else {
              // Add pickup location name to distance text if available
              const pickupLocationText = eligibility.passedPickupLocation?.name 
                ? ` • ${eligibility.passedPickupLocation.name}` 
                : '';
              distanceText = `${pickupLocationText} • ${distanceMiles!.toFixed(1)} miles away`;
              console.log(`[RADIUS_CHECK] [Realtime] ✅ APPROVED: ownerId=${currentUserId} has pickup location within radius`);
            }
          }
        }
      } catch (error) {
        console.error(`[RADIUS_CHECK] [Realtime] ownerId=${currentUserId} ERROR checking pickup locations:`, error);
        shouldSendNotification = false; // Fail-safe: skip on error
      }
      } else {
        // Missing pickup location - fail-closed
        // CRITICAL: Realtime events only carry DB row data - if fields are missing, skip
        if (!pickupLat || !pickupLng) {
          console.error(`[RADIUS_CHECK] [Realtime] Missing booking pickup location - SKIPPING (fail-closed)`);
          shouldSendNotification = false;
        }
      }
    
    if (!shouldSendNotification) {
      // Note: This only skips the realtime/local notification
      // Push notifications from the edge function may still be sent if owner is eligible
      if (__DEV__) {
        console.log(`[RADIUS_CHECK] [Realtime] 🚫 SKIPPING realtime local notification - owner outside radius or missing data (push notifications may still be sent via edge function)`);
      }
      return; // Don't send local notification
    }
    
    console.log('📱 [Realtime] Showing local notification to owner', {
      requestId: newRequest.id,
      renterName: newRequest.renter_name,
      jetSkiType: (newRequest as any).jet_ski_type,
      distanceMiles,
    });
    
    // Show local notification (works in Expo Go when app is open/background)
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'New Booking Request! 🚤',
        body: `${newRequest.renter_name || 'A renter'} wants to rent for ${newRequest.hours} hour${newRequest.hours > 1 ? 's' : ''}${distanceText}`,
        data: {
          type: 'BOOKING_REQUEST',
          booking_request_id: newRequest.id,
          renter_name: newRequest.renter_name,
          hours: newRequest.hours,
          listing_id: (newRequest as any).listing_id, // Include listing_id if available
          renter_latitude: (newRequest as any).renter_latitude,
          renter_longitude: (newRequest as any).renter_longitude,
          start_time: (newRequest as any).start_time,
          end_time: (newRequest as any).end_time,
          jet_ski_type: (newRequest as any).jet_ski_type,
          distance_miles: distanceMiles,
        },
        sound: true,
        priority: Notifications.AndroidNotificationPriority.HIGH,
        ...(Platform.OS === 'ios' && {
          interruptionLevel: 'timeSensitive' as const,
          categoryIdentifier: 'BOOKING_REQUEST',
        }),
      },
      trigger: null, // Show immediately
    });
  } catch (error) {
    // Handle errors in the payload handler gracefully
    if (__DEV__) {
      console.warn('[Realtime] Error processing booking request payload:', error);
    }
  }
}

/**
 * Subscribe to booking requests via Realtime
 */
async function subscribeToBookingRequests(): Promise<void> {
  if (isSubscribed || !currentUserId) {
    return;
  }

  try {
    // Get current user ID and session
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    
    if (userError || !user) {
      if (__DEV__) {
        console.warn('[Realtime] No valid user session, cannot subscribe:', userError?.message);
      }
      return;
    }

    currentUserId = user.id;

    // Verify session is valid
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !session) {
      if (__DEV__) {
        console.warn('[Realtime] No valid session, cannot subscribe:', sessionError?.message);
      }
      return;
    }

    // Create Realtime channel
    realtimeChannel = supabase
      .channel('booking_requests_realtime_global')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'booking_requests',
          filter: 'status=eq.SEARCHING', // Only listen for new searching requests
        },
        async (payload) => {
          await handleBookingRequestNotification(payload.new as any);
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'booking_requests',
          filter: 'status=eq.SEARCHING', // Only listen for updates to searching requests
        },
        async (payload) => {
          console.log('📥 [Realtime] UPDATE event received', {
            requestId: payload.new?.id,
          status: payload.new?.status,
        });
          
          const updatedRequest = payload.new as any;
          const oldRequest = payload.old as any;
          
          // No longer using radius escalation - just process INSERT events
          // Ignore UPDATE events (they're handled by INSERT events)
          console.log('🚫 [Realtime] Ignoring UPDATE - radius escalation removed, only processing INSERT events', {
            requestId: updatedRequest.id,
            status: updatedRequest?.status,
            claimedBy: updatedRequest?.claimed_by_owner_id,
          });
        }
      )
      .subscribe((status) => {
        try {
          if (status === 'SUBSCRIBED') {
            isSubscribed = true;
            if (__DEV__) {
              console.log('[Realtime] Subscription active');
            }
          } else if (status === 'CHANNEL_ERROR') {
            isSubscribed = false;
            // Only log as warning in dev mode to reduce noise
            if (__DEV__) {
              console.warn('[Realtime] Subscription error - channel error occurred');
            }
          } else if (status === 'TIMED_OUT') {
            isSubscribed = false;
            if (__DEV__) {
              console.warn('[Realtime] Subscription timed out');
            }
          } else if (status === 'CLOSED') {
            isSubscribed = false;
            if (__DEV__) {
              console.log('[Realtime] Subscription closed');
            }
          }
        } catch (error) {
          // Handle any errors in the status callback
          isSubscribed = false;
          if (__DEV__) {
            console.warn('[Realtime] Error in subscription status callback:', error);
          }
        }
      });
  } catch (error) {
    // Handle errors during subscription setup
    isSubscribed = false;
    if (__DEV__) {
      console.warn('[Realtime] Error setting up subscription:', error);
    }
  }
}

/**
 * Unsubscribe from booking requests
 */
async function unsubscribeFromBookingRequests(): Promise<void> {
  if (!isSubscribed || !realtimeChannel) {
    return;
  }

  supabase.removeChannel(realtimeChannel);
  realtimeChannel = null;
  isSubscribed = false;
}

/**
 * Cleanup - call this when app unmounts (optional, but good practice)
 */
export function cleanupRealtimeBookingService(): void {
  unsubscribeFromBookingRequests();
}

