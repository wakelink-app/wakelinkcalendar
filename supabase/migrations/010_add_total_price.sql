-- Add total_price field to booking_requests table for special packages
-- This field stores the final calculated price (either from special package or hours * price_per_hour)

ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS total_price DECIMAL;

-- Add index for total_price queries if needed
CREATE INDEX IF NOT EXISTS idx_booking_requests_total_price ON booking_requests(total_price) WHERE total_price IS NOT NULL;

