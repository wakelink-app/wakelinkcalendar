-- Restrict promo_codes role_scope to only 'both' or 'renter' (remove 'owner' option)
-- This ensures all promo codes are either available to everyone or renters-only

-- First, disable the trigger temporarily if updated_at column might not exist
-- (This prevents the trigger error when updating)
DROP TRIGGER IF EXISTS update_promo_codes_updated_at ON promo_codes;

-- Update any existing codes with 'owner' role_scope to 'both'
-- (since we're removing the owner-only option)
UPDATE promo_codes 
SET role_scope = 'both'
WHERE role_scope = 'owner';

-- Re-enable the trigger if updated_at column exists
-- (The trigger will be recreated by migration 017 if needed)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns 
    WHERE table_name = 'promo_codes' AND column_name = 'updated_at'
  ) THEN
    CREATE TRIGGER update_promo_codes_updated_at
      BEFORE UPDATE ON promo_codes
      FOR EACH ROW
      EXECUTE FUNCTION update_promo_codes_updated_at();
  END IF;
END $$;

-- Drop the old CHECK constraint if it exists
ALTER TABLE promo_codes 
DROP CONSTRAINT IF EXISTS promo_codes_role_scope_check;

-- Add new CHECK constraint that only allows 'both' or 'renter'
ALTER TABLE promo_codes 
ADD CONSTRAINT promo_codes_role_scope_check 
CHECK (role_scope IN ('both', 'renter'));

-- Update the comment to reflect the change
COMMENT ON COLUMN promo_codes.role_scope IS 'Which role can redeem: renter (renters only) or both (renters and owners)';

