-- Add pre_ride_photos column to bookings and booking_requests tables
-- These photos are taken by the owner before starting the booking timer

-- Add to bookings table (instant book)
ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS pre_ride_photos TEXT[] DEFAULT '{}';

-- Add to booking_requests table (legacy)
ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS pre_ride_photos TEXT[] DEFAULT '{}';

-- Add comments
COMMENT ON COLUMN bookings.pre_ride_photos IS 'Array of photo URLs taken by owner before ride starts. Stored in Supabase Storage.';
COMMENT ON COLUMN booking_requests.pre_ride_photos IS 'Array of photo URLs taken by owner before ride starts. Stored in Supabase Storage.';

