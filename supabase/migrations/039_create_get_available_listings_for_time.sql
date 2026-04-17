-- RPC function to find available listings by tier and time
-- Used for booking-time availability filtering + tier matching
-- TIME ONLY filtering (checks if listing is available at desiredTime, regardless of date)

CREATE OR REPLACE FUNCTION get_available_listings_for_time(
  p_desired_time TIMESTAMPTZ, -- The desired time slot (e.g., 1:00 PM on a specific date)
  p_tier TEXT -- The tier to match: 'standard', 'lux', or 'grande'
)
RETURNS TABLE (
  owner_id TEXT,
  listing_ids TEXT[] -- Array of available listing IDs for this owner
) AS $$
BEGIN
  RETURN QUERY
  WITH candidate_listings AS (
    -- Step 1: Get all listings matching the tier and active
    -- Use case-insensitive comparison to handle any case mismatches
    SELECT 
      ol.id,
      ol.owner_id,
      ol.tier
    FROM owner_listings ol
    WHERE LOWER(TRIM(ol.tier)) = LOWER(TRIM(p_tier))
      AND ol.is_online = true
      -- Note: We could add other filters here like is_active if needed
  ),
  available_listings AS (
    -- Step 2: Exclude listings with blocking bookings at desiredTime
    SELECT 
      cl.id,
      cl.owner_id
    FROM candidate_listings cl
    WHERE NOT EXISTS (
      -- Check for blocking bookings in booking_requests
      SELECT 1
      FROM booking_requests br
      WHERE br.listing_id = cl.id
        AND br.status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
        -- Core rule: listing is blocked if desiredTime falls within booking time range
        -- start_time <= desiredTime AND desiredTime < end_time (end is exclusive)
        AND br.start_time IS NOT NULL
        AND br.end_time IS NOT NULL
        AND br.start_time::TIMESTAMPTZ <= p_desired_time
        AND p_desired_time < br.end_time::TIMESTAMPTZ
    )
    AND NOT EXISTS (
      -- Also check booking_items (for multi-listing bookings)
      SELECT 1
      FROM booking_items bi
      JOIN booking_requests br ON br.id = bi.booking_request_id
      WHERE bi.listing_id = cl.id
        AND br.status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
        AND br.start_time IS NOT NULL
        AND br.end_time IS NOT NULL
        AND br.start_time::TIMESTAMPTZ <= p_desired_time
        AND p_desired_time < br.end_time::TIMESTAMPTZ
    )
  ),
  owners_with_available_listings AS (
    -- Step 3: Group by owner_id and collect listing_ids
    SELECT 
      al.owner_id,
      ARRAY_AGG(al.id ORDER BY al.id) FILTER (WHERE al.id IS NOT NULL) as listing_ids
    FROM available_listings al
    GROUP BY al.owner_id
    HAVING COUNT(*) >= 1 -- Owner must have at least 1 available listing
  )
  SELECT 
    owal.owner_id::TEXT,
    owal.listing_ids
  FROM owners_with_available_listings owal
  ORDER BY owal.owner_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Comment on function
COMMENT ON FUNCTION get_available_listings_for_time IS 'Finds owners with available listings of a specific tier at a desired time. Returns owner_id and array of available listing_ids. Used for booking-time availability filtering + tier matching.';

-- Grant execute permission
GRANT EXECUTE ON FUNCTION get_available_listings_for_time TO authenticated;
GRANT EXECUTE ON FUNCTION get_available_listings_for_time TO anon;

