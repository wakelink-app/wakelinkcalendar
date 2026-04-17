-- Per-calendar-day partial blackouts (HH:mm pairs in owner TZ), in addition to full-day schedule_blocked_dates.

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS schedule_day_blackouts jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN user_profiles.schedule_day_blackouts IS
  'JSON object: { "YYYY-MM-DD": [["HH:mm","HH:mm"], ...] } in schedule_timezone. When schedule_enabled, rentals must not overlap these local-time intervals (after full-day block check).';

-- Replace 7-arg schedule function with 8-arg (adds per-day partial blackouts).
CREATE OR REPLACE FUNCTION owner_rental_allowed_by_schedule(
  p_start timestamptz,
  p_end timestamptz,
  p_enabled boolean,
  p_on text,
  p_off text,
  p_tz text,
  p_blocked_dates jsonb,
  p_day_blackouts jsonb
) RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  tz text;
  ls timestamp;
  le timestamp;
  d date;
  on_t time;
  off_t time;
  ws timestamptz;
  we timestamptz;
  elem text;
  bd date;
  day_start timestamptz;
  day_end timestamptz;
  ds date;
  de date;
  i int;
  d_bl date;
  day_arr jsonb;
  pr jsonb;
  t0 text;
  t1 text;
  bs timestamptz;
  be timestamptz;
BEGIN
  IF NOT COALESCE(p_enabled, false) THEN
    RETURN true;
  END IF;

  IF p_start IS NULL OR p_end IS NULL OR p_end <= p_start THEN
    RETURN false;
  END IF;

  tz := COALESCE(NULLIF(BTRIM(p_tz), ''), 'UTC');

  BEGIN
    ls := p_start AT TIME ZONE tz;
    le := p_end AT TIME ZONE tz;
  EXCEPTION WHEN OTHERS THEN
    tz := 'UTC';
    ls := p_start AT TIME ZONE tz;
    le := p_end AT TIME ZONE tz;
  END;

  IF p_blocked_dates IS NOT NULL
     AND jsonb_typeof(p_blocked_dates) = 'array'
     AND jsonb_array_length(p_blocked_dates) > 0 THEN
    FOR elem IN SELECT * FROM jsonb_array_elements_text(p_blocked_dates)
    LOOP
      BEGIN
        IF elem IS NULL OR btrim(elem) = '' THEN
          CONTINUE;
        END IF;
        bd := elem::date;
        day_start := (bd::text || ' 00:00:00')::timestamp AT TIME ZONE tz;
        day_end := day_start + interval '1 day';
        IF p_start < day_end AND p_end > day_start THEN
          RETURN false;
        END IF;
      EXCEPTION WHEN OTHERS THEN
        CONTINUE;
      END;
    END LOOP;
  END IF;

  IF p_day_blackouts IS NOT NULL AND jsonb_typeof(p_day_blackouts) = 'object' THEN
    ds := (p_start AT TIME ZONE tz)::date;
    de := ((p_end - interval '1 microsecond') AT TIME ZONE tz)::date;
    IF de < ds THEN
      de := ds;
    END IF;
    FOR i IN 0..GREATEST(0, de - ds) LOOP
      d_bl := ds + i;
      day_arr := p_day_blackouts -> (d_bl::text);
      IF day_arr IS NULL OR jsonb_typeof(day_arr) <> 'array' OR jsonb_array_length(day_arr) = 0 THEN
        CONTINUE;
      END IF;
      FOR pr IN SELECT * FROM jsonb_array_elements(day_arr)
      LOOP
        IF jsonb_typeof(pr) <> 'array' OR jsonb_array_length(pr) < 2 THEN
          CONTINUE;
        END IF;
        t0 := pr->>0;
        t1 := pr->>1;
        IF t0 IS NULL OR t1 IS NULL OR btrim(t0) = '' OR btrim(t1) = '' THEN
          CONTINUE;
        END IF;
        BEGIN
          bs := ((d_bl::text || ' ' || btrim(t0))::timestamp AT TIME ZONE tz);
          be := ((d_bl::text || ' ' || btrim(t1))::timestamp AT TIME ZONE tz);
        EXCEPTION WHEN OTHERS THEN
          CONTINUE;
        END;
        IF bs < be AND p_start < be AND p_end > bs THEN
          RETURN false;
        END IF;
      END LOOP;
    END LOOP;
  END IF;

  BEGIN
    on_t := COALESCE(NULLIF(BTRIM(p_on), ''), '09:00')::time;
  EXCEPTION WHEN OTHERS THEN
    on_t := '09:00'::time;
  END;

  BEGIN
    off_t := COALESCE(NULLIF(BTRIM(p_off), ''), '17:00')::time;
  EXCEPTION WHEN OTHERS THEN
    off_t := '17:00'::time;
  END;

  IF on_t <= off_t THEN
    IF (ls::date) <> (le::date) THEN
      RETURN false;
    END IF;
    d := ls::date;
    ws := (d + on_t) AT TIME ZONE tz;
    we := (d + off_t) AT TIME ZONE tz;
    RETURN p_start >= ws AND p_end <= we;
  END IF;

  IF (ls::time) < off_t THEN
    d := (ls::date - interval '1 day')::date;
  ELSE
    d := ls::date;
  END IF;
  ws := (d + on_t) AT TIME ZONE tz;
  we := (((d + interval '1 day')::date) + off_t) AT TIME ZONE tz;
  RETURN p_start >= ws AND p_end <= we;
END;
$$;

COMMENT ON FUNCTION owner_rental_allowed_by_schedule(timestamptz, timestamptz, boolean, text, text, text, jsonb, jsonb) IS
  'When schedule is disabled, returns true. Full-day blocks, then per-day HH:mm blackouts in owner TZ, then daily on/off window.';

CREATE OR REPLACE FUNCTION filter_owners_for_discovery(
  p_owner_ids uuid[],
  p_desired_start timestamptz,
  p_desired_end timestamptz
)
RETURNS TABLE (owner_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT up.id
  FROM user_profiles up
  WHERE cardinality(p_owner_ids) > 0
    AND up.id = ANY(p_owner_ids)
    AND up.role = 'owner'
    AND COALESCE(up.online_status, false) = true
    AND owner_rental_allowed_by_schedule(
      p_desired_start,
      p_desired_end,
      COALESCE(up.schedule_enabled, false),
      COALESCE(NULLIF(BTRIM(up.schedule_on_time), ''), '09:00'),
      COALESCE(NULLIF(BTRIM(up.schedule_off_time), ''), '17:00'),
      up.schedule_timezone,
      COALESCE(up.schedule_blocked_dates, '[]'::jsonb),
      COALESCE(up.schedule_day_blackouts, '{}'::jsonb)
    );
$$;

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
  'Map discovery: blocks on confirmed, in_progress, or non-expired hold. 30min turnaround buffer. Honors schedule_blocked_dates and schedule_day_blackouts when schedule is enabled.';

DROP FUNCTION IF EXISTS owner_rental_allowed_by_schedule(timestamptz, timestamptz, boolean, text, text, text, jsonb);

GRANT EXECUTE ON FUNCTION owner_rental_allowed_by_schedule(timestamptz, timestamptz, boolean, text, text, text, jsonb, jsonb) TO authenticated, anon;
