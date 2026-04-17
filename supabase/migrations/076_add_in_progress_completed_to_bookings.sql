-- Add 'in_progress' and 'completed' status to bookings table
-- This allows owner actions (Start Ride, End) to update booking status
-- Single source of truth: public.bookings.status

-- First, drop the existing constraint
ALTER TABLE bookings 
  DROP CONSTRAINT IF EXISTS bookings_status_check;

-- Add new constraint with 'in_progress' and 'completed'
ALTER TABLE bookings
  ADD CONSTRAINT bookings_status_check 
  CHECK (status IN ('hold', 'confirmed', 'cancelled', 'in_progress', 'completed'));

-- Add comment explaining the status values
COMMENT ON COLUMN bookings.status IS 'Status values: hold (temporary reservation), confirmed (confirmed booking, not started), in_progress (owner started the ride), completed (ride ended), cancelled (cancelled by owner or renter)';

