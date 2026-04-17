-- Add refund_requested field to booking_requests table
-- This tracks when a renter requests a refund for a completed booking

ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS refund_requested BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS refund_requested_at TIMESTAMPTZ;

-- Add index for refund request queries
CREATE INDEX IF NOT EXISTS idx_booking_requests_refund_requested ON booking_requests(refund_requested) WHERE refund_requested = TRUE;

-- Add comment
COMMENT ON COLUMN booking_requests.refund_requested IS 'True when renter has requested a refund for this completed booking';
COMMENT ON COLUMN booking_requests.refund_requested_at IS 'Timestamp when refund was requested';

