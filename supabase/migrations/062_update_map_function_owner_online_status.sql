-- Update get_available_owners_for_map to check owner online status
-- CRITICAL: Only owners who are online (user_profiles.online_status = true) appear on the map
-- Also ensures only active pickup locations (is_active = true) appear as markers
-- If all pickup locations are toggled off, owner won't appear on map

CREATE OR REPLACE FUNCTION get_available_owners_for_map(
  p_desired_start_at TIMESTAMPTZ,
  p_desired_end_at TIMESTAMPTZ,
  p_desired_type TEXT -- 'standard', 'lux', 'grande', or NULL for any
)
RETURNS TABLE (
  owner_id TEXT,
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  available_listings JSONB
) 
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Fail-closed: If required inputs are missing, return empty
  IF p_desired_start_at IS NULL OR p_desired_end_at IS NULL THEN
    RETURN;
  END IF;

  -- If end time is before start time, return empty
  IF p_desired_end_at <= p_desired_start_at THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH available_listings AS (
    -- Step 1: Get all listings matching the tier (if specified), active/online, and instant_book_enabled (if exists)
    -- CRITICAL: Also join with user_profiles to check owner online_status
    SELECT 
      ol.id,
      ol.owner_id,
      ol.name,
      ol.tier,
      ol.price_per_hour,
      ol.photos
    FROM owner_listings ol
    INNER JOIN user_profiles up ON up.id::TEXT = ol.owner_id::TEXT
    WHERE 
      -- Filter by tier if specified (normalize to lowercase)
      (p_desired_type IS NULL OR LOWER(TRIM(ol.tier)) = LOWER(TRIM(p_desired_type)))
      AND ol.is_online = true
      -- CRITICAL: Only include owners who are online
      AND up.online_status = true
      AND up.role = 'owner'
      -- Filter by instant_book_enabled if column exists (fail-closed: if column doesn't exist, allow all)
      -- Use CASE to avoid referencing column when it doesn't exist
      AND CASE 
        WHEN EXISTS (
          SELECT 1 FROM information_schema.columns 
          WHERE table_schema = 'public'
          AND table_name = 'owner_listings' 
          AND column_name = 'instant_book_enabled'
        ) THEN ol.instant_book_enabled = true
        ELSE true -- Column doesn't exist, allow all listings
      END
      -- Exclude listings with blocking bookings that overlap the desired time window
      -- IMPORTANT: Bookings are compared ONLY against TODAY's date
      -- Only check bookings where booking date matches desired date (TODAY)
      AND NOT EXISTS (
        SELECT 1
        FROM booking_requests br
        WHERE br.listing_id = ol.id
          AND br.status IN (
            'OWNER_LOCKED',
            'OWNER_SENT_OFFER',
            'RENTER_ACCEPTED',
            'DETAILS_SENT',
            'DOC_SIGNED',
            'COMPLETED',
            'CONFIRMED' -- Add CONFIRMED status for instant bookings
          )
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          -- Only check bookings with valid ISO timestamp strings (filter out "8:00 PM" format)
          AND br.start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
          AND br.end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
          -- Only check bookings on the same date as desired start time (TODAY)
          AND DATE((br.start_time::TEXT)::TIMESTAMPTZ) = DATE(p_desired_start_at::TIMESTAMPTZ)
          -- Correct overlap logic: booking.start_at < desiredEndAt AND booking.end_at > desiredStartAt
          AND (br.start_time::TEXT)::TIMESTAMPTZ < p_desired_end_at
          AND (br.end_time::TEXT)::TIMESTAMPTZ > p_desired_start_at
      )
      -- Also check booking_items (for multi-listing bookings)
      AND NOT EXISTS (
        SELECT 1
        FROM booking_items bi
        JOIN booking_requests br ON br.id = bi.booking_request_id
        WHERE bi.listing_id = ol.id
          AND br.status IN (
            'OWNER_LOCKED',
            'OWNER_SENT_OFFER',
            'RENTER_ACCEPTED',
            'DETAILS_SENT',
            'DOC_SIGNED',
            'COMPLETED',
            'CONFIRMED' -- Add CONFIRMED status for instant bookings
          )
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          -- Only check bookings with valid ISO timestamp strings (filter out "8:00 PM" format)
          AND br.start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
          AND br.end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
          -- Only check bookings on the same date as desired start time (TODAY)
          AND DATE((br.start_time::TEXT)::TIMESTAMPTZ) = DATE(p_desired_start_at::TIMESTAMPTZ)
          -- Correct overlap logic
          AND (br.start_time::TEXT)::TIMESTAMPTZ < p_desired_end_at
          AND (br.end_time::TEXT)::TIMESTAMPTZ > p_desired_start_at
      )
  ),
  owners_with_listings AS (
    -- Step 2: Group by owner_id and collect available listings
    SELECT 
      al.owner_id,
      jsonb_agg(
        jsonb_build_object(
          'listing_id', al.id,
          'name', al.name,
          'tier', al.tier,
          'price_per_hour', al.price_per_hour,
          'photos', al.photos
        )
        ORDER BY al.id
      ) as available_listings
    FROM available_listings al
    GROUP BY al.owner_id
    HAVING COUNT(*) > 0 -- Only owners with at least one available listing
  ),
  owners_with_pickup_locations AS (
    -- Step 3: Join with owner_pickup_locations to get pin coordinates
    -- CRITICAL: Only return active pickup locations (is_active = true)
    -- If owner has multiple pickup locations, only active ones appear as markers
    -- If all pickup locations are toggled off (is_active = false), owner won't appear on map
    SELECT 
      owl.owner_id,
      opl.lat as pickup_lat,
      opl.lng as pickup_lng,
      owl.available_listings
    FROM owners_with_listings owl
    INNER JOIN owner_pickup_locations opl ON opl.owner_id = owl.owner_id
    WHERE opl.is_active = true -- CRITICAL: Only active pickup locations appear on map
  )
  SELECT 
    owpl.owner_id::TEXT,
    owpl.pickup_lat,
    owpl.pickup_lng,
    owpl.available_listings
  FROM owners_with_pickup_locations owpl
  WHERE owpl.pickup_lat IS NOT NULL 
    AND owpl.pickup_lng IS NOT NULL
  ORDER BY owpl.owner_id, owpl.pickup_lat, owpl.pickup_lng;
END;
$$;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION get_available_owners_for_map(TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION get_available_owners_for_map(TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO anon;

-- Comment on function
COMMENT ON FUNCTION get_available_owners_for_map IS 'Returns owners with available listings matching the tier and time window for TIME-ONLY instant booking. CRITICAL: Only returns owners who have online_status = true in user_profiles. Filters by instant_book_enabled (if column exists), is_online=true, and only checks bookings on TODAY (same date as desired start time). Returns one row per active pickup location (is_active = true), so only active pickup locations appear as markers on the map. If an owner has multiple pickup locations, only active ones appear. If all pickup locations are toggled off (is_active = false), the owner will NOT appear on the map. Returns empty if required inputs are missing or invalid.';

