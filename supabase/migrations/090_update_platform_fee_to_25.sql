-- Update platform_fee_percentage default to 25% (25% platform fee, 75% to owner)

-- booking_requests
ALTER TABLE booking_requests
  ALTER COLUMN platform_fee_percentage SET DEFAULT 25.0;

UPDATE booking_requests
SET platform_fee_percentage = 25.0
WHERE platform_fee_percentage IS NULL OR platform_fee_percentage = 20.0;

-- bookings (instant book)
ALTER TABLE bookings
  ALTER COLUMN platform_fee_percentage SET DEFAULT 25.0;

UPDATE bookings
SET platform_fee_percentage = 25.0
WHERE platform_fee_percentage IS NULL OR platform_fee_percentage = 20.0;
