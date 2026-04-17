-- Snapshot owner pre-ride photos on the issue row so admin review always has them
-- (avoids relying on /booking/:id/pre-ride-photos and supports booking_requests IDs).
ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS pre_ride_photo_urls TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN public.issues.pre_ride_photo_urls IS
  'Copy of booking/booking_request pre_ride_photos at report time for admin review.';
