-- Create promo_codes table
CREATE TABLE IF NOT EXISTS promo_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL CHECK (type IN ('credit', 'owner_free_time', 'waive_platform_fee')),
  value JSONB NOT NULL,
  role_scope TEXT NOT NULL DEFAULT 'both' CHECK (role_scope IN ('owner', 'renter', 'both')),
  active BOOLEAN NOT NULL DEFAULT true,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create index for efficient code lookups (normalized - case insensitive)
CREATE INDEX IF NOT EXISTS idx_promo_codes_code_upper ON promo_codes(UPPER(TRIM(code)));
CREATE INDEX IF NOT EXISTS idx_promo_codes_active ON promo_codes(active) WHERE active = true;

-- Function to normalize promo code (uppercase + trim)
CREATE OR REPLACE FUNCTION normalize_promo_code(code_text TEXT)
RETURNS TEXT AS $$
BEGIN
  RETURN UPPER(TRIM(code_text));
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- Trigger to ensure codes are stored normalized (uppercase + trim)
CREATE OR REPLACE FUNCTION normalize_promo_code_trigger()
RETURNS TRIGGER AS $$
BEGIN
  NEW.code = normalize_promo_code(NEW.code);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS normalize_promo_code_before_insert ON promo_codes;
CREATE TRIGGER normalize_promo_code_before_insert
  BEFORE INSERT OR UPDATE ON promo_codes
  FOR EACH ROW
  EXECUTE FUNCTION normalize_promo_code_trigger();

-- Create promo_redemptions table
CREATE TABLE IF NOT EXISTS promo_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  promo_code_id UUID NOT NULL REFERENCES promo_codes(id) ON DELETE CASCADE,
  redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, promo_code_id)
);

-- Create index for checking existing redemptions
CREATE INDEX IF NOT EXISTS idx_promo_redemptions_user_promo ON promo_redemptions(user_id, promo_code_id);
CREATE INDEX IF NOT EXISTS idx_promo_redemptions_user ON promo_redemptions(user_id);

-- Add promo-related columns to user_profiles
ALTER TABLE user_profiles 
  ADD COLUMN IF NOT EXISTS credits NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS owner_free_until TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS platform_fee_waived_until TIMESTAMPTZ;

-- Create trigger to update updated_at on promo_codes
CREATE OR REPLACE FUNCTION update_promo_codes_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_promo_codes_updated_at ON promo_codes;
CREATE TRIGGER update_promo_codes_updated_at
  BEFORE UPDATE ON promo_codes
  FOR EACH ROW
  EXECUTE FUNCTION update_promo_codes_updated_at();

-- Enable Row Level Security
ALTER TABLE promo_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE promo_redemptions ENABLE ROW LEVEL SECURITY;

-- Policy: Anyone can read active promo codes (for validation)
CREATE POLICY "Anyone can read active promo codes" ON promo_codes
  FOR SELECT USING (active = true);

-- Policy: Users can read their own redemptions
CREATE POLICY "Users can read own redemptions" ON promo_redemptions
  FOR SELECT USING (auth.uid() = user_id);

-- Comments
COMMENT ON TABLE promo_codes IS 'Promo codes that can be redeemed by users';
COMMENT ON COLUMN promo_codes.code IS 'The promo code string (stored as uppercase, normalized via trigger)';
COMMENT ON COLUMN promo_codes.type IS 'Type of promo: credit, owner_free_time, or waive_platform_fee';
COMMENT ON COLUMN promo_codes.value IS 'JSON value based on type: {amount: number} for credit, {days/weeks/months: number} for time-based';
COMMENT ON COLUMN promo_codes.role_scope IS 'Which role can redeem: owner, renter, or both';
COMMENT ON COLUMN promo_codes.max_uses IS 'Maximum number of times this code can be redeemed (NULL = unlimited)';
COMMENT ON COLUMN user_profiles.credits IS 'Credit balance for the user';
COMMENT ON COLUMN user_profiles.owner_free_until IS 'Timestamp until which owner gets free time (no fees)';
COMMENT ON COLUMN user_profiles.platform_fee_waived_until IS 'Timestamp until which platform fees are waived';
