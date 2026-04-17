-- Add booking_started_at field to booking_requests table
-- This tracks when the owner starts the booking timer (when the ride actually begins)
-- NULL means the booking hasn't started yet, a timestamp means it's in progress

ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS booking_started_at TIMESTAMPTZ;

-- Add index for in-progress booking queries
CREATE INDEX IF NOT EXISTS idx_booking_requests_started_at ON booking_requests(booking_started_at) WHERE booking_started_at IS NOT NULL;

-- Add comment
COMMENT ON COLUMN booking_requests.booking_started_at IS 'Timestamp when the owner started the booking timer. NULL if not started, timestamp if in progress.';

