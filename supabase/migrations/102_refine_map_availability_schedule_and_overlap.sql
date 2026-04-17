-- Refined discovery: true timestamptz overlap (no same-calendar-date hack),
-- owner schedule window vs requested rental window, manual online_status still required.

CREATE OR REPLACE FUNCTION owner_rental_allowed_by_schedule(
  p_start timestamptz,
  p_end timestamptz,
  p_enabled boolean,
  p_on text,
  p_off text,
  p_tz text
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

  -- Same calendar day in owner TZ (typical daytime hours, e.g. 07:00–18:00)
  IF on_t <= off_t THEN
    IF (ls::date) <> (le::date) THEN
      RETURN false;
    END IF;
    d := ls::date;
    ws := (d + on_t) AT TIME ZONE tz;
    we := (d + off_t) AT TIME ZONE tz;
    RETURN p_start >= ws AND p_end <= we;
  END IF;

  -- Overnight window (e.g. 22:00–06:00): anchor to the window that contains p_start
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

COMMENT ON FUNCTION owner_rental_allowed_by_schedule IS
  'When schedule is disabled, returns true. Daytime schedules (on<=off): rental must be same local calendar day and fully inside [on,off). Overnight (on>off): rental must fit inside the anchored overnight segment containing p_start.';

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
      up.schedule_timezone
    );
$$;

GRANT EXECUTE ON FUNCTION owner_rental_allowed_by_schedule(timestamptz, timestamptz, boolean, text, text, text) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION filter_owners_for_discovery(uuid[], timestamptz, timestamptz) TO authenticated, anon;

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
  'Map/instant discovery: tier + listing online + owner online_status + schedule window contains rental + no overlapping bookings/holds/legacy requests.';
