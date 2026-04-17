-- Instant bookings: renters need booking_started_at on public.bookings for live timer.
-- Rows could be in_progress with NULL (owner app never wrote it). Backfill + auto-fill on transition.

UPDATE public.bookings
SET booking_started_at = COALESCE(booking_started_at, updated_at)
WHERE status = 'in_progress'
  AND booking_started_at IS NULL;

CREATE OR REPLACE FUNCTION public.bookings_fill_started_at_on_in_progress()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- Only when entering in_progress from another status (or insert), so we never overwrite an existing anchor.
  IF NEW.status = 'in_progress' AND NEW.booking_started_at IS NULL THEN
    IF TG_OP = 'INSERT' THEN
      NEW.booking_started_at := clock_timestamp();
    ELSIF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM 'in_progress' THEN
      NEW.booking_started_at := clock_timestamp();
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bookings_fill_started_at_on_in_progress ON public.bookings;
CREATE TRIGGER trg_bookings_fill_started_at_on_in_progress
  BEFORE INSERT OR UPDATE ON public.bookings
  FOR EACH ROW
  EXECUTE FUNCTION public.bookings_fill_started_at_on_in_progress();

COMMENT ON FUNCTION public.bookings_fill_started_at_on_in_progress() IS
  'Ensures booking_started_at is set when a booking becomes in_progress so renters can sync the timer.';
