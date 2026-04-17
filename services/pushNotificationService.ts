import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../utils/supabase';
import { getUserProfile } from './profileService';
import { isOwnerEligibleByPickupLocation } from '../utils/location';

// Get Supabase URL and anon key for edge function calls
const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || '';
const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

const DEVICE_ID_STORAGE_KEY = 'wakelink_device_id';

// Configure notification handler
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export interface PushNotificationPayload {
  booking_request_id: string;
  renter_name?: string;
  renter_id?: string; // Add renter_id to payload for filtering
  hours: number;
  listing_id?: string; // The online listing_id that should receive the request
  renter_latitude?: number; // Location latitude
  renter_longitude?: number; // Location longitude
  start_time?: string; // Booking start time (ISO string)
  end_time?: string; // Booking end time (ISO string)
  jet_ski_type?: string; // 'wakelink', 'wakelink-lux', 'wakelink-grande', or 'two-skis'
  owner_distances?: Record<string, number>; // owner_id -> distance in miles
  pickup_latitude?: number; // Pickup center latitude (the pinned center on map)
  pickup_longitude?: number; // Pickup center longitude (the pinned center on map)
  radius_stage?: string; // Deprecated - no longer using stages, just single 10-mile radius
}

/**
 * Request push notification permissions
 */
export async function requestPushNotificationPermissions(): Promise<boolean> {
  try {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync({
        ios: {
          allowAlert: true,
          allowBadge: true,
          allowSound: true,
        },
      });
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      console.warn('Push notification permissions not granted');
      return false;
    }

    return true;
  } catch (error) {
    console.error('Error requesting push notification permissions:', error);
    return false;
  }
}

/**
 * Get push notification token with retry logic for transient errors
 */
export async function getPushNotificationToken(): Promise<string | null> {
  try {
    const hasPermission = await requestPushNotificationPermissions();
    if (!hasPermission) {
      return null;
    }

    // Try to get projectId from multiple sources
    // 1. Environment variable
    // 2. Constants.easConfig (EAS Build)
    // 3. Constants.expoConfig.extra.eas (app.json)
    const projectId = 
      process.env.EXPO_PUBLIC_PROJECT_ID ||
      Constants.easConfig?.projectId ||
      Constants.expoConfig?.extra?.eas?.projectId ||
      null;

    if (!projectId) {
      if (__DEV__) {
        console.warn('[Push] Expo Project ID not found. Set EXPO_PUBLIC_PROJECT_ID in .env or app.json');
      }
      return null;
    }

    // Retry logic for transient errors (503, network issues, etc.)
    const maxRetries = 3;
    const baseDelay = 1000; // Start with 1 second
    
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const tokenData = await Notifications.getExpoPushTokenAsync({
          projectId,
        });
        return tokenData.data;
      } catch (error: any) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        const isTransientError = 
          errorMessage.includes('SERVICE_UNAVAILABLE') ||
          errorMessage.includes('503') ||
          errorMessage.includes('temporarily unavailable') ||
          errorMessage.includes('network') ||
          errorMessage.includes('ECONNREFUSED') ||
          errorMessage.includes('ETIMEDOUT');
        
        // If it's a transient error and we have retries left, wait and retry
        if (isTransientError && attempt < maxRetries - 1) {
          const delay = baseDelay * Math.pow(2, attempt); // Exponential backoff: 1s, 2s, 4s
          if (__DEV__) {
            console.warn(`[Push] Transient error getting token (attempt ${attempt + 1}/${maxRetries}), retrying in ${delay}ms:`, errorMessage);
          }
          await new Promise(resolve => setTimeout(resolve, delay));
          continue; // Retry
        }
        
        // If it's not transient or we're out of retries, throw the error
        throw error;
      }
    }
    
    // Should never reach here, but TypeScript needs it
    return null;
  } catch (error) {
    if (__DEV__) {
      console.error('[Push] Error getting token after retries:', error instanceof Error ? error.message : error);
    }
    return null;
  }
}

/**
 * Get or create a unique device ID
 * Uses Constants.installationId if available, otherwise creates and stores one in AsyncStorage
 */
async function getDeviceId(): Promise<string | null> {
  try {
    // Try Constants.installationId first (available in newer Expo versions)
    if (Constants.installationId) {
      return Constants.installationId;
    }

    // Fallback: Get or create device ID from AsyncStorage
    let deviceId = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (!deviceId) {
      // Generate a unique ID (UUID-like format)
      deviceId = `${Platform.OS}-${Date.now()}-${Math.random().toString(36).substring(2, 15)}`;
      await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
      if (__DEV__) {
        console.log('[Push Token] Generated new device ID:', deviceId);
      }
    }
    return deviceId;
  } catch (error) {
    if (__DEV__) {
      console.error('[Push Token] Error getting device ID:', error);
    }
    return null;
  }
}

/**
 * Delete push token for current device on logout
 * CRITICAL: Deletes by device_id (NOT user_id) so only this device's token is removed
 */
export async function deletePushToken(): Promise<boolean> {
  try {
    // Get device ID
    const deviceId = await getDeviceId();
    if (!deviceId) {
      if (__DEV__) {
        console.warn('[Push Token] No device ID available for deletion');
      }
      return false;
    }

    // Delete token for this device
    const { error } = await supabase
      .from('user_push_tokens')
      .delete()
      .eq('device_id', deviceId);

    if (error) {
      if (__DEV__) {
        console.error('[Push Token] Error deleting token:', error.message);
      }
      return false;
    }

    if (__DEV__) {
      console.log('[Push Token] Token deleted successfully for device:', deviceId);
    }
    return true;
  } catch (error) {
    console.error('[Push Token] Error deleting push token:', error);
    return false;
  }
}

/**
 * Register push token in Supabase database
 * This allows the backend to send notifications even when app is closed
 * CRITICAL: Uses device_id as primary key and saves role to prevent renters from receiving owner notifications
 * 
 * @param forceRole - Optional role to force ('owner' or 'renter'). If provided, overrides profile role.
 */
export async function registerPushToken(forceRole?: 'owner' | 'renter'): Promise<boolean> {
  try {
    // Get current user
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) {
      return false;
    }

    // Get push token
    const token = await getPushNotificationToken();
    if (!token) {
      return false;
    }

    // Get device ID (unique per device installation)
    const deviceId = await getDeviceId();
    if (!deviceId) {
      if (__DEV__) {
        console.error('[Push Token] No device ID available');
      }
      return false;
    }

    // Determine role: use forceRole if provided, otherwise get from profile
    let safeRole: 'owner' | 'renter';
    if (forceRole) {
      safeRole = forceRole;
      if (__DEV__) {
        console.log(`[Push Token] Using forced role: ${forceRole}`);
      }
    } else {
      // Get user role from profile
      const profile = await getUserProfile(user.id);
      const userRole = profile ? (profile as any).role : null;
      // CRITICAL: If role is not set, default to 'renter' to be safe
      // This ensures tokens without a role won't receive owner notifications
      safeRole = userRole === 'owner' ? 'owner' : 'renter';
    }

    // Save or update token in database
    // CRITICAL: Upsert by device_id (NOT user_id) so one device = one token
    // This allows the same user to have multiple devices, each with its own token
    const { error } = await supabase
      .from('user_push_tokens')
      .upsert({
        device_id: deviceId,
        user_id: user.id,
        push_token: token,
        platform: Platform.OS,
        role: safeRole, // Save role to filter in edge function (defaults to 'renter' if not set)
        is_active: true,
        updated_at: new Date().toISOString(),
      }, {
        onConflict: 'device_id',
        ignoreDuplicates: false, // Update if exists
      });

    if (error) {
      if (__DEV__) {
        console.error('[Push Token] Error saving token:', error.message);
        if (error.code === 'PGRST205') {
          console.warn('[Push Token] Run migration: supabase/migrations/015_update_push_tokens_with_role.sql');
        }
      }
      return false;
    }

    if (__DEV__) {
      console.log('[Push Token] Token registered successfully', { 
        deviceId, 
        role: safeRole, 
        forced: !!forceRole,
        tokenPreview: token.substring(0, 10) + '...',
      });
    }
    return true;
  } catch (error) {
    console.error('[Push Token] Error registering push token:', error);
    return false;
  }
}

/**
 * Check if we're running in Expo Go (push notifications don't work in Expo Go SDK 53+)
 */
function isExpoGo(): boolean {
  try {
    // Expo Go has a specific Constants.executionEnvironment
    return Constants.executionEnvironment === 'storeClient';
  } catch {
    // Fallback: check if Constants.appOwnership is 'expo'
    return Constants.appOwnership === 'expo';
  }
}

/**
 * Send local notification (works in Expo Go when app is open)
 * CRITICAL: Only sends to owners - checks role before sending
 */
async function sendLocalNotificationToOwners(
  ownerIds: string[],
  payload: PushNotificationPayload
): Promise<void> {
  // Double-check: Filter out renter if renter_id is in payload
  const renterId = payload.renter_id;
  const filteredOwnerIds = renterId
    ? ownerIds.filter((ownerId) => String(ownerId) !== String(renterId))
    : ownerIds;
  
  // If no owners left after filtering, don't send notification
  if (filteredOwnerIds.length === 0) {
    if (__DEV__) {
      console.log('[Push] No owners to notify (filtered out renter)');
    }
    return;
  }

  // CRITICAL: Verify current user is an owner before showing notification
  // This prevents renters from seeing local notifications
  const { data: { user } } = await supabase.auth.getUser();
  if (user) {
    const profile = await getUserProfile(user.id);
    const userRole = profile ? (profile as any).role : null;
    if (userRole !== 'owner') {
      if (__DEV__) {
        console.log('[Push] Ignoring local notification - user is not an owner', { role: userRole });
      }
      return; // Don't show notification for non-owners
    }
  } else {
    // No user - don't show notification
    if (__DEV__) {
      console.log('[Push] Ignoring local notification - no user');
    }
    return;
  }
  
  // Send local notification - works in Expo Go when app is open
  // Get distance for current user if available
  const currentUserId = (await supabase.auth.getUser()).data.user?.id;
  const distance = currentUserId && payload.owner_distances?.[currentUserId];
  const distanceText = distance !== undefined ? ` • ${distance} miles away` : '';
  
  // FINAL GUARD: Radius check for local notifications (even though only sent to current user)
  // This ensures consistency with edge function behavior
  const sendAttemptId = `local_${payload.booking_request_id}_${Date.now()}`;
  let shouldSendLocal = true;
  
  if (payload.pickup_latitude && payload.pickup_longitude && currentUserId) {
    try {
      // Check if owner has any active pickup locations within radius
      // CRITICAL: Uses owner's SAVED PICKUP LOCATIONS (NOT device GPS)
      const bookingPickupLat = Number(payload.pickup_latitude);
      const bookingPickupLng = Number(payload.pickup_longitude);
      const radiusMiles = 10; // Single 10-mile radius
      const radiusMeters = radiusMiles * 1609.34;
      
      // Validate booking pickup coordinates
      if (isNaN(bookingPickupLat) || isNaN(bookingPickupLng)) {
        console.error(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${currentUserId} bookingPickup=(INVALID,INVALID) ownerPickup=(MISSING) radiusMiles=${radiusMiles} DECISION=SKIPPED_MISSING_COORDS`);
        shouldSendLocal = false;
      } else {
        // CRITICAL: Only fetch ACTIVE pickup locations (is_active = true)
        // If owner toggles pickup location off, they will NOT receive notifications
        // Get owner's active pickup locations (NOT device GPS)
        
        // First check total pickup locations (including inactive) for logging
        const { data: allPickupLocations } = await supabase
          .from('owner_pickup_locations')
          .select('id, is_active')
          .eq('owner_id', currentUserId);
        
        const totalPickupLocations = allPickupLocations?.length || 0;
        const activePickupLocations = allPickupLocations?.filter(loc => loc.is_active === true).length || 0;
        const inactivePickupLocations = totalPickupLocations - activePickupLocations;
        
        if (inactivePickupLocations > 0) {
          console.log(`🚫 [RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${currentUserId} has ${inactivePickupLocations} inactive pickup location(s) (is_active=false) - these will be excluded from radius check`);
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
          console.log(`🚫 [RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${currentUserId} bookingPickup=(${bookingPickupLat},${bookingPickupLng}) ownerPickup=(NO_ACTIVE_PICKUP_LOCATIONS) totalLocations=${totalPickupLocations} activeLocations=0 reason=${reason} radiusMiles=${radiusMiles} radiusMeters=${radiusMeters.toFixed(0)} DECISION=SKIPPED_NO_PICKUP_LOCATIONS`);
          shouldSendLocal = false;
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
          
          const ownerPickupStr = eligibility.passedPickupLocation
            ? `(${eligibility.passedPickupLocation.lat},${eligibility.passedPickupLocation.lng})`
            : `(closest: ${eligibility.closestDistanceMeters ? (eligibility.closestDistanceMeters / 1609.34).toFixed(2) + 'mi' : 'N/A'})`;
          
          const decision = eligibility.eligible ? 'PASSED' : 'SKIPPED_OUT_OF_RADIUS';
          console.log(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${currentUserId} bookingPickup=(${bookingPickupLat},${bookingPickupLng}) ownerPickup=${ownerPickupStr} pickupLocationsCount=${ownerPickups.length} radiusMiles=${radiusMiles} radiusMeters=${radiusMeters.toFixed(0)} distanceMeters=${eligibility.closestDistanceMeters ? eligibility.closestDistanceMeters.toFixed(2) : 'null'} DECISION=${decision}`);
          
          shouldSendLocal = eligibility.eligible;
          
          // Store pickup location name for notification
          if (eligibility.eligible && eligibility.passedPickupLocation?.name) {
            (payload as any).pickup_location_name = eligibility.passedPickupLocation.name;
          }
        }
      }
    } catch (error) {
      console.error(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${currentUserId} ERROR checking pickup locations:`, error);
      shouldSendLocal = false; // Fail-safe: skip on any error
    }
  }
  
  if (!shouldSendLocal) {
    // Note: This only skips the local notification fallback
    // Push notifications from the edge function may still be sent if owner is eligible
    if (__DEV__) {
      console.log(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} 🚫 SKIPPING local notification fallback - owner outside radius (push notifications may still be sent via edge function)`);
    }
    return;
  }
  
  // Add pickup location name to notification if available
  const pickupLocationText = (payload as any).pickup_location_name 
    ? ` • ${(payload as any).pickup_location_name}` 
    : '';
  
  await Notifications.scheduleNotificationAsync({
    content: {
      title: 'New Booking Request!',
      body: `${payload.renter_name || 'A renter'} wants to rent for ${payload.hours} hour${payload.hours > 1 ? 's' : ''}${pickupLocationText}${distanceText}`,
      data: {
        type: 'BOOKING_REQUEST',
        booking_request_id: payload.booking_request_id,
        renter_name: payload.renter_name,
        renter_id: payload.renter_id,
        hours: payload.hours,
        listing_id: payload.listing_id,
        renter_latitude: payload.renter_latitude,
        renter_longitude: payload.renter_longitude,
        start_time: payload.start_time,
        end_time: payload.end_time,
        jet_ski_type: payload.jet_ski_type,
        distance_miles: distance,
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
  
  if (__DEV__) {
    console.log('📱 Local notification sent (Expo Go mode)');
  }
}

/**
 * Send time-sensitive push notification to owners
 * Calls Supabase Edge Function to send notifications via Expo Push API
 * This works even when the app is closed
 * 
 * NOTE: In Expo Go, this falls back to local notifications (only work when app is open)
 * 
 * @param ownerIds - Array of owner user IDs to notify
 * @param renterId - The renter's user ID (used to filter out self)
 * @param payload - Notification payload with booking details
 */
export async function sendBookingRequestNotification(
  ownerIds: string[],
  renterId: string,
  payload: PushNotificationPayload
): Promise<void> {
  console.log('📤 [Push Notification] Starting notification send...', {
    ownerCount: ownerIds.length,
    ownerIdsProvided: ownerIds, // Log what was actually passed
    requestId: payload.booking_request_id,
    renterId,
    renterName: payload.renter_name,
    hours: payload.hours,
    jetSkiType: payload.jet_ski_type,
  });

  // CRITICAL: For booking requests, ownerIds should be empty array []
  // The edge function queries listings first and filters by tier
  // If ownerIds is provided, log a warning but still proceed (edge function will ignore it)
  if (ownerIds.length > 0 && payload.jet_ski_type && payload.jet_ski_type !== 'two-skis') {
    console.warn('⚠️ [Push Notification] ownerIds provided but edge function will query listings first. ownerIds will be ignored for tier filtering.');
  }

  // CRITICAL: Filter out the renter from owner IDs
  // This prevents renters from receiving their own booking request notifications
  const renterIdStr = String(renterId || '');
  const filteredOwnerIds = ownerIds.filter((ownerId) => {
    const ownerIdStr = String(ownerId || '');
    const isNotRenter = ownerIdStr !== renterIdStr;
    if (!isNotRenter && __DEV__) {
      console.log('[Push] Filtered out renter from notification list:', {
        ownerId: ownerIdStr,
        renterId: renterIdStr,
      });
    }
    return isNotRenter;
  });
  
  // If no owners left after filtering, don't send notification
  // BUT: Even if empty, we still call edge function so it can query listings
  // The edge function will return early if no matching listings found
  if (filteredOwnerIds.length === 0 && !payload.jet_ski_type) {
    console.log('⚠️ [Push Notification] No owners provided and no jet_ski_type - cannot determine tier');
    return;
  }

  console.log(`📤 [Push Notification] Sending to ${filteredOwnerIds.length} owners`, {
    ownerIds: filteredOwnerIds,
  });
  
  // Add renter_id to payload for edge function (if needed)
  const payloadWithRenterId = {
    ...payload,
    renter_id: renterId,
  };

  try {
    // CRITICAL: Always call edge function first to get correct owner IDs based on tier
    // The edge function uses listings-first approach and filters by tier
    // Even in Expo Go, we need the edge function to determine which owners have matching tier listings
    
    // Use direct fetch() call like emailService.ts to ensure proper authentication
    // This avoids issues with supabase.functions.invoke() not properly adding headers
    const edgeFunctionStartTime = Date.now();
    console.log('🌐 [Push Notification] Calling edge function...', {
      ownerIds: filteredOwnerIds,
      requestId: payloadWithRenterId.booking_request_id,
    });
    
    // ============================================================================
    // CRITICAL: AUTHENTICATION - Require valid JWT session token
    // Edge function requires valid user JWT, NOT anon key
    // ============================================================================
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    
    // Get current session - MUST have valid JWT token
    let session;
    try {
      const { data: { session: currentSession }, error: sessionError } = await supabase.auth.getSession();
      
      if (sessionError) {
        console.error('❌ [Push Notification] Failed to get session:', sessionError.message);
        return;
      }
      
      if (!currentSession?.access_token) {
        console.error('❌ [Push Notification] No session or access token - cannot call edge function');
        return;
      }
      
      // Check if token is expired
      const isExpired = currentSession.expires_at ? currentSession.expires_at * 1000 < Date.now() : false;
      if (isExpired) {
        console.error('❌ [Push Notification] Session token is expired - cannot call edge function');
        // Try to refresh the session
        try {
          const { data: { session: refreshedSession }, error: refreshError } = await supabase.auth.refreshSession();
          if (refreshError || !refreshedSession?.access_token) {
            console.error('❌ [Push Notification] Failed to refresh session:', refreshError?.message);
            return;
          }
          session = refreshedSession;
          console.log('✅ [Push Notification] Session refreshed successfully');
        } catch (refreshErr) {
          console.error('❌ [Push Notification] Error refreshing session:', refreshErr);
          return;
        }
      } else {
        session = currentSession;
      }
      
      // Validate token format
      if (!session.access_token || session.access_token.length < 50) {
        console.error('❌ [Push Notification] Invalid token format (too short)');
        return;
      }
      
      // Set Authorization header with JWT token
      headers['Authorization'] = `Bearer ${session.access_token}`;
      console.log('✅ [Push Notification] Using valid JWT session token');
      
    } catch (sessionCheckError) {
      console.error('❌ [Push Notification] Error checking session:', sessionCheckError);
      return;
    }
    
    // CRITICAL: Do NOT use anon key - edge function requires valid JWT
    // If we don't have a valid session token at this point, we've already returned above
    
    // Call edge function directly via fetch
    const edgeFunctionUrl = `${SUPABASE_URL}/functions/v1/send-booking-notification`;
    
    const requestBody = {
      owner_ids: filteredOwnerIds, // Edge function ignores this for booking requests, but we pass it anyway
      booking_request_id: payloadWithRenterId.booking_request_id,
      renter_name: payloadWithRenterId.renter_name,
      renter_id: payloadWithRenterId.renter_id, // Include renter_id for edge function filtering
      hours: payloadWithRenterId.hours,
      listing_id: payloadWithRenterId.listing_id,
      renter_latitude: payloadWithRenterId.renter_latitude,
      renter_longitude: payloadWithRenterId.renter_longitude,
      start_time: payloadWithRenterId.start_time,
      end_time: payloadWithRenterId.end_time,
      jet_ski_type: payloadWithRenterId.jet_ski_type,
      owner_distances: payloadWithRenterId.owner_distances, // owner_id -> distance map
      pickup_latitude: payloadWithRenterId.pickup_latitude, // Pickup center (pinned center on map)
      pickup_longitude: payloadWithRenterId.pickup_longitude, // Pickup center (pinned center on map)
      radius_stage: payloadWithRenterId.radius_stage, // Deprecated - no longer using stages
    };
    
    if (__DEV__) {
      console.log('[Push] Calling edge function with headers:', {
        hasApikey: !!headers['apikey'],
        hasAuthorization: !!headers['Authorization'],
        authorizationPreview: headers['Authorization'] ? `${headers['Authorization'].substring(0, 20)}...` : 'none',
      });
      console.log('[Push] Edge function payload (OUTER RING DEBUG):', {
        radius_stage: requestBody.radius_stage, // Deprecated
        pickup_latitude: requestBody.pickup_latitude,
        pickup_longitude: requestBody.pickup_longitude,
        jet_ski_type: requestBody.jet_ski_type,
        booking_request_id: requestBody.booking_request_id,
        hours: requestBody.hours,
        start_time: requestBody.start_time,
        end_time: requestBody.end_time,
      });
    }
    
    const response = await fetch(edgeFunctionUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
    });
    
    const edgeFunctionTime = Date.now() - edgeFunctionStartTime;
    
    if (!response.ok) {
      const errorText = await response.text();
      let errorBody: any = null;
      try {
        errorBody = JSON.parse(errorText);
      } catch {
        // Not JSON
      }
      
      const error = {
        message: `Edge Function returned status ${response.status}`,
        status: response.status,
        details: errorBody || errorText,
      };
      
      console.error(`❌ [Push Notification] Edge function error (${edgeFunctionTime}ms):`, error);
      
      if (__DEV__) {
        console.error('[Push] Error calling edge function:', {
          message: error.message,
          status: error.status,
          details: error.details,
        });
        
        if (error.status === 404) {
          console.warn('[Push] Edge function not deployed. See DEPLOY_PUSH_NOTIFICATIONS.md');
        } else if (error.status === 401) {
          console.warn('[Push] Authentication error (401). This may occur if:', {
            hasApikey: !!headers['apikey'],
            hasAuthorization: !!headers['Authorization'],
            possibleCauses: [
              'SUPABASE_ANON_KEY is incorrect or missing',
              'JWT token is invalid or expired (if Authorization header was included)',
              'Edge function requires authentication but token is missing',
            ],
            suggestion: 'Check that SUPABASE_ANON_KEY is set correctly. If Authorization header was included, the session may need to be refreshed.',
          });
        } else if (error.status === 500) {
          console.warn('[Push] Server error. Check SUPABASE_SERVICE_ROLE_KEY and user_push_tokens table.');
        }
      }
      
      // CRITICAL: DO NOT fallback to local notifications on error
      // The edge function filters by tier, so we cannot use filteredOwnerIds which bypasses tier filtering
      // If edge function fails, we should not send notifications to avoid notifying wrong owners
      console.error('[Push] Edge function failed - NOT sending notifications to prevent tier mismatch');
      return;
    }
    
    // Parse response
    const data = await response.json();

    // Check if edge function returned an error (structured response with success: false)
    if ((data as any)?.success === false) {
      const reason = (data as any)?.reason || 'UNKNOWN';
      const message = (data as any)?.message || 'Edge function returned failure';
      
      console.error(`❌ [Push Notification] Edge function returned failure: ${message}`, {
        reason,
        message,
        sent: (data as any)?.sent || 0,
      });
      
      // Handle specific reasons
      if (reason === 'NO_ELIGIBLE_OWNERS' || reason === 'INSUFFICIENT_QUANTITY') {
        // This is expected - no owners match the criteria (tier, time, radius, etc.)
        // Don't treat as error, just log and return
        console.log(`ℹ️ [Push Notification] No eligible owners found (reason: ${reason})`);
        return;
      }
      
      // For other failures, return early
      return;
    }

    // Check response for success and token count
    const tokensSent = (data as any)?.tokens_sent || 0;
    const responseMessage = (data as any)?.message || '';
    const ownersNotified = (data as any)?.owners_notified || [];
    
    // If in Expo Go mode, use local notifications for owners that the edge function found
    // The edge function filters by tier, so we use its owner list
    if (isExpoGo()) {
      if (__DEV__) {
        console.log('[Push] Expo Go mode: Using local notifications for owners filtered by edge function', {
          ownersNotified: ownersNotified.length,
        });
      }
      
      // Use owners from edge function response - these are already filtered by tier
      if (ownersNotified && ownersNotified.length > 0) {
        await sendLocalNotificationToOwners(ownersNotified, payloadWithRenterId);
      } else {
        console.warn('[Push] Expo Go mode: Edge function found no owners with matching tier listings');
      }
      return;
    }
    
    if (tokensSent === 0) {
      console.warn(`⚠️ [Push Notification] Edge function completed but no tokens sent (${edgeFunctionTime}ms)`, {
        response: data,
        ownerCount: filteredOwnerIds.length,
        message: responseMessage || 'No push tokens found for owners',
      });
      if (responseMessage?.includes('register push tokens')) {
        console.warn('💡 [Push Notification] Owners need to register push tokens by going online in Owner Hub');
      }
    } else {
      // Success - notifications sent via edge function
      console.log(`✅ [Push Notification] Edge function completed (${edgeFunctionTime}ms)`, {
        tokensSent,
        ownerCount: filteredOwnerIds.length,
        response: data,
      });
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Push] Error sending notifications:', error);
    }
    // Note: filteredOwnerIds and payloadWithRenterId are defined in try block
    // If we get here, filtering already happened, so we can't fallback
    // The error should be handled by the error handler above
  }
}

/**
 * Send push notification to a specific user or users
 * General purpose function for sending notifications during action flows
 * Uses local notifications for now (works when app is open)
 * Can be extended with edge function for background notifications
 * 
 * @param userIds - Array of user IDs to notify (can be single user)
 * @param title - Notification title
 * @param body - Notification body/message
 * @param data - Optional data payload
 * @param type - Notification type (default: 'BOOKING_UPDATE')
 */
export async function sendPushNotification(
  userIds: string[],
  title: string,
  body: string,
  data?: Record<string, any>,
  type: string = 'BOOKING_UPDATE'
): Promise<void> {
  if (!userIds || userIds.length === 0) {
    if (__DEV__) {
      console.warn('[Push Notification] No user IDs provided');
    }
    return;
  }

  console.log(`📤 [Push Notification] Sending "${title}" to ${userIds.length} user(s)`, {
    userIds,
    type,
  });

  try {
    // Get current user to check if they should see the notification
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      if (__DEV__) {
        console.warn('[Push Notification] No current user, skipping notification');
      }
      return;
    }

    // Only send local notification if current user is in the recipient list
    // For background notifications, we would need an edge function
    if (userIds.includes(user.id)) {
      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          data: {
            type,
            ...data,
          },
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          ...(Platform.OS === 'ios' && {
            interruptionLevel: 'timeSensitive' as const,
          }),
        },
        trigger: null, // Show immediately
      });
      
      if (__DEV__) {
        console.log('📱 [Push Notification] Local notification sent', { type, title });
      }
    } else {
      if (__DEV__) {
        console.log('[Push Notification] Current user not in recipient list, skipping local notification');
      }
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Push] Error sending action flow notification:', error);
    }
  }
}

/**
 * Send refund request push notification to owner
 * Calls Supabase Edge Function to send notifications via Expo Push API
 * This works even when the app is closed
 * 
 * NOTE: In Expo Go, this falls back to local notifications (only work when app is open)
 * 
 * @param ownerIds - Array of owner user IDs to notify
 * @param bookingRequestId - The booking request ID
 * @param renterName - Name of the renter requesting refund
 * @param jetSkiName - Name of the jet ski/listing
 */
export async function sendRefundRequestNotification(
  ownerIds: string[],
  bookingRequestId: string,
  renterName?: string,
  jetSkiName?: string
): Promise<void> {
  console.log('📤 [Push Notification] Starting refund request notification send...', {
    ownerCount: ownerIds.length,
    bookingRequestId,
    renterName,
  });

  if (!ownerIds || ownerIds.length === 0) {
    if (__DEV__) {
      console.warn('[Push Notification] No owner IDs provided for refund request');
    }
    return;
  }

  try {
    // Check if we're in Expo Go - push notifications don't work in Expo Go SDK 53+
    if (isExpoGo()) {
      if (__DEV__) {
        console.log('[Push] Using local notifications for refund request (Expo Go mode)');
      }
      // Send local notification to current user if they're an owner
      const { data: { user } } = await supabase.auth.getUser();
      if (user && ownerIds.includes(user.id)) {
        const notificationTitle = 'Refund Request';
        const notificationBody = renterName && jetSkiName
          ? `${renterName} has requested a refund for their completed booking (${jetSkiName})`
          : renterName
          ? `${renterName} has requested a refund for their completed booking`
          : 'A renter has requested a refund for their completed booking';

        await Notifications.scheduleNotificationAsync({
          content: {
            title: notificationTitle,
            body: notificationBody,
            data: {
              type: 'REFUND_REQUEST',
              booking_request_id: bookingRequestId,
              renter_name: renterName,
            },
            sound: true,
            priority: Notifications.AndroidNotificationPriority.HIGH,
            ...(Platform.OS === 'ios' && {
              interruptionLevel: 'timeSensitive' as const,
            }),
          },
          trigger: null, // Show immediately
        });
      }
      return;
    }

    // ============================================================================
    // CRITICAL: AUTHENTICATION - Require valid JWT session token
    // ============================================================================
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    
    if (sessionError || !session?.access_token) {
      console.error('❌ [Push Notification] No valid session for refund request - cannot call edge function');
      return;
    }
    
    // Check if token is expired and try to refresh
    const isExpired = session.expires_at ? session.expires_at * 1000 < Date.now() : false;
    let validSession = session;
    
    if (isExpired) {
      try {
        const { data: { session: refreshedSession }, error: refreshError } = await supabase.auth.refreshSession();
        if (refreshError || !refreshedSession?.access_token) {
          console.error('❌ [Push Notification] Failed to refresh session for refund request:', refreshError?.message);
          return;
        }
        validSession = refreshedSession;
        console.log('✅ [Push Notification] Session refreshed for refund request');
      } catch (refreshErr) {
        console.error('❌ [Push Notification] Error refreshing session for refund request:', refreshErr);
        return;
      }
    }

    // Call Supabase Edge Function to send push notifications
    const invokeOptions: any = {
      body: {
        owner_ids: ownerIds,
        booking_request_id: bookingRequestId,
        renter_name: renterName || 'A renter',
        jet_ski_name: jetSkiName,
        notification_type: 'REFUND_REQUEST',
      },
      headers: {
        Authorization: `Bearer ${validSession.access_token}`,
        'Content-Type': 'application/json',
      },
    };

    const edgeFunctionStartTime = Date.now();
    console.log('🌐 [Push Notification] Calling edge function for refund request...', {
      ownerIds,
      bookingRequestId,
    });
    
    // Try to use the existing edge function, or create a new one
    // For now, we'll use a general notification edge function or modify the existing one
    // If the edge function doesn't exist, it will fall back to local notifications
    const { data, error } = await supabase.functions.invoke('send-booking-notification', invokeOptions).catch(async (err) => {
      // If edge function doesn't support refund requests, fall back to local notification
      if (__DEV__) {
        console.warn('[Push] Edge function may not support refund requests, using local notification fallback');
      }
      const { data: { user } } = await supabase.auth.getUser();
      if (user && ownerIds.includes(user.id)) {
        const notificationTitle = 'Refund Request';
        const notificationBody = renterName && jetSkiName
          ? `${renterName} has requested a refund for their completed booking (${jetSkiName})`
          : renterName
          ? `${renterName} has requested a refund for their completed booking`
          : 'A renter has requested a refund for their completed booking';

        await Notifications.scheduleNotificationAsync({
          content: {
            title: notificationTitle,
            body: notificationBody,
            data: {
              type: 'REFUND_REQUEST',
              booking_request_id: bookingRequestId,
              renter_name: renterName,
            },
            sound: true,
            priority: Notifications.AndroidNotificationPriority.HIGH,
            ...(Platform.OS === 'ios' && {
              interruptionLevel: 'timeSensitive' as const,
            }),
          },
          trigger: null,
        });
      }
      return { data: null, error: err };
    });

    const edgeFunctionTime = Date.now() - edgeFunctionStartTime;

    if (error) {
      console.error(`❌ [Push Notification] Edge function error for refund request (${edgeFunctionTime}ms):`, error);
      // Fallback to local notification
      const { data: { user } } = await supabase.auth.getUser();
      if (user && ownerIds.includes(user.id)) {
        const notificationTitle = 'Refund Request';
        const notificationBody = renterName && jetSkiName
          ? `${renterName} has requested a refund for their completed booking (${jetSkiName})`
          : renterName
          ? `${renterName} has requested a refund for their completed booking`
          : 'A renter has requested a refund for their completed booking';

        await Notifications.scheduleNotificationAsync({
          content: {
            title: notificationTitle,
            body: notificationBody,
            data: {
              type: 'REFUND_REQUEST',
              booking_request_id: bookingRequestId,
              renter_name: renterName,
            },
            sound: true,
            priority: Notifications.AndroidNotificationPriority.HIGH,
            ...(Platform.OS === 'ios' && {
              interruptionLevel: 'timeSensitive' as const,
            }),
          },
          trigger: null,
        });
      }
      return;
    }

    // Check response for success
    const tokensSent = (data as any)?.tokens_sent || 0;
    if (tokensSent === 0) {
      console.warn(`⚠️ [Push Notification] Refund request notification completed but no tokens sent (${edgeFunctionTime}ms)`, {
        response: data,
        ownerCount: ownerIds.length,
      });
    } else {
      console.log(`✅ [Push Notification] Refund request notification sent (${edgeFunctionTime}ms)`, {
        tokensSent,
        ownerCount: ownerIds.length,
      });
    }
  } catch (error) {
    if (__DEV__) {
      console.error('[Push] Error sending refund request notification:', error);
    }
    // Fallback to local notification
    const { data: { user } } = await supabase.auth.getUser();
    if (user && ownerIds.includes(user.id)) {
      const notificationTitle = 'Refund Request';
      const notificationBody = renterName && jetSkiName
        ? `${renterName} has requested a refund for their completed booking (${jetSkiName})`
        : renterName
        ? `${renterName} has requested a refund for their completed booking`
        : 'A renter has requested a refund for their completed booking';

      await Notifications.scheduleNotificationAsync({
        content: {
          title: notificationTitle,
          body: notificationBody,
          data: {
            type: 'REFUND_REQUEST',
            booking_request_id: bookingRequestId,
            renter_name: renterName,
          },
          sound: true,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          ...(Platform.OS === 'ios' && {
            interruptionLevel: 'timeSensitive' as const,
          }),
        },
        trigger: null,
      });
    }
  }
}

/**
 * Register notification categories for iOS
 */
export async function registerNotificationCategories(): Promise<void> {
  if (Platform.OS === 'ios') {
    await Notifications.setNotificationCategoryAsync('BOOKING_REQUEST', [
      {
        identifier: 'ACCEPT',
        buttonTitle: 'Accept',
        options: {
          opensAppToForeground: true,
        },
      },
      {
        identifier: 'DECLINE',
        buttonTitle: 'Decline',
        options: {
          opensAppToForeground: false,
        },
      },
    ]);
  }
}

/**
 * Handle notification response (when user taps notification)
 * Returns cleanup function to remove listeners
 * IMPORTANT: Only call this for owners - renters should not have these listeners registered
 */
export function setupNotificationHandlers(
  onBookingRequest: (requestId: string) => void
): () => void {
  // Handle notification received while app is in foreground
  const receivedSubscription = Notifications.addNotificationReceivedListener(async (notification) => {
    const data = notification.request.content.data;
    if (data?.type === 'BOOKING_REQUEST' && data?.booking_request_id && typeof data.booking_request_id === 'string') {
      // Auto-navigate to booking flow when notification is received
      onBookingRequest(data.booking_request_id);
    }
  });

  // Handle notification tapped
  const responseSubscription = Notifications.addNotificationResponseReceivedListener(async (response) => {
    const data = response.notification.request.content.data;
    if (data?.type === 'BOOKING_REQUEST' && data?.booking_request_id && typeof data.booking_request_id === 'string') {
      onBookingRequest(data.booking_request_id);
    }
  });

  // Return cleanup function to remove listeners
  return () => {
    receivedSubscription.remove();
    responseSubscription.remove();
  };
}

