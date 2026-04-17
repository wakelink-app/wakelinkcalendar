-- Debug version of get_available_owners_for_map
-- Temporarily removes online_status requirement to help diagnose visibility issues
-- Run this to test if online_status is the problem

CREATE OR REPLACE FUNCTION get_available_owners_for_map_debug(
  p_desired_start_at TIMESTAMPTZ,
  p_desired_end_at TIMESTAMPTZ,
  p_desired_type TEXT
)
RETURNS TABLE (
  owner_id TEXT,
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  available_listings JSONB,
  debug_info JSONB -- Added for debugging
) 
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF p_desired_start_at IS NULL OR p_desired_end_at IS NULL THEN
    RETURN;
  END IF;

  IF p_desired_end_at <= p_desired_start_at THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH available_listings AS (
    SELECT 
      ol.id,
      ol.owner_id,
      ol.name,
      ol.tier,
      ol.price_per_hour,
      ol.photos,
      ol.is_online,
      up.online_status,
      up.role,
      CASE 
        WHEN EXISTS (
          SELECT 1 FROM information_schema.columns 
          WHERE table_schema = 'public'
          AND table_name = 'owner_listings' 
          AND column_name = 'instant_book_enabled'
        ) THEN ol.instant_book_enabled
        ELSE true
      END as instant_book_enabled
    FROM owner_listings ol
    LEFT JOIN user_profiles up ON up.id::TEXT = ol.owner_id::TEXT
    WHERE 
      (p_desired_type IS NULL OR LOWER(TRIM(ol.tier)) = LOWER(TRIM(p_desired_type)))
      AND ol.is_online = true
      -- TEMPORARILY REMOVED: online_status check for debugging
      -- AND up.online_status = true
      -- AND up.role = 'owner'
      AND CASE 
        WHEN EXISTS (
          SELECT 1 FROM information_schema.columns 
          WHERE table_schema = 'public'
          AND table_name = 'owner_listings' 
          AND column_name = 'instant_book_enabled'
        ) THEN ol.instant_book_enabled = true
        ELSE true
      END
      AND NOT EXISTS (
        SELECT 1
        FROM bookings b
        WHERE b.listing_id = ol.id
          AND b.status IN ('hold', 'confirmed')
          AND b.start_time < p_desired_end_at
          AND b.end_time > p_desired_start_at
          AND (
            b.status = 'confirmed'
            OR
            (b.status = 'hold' AND b.expires_at IS NOT NULL AND b.expires_at > NOW())
          )
      )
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
            'CONFIRMED'
          )
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND br.start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
          AND br.end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
          AND DATE((br.start_time::TEXT)::TIMESTAMPTZ) = DATE(p_desired_start_at::TIMESTAMPTZ)
          AND (br.start_time::TEXT)::TIMESTAMPTZ < p_desired_end_at
          AND (br.end_time::TEXT)::TIMESTAMPTZ > p_desired_start_at
      )
  ),
  owners_with_listings AS (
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
      ) as available_listings,
      jsonb_agg(
        jsonb_build_object(
          'listing_id', al.id,
          'is_online', al.is_online,
          'online_status', al.online_status,
          'role', al.role,
          'instant_book_enabled', al.instant_book_enabled
        )
      ) as debug_info
    FROM available_listings al
    GROUP BY al.owner_id
    HAVING COUNT(*) > 0
  ),
  owners_with_pickup_locations AS (
    SELECT 
      owl.owner_id,
      opl.lat as pickup_lat,
      opl.lng as pickup_lng,
      owl.available_listings,
      owl.debug_info,
      opl.is_active as pickup_active
    FROM owners_with_listings owl
    INNER JOIN owner_pickup_locations opl ON opl.owner_id = owl.owner_id
    WHERE opl.is_active = true
  )
  SELECT 
    owpl.owner_id::TEXT,
    owpl.pickup_lat,
    owpl.pickup_lng,
    owpl.available_listings,
    jsonb_build_object(
      'pickup_active', owpl.pickup_active,
      'listing_debug', owpl.debug_info
    ) as debug_info
  FROM owners_with_pickup_locations owpl
  WHERE owpl.pickup_lat IS NOT NULL 
    AND owpl.pickup_lng IS NOT NULL
  ORDER BY owpl.owner_id, owpl.pickup_lat, owpl.pickup_lng;
END;
$$;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION get_available_owners_for_map_debug(TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION get_available_owners_for_map_debug(TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO anon;

-- Diagnostic query to check all owners and their status
CREATE OR REPLACE FUNCTION debug_owner_visibility()
RETURNS TABLE (
  owner_id TEXT,
  owner_name TEXT,
  online_status BOOLEAN,
  role TEXT,
  has_listings BOOLEAN,
  listings_online_count INTEGER,
  listings_offline_count INTEGER,
  has_active_pickup BOOLEAN,
  pickup_count INTEGER,
  active_pickup_count INTEGER,
  can_appear_on_map BOOLEAN,
  blocking_reasons TEXT[]
) 
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  RETURN QUERY
  WITH owner_stats AS (
    SELECT 
      up.id::TEXT as owner_id,
      COALESCE(up.full_name, up.username, up.email) as owner_name,
      COALESCE(up.online_status, false) as online_status,
      COALESCE(up.role, '') as role,
      COUNT(DISTINCT ol.id) > 0 as has_listings,
      COUNT(DISTINCT CASE WHEN ol.is_online = true THEN ol.id END) as listings_online_count,
      COUNT(DISTINCT CASE WHEN ol.is_online = false THEN ol.id END) as listings_offline_count,
      COUNT(DISTINCT opl.id) > 0 as has_active_pickup,
      COUNT(DISTINCT opl.id) as pickup_count,
      COUNT(DISTINCT CASE WHEN opl.is_active = true THEN opl.id END) as active_pickup_count
    FROM user_profiles up
    LEFT JOIN owner_listings ol ON ol.owner_id = up.id::TEXT
    LEFT JOIN owner_pickup_locations opl ON opl.owner_id = up.id::TEXT
    WHERE up.role = 'owner' OR ol.id IS NOT NULL
    GROUP BY up.id, up.full_name, up.username, up.email, up.online_status, up.role
  )
  SELECT 
    os.owner_id,
    os.owner_name,
    os.online_status,
    os.role,
    os.has_listings,
    os.listings_online_count,
    os.listings_offline_count,
    os.has_active_pickup,
    os.pickup_count,
    os.active_pickup_count,
    (os.online_status = true 
     AND os.role = 'owner' 
     AND os.listings_online_count > 0 
     AND os.active_pickup_count > 0) as can_appear_on_map,
    ARRAY_REMOVE(ARRAY[
      CASE WHEN os.online_status != true THEN 'online_status is not true' END,
      CASE WHEN os.role != 'owner' THEN 'role is not owner' END,
      CASE WHEN os.listings_online_count = 0 THEN 'no online listings' END,
      CASE WHEN os.active_pickup_count = 0 THEN 'no active pickup locations' END
    ], NULL) as blocking_reasons
  FROM owner_stats os
  ORDER BY os.owner_id;
END;
$$;

GRANT EXECUTE ON FUNCTION debug_owner_visibility() TO authenticated;
GRANT EXECUTE ON FUNCTION debug_owner_visibility() TO anon;

COMMENT ON FUNCTION get_available_owners_for_map_debug IS 'Debug version of get_available_owners_for_map that temporarily removes online_status requirement. Use this to test if online_status is blocking owners from appearing.';
COMMENT ON FUNCTION debug_owner_visibility IS 'Diagnostic function to check why owners are not appearing on the map. Returns all owners with their status and blocking reasons.';

