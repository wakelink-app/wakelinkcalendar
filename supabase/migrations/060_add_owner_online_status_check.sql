-- Update get_eligible_owners_for_request to check user_profiles.online_status
-- CRITICAL: Only owners who are online (user_profiles.online_status = true) can receive booking requests
-- This ensures that even if listings are marked online, owners won't receive requests when they're offline

CREATE OR REPLACE FUNCTION get_eligible_owners_for_request(
  p_desired_start_at TIMESTAMPTZ,
  p_desired_end_at TIMESTAMPTZ,
  p_tier_requested TEXT DEFAULT NULL,
  p_quantity_requested INTEGER DEFAULT 1,
  p_pickup_lat DOUBLE PRECISION DEFAULT NULL,
  p_pickup_lng DOUBLE PRECISION DEFAULT NULL,
  p_radius_meters INTEGER DEFAULT NULL
)
RETURNS TABLE (
  owner_id TEXT,
  listing_ids TEXT[]
) AS $$
BEGIN
  RETURN QUERY
  WITH available_listings AS (
    -- Step 1: Get all listings matching the tier (if specified) and active/online
    -- CRITICAL: Also join with user_profiles to check owner online_status
    SELECT 
      ol.id,
      ol.owner_id,
      ol.tier
    FROM owner_listings ol
    INNER JOIN user_profiles up ON up.id::TEXT = ol.owner_id::TEXT
    WHERE (p_tier_requested IS NULL OR LOWER(TRIM(ol.tier)) = LOWER(TRIM(p_tier_requested)))
      AND ol.is_online = true
      AND (ol.is_active IS NULL OR ol.is_active = true)
      -- CRITICAL: Only include owners who are online
      AND up.online_status = true
      AND up.role = 'owner'
      -- Step 2: Exclude listings with blocking bookings that overlap the desired time window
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
            'COMPLETED'
          )
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND br.start_time::TIMESTAMPTZ < p_desired_end_at
          AND br.end_time::TIMESTAMPTZ > p_desired_start_at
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
            'COMPLETED'
          )
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND br.start_time::TIMESTAMPTZ < p_desired_end_at
          AND br.end_time::TIMESTAMPTZ > p_desired_start_at
      )
  ),
  owners_with_pickup_locations AS (
    -- Step 3: Filter owners by pickup location radius (if pickup location and radius provided)
    SELECT DISTINCT al.owner_id
    FROM available_listings al
    WHERE 
      -- If no pickup location/radius provided, include all owners (backward compatibility)
      (p_pickup_lat IS NULL OR p_pickup_lng IS NULL OR p_radius_meters IS NULL)
      OR
      -- Owner has at least one ACTIVE pickup location within radius
      -- CRITICAL: Only pickup locations with is_active = true are considered
      -- If owner toggles pickup location off (is_active = false), they will NOT receive notifications
      EXISTS (
        SELECT 1
        FROM owner_pickup_locations opl
        WHERE opl.owner_id = al.owner_id
          AND opl.is_active = true -- Only active pickup locations
          -- Haversine distance calculation (in meters)
          AND (
            6371000 * 2 * ASIN(
              SQRT(
                POWER(SIN(RADIANS(opl.lat - p_pickup_lat) / 2), 2) +
                COS(RADIANS(p_pickup_lat)) * COS(RADIANS(opl.lat)) *
                POWER(SIN(RADIANS(opl.lng - p_pickup_lng) / 2), 2)
              )
            )
          ) <= p_radius_meters
      )
  ),
  eligible_owners AS (
    -- Step 4: Group by owner_id and count available listings
    -- Keep only owners where count >= quantity_requested
    SELECT 
      al.owner_id,
      ARRAY_AGG(al.id ORDER BY al.id) FILTER (WHERE al.id IS NOT NULL) as listing_ids
    FROM available_listings al
    INNER JOIN owners_with_pickup_locations owpl ON al.owner_id = owpl.owner_id
    GROUP BY al.owner_id
    HAVING COUNT(*) >= p_quantity_requested
  )
  SELECT 
    eo.owner_id::TEXT,
    eo.listing_ids
  FROM eligible_owners eo
  ORDER BY eo.owner_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Comment on function
COMMENT ON FUNCTION get_eligible_owners_for_request IS 'Finds eligible owners for a booking request based on tier, time availability, quantity, and pickup location radius. CRITICAL: Only returns owners who have online_status = true in user_profiles. Returns only owners who have at least quantity_requested listings available in the requested tier (or any tier if p_tier_requested is NULL) at the exact time window AND have at least one ACTIVE pickup location (is_active = true) within the specified radius. If owner toggles pickup location off (is_active = false), they will NOT receive notifications even if location is within radius. If pickup location/radius not provided, all owners with available listings are returned (backward compatibility).';

-- Grant execute permission
GRANT EXECUTE ON FUNCTION get_eligible_owners_for_request TO authenticated;
GRANT EXECUTE ON FUNCTION get_eligible_owners_for_request TO anon;

