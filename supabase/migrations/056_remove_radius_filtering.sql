-- Remove all radius filtering logic
-- Function now filters by tier and availability only

-- Drop existing function signatures
DROP FUNCTION IF EXISTS get_eligible_owners_for_request(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER);
DROP FUNCTION IF EXISTS get_eligible_owners_for_request(TIMESTAMPTZ, TIMESTAMPTZ, TEXT, INTEGER, DECIMAL, DECIMAL, DECIMAL);

CREATE OR REPLACE FUNCTION get_eligible_owners_for_request(
  p_desired_start_at TIMESTAMPTZ,
  p_desired_end_at TIMESTAMPTZ,
  p_tier_requested TEXT DEFAULT NULL,
  p_quantity_requested INTEGER DEFAULT 1
)
RETURNS TABLE (
  owner_id TEXT,
  listing_ids TEXT[]
) AS $$
BEGIN
  RETURN QUERY
  WITH available_listings AS (
    -- Filter by tier and availability
    SELECT 
      ol.id,
      ol.owner_id
    FROM owner_listings ol
    INNER JOIN user_profiles up ON up.id::TEXT = ol.owner_id::TEXT
    WHERE up.role = 'owner'
      AND (p_tier_requested IS NULL OR LOWER(TRIM(ol.tier)) = LOWER(TRIM(p_tier_requested)))
      AND ol.is_online = true
      AND (ol.is_active IS NULL OR ol.is_active = true)
      -- Exclude listings with overlapping bookings
      AND NOT EXISTS (
        SELECT 1
        FROM booking_requests br
        WHERE br.listing_id = ol.id
          AND br.status IN ('OWNER_LOCKED', 'OWNER_SENT_OFFER', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND br.start_time::TIMESTAMPTZ < p_desired_end_at
          AND br.end_time::TIMESTAMPTZ > p_desired_start_at
      )
      AND NOT EXISTS (
        SELECT 1
        FROM booking_items bi
        JOIN booking_requests br ON br.id = bi.booking_request_id
        WHERE bi.listing_id = ol.id
          AND br.status IN ('OWNER_LOCKED', 'OWNER_SENT_OFFER', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND br.start_time::TIMESTAMPTZ < p_desired_end_at
          AND br.end_time::TIMESTAMPTZ > p_desired_start_at
      )
  ),
  eligible_owners AS (
    -- Group by owner and check quantity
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

COMMENT ON FUNCTION get_eligible_owners_for_request IS 'Finds eligible owners: filters by tier and availability only.';

GRANT EXECUTE ON FUNCTION get_eligible_owners_for_request TO authenticated;
GRANT EXECUTE ON FUNCTION get_eligible_owners_for_request TO anon;

