-- Add pricing fields to booking_requests table for special packages
-- This stores the final calculated price and pricing metadata

ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS pricing_type TEXT CHECK (pricing_type IN ('special', 'hourly')),
  ADD COLUMN IF NOT EXISTS special_id TEXT,
  ADD COLUMN IF NOT EXISTS special_label TEXT;

-- Add index for pricing_type queries if needed
CREATE INDEX IF NOT EXISTS idx_booking_requests_pricing_type ON booking_requests(pricing_type) WHERE pricing_type IS NOT NULL;

