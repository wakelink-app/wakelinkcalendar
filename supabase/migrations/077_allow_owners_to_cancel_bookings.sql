-- Allow owners to update bookings (specifically to cancel them)
-- This enables owner-side cancellation to sync to renter's screen

-- Drop the existing update policy that only allows renters
DROP POLICY IF EXISTS "Users can update own bookings" ON bookings;

-- Create new policy that allows both renters and owners to update bookings
-- Renters can update (for confirming holds, cancelling)
-- Owners can update (for cancelling bookings, updating status to in_progress/completed)
CREATE POLICY "Users can update own bookings" ON bookings
  FOR UPDATE USING (
    renter_id = auth.uid()::TEXT 
    OR owner_id = auth.uid()::TEXT
  );

-- Add comment explaining the policy
COMMENT ON POLICY "Users can update own bookings" ON bookings IS 
  'Allows both renters and owners to update bookings. Renters can confirm holds and cancel. Owners can cancel, start rides (in_progress), and end rides (completed).';

