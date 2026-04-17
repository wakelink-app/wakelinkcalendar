-- Sync booking timer (start + pause) so renter app can mirror owner countdown.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS booking_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS booking_timer_total_paused_ms BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS booking_timer_paused_at TIMESTAMPTZ;

COMMENT ON COLUMN public.bookings.booking_started_at IS 'When the owner started the ride timer (instant bookings).';
COMMENT ON COLUMN public.bookings.booking_timer_total_paused_ms IS 'Cumulative paused duration (ms), excluding the active pause segment until unpause.';
COMMENT ON COLUMN public.bookings.booking_timer_paused_at IS 'Wall time when pause began; NULL when not paused.';

ALTER TABLE public.booking_requests
  ADD COLUMN IF NOT EXISTS booking_timer_total_paused_ms BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS booking_timer_paused_at TIMESTAMPTZ;

COMMENT ON COLUMN public.booking_requests.booking_timer_total_paused_ms IS 'Cumulative paused duration (ms), excluding the active pause segment until unpause.';
COMMENT ON COLUMN public.booking_requests.booking_timer_paused_at IS 'Wall time when pause began; NULL when not paused.';
