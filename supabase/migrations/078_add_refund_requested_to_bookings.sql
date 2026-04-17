-- Add refund_requested field to bookings table
-- This tracks when a renter requests a refund for a completed booking

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS refund_requested BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS refund_requested_at TIMESTAMPTZ;

-- Add index for refund request queries
CREATE INDEX IF NOT EXISTS idx_bookings_refund_requested ON bookings(refund_requested) WHERE refund_requested = TRUE;

-- Add comment
COMMENT ON COLUMN bookings.refund_requested IS 'True when renter has requested a refund for this completed booking';
COMMENT ON COLUMN bookings.refund_requested_at IS 'Timestamp when refund was requested';

