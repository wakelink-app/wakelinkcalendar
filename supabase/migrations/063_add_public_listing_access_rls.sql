-- Add RLS policy to allow public/renter access to online listings
-- This allows renters to view listings that are online (is_online = true)
-- Owners can still view their own listings via the existing policy

-- Policy: Public can read online listings (for renters viewing listings)
DROP POLICY IF EXISTS "Public can read online listings" ON owner_listings;
CREATE POLICY "Public can read online listings" ON owner_listings
  FOR SELECT
  USING (is_online = true);

-- Note: The existing policy "Users can read own listings" (owner_id = auth.uid())
-- will still apply, so owners can see their own listings regardless of is_online status.
-- This new policy allows anyone (including unauthenticated users) to see online listings.

-- Comment
COMMENT ON POLICY "Public can read online listings" ON owner_listings IS 'Allows public/renter access to view listings where is_online = true. Owners can still view their own listings via the existing owner-scoped policy.';

