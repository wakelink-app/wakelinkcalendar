-- Fixes 42883: booking_requests.start_time / end_time may be TEXT; cast before comparing to timestamptz.

CREATE OR REPLACE FUNCTION get_available_owners_for_map(
  p_desired_start_at timestamptz,
  p_desired_end_at timestamptz,
  p_desired_type text
)
RETURNS TABLE (
  owner_id text,
  pickup_lat double precision,
  pickup_lng double precision,
  available_listings jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
      ol.photos
    FROM owner_listings ol
    INNER JOIN user_profiles up ON up.id::text = ol.owner_id::text
    WHERE
      (p_desired_type IS NULL OR lower(trim(ol.tier)) = lower(trim(p_desired_type)))
      AND ol.is_online = true
      AND COALESCE(up.online_status, false) = true
      AND up.role = 'owner'
      AND CASE
        WHEN EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = 'public'
            AND table_name = 'owner_listings'
            AND column_name = 'instant_book_enabled'
        ) THEN ol.instant_book_enabled = true
        ELSE true
      END
      AND owner_rental_allowed_by_schedule(
        p_desired_start_at,
        p_desired_end_at,
        COALESCE(up.schedule_enabled, false),
        COALESCE(NULLIF(BTRIM(up.schedule_on_time), ''), '09:00'),
        COALESCE(NULLIF(BTRIM(up.schedule_off_time), ''), '17:00'),
        up.schedule_timezone
      )
      AND NOT EXISTS (
        SELECT 1
        FROM bookings b
        WHERE b.listing_id = ol.id
          AND b.status IN ('hold', 'confirmed')
          AND b.start_time < p_desired_end_at
          AND b.end_time > p_desired_start_at
          AND (
            b.status = 'confirmed'
            OR (b.status = 'hold' AND b.expires_at IS NOT NULL AND b.expires_at > now())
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
          AND (br.start_time::timestamptz) < p_desired_end_at
          AND (br.end_time::timestamptz) > p_desired_start_at
      )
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
            'CONFIRMED'
          )
          AND br.start_time IS NOT NULL
          AND br.end_time IS NOT NULL
          AND (br.start_time::timestamptz) < p_desired_end_at
          AND (br.end_time::timestamptz) > p_desired_start_at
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
      ) AS available_listings
    FROM available_listings al
    GROUP BY al.owner_id
    HAVING count(*) > 0
  ),
  owners_with_pickup_locations AS (
    SELECT
      owl.owner_id,
      opl.lat AS pickup_lat,
      opl.lng AS pickup_lng,
      owl.available_listings
    FROM owners_with_listings owl
    INNER JOIN owner_pickup_locations opl ON opl.owner_id = owl.owner_id
    WHERE opl.is_active = true
  )
  SELECT
    owpl.owner_id::text,
    owpl.pickup_lat,
    owpl.pickup_lng,
    owpl.available_listings
  FROM owners_with_pickup_locations owpl
  WHERE owpl.pickup_lat IS NOT NULL
    AND owpl.pickup_lng IS NOT NULL
  ORDER BY owpl.owner_id, owpl.pickup_lat, owpl.pickup_lng;
END;
$$;

GRANT EXECUTE ON FUNCTION get_available_owners_for_map(timestamptz, timestamptz, text) TO authenticated, anon;

COMMENT ON FUNCTION get_available_owners_for_map IS
  'Map/instant discovery: tier + listing online + owner online_status + schedule window contains rental + no overlapping bookings/holds/legacy requests. booking_requests times cast to timestamptz for overlap.';
