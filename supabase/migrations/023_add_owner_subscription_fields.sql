-- Add owner subscription fields to user_profiles
-- This allows tracking of owner subscription status for accessing Owner's Hub
ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS owner_subscription_active BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS owner_subscription_stripe_subscription_id TEXT,
  ADD COLUMN IF NOT EXISTS owner_subscription_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS owner_subscription_status TEXT, -- active, canceled, past_due, etc.
  ADD COLUMN IF NOT EXISTS owner_trial_started_at TIMESTAMPTZ; -- When the 60-day trial started

-- Create index for subscription queries
CREATE INDEX IF NOT EXISTS idx_user_profiles_owner_subscription ON user_profiles(owner_subscription_active) WHERE owner_subscription_active = true;
CREATE INDEX IF NOT EXISTS idx_user_profiles_stripe_subscription ON user_profiles(owner_subscription_stripe_subscription_id) WHERE owner_subscription_stripe_subscription_id IS NOT NULL;

-- Add comments
COMMENT ON COLUMN user_profiles.owner_subscription_active IS 'Whether the user has an active owner subscription';
COMMENT ON COLUMN user_profiles.owner_subscription_stripe_subscription_id IS 'Stripe subscription ID for owner subscription';
COMMENT ON COLUMN user_profiles.owner_subscription_expires_at IS 'When the owner subscription expires';
COMMENT ON COLUMN user_profiles.owner_subscription_status IS 'Current subscription status from Stripe (active, canceled, past_due, etc.)';
COMMENT ON COLUMN user_profiles.owner_trial_started_at IS 'When the 60-day free trial started';

