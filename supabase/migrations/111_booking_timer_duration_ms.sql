-- Exact ride duration (ms) at timer start — renter countdown uses same value as owner timerRide.hours.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS booking_timer_duration_ms BIGINT;

COMMENT ON COLUMN public.bookings.booking_timer_duration_ms IS
  'Wall-clock ride length in ms when the host started the timer (matches owner hub).';

ALTER TABLE public.booking_requests
  ADD COLUMN IF NOT EXISTS booking_timer_duration_ms BIGINT;

COMMENT ON COLUMN public.booking_requests.booking_timer_duration_ms IS
  'Wall-clock ride length in ms when the host started the timer (matches owner hub).';

-- Backfill duration from scheduled window so renter timer matches slot length before next host start.
UPDATE public.bookings
SET booking_timer_duration_ms = GREATEST(
    60000,
    (
      EXTRACT(
        EPOCH FROM (
          (end_time::timestamptz) - (start_time::timestamptz)
        )
      ) * 1000
    )::bigint
  )
WHERE booking_timer_duration_ms IS NULL
  AND start_time IS NOT NULL
  AND end_time IS NOT NULL
  -- Skip values that are not ISO-like (legacy rows may store "9:00 PM" etc.).
  AND start_time::text ~ '^\d{4}-\d{2}-\d{2}'
  AND end_time::text ~ '^\d{4}-\d{2}-\d{2}';

-- booking_requests stores start_time/end_time as TEXT; only backfill parseable ISO timestamps.
UPDATE public.booking_requests
SET booking_timer_duration_ms = GREATEST(
    60000,
    (
      EXTRACT(
        EPOCH FROM (
          (trim(end_time)::timestamptz) - (trim(start_time)::timestamptz)
        )
      ) * 1000
    )::bigint
  )
WHERE booking_timer_duration_ms IS NULL
  AND start_time IS NOT NULL
  AND end_time IS NOT NULL
  AND trim(start_time) <> ''
  AND trim(end_time) <> ''
  AND trim(start_time) ~ '^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}'
  AND trim(end_time) ~ '^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}';
