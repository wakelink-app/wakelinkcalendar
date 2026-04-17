-- Unified RPC function to find eligible owners for booking requests
-- Filters by: tier + exact time availability + quantity requirement
-- This ensures notifications are ONLY sent to owners who can actually fulfill the request

CREATE OR REPLACE FUNCTION get_eligible_owners_for_request(
  p_desired_start_at TIMESTAMPTZ, -- Start time of booking window (required)
  p_desired_end_at TIMESTAMPTZ, -- End time of booking window (required)
  p_tier_requested TEXT DEFAULT NULL, -- 'standard', 'lux', or 'grande' (NULL = any tier)
  p_quantity_requested INTEGER DEFAULT 1 -- Number of listings needed (1 or 2)
)
RETURNS TABLE (
  owner_id TEXT,
  listing_ids TEXT[] -- Array of available listing IDs for this owner
) AS $$
BEGIN
  RETURN QUERY
  WITH available_listings AS (
    -- Step 1: Get all listings matching the tier (if specified) and active/online
    SELECT 
      ol.id,
      ol.owner_id,
      ol.tier
    FROM owner_listings ol
    WHERE (p_tier_requested IS NULL OR LOWER(TRIM(ol.tier)) = LOWER(TRIM(p_tier_requested)))
      AND ol.is_online = true
      AND (ol.is_active IS NULL OR ol.is_active = true)
      -- Step 2: Exclude listings with blocking bookings that overlap the desired time window
      -- Overlap rule: booking.start_at < desiredEndAt AND booking.end_at > desiredStartAt
      AND NOT EXISTS (
        SELECT 1
        FROM booking_requests br
        WHERE br.listing_id = ol.id
          -- Blocking statuses: bookings that are confirmed, pending, or in progress
          AND br.status IN (
            'OWNER_LOCKED',      -- Owner claimed but not yet sent offer
            'OWNER_SENT_OFFER',  -- Owner sent offer, waiting for renter
            'RENTER_ACCEPTED',   -- Renter accepted, booking confirmed
            'DETAILS_SENT',      -- Details sent, booking active
            'DOC_SIGNED',        -- Document signed, booking active
            'COMPLETED'          -- Completed (still blocks during its time window)
          )
          -- Check for time overlap: booking.start_at < desiredEndAt AND booking.end_at > desiredStartAt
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
          -- Overlap rule: booking.start_at < desiredEndAt AND booking.end_at > desiredStartAt
          AND br.start_time::TIMESTAMPTZ < p_desired_end_at
          AND br.end_time::TIMESTAMPTZ > p_desired_start_at
      )
  ),
  eligible_owners AS (
    -- Step 3: Group by owner_id and count available listings
    -- Keep only owners where count >= quantity_requested
    SELECT 
      al.owner_id,
      ARRAY_AGG(al.id ORDER BY al.id) FILTER (WHERE al.id IS NOT NULL) as listing_ids
    FROM available_listings al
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
COMMENT ON FUNCTION get_eligible_owners_for_request IS 'Finds eligible owners for a booking request based on tier, time availability, and quantity. Returns only owners who have at least quantity_requested listings available in the requested tier (or any tier if p_tier_requested is NULL) at the exact time window. Used for precise notification targeting. Overlap rule: booking.start_at < desiredEndAt AND booking.end_at > desiredStartAt.';

-- Grant execute permission
GRANT EXECUTE ON FUNCTION get_eligible_owners_for_request TO authenticated;
GRANT EXECUTE ON FUNCTION get_eligible_owners_for_request TO anon;

