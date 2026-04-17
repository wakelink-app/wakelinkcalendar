-- Create password_reset_codes table to store password reset codes
-- This table stores temporary password reset codes that expire after 10 minutes
CREATE TABLE IF NOT EXISTS password_reset_codes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  code TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create index for efficient lookups by email and code
CREATE INDEX IF NOT EXISTS idx_password_reset_codes_email ON password_reset_codes(email);
CREATE INDEX IF NOT EXISTS idx_password_reset_codes_code ON password_reset_codes(code);
CREATE INDEX IF NOT EXISTS idx_password_reset_codes_expires ON password_reset_codes(expires_at) WHERE used = FALSE;

-- Function to automatically clean up expired codes (older than 1 hour)
CREATE OR REPLACE FUNCTION cleanup_expired_password_reset_codes()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  DELETE FROM password_reset_codes
  WHERE expires_at < NOW() - INTERVAL '1 hour';
  
  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql;

-- Enable Row Level Security
ALTER TABLE password_reset_codes ENABLE ROW LEVEL SECURITY;

-- Policy: Anyone can insert password reset codes (for password reset flow)
CREATE POLICY "Anyone can create password reset codes" ON password_reset_codes
  FOR INSERT WITH CHECK (true);

-- Policy: Anyone can read password reset codes (to verify codes)
CREATE POLICY "Anyone can read password reset codes" ON password_reset_codes
  FOR SELECT USING (true);

-- Policy: Anyone can update password reset codes (to mark as used)
CREATE POLICY "Anyone can update password reset codes" ON password_reset_codes
  FOR UPDATE USING (true);

-- Policy: System can delete expired codes (via function)
-- Note: This is handled by the cleanup function which runs with elevated privileges

