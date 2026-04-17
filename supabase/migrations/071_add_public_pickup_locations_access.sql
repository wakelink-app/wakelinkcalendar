-- Add public read access to owner_pickup_locations for map visibility
-- This allows the get_available_owners_for_map function to see all active pickup locations
-- Even though the function uses SECURITY DEFINER, RLS policies still apply to the underlying tables

-- Policy: Anyone can read active pickup locations (needed for map display)
DROP POLICY IF EXISTS "Anyone can read active pickup locations" ON owner_pickup_locations;
CREATE POLICY "Anyone can read active pickup locations" ON owner_pickup_locations
  FOR SELECT
  USING (is_active = true);

-- Note: user_profiles already has "Anyone can read online_status" policy from migration 007
-- This allows the function to check online_status for all owners

-- Comment
COMMENT ON POLICY "Anyone can read active pickup locations" ON owner_pickup_locations IS 'Allows anyone (authenticated users) to read active pickup locations for map display. This is needed so renters can see where owners are available for instant booking.';

