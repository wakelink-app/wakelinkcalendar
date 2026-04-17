-- Per-listing Google Calendar busy windows (synced from app). Map + reserve_slot honor same 30m buffer as bookings.

ALTER TABLE owner_listings
  ADD COLUMN IF NOT EXISTS google_calendar_busy_ranges jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE owner_listings
  ADD COLUMN IF NOT EXISTS google_calendar_synced_at timestamptz;

COMMENT ON COLUMN owner_listings.google_calendar_busy_ranges IS
  'JSON array of { "start": "ISO8601 timestamptz", "end": "ISO8601 timestamptz" } busy intervals from Google Calendar sync. Empty if never synced or cleared.';

COMMENT ON COLUMN owner_listings.google_calendar_synced_at IS
  'When google_calendar_busy_ranges was last written by the owner app.';

CREATE OR REPLACE FUNCTION listing_google_busy_overlaps_window(
  p_busy_ranges jsonb,
  p_desired_start timestamptz,
  p_desired_end timestamptz
) RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  elem jsonb;
  bs timestamptz;
  be_busy timestamptz;
BEGIN
  IF p_busy_ranges IS NULL OR jsonb_typeof(p_busy_ranges) <> 'array' OR jsonb_array_length(p_busy_ranges) = 0 THEN
    RETURN false;
  END IF;
  IF p_desired_start IS NULL OR p_desired_end IS NULL OR p_desired_end <= p_desired_start THEN
    RETURN false;
  END IF;

  FOR elem IN SELECT * FROM jsonb_array_elements(p_busy_ranges)
  LOOP
    IF elem IS NULL OR jsonb_typeof(elem) <> 'object' THEN
      CONTINUE;
    END IF;
    BEGIN
      bs := (elem->>'start')::timestamptz;
      be_busy := (elem->>'end')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      CONTINUE;
    END;
    IF bs IS NULL OR be_busy IS NULL OR be_busy <= bs THEN
      CONTINUE;
    END IF;
    IF (bs - interval '30 minutes') < p_desired_end AND (be_busy + interval '30 minutes') > p_desired_start THEN
      RETURN true;
    END IF;
  END LOOP;
  RETURN false;
END;
$$;

COMMENT ON FUNCTION listing_google_busy_overlaps_window(jsonb, timestamptz, timestamptz) IS
  'True if desired rental window overlaps any Google busy interval (30min turnaround same as bookings).';

GRANT EXECUTE ON FUNCTION listing_google_busy_overlaps_window(jsonb, timestamptz, timestamptz) TO authenticated, anon;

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
        up.schedule_timezone,
        COALESCE(up.schedule_blocked_dates, '[]'::jsonb),
        COALESCE(up.schedule_day_blackouts, '{}'::jsonb)
      )
      AND NOT listing_google_busy_overlaps_window(
        COALESCE(ol.google_calendar_busy_ranges, '[]'::jsonb),
        p_desired_start_at,
        p_desired_end_at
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
  'Map discovery: bookings + legacy requests + owner schedule + per-listing Google Calendar busy (30m buffer).';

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
  v_busy jsonb;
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

  SELECT owner_id, COALESCE(google_calendar_busy_ranges, '[]'::jsonb)
  INTO v_owner_id, v_busy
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

  IF listing_google_busy_overlaps_window(v_busy, p_start_time, p_end_time) THEN
    RAISE EXCEPTION 'slot_not_available' USING MESSAGE = 'That time conflicts with your synced Google Calendar.';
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
  'Reserves a slot; blocks vs bookings/holds and per-listing Google Calendar busy (30m buffer).';
