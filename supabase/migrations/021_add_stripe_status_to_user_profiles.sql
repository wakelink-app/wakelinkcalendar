-- Add Stripe Connect account status fields to user_profiles
-- This allows cross-device persistence of payment status
ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS stripe_connect_account_id TEXT,
  ADD COLUMN IF NOT EXISTS stripe_charges_enabled BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS stripe_payouts_enabled BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS stripe_requirements_due TEXT[], -- Array of requirement IDs
  ADD COLUMN IF NOT EXISTS stripe_status_last_checked_at TIMESTAMPTZ;

-- Create indexes for Stripe queries
CREATE INDEX IF NOT EXISTS idx_user_profiles_stripe_account ON user_profiles(stripe_connect_account_id) WHERE stripe_connect_account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_user_profiles_stripe_enabled ON user_profiles(stripe_charges_enabled, stripe_payouts_enabled) WHERE stripe_charges_enabled = true;

-- Add comments
COMMENT ON COLUMN user_profiles.stripe_connect_account_id IS 'Stripe Connect account ID for receiving payouts';
COMMENT ON COLUMN user_profiles.stripe_charges_enabled IS 'Whether the Stripe Connect account can receive charges';
COMMENT ON COLUMN user_profiles.stripe_payouts_enabled IS 'Whether the Stripe Connect account can receive payouts';
COMMENT ON COLUMN user_profiles.stripe_requirements_due IS 'Array of requirement IDs that are still due for the Stripe Connect account';
COMMENT ON COLUMN user_profiles.stripe_status_last_checked_at IS 'Timestamp when Stripe account status was last checked';

