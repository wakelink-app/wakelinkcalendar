-- Add pickup location and radius stage columns to booking_requests table
-- This allows realtime subscriptions to check radius before sending notifications

ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS pickup_latitude DECIMAL(10, 8),
  ADD COLUMN IF NOT EXISTS pickup_longitude DECIMAL(11, 8),
  ADD COLUMN IF NOT EXISTS radius_stage TEXT,
  ADD COLUMN IF NOT EXISTS radius_miles INTEGER;

-- Drop the old constraint if it exists (before updating data)
ALTER TABLE booking_requests
  DROP CONSTRAINT IF EXISTS booking_requests_radius_stage_check;

-- First, update any existing invalid radius_stage values to valid ones
-- Map old values ('small' -> 'inner', 'big' -> 'outer') or set to NULL
UPDATE booking_requests 
SET radius_stage = CASE 
  WHEN radius_stage = 'small' THEN 'inner'
  WHEN radius_stage = 'big' THEN 'outer'
  WHEN radius_stage NOT IN ('inner', 'outer') THEN NULL
  ELSE radius_stage
END
WHERE radius_stage IS NOT NULL AND radius_stage NOT IN ('inner', 'outer');

-- Now add check constraint that allows NULL (for backwards compatibility) or 'inner'/'outer'
ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_radius_stage_check 
  CHECK (radius_stage IS NULL OR radius_stage IN ('inner', 'outer'));

-- Add index for radius-based queries
CREATE INDEX IF NOT EXISTS idx_booking_requests_pickup_location 
  ON booking_requests(pickup_latitude, pickup_longitude) 
  WHERE pickup_latitude IS NOT NULL AND pickup_longitude IS NOT NULL;

-- Comment on columns
COMMENT ON COLUMN booking_requests.pickup_latitude IS 'Pickup center latitude (the pinned center on map)';
COMMENT ON COLUMN booking_requests.pickup_longitude IS 'Pickup center longitude (the pinned center on map)';
COMMENT ON COLUMN booking_requests.radius_stage IS 'Which radius stage: inner (7mi) or outer (15mi)';
COMMENT ON COLUMN booking_requests.radius_miles IS 'Radius in miles: 7 for inner, 15 for outer';

