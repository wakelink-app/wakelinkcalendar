-- Update payment_status constraint to include new statuses
-- Run this after migration 013 if the constraint was already created

ALTER TABLE booking_requests
  DROP CONSTRAINT IF EXISTS booking_requests_payment_status_check;

ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_payment_status_check 
  CHECK (payment_status IN ('pending', 'held', 'pending_payout', 'paid_out', 'refunded', 'failed', 'cancelled'));

