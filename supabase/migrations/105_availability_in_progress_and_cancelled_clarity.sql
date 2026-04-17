-- Availability: only active bookings block a slot. cancelled / completed never block.
-- Add in_progress so an active ride still blocks overlapping holds (same buffer rules as 104).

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
          AND b.status IN ('hold', 'confirmed', 'in_progress')
          AND (b.start_time - interval '30 minutes') < p_desired_end_at
          AND (b.end_time + interval '30 minutes') > p_desired_start_at
          AND (
            b.status IN ('confirmed', 'in_progress')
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
          AND ((br.start_time::timestamptz) - interval '30 minutes') < p_desired_end_at
          AND ((br.end_time::timestamptz) + interval '30 minutes') > p_desired_start_at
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
          AND ((br.start_time::timestamptz) - interval '30 minutes') < p_desired_end_at
          AND ((br.end_time::timestamptz) + interval '30 minutes') > p_desired_start_at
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

COMMENT ON FUNCTION get_available_owners_for_map(timestamptz, timestamptz, text) IS
  'Map discovery: blocks on confirmed, in_progress, or non-expired hold. cancelled/completed do not block. 30min turnaround buffer.';

CREATE OR REPLACE FUNCTION reserve_slot(
  p_listing_id TEXT,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_hold_id UUID;
  v_expires_at TIMESTAMPTZ;
  v_renter_id TEXT;
  v_owner_id TEXT;
  v_conflict_exists BOOLEAN;
BEGIN
  IF p_listing_id IS NULL OR p_start_time IS NULL OR p_end_time IS NULL THEN
    RAISE EXCEPTION 'missing_required_parameters' USING MESSAGE = 'Missing required parameters: listing_id, start_time, end_time';
  END IF;

  IF p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'invalid_time_window' USING MESSAGE = 'End time must be after start time';
  END IF;

  v_renter_id := auth.uid()::TEXT;
  IF v_renter_id IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING MESSAGE = 'User must be authenticated';
  END IF;

  SELECT owner_id INTO v_owner_id
  FROM owner_listings
  WHERE id = p_listing_id;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'listing_not_found' USING MESSAGE = 'Listing not found';
  END IF;

  v_expires_at := NOW() + INTERVAL '10 minutes';

  SELECT EXISTS (
    SELECT 1
    FROM bookings b
    WHERE b.listing_id = p_listing_id
      AND b.status IN ('hold', 'confirmed', 'in_progress')
      AND (b.start_time - interval '30 minutes') < p_end_time
      AND (b.end_time + interval '30 minutes') > p_start_time
      AND (
        b.status IN ('confirmed', 'in_progress')
        OR
        (b.status = 'hold' AND b.expires_at IS NOT NULL AND b.expires_at > NOW())
      )
  ) INTO v_conflict_exists;

  IF v_conflict_exists THEN
    RAISE EXCEPTION 'slot_not_available' USING MESSAGE = 'That time just got booked. Pick another time.';
  END IF;

  v_hold_id := gen_random_uuid();

  INSERT INTO bookings (
    id,
    listing_id,
    renter_id,
    owner_id,
    start_time,
    end_time,
    status,
    expires_at,
    created_at,
    updated_at
  ) VALUES (
    v_hold_id,
    p_listing_id,
    v_renter_id,
    v_owner_id,
    p_start_time,
    p_end_time,
    'hold',
    v_expires_at,
    NOW(),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'hold_id', v_hold_id,
    'expires_at', v_expires_at
  );

EXCEPTION
  WHEN OTHERS THEN
    IF SQLSTATE = 'P0001' THEN
      RAISE;
    END IF;
    RAISE WARNING 'Error in reserve_slot: %', SQLERRM;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Failed to reserve slot: ' || SQLERRM
    );
END;
$$;

GRANT EXECUTE ON FUNCTION reserve_slot(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION reserve_slot(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO anon;

COMMENT ON FUNCTION reserve_slot(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) IS
  'Reserves a slot; blocks vs confirmed, in_progress, or active hold. cancelled/completed do not block. 30min buffer.';
