-- Update get_two_ski_owners to return owners with at least 2 available listings at the chosen time
-- This ensures "take two" option only sends to owners who have at least 2 listings available at that time

CREATE OR REPLACE FUNCTION get_two_ski_owners(
  p_start_at TIMESTAMPTZ,
  p_end_at TIMESTAMPTZ,
  p_tier TEXT DEFAULT NULL -- Optional tier filter: 'standard', 'lux', or 'grande'
)
RETURNS TABLE (
  owner_id UUID,
  owner_name TEXT,
  owner_email TEXT,
  owner_photo_url TEXT,
  listing_ids TEXT[],
  listing_names TEXT[],
  listing_descriptions TEXT[],
  listing_photos JSONB[],
  listing_prices TEXT[],
  total_price DECIMAL
) AS $$
BEGIN
  RETURN QUERY
  WITH available_listings AS (
    -- Get all active listings that are online
    SELECT 
      ol.id,
      ol.owner_id,
      ol.name,
      ol.description,
      ol.photos,
      ol.price_per_hour,
      ol.tier
    FROM owner_listings ol
    WHERE ol.is_online = true
      -- Filter by tier if provided
      AND (p_tier IS NULL OR ol.tier = p_tier)
      -- Exclude listings that have conflicting bookings via booking_requests.listing_id
      AND NOT EXISTS (
        SELECT 1
        FROM booking_requests br
        WHERE br.listing_id = ol.id
          AND br.status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
          -- Check for time overlap
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND (br.start_time::TIMESTAMPTZ < p_end_at AND br.end_time::TIMESTAMPTZ > p_start_at)
      )
      -- Also exclude listings that are in booking_items with conflicting bookings
      AND NOT EXISTS (
        SELECT 1
        FROM booking_items bi
        JOIN booking_requests br ON br.id = bi.booking_request_id
        WHERE bi.listing_id = ol.id
          AND br.status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND (br.start_time::TIMESTAMPTZ < p_end_at AND br.end_time::TIMESTAMPTZ > p_start_at)
      )
  ),
  owners_with_multiple_listings AS (
    -- Group by owner and only keep owners with at least 2 available listings
    SELECT 
      al.owner_id,
      COUNT(*) as listing_count,
      ARRAY_AGG(al.id ORDER BY al.id) FILTER (WHERE al.id IS NOT NULL) as listing_ids,
      ARRAY_AGG(al.name ORDER BY al.id) FILTER (WHERE al.name IS NOT NULL) as listing_names,
      ARRAY_AGG(al.description ORDER BY al.id) FILTER (WHERE al.description IS NOT NULL) as listing_descriptions,
      ARRAY_AGG(al.photos ORDER BY al.id) FILTER (WHERE al.photos IS NOT NULL) as listing_photos_array,
      ARRAY_AGG(al.price_per_hour ORDER BY al.id) FILTER (WHERE al.price_per_hour IS NOT NULL) as listing_prices
    FROM available_listings al
    GROUP BY al.owner_id
    HAVING COUNT(*) >= 2
  )
  SELECT 
    owml.owner_id,
    up.full_name as owner_name,
    up.email as owner_email,
    up.photo_url as owner_photo_url,
    -- Take first 2 listings
    owml.listing_ids[1:2] as listing_ids,
    owml.listing_names[1:2] as listing_names,
    owml.listing_descriptions[1:2] as listing_descriptions,
    owml.listing_photos_array[1:2] as listing_photos,
    owml.listing_prices[1:2] as listing_prices,
    -- Calculate total price (sum of first 2 listings, converting TEXT to DECIMAL)
    COALESCE((owml.listing_prices[1]::DECIMAL), 0) + COALESCE((owml.listing_prices[2]::DECIMAL), 0) as total_price
  FROM owners_with_multiple_listings owml
  LEFT JOIN user_profiles up ON up.id = owml.owner_id
  ORDER BY owml.owner_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Comment on function
COMMENT ON FUNCTION get_two_ski_owners IS 'Finds owners with at least 2 available listings at the chosen time. Returns owner_id and array of available listing_ids. Used for "Need 2 skis" feature.';

-- Grant execute permission
GRANT EXECUTE ON FUNCTION get_two_ski_owners TO authenticated;
GRANT EXECUTE ON FUNCTION get_two_ski_owners TO anon;

