-- Update platform_fee_percentage default to 20% (20% platform fee, 80% to owner)

-- Update the default value for the column
ALTER TABLE booking_requests
  ALTER COLUMN platform_fee_percentage SET DEFAULT 20.0;

-- Update any existing rows that have the old default (10.0) to the new default (20.0)
-- This updates rows where platform_fee_percentage is NULL or 10.0
UPDATE booking_requests
SET platform_fee_percentage = 20.0
WHERE platform_fee_percentage IS NULL OR platform_fee_percentage = 10.0;

