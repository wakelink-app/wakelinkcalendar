// @ts-nocheck
// deno-lint-ignore-file no-explicit-any
// Supabase Edge Function to send push notifications via Expo Push API
// This allows sending notifications even when the app is closed

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const EXPO_PUSH_API_URL = 'https://exp.host/--/api/v2/push/send';
const MILES_TO_METERS = 1609.34;
const RADIUS_MILES = 10; // Single 10-mile radius
const RADIUS_METERS = RADIUS_MILES * MILES_TO_METERS;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

/**
 * Shared function to check if owner is within radius
 * Uses Haversine formula to calculate distance in meters
 * @returns { ok: boolean, distanceMeters: number | null }
 */
function isOwnerWithinRadius(
  ownerLat: number,
  ownerLng: number,
  pickupLat: number,
  pickupLng: number,
  radiusMiles: number
): { ok: boolean; distanceMeters: number | null } {
  // Fail-closed: if any coordinate is invalid, return not ok
  if (
    typeof ownerLat !== 'number' || isNaN(ownerLat) ||
    typeof ownerLng !== 'number' || isNaN(ownerLng) ||
    typeof pickupLat !== 'number' || isNaN(pickupLat) ||
    typeof pickupLng !== 'number' || isNaN(pickupLng)
  ) {
    return { ok: false, distanceMeters: null };
  }

  // Haversine formula (distance in meters)
  const R = 6371000; // Earth's radius in meters
  const toRad = (v: number) => (v * Math.PI) / 180;

  const dLat = toRad(ownerLat - pickupLat);
  const dLon = toRad(ownerLng - pickupLng);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(pickupLat)) * Math.cos(toRad(ownerLat)) * Math.sin(dLon / 2) ** 2;

  const distanceMeters = 2 * R * Math.asin(Math.sqrt(a));
  const radiusMeters = radiusMiles * MILES_TO_METERS;

  // CRITICAL: Only return ok=true if distance is STRICTLY within radius
  // Use <= for inclusive boundary (owner exactly at radius edge is included)
  const isWithinRadius = distanceMeters <= radiusMeters;

  return {
    ok: isWithinRadius,
    distanceMeters,
  };
}


interface PushNotificationRequest {
  owner_ids: string[];
  booking_request_id: string;
  renter_name?: string;
  renter_id?: string; // Add renter_id to filter out self
  hours?: number; // Optional for refund requests
  listing_id?: string; // The online listing_id that should receive the request
  renter_latitude?: number; // Location latitude
  renter_longitude?: number; // Location longitude
  start_time?: string; // Booking start time (ISO string)
  end_time?: string; // Booking end time (ISO string)
  jet_ski_type?: string; // 'wakelink', 'wakelink-lux', 'wakelink-grande', or 'two-skis'
  jet_ski_name?: string; // For refund requests
  owner_distances?: Record<string, number>; // owner_id -> distance in miles
  notification_type?: 'BOOKING_REQUEST' | 'REFUND_REQUEST'; // Type of notification
  pickup_latitude?: number; // Pickup center latitude (the pinned center on map)
  pickup_longitude?: number; // Pickup center longitude (the pinned center on map)
  radius_stage?: string; // Deprecated - no longer using stages, just single 10-mile radius
}

Deno.serve(async (req: Request): Promise<Response> => {
  const functionStartTime = Date.now();
  
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    // Only allow POST requests
    if (req.method !== 'POST') {
      return new Response(
        JSON.stringify({ error: 'Method not allowed' }),
        { 
          status: 405, 
          headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
        }
      );
    }

    console.log('📥 [Edge Function] Received notification request');

    // ============================================================================
    // CRITICAL: AUTHENTICATION - Require valid JWT token
    // ============================================================================
    const authHeader = req.headers.get('Authorization');
    console.log('🔐 [Edge Function] AUTH HEADER:', authHeader ? `${authHeader.substring(0, 20)}...` : 'MISSING');
    
    // Require Authorization header with Bearer token
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      console.error('❌ [Edge Function] Missing or invalid Authorization header');
      return new Response(
        JSON.stringify({ 
          error: 'Authentication required',
          message: 'Authorization header with Bearer token is required'
        }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Extract token
    const token = authHeader.replace('Bearer ', '').trim();
    if (!token || token.length < 50) {
      console.error('❌ [Edge Function] Invalid token format (too short or empty)');
      return new Response(
        JSON.stringify({ 
          error: 'Invalid token',
          message: 'JWT token is required and must be valid'
        }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Get environment variables
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
    
    if (!supabaseUrl || !supabaseAnonKey) {
      console.error('❌ [Edge Function] Missing required environment variables');
      return new Response(
        JSON.stringify({ error: 'Server configuration error: Missing SUPABASE_URL or SUPABASE_ANON_KEY' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Validate JWT token by creating client and calling getUser()
    const authClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: {
        headers: {
          Authorization: authHeader,
        },
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });

    const { data: { user }, error: authError } = await authClient.auth.getUser();
    
    if (authError || !user) {
      console.error('❌ [Edge Function] JWT validation failed:', authError?.message || 'No user found');
      return new Response(
        JSON.stringify({ 
          error: 'Invalid JWT',
          message: authError?.message || 'JWT token validation failed',
          details: 'Token is invalid, expired, or user not found'
        }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    console.log('✅ [Edge Function] JWT validated successfully', {
      userId: user.id,
      email: user.email,
    });

    // Parse request body with error handling
    let payload: PushNotificationRequest;
    try {
      const bodyText = await req.text();
      if (!bodyText || bodyText.trim().length === 0) {
        return new Response(
          JSON.stringify({ error: 'Request body is required' }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      payload = JSON.parse(bodyText);
    } catch (parseError) {
      console.error('❌ [Edge Function] Error parsing request body:', parseError);
      return new Response(
        JSON.stringify({ error: 'Invalid JSON in request body', details: parseError instanceof Error ? parseError.message : String(parseError) }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    
    const { owner_ids, booking_request_id, renter_name, renter_id, hours, listing_id, renter_latitude, renter_longitude, start_time, end_time, jet_ski_type, jet_ski_name, owner_distances, notification_type, pickup_latitude, pickup_longitude, radius_stage } = payload;
    const isRefundRequest = notification_type === 'REFUND_REQUEST';
    
    console.log('📋 [Edge Function] Processing notification request', {
      notificationType: notification_type || 'BOOKING_REQUEST',
      ownerCount: owner_ids?.length || 0,
      ownerIdsProvided: !!owner_ids && Array.isArray(owner_ids),
      requestId: booking_request_id,
      renterId: renter_id,
      renterName: renter_name,
      hours,
      location: renter_latitude && renter_longitude ? { lat: renter_latitude, lng: renter_longitude } : undefined,
      pickupLocation: pickup_latitude && pickup_longitude ? { lat: pickup_latitude, lng: pickup_longitude } : undefined,
      radiusStage: radius_stage,
      time: start_time && end_time ? { start: start_time, end: end_time } : undefined,
      jetSkiType: jet_ski_type,
      jetSkiName: jet_ski_name,
      hasDistances: !!owner_distances,
      note: isRefundRequest ? 'Using owner_ids from request' : 'Will query listings first (listings-first approach)',
    });

    // Validate required fields
    // For refund requests, owner_ids is required. For booking requests, it's optional (we query listings first)
    if (isRefundRequest && (!owner_ids || !Array.isArray(owner_ids) || owner_ids.length === 0)) {
      console.error('Invalid owner_ids for refund request:', owner_ids);
      return new Response(
        JSON.stringify({ error: 'owner_ids is required and must be a non-empty array for refund requests' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    
    // For booking requests, owner_ids is optional (we'll query listings first)
    // But if provided, validate it's an array
    if (!isRefundRequest && owner_ids && !Array.isArray(owner_ids)) {
      console.error('Invalid owner_ids format:', owner_ids);
      return new Response(
        JSON.stringify({ error: 'owner_ids must be an array if provided' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    
    if (!booking_request_id || typeof booking_request_id !== 'string') {
      return new Response(
        JSON.stringify({ error: 'booking_request_id is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    
    // Hours is only required for booking requests, not refund requests
    if (!isRefundRequest && (!hours || typeof hours !== 'number')) {
      return new Response(
        JSON.stringify({ error: 'hours is required and must be a number for booking requests' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Initialize Supabase client with service role key (bypasses RLS)
    // Note: We already have supabaseUrl from auth validation above
    const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    
    if (!supabaseServiceKey) {
      console.error('❌ [Edge Function] Missing SUPABASE_SERVICE_ROLE_KEY');
      return new Response(
        JSON.stringify({ error: 'Server configuration error: Missing SUPABASE_SERVICE_ROLE_KEY' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }
    
    const supabase = createClient(supabaseUrl, supabaseServiceKey);


    // ============================================================================
    // CRITICAL: Check if booking request is still valid before sending notifications
    // ============================================================================
    if (!isRefundRequest) {
      try {
        const { data: bookingRequest, error: requestError } = await supabase
          .from('booking_requests')
          .select('id, status, expires_at, claimed_by_owner_id')
          .eq('id', booking_request_id)
          .single();
        
        if (requestError || !bookingRequest) {
          console.log(`[Edge Function] Booking request not found or error: ${requestError?.message || 'Not found'}`);
          return new Response(
            JSON.stringify({ 
              success: true, 
              message: 'Booking request not found',
              sent: 0 
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        
        // Check if request is already expired, cancelled, or rejected
        if (bookingRequest.status === 'expired' || 
            bookingRequest.status === 'CANCELLED' || 
            bookingRequest.status === 'REJECTED') {
          console.log(`[Edge Function] Booking request is ${bookingRequest.status} - not sending notifications`);
          return new Response(
            JSON.stringify({ 
              success: true, 
              message: `Booking request is ${bookingRequest.status}`,
              sent: 0 
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        
        // Check if request is already claimed
        if (bookingRequest.claimed_by_owner_id) {
          console.log(`[Edge Function] Booking request already claimed by ${bookingRequest.claimed_by_owner_id} - not sending notifications`);
          return new Response(
            JSON.stringify({ 
              success: true, 
              message: 'Booking request already claimed',
              sent: 0 
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        
        // Check if request has expired based on expires_at timestamp
        if (bookingRequest.expires_at) {
          const expiresAt = new Date(bookingRequest.expires_at);
          const now = new Date();
          if (expiresAt <= now) {
            console.log(`[Edge Function] Booking request expired at ${expiresAt.toISOString()} - not sending notifications`);
            return new Response(
              JSON.stringify({ 
                success: true, 
                message: 'Booking request has expired',
                sent: 0 
              }),
              { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
          
          // Also check if request will expire very soon (within 2 seconds)
          // This prevents sending notifications that will expire before owners can tap them
          const timeUntilExpiry = expiresAt.getTime() - now.getTime();
          if (timeUntilExpiry <= 2000) {
            console.log(`[Edge Function] Booking request expires in ${timeUntilExpiry}ms - too soon, not sending notifications`);
            return new Response(
              JSON.stringify({ 
                success: true, 
                message: 'Booking request expires too soon',
                sent: 0 
              }),
              { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
            );
          }
        }
        
        // Verify request is in SEARCHING status (or pending for backward compatibility)
        if (bookingRequest.status !== 'SEARCHING' && bookingRequest.status !== 'pending') {
          console.log(`[Edge Function] Booking request status is ${bookingRequest.status} - not in SEARCHING state, not sending notifications`);
          return new Response(
            JSON.stringify({ 
              success: true, 
              message: `Booking request status is ${bookingRequest.status}, not available for claiming`,
              sent: 0 
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        
        console.log(`[Edge Function] Booking request is valid - status: ${bookingRequest.status}, expires_at: ${bookingRequest.expires_at}`);
      } catch (error) {
        console.error('[Edge Function] Error checking booking request validity:', error);
        // Continue anyway - don't block notifications if check fails
        console.warn('[Edge Function] Continuing despite validation error');
      }
    }

    // ============================================================================
    // LISTINGS-FIRST LOGIC: Query listings first, then extract owner_ids
    // ============================================================================
    
    let ownersWithMatchingListings: string[] = [];
    // Map to store owner_id -> listing_ids for notifications (from time-based filtering)
    const ownerListingMap = new Map<string, string[]>();
    
    if (isRefundRequest) {
      // For refund requests, use owner_ids from request (no tier filtering needed)
      // Filter out renter from owner_ids (server-side safety check)
      if (!owner_ids || !Array.isArray(owner_ids) || owner_ids.length === 0) {
        console.log('[Edge Function] No owner_ids provided for refund request');
        return new Response(
          JSON.stringify({ 
            success: true, 
            message: 'No owner_ids provided',
            sent: 0 
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      let filteredOwnerIds = owner_ids;
      if (renter_id) {
        const renterIdStr = String(renter_id);
        filteredOwnerIds = owner_ids.filter((ownerId) => {
          return String(ownerId) !== renterIdStr;
        });
      }
      
      // Verify owners have role='owner'
      try {
        const { data: ownerProfiles } = await supabase
          .from('user_profiles')
          .select('id, role')
          .in('id', filteredOwnerIds);
        
        if (ownerProfiles && ownerProfiles.length > 0) {
          ownersWithMatchingListings = ownerProfiles
            .filter(p => (p as any).role === 'owner')
            .map(p => p.id);
        }
      } catch (error) {
        console.warn('[Edge Function] Error checking owner roles for refund request:', error);
      }
    } else {
      // BOOKING REQUEST: Listings-first logic
      // CRITICAL: IGNORE owner_ids completely - we query listings first based on tier
      // The client may pass owner_ids, but we ignore them and query listings directly
      console.log(`[Edge Function] BOOKING REQUEST: Ignoring owner_ids (${owner_ids?.length || 0} provided). Querying listings first based on tier.`);
      
      // CRITICAL: start_time and end_time are REQUIRED for all booking requests
      // This ensures we can check exact time availability
      if (!start_time || !end_time) {
        console.error('[Edge Function] start_time and end_time are required but not provided');
        return new Response(
          JSON.stringify({ 
            success: true, 
            message: 'start_time and end_time are required for booking requests',
            sent: 0 
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      // Step 1: Determine requested tier and quantity from jet_ski_type
      let requestedTier: string | null = null;
      let quantityRequested: number = 1;
      
      if (jet_ski_type === 'two-skis') {
        // Special case: two-skis requires at least 2 available listings at the chosen time
        quantityRequested = 2;
        requestedTier = null; // No tier filter for two-skis (any tier)
        console.log(`[Edge Function] Two-skis request: quantity=${quantityRequested}, tier=any, time window: ${start_time} to ${end_time}`);
      } else {
        // Regular tier-based request: wakelink, wakelink-lux, wakelink-grande
        quantityRequested = 1;
        if (jet_ski_type === 'wakelink-lux') {
          requestedTier = 'lux';
        } else if (jet_ski_type === 'wakelink-grande') {
          requestedTier = 'grande';
        } else if (jet_ski_type === 'wakelink' || !jet_ski_type) {
          requestedTier = 'standard';
        }
        
        if (!requestedTier) {
          console.log(`[Edge Function] Unknown jet_ski_type: ${jet_ski_type} - not sending notifications`);
          return new Response(
            JSON.stringify({ 
              success: true, 
              message: `Unknown jet_ski_type: ${jet_ski_type}`,
              sent: 0 
            }),
            { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        
        console.log(`[Edge Function] Regular request: tier="${requestedTier}", quantity=${quantityRequested}, time window: ${start_time} to ${end_time}`);
      }
      
      // Step 2: Query eligible owners (with pickup location radius filtering if provided)
      const rpcParams: any = {
        p_desired_start_at: start_time,
        p_desired_end_at: end_time,
        p_tier_requested: requestedTier,
        p_quantity_requested: quantityRequested,
      };
      
      // Add pickup location and radius if provided (for radius filtering)
      if (pickup_latitude && pickup_longitude) {
        rpcParams.p_pickup_lat = Number(pickup_latitude);
        rpcParams.p_pickup_lng = Number(pickup_longitude);
        rpcParams.p_radius_meters = RADIUS_METERS;
        console.log(`[Edge Function] Including pickup location radius filter: radius=${RADIUS_METERS}m (10 miles), pickup=(${pickup_latitude}, ${pickup_longitude})`);
      }
      
      const { data: eligibleOwners, error: rpcError } = await supabase.rpc(
        'get_eligible_owners_for_request',
        rpcParams
      );
      
      if (rpcError) {
        console.error(`[Edge Function] Error querying owners:`, rpcError.message);
        return new Response(
          JSON.stringify({ success: true, message: 'Error querying eligible owners', sent: 0 }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      const owners = eligibleOwners || [];
      console.log(`✅ [Edge Function] Found ${owners.length} eligible owners (filtered by: online_status=true, tier, time availability, pickup radius)`);
      
      // Step 3: Extract owner IDs and build listing map
      if (!owners || owners.length === 0) {
        console.log(`🚫 [Edge Function] No eligible owners found - possible reasons: offline, tier mismatch, no time availability, or outside pickup radius`);
        return new Response(
          JSON.stringify({ 
            success: false,
            message: 'No eligible owners found',
            reason: 'NO_ELIGIBLE_OWNERS', // Could be tier mismatch, offline, time availability, or radius
            sent: 0 
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      const ownerIds: string[] = [];
      owners.forEach((owner: any) => {
        const ownerId = String(owner.owner_id);
        const listingIds = (owner.listing_ids || []).map((id: any) => String(id));
        if (listingIds.length >= quantityRequested) {
          ownerIds.push(ownerId);
          ownerListingMap.set(ownerId, listingIds);
        }
      });
      
      if (ownerIds.length === 0) {
        return new Response(
          JSON.stringify({ 
            success: false,
            message: `No owners have ${quantityRequested} available listing(s)`,
            reason: 'INSUFFICIENT_QUANTITY',
            sent: 0 
          }),
          { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }
      
      // Filter out renter and verify role
      let ownersWithMatchingListings = ownerIds.filter(id => String(id) !== String(renter_id));
      if (renter_id) ownerListingMap.delete(String(renter_id));
      
      const { data: ownerProfiles } = await supabase
        .from('user_profiles')
        .select('id, role')
        .in('id', ownersWithMatchingListings);
      
      if (ownerProfiles) {
        ownersWithMatchingListings = ownerProfiles
          .filter(p => (p as any).role === 'owner')
          .map(p => p.id);
        ownersWithMatchingListings.forEach(ownerId => {
          if (!ownerProfiles.find(p => p.id === ownerId && (p as any).role === 'owner')) {
            ownerListingMap.delete(ownerId);
          }
        });
      }
      
    }
    
    // If no owners found after eligibility check, return early
    if (ownersWithMatchingListings.length === 0) {
      const message = isRefundRequest 
        ? 'No owners to notify (all filtered out)'
        : 'No owners with matching active listings found';
      console.log(`[Edge Function] ${message}`);
      return new Response(
        JSON.stringify({ 
          success: true, 
          message,
          sent: 0 
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // CRITICAL: Get push tokens for verified owners with matching listings
            // MUST filter by role='owner' because tokens might have been saved with role='renter' 
            // before the owner set their role in user_profiles
            console.log(`🔍 [Edge Function] Fetching push tokens for ${ownersWithMatchingListings.length} verified owners with matching listings...`, {
              ownerIds: ownersWithMatchingListings,
            });
            const tokenQueryStartTime = Date.now();
            const { data: tokens, error: tokensError } = await supabase
              .from('user_push_tokens')
              .select('push_token, user_id, role, device_id')
              .in('user_id', ownersWithMatchingListings)
              .eq('is_active', true)
              .eq('role', 'owner'); // CRITICAL: Only get tokens with role='owner'
            const tokenQueryTime = Date.now() - tokenQueryStartTime;

            // Filter to only tokens with role='owner' (double-check)
            const ownerTokens = (tokens || []).filter(t => (t as any).role === 'owner');
            
            // DEBUG: Log token details (first 10 chars of each token for debugging)
            const tokenPreview = ownerTokens.map(t => ({
              user_id: (t as any).user_id,
              device_id: (t as any).device_id,
              token_preview: (t as any).push_token?.substring(0, 10) + '...',
              role: (t as any).role,
            }));
            
            console.log(`✅ [Edge Function] Token query completed (${tokenQueryTime}ms)`, {
              ownersWithMatchingListings: ownersWithMatchingListings.length,
              totalTokensFound: tokens?.length || 0,
              ownerTokensFound: ownerTokens.length,
              tokenPreview: tokenPreview.slice(0, 5), // Log first 5 tokens
            });

    if (tokensError) {
      console.error('Error fetching push tokens:', tokensError);
      return new Response(
        JSON.stringify({ error: 'Failed to fetch push tokens', details: tokensError.message }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!ownerTokens || ownerTokens.length === 0) {
      // DEBUG: Check if tokens exist but with wrong role
      const { data: allTokens } = await supabase
        .from('user_push_tokens')
        .select('push_token, user_id, role, device_id')
        .in('user_id', ownersWithMatchingListings)
        .eq('is_active', true);
      
      const tokensWithWrongRole = (allTokens || []).filter(t => (t as any).role !== 'owner');
      const tokensWithNullRole = (allTokens || []).filter(t => !(t as any).role);
      
      console.log('⚠️ [Edge Function] No active push tokens found for verified owners with matching listings', { 
        ownersWithMatchingListings, 
        totalTokensFound: tokens?.length || 0,
        ownerTokensFound: ownerTokens.length,
        tokensWithWrongRole: tokensWithWrongRole.length,
        tokensWithNullRole: tokensWithNullRole.length,
        message: 'Owners may need to register their push tokens by going online in the app',
        debug: {
          allTokensCount: allTokens?.length || 0,
          tokensWithWrongRole: tokensWithWrongRole.map(t => ({
            user_id: (t as any).user_id,
            role: (t as any).role,
          })),
        },
      });
      // Return success but with warning - this is not an error, just means no tokens registered
      return new Response(
        JSON.stringify({ 
          success: true, 
          message: 'No active push tokens found for owners with matching listings. Owners need to register their push tokens by going online.',
          tokens_found: 0,
          owners_with_matching_listings: ownersWithMatchingListings,
          suggestion: 'Have owners go online in the Owner Hub to register their push tokens'
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Prepare notification message
    // Base message without distance (will be customized per owner)
    let baseNotificationBody: string;
    let notificationTitle: string;
    let notificationType: string;
    
    if (isRefundRequest) {
      notificationTitle = 'Refund Request';
      notificationType = 'REFUND_REQUEST';
      baseNotificationBody = renter_name && jet_ski_name
        ? `${renter_name} has requested a refund for their completed booking (${jet_ski_name})`
        : renter_name
        ? `${renter_name} has requested a refund for their completed booking`
        : 'A renter has requested a refund for their completed booking';
    } else {
      notificationTitle = 'New Booking Request!';
      notificationType = 'BOOKING_REQUEST';
      baseNotificationBody = renter_name 
        ? `${renter_name} wants to rent for ${hours} hour${hours! > 1 ? 's' : ''}`
        : `A renter wants to rent for ${hours} hour${hours! > 1 ? 's' : ''}`;
    }

    console.log(`[Edge Function] Preparing ${ownerTokens.length} notification messages...`);
    
    // Prepare Expo push notification messages
    // Separate iOS and Android messages since they have different fields
    const messages = ownerTokens.map((token) => {
      // Get distance for this specific owner (only for booking requests)
      const ownerId = String(token.user_id);
      const distance = owner_distances?.[ownerId];
      const distanceText = !isRefundRequest && distance !== undefined ? ` • ${distance} miles away` : '';
      const notificationBody = baseNotificationBody + distanceText;
      
      // Get available listing IDs for this owner (from time-based filtering)
      const availableListingIds = ownerListingMap.get(ownerId) || [];
      
      const baseMessage: any = {
        to: token.push_token,
        sound: 'default',
        title: notificationTitle,
        body: notificationBody,
        data: {
          type: notificationType,
          booking_request_id,
          renter_name,
          ...(isRefundRequest ? {
            jet_ski_name: jet_ski_name,
          } : {
            hours,
            listing_id: availableListingIds.length > 0 ? availableListingIds[0] : payload.listing_id, // Use first available listing_id, fallback to payload
            listing_ids: availableListingIds.length > 0 ? availableListingIds : (payload.listing_id ? [payload.listing_id] : []), // Include all available listing_ids
            renter_latitude: payload.renter_latitude,
            renter_longitude: payload.renter_longitude,
            start_time: payload.start_time,
            end_time: payload.end_time,
            jet_ski_type: payload.jet_ski_type,
            distance_miles: distance,
          }),
        },
        priority: 'high',
      };
      
      // Add iOS-specific fields only for iOS tokens (Expo Push API handles this automatically)
      // But we include them for all since Expo will ignore them for non-iOS devices
      baseMessage['interruption-level'] = 'timeSensitive';
      baseMessage['category-id'] = notificationType;
      
      return baseMessage;
    });

    // ============================================================================
    // NOTE: Radius filtering is now handled by get_eligible_owners_for_request RPC
    // The RPC filters owners based on their active pickup locations within radius
    // No additional GPS-based filtering needed - all messages are already filtered
    // ============================================================================
    const filteredMessages = messages;
    
    if (!isRefundRequest && pickup_latitude && pickup_longitude) {
      console.log(`[Edge Function] Radius filtering applied via RPC: radius=${RADIUS_METERS}m (10 miles), pickup=(${pickup_latitude}, ${pickup_longitude})`);
      console.log(`[Edge Function] ✅ ${filteredMessages.length} owner(s) passed pickup location radius check (filtered by RPC)`);
    }
    
    // ============================================================================
    // FINAL GUARD: "Prove it" logging at exact send point
    // This is the LAST check before calling Expo Push API - fail closed
    // ============================================================================
    const sendAttemptId = `${booking_request_id}_${Date.now()}`;
    const finalVerifiedMessages: any[] = [];
    
    // Create map from push_token to owner_id for final verification
    const tokenToOwnerMap = new Map<string, string>();
    ownerTokens.forEach(token => {
      tokenToOwnerMap.set(token.push_token, String(token.user_id));
    });
    
    // Map to store pickup location names per owner (for notification body)
    const ownerPickupLocationNamesMap = new Map<string, string | null>();
    
    // CRITICAL: Fetch owner PICKUP LOCATIONS (not device GPS) for final check
    // This ensures we use saved pickup locations, not owner's current phone location
    let finalOwnerPickupLocationsMap = new Map<string, Array<{ lat: number; lng: number; name?: string | null }>>();
    if (!isRefundRequest && pickup_latitude && pickup_longitude) {
      const ownerIdsToCheck = Array.from(new Set(filteredMessages.map((msg: any) => {
        const ownerId = tokenToOwnerMap.get(msg.to);
        return ownerId;
      }).filter(id => id !== undefined)));
      
      if (ownerIdsToCheck.length > 0) {
        // CRITICAL: Only fetch ACTIVE pickup locations (is_active = true)
        // If owner toggles pickup location off, they will NOT receive notifications
        // OPTIMIZED: Single query for active locations only (removed unnecessary query for logging)
        const { data: ownerPickupLocations } = await supabase
          .from('owner_pickup_locations')
          .select('owner_id, lat, lng, name')
          .in('owner_id', ownerIdsToCheck)
          .eq('is_active', true); // Only active pickup locations
        
        if (ownerPickupLocations) {
          ownerPickupLocations.forEach((pickup: any) => {
            const ownerId = String(pickup.owner_id);
            const lat = Number(pickup.lat);
            const lng = Number(pickup.lng);
            
            // Only add valid coordinates
            if (!isNaN(lat) && !isNaN(lng)) {
              const existing = finalOwnerPickupLocationsMap.get(ownerId) || [];
              existing.push({ lat, lng, name: pickup.name || null });
              finalOwnerPickupLocationsMap.set(ownerId, existing);
            }
          });
        }
      }
    }
    
    // Final check: verify each message individually before sending
    // THIS IS THE ABSOLUTE FINAL CHECK - NO EXCEPTIONS
    // CRITICAL: Uses owner PICKUP LOCATIONS, not device GPS
    // OPTIMIZED: Process all messages (distance calculations are fast, no need for parallelization)
    filteredMessages.forEach((msg: any) => {
      const ownerId = tokenToOwnerMap.get(msg.to);
      
      // For refund requests, skip radius check
      if (isRefundRequest) {
        finalVerifiedMessages.push(msg);
        return;
      }
      
      // CRITICAL: Fail-closed - must have booking pickup location
      if (!pickup_latitude || !pickup_longitude) {
        console.error(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${ownerId || 'unknown'} bookingPickup=(MISSING,MISSING) ownerPickup=(MISSING) radiusMiles=${RADIUS_MILES} radiusMeters=${RADIUS_METERS.toFixed(0)} distanceMeters=null DECISION=SKIPPED_MISSING_COORDS`);
        return; // SKIP - do not send
      }
      
      // Convert to numbers and validate
      const bookingPickupLat = Number(pickup_latitude);
      const bookingPickupLng = Number(pickup_longitude);
      const radiusMiles = RADIUS_MILES;
      const radiusMeters = RADIUS_METERS;
      
      // CRITICAL: Validate booking pickup coordinates are valid numbers
      if (isNaN(bookingPickupLat) || isNaN(bookingPickupLng) || bookingPickupLat === 0 || bookingPickupLng === 0) {
        console.error(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${ownerId || 'unknown'} bookingPickup=(${bookingPickupLat},${bookingPickupLng}) ownerPickup=(MISSING) radiusMiles=${radiusMiles} radiusMeters=${radiusMeters.toFixed(0)} distanceMeters=null DECISION=SKIPPED_MISSING_COORDS (invalid booking pickup coords)`);
        return; // SKIP - do not send
      }
      
      // Get owner pickup locations (NOT device GPS)
      const ownerPickups = ownerId ? finalOwnerPickupLocationsMap.get(ownerId) : null;
      
      // CRITICAL: Fail-closed - must have at least one active pickup location
      if (!ownerPickups || ownerPickups.length === 0) {
        console.error(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${ownerId || 'unknown'} bookingPickup=(${bookingPickupLat},${bookingPickupLng}) ownerPickup=(NO_ACTIVE_PICKUP_LOCATIONS) radiusMiles=${radiusMiles} radiusMeters=${radiusMeters.toFixed(0)} distanceMeters=null DECISION=SKIPPED_NO_PICKUP_LOCATIONS`);
        return; // SKIP - do not send
      }
      
      // Find the CLOSEST pickup location to the booking pickup location (center of radius)
      // Only check if that closest location is within radius
      // Use Haversine formula to calculate distance for each pickup location
      const R = 6371000; // Earth's radius in meters
      const toRad = (v: number) => (v * Math.PI) / 180;
      
      let closestDistanceMeters = Infinity;
      let closestPickupLocation: { lat: number; lng: number; name?: string | null } | null = null;
      
      for (const ownerPickup of ownerPickups) {
        const ownerPickupLat = Number(ownerPickup.lat);
        const ownerPickupLng = Number(ownerPickup.lng);
        
        // Skip invalid coordinates
        if (isNaN(ownerPickupLat) || isNaN(ownerPickupLng)) {
          continue;
        }
        
        // Calculate distance using Haversine
        const dLat = toRad(ownerPickupLat - bookingPickupLat);
        const dLon = toRad(ownerPickupLng - bookingPickupLng);
        const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(bookingPickupLat)) * Math.cos(toRad(ownerPickupLat)) * Math.sin(dLon / 2) ** 2;
        const distanceMeters = 2 * R * Math.asin(Math.sqrt(a));
        
        // Track closest pickup location (regardless of radius)
        if (distanceMeters < closestDistanceMeters) {
          closestDistanceMeters = distanceMeters;
          closestPickupLocation = { 
            lat: ownerPickupLat, 
            lng: ownerPickupLng,
            name: (ownerPickup as any).name || null
          };
        }
      }
      
      // Only check if the CLOSEST pickup location is within radius
      const isWithinRadius = closestDistanceMeters !== Infinity && closestDistanceMeters <= radiusMeters;
      const passedPickupLocation = isWithinRadius ? closestPickupLocation : null;
      
      // Store pickup location name for this owner (for notification body)
      if (passedPickupLocation && ownerId) {
        ownerPickupLocationNamesMap.set(ownerId, passedPickupLocation.name || null);
      }
      
      // Determine decision
      let distanceMeters: number | null = closestDistanceMeters === Infinity ? null : closestDistanceMeters;
      let decision: 'PASSED' | 'SKIPPED_OUT_OF_RADIUS' | 'SKIPPED_MISSING_COORDS' = 'SKIPPED_MISSING_COORDS';
      
      if (distanceMeters === null) {
        decision = 'SKIPPED_MISSING_COORDS';
      } else if (!isWithinRadius) {
        // Owner is OUTSIDE radius - SKIP
        decision = 'SKIPPED_OUT_OF_RADIUS';
      } else {
        // Owner is WITHIN radius - PASS
        decision = 'PASSED';
      }
      
      // Log with pickup location info (restored for debugging)
      const distanceStr = distanceMeters !== null ? distanceMeters.toFixed(2) : 'null';
      const ownerPickupStr = passedPickupLocation 
        ? `(${passedPickupLocation.lat},${passedPickupLocation.lng})${passedPickupLocation.name ? ' name=' + passedPickupLocation.name : ''}` 
        : `(closest: ${closestDistanceMeters !== Infinity ? closestDistanceMeters.toFixed(2) + 'm' : 'N/A'})`;
      console.log(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ownerId=${ownerId} bookingPickup=(${bookingPickupLat},${bookingPickupLng}) ownerPickup=${ownerPickupStr} pickupLocationsCount=${ownerPickups.length} radiusMiles=${radiusMiles} radiusMeters=${radiusMeters.toFixed(0)} distanceMeters=${distanceStr} DECISION=${decision}`);
      
      // CRITICAL: Only add to final list if PASSED - this is the absolute final gate
      if (decision === 'PASSED') {
        // Update message body to include pickup location name
        const pickupLocationName = ownerPickupLocationNamesMap.get(ownerId);
        if (pickupLocationName) {
          // Find the distance text in the body and add pickup location name before it
          const distanceMatch = msg.body.match(/( • \d+\.?\d* miles away)?$/);
          if (distanceMatch) {
            const pickupText = ` • ${pickupLocationName}`;
            msg.body = msg.body.replace(/( • \d+\.?\d* miles away)?$/, pickupText + (distanceMatch[1] || ''));
          } else {
            // No distance text, just append pickup location name
            msg.body += ` • ${pickupLocationName}`;
          }
        }
        finalVerifiedMessages.push(msg);
        console.log(`[RADIUS_CHECK] ✅ APPROVED: ownerId=${ownerId} has pickup location within radius`);
      } else if (decision === 'SKIPPED_OUT_OF_RADIUS') {
        // Expected behavior - owner is outside radius, not an error
        console.log(`[RADIUS_CHECK] 🚫 REJECTED: ownerId=${ownerId} decision=${decision} (expected behavior)`);
      } else {
        // Actual errors (missing coords, no pickup locations, etc.)
        console.error(`[RADIUS_CHECK] 🚫 REJECTED: ownerId=${ownerId} decision=${decision}`);
      }
    });
    
    if (finalVerifiedMessages.length < filteredMessages.length) {
      const excluded = filteredMessages.length - finalVerifiedMessages.length;
      console.log(`[RADIUS_CHECK] sendAttemptId=${sendAttemptId} ℹ️ FINAL GUARD EXCLUDED ${excluded} message(s) - only ${finalVerifiedMessages.length} will be sent to Expo Push API (expected behavior)`);
    }
    
    // Send notifications via Expo Push API
    console.log(`📤 [Edge Function] Sending ${finalVerifiedMessages.length} notifications to Expo Push API (sendAttemptId=${sendAttemptId})...`);
    const expoApiStartTime = Date.now();
    const expoResponse = await fetch(EXPO_PUSH_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Accept-Encoding': 'gzip, deflate',
      },
      body: JSON.stringify(finalVerifiedMessages),
    });
    const expoApiTime = Date.now() - expoApiStartTime;

    if (!expoResponse.ok) {
      const errorText = await expoResponse.text();
      console.error(`❌ [Edge Function] Expo Push API error (${expoApiTime}ms):`, errorText);
      return new Response(
        JSON.stringify({ 
          error: 'Failed to send push notifications',
          details: errorText 
        }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const expoResult = await expoResponse.json();
    
    // Check for errors in Expo response (handle both array and object responses)
    const responseData = Array.isArray(expoResult.data) ? expoResult.data : (expoResult.data ? [expoResult.data] : []);
    const errors = responseData.filter((result: any) => result && result.status === 'error') || [];
    if (errors.length > 0) {
      console.warn(`⚠️ [Edge Function] ${errors.length} push notifications failed:`, errors);
    }

    const totalTime = Date.now() - functionStartTime;
    console.log(`✅ [Edge Function] Notifications sent successfully (${totalTime}ms total)`, {
      sendAttemptId,
      tokensSent: finalVerifiedMessages.length,
      originalTokens: ownerTokens.length,
      filteredOut: ownerTokens.length - finalVerifiedMessages.length,
      expoApiTime: `${expoApiTime}ms`,
      errors: errors.length,
      radiusMiles: RADIUS_MILES,
    });

    return new Response(
      JSON.stringify({
        success: true,
        tokens_sent: ownerTokens.length,
        owners_notified: ownersWithMatchingListings,
        expo_response: expoResult,
      }),
      { 
        status: 200, 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' } 
      }
    );
  } catch (error) {
    console.error('Error in send-booking-notification function:', error);
    return new Response(
      JSON.stringify({ 
        error: 'Internal server error',
        details: error instanceof Error ? error.message : String(error)
      }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

