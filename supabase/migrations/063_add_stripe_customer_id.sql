-- Add stripe_customer_id column to user_profiles table for renter payment methods
-- This ensures we use ONE customer per user consistently (platform account, not Connect)

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS stripe_customer_id TEXT;

-- Create index for customer lookups
CREATE INDEX IF NOT EXISTS idx_user_profiles_stripe_customer_id 
  ON user_profiles(stripe_customer_id) 
  WHERE stripe_customer_id IS NOT NULL;

-- Comment on column
COMMENT ON COLUMN user_profiles.stripe_customer_id IS 'Stripe customer ID for renter payment methods (platform account, not Connect account)';

