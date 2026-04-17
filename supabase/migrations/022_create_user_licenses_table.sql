-- Create user_licenses table for cross-device persistence
-- This stores boating licenses and ID documents per user
CREATE TABLE IF NOT EXISTS user_licenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  license_type TEXT NOT NULL CHECK (license_type IN ('boating_license', 'id_document')),
  file_url TEXT NOT NULL, -- URL to uploaded license/document file
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Ensure one boating license and one ID document per user
  UNIQUE(user_id, license_type)
);

-- Create indexes for efficient queries
CREATE INDEX IF NOT EXISTS idx_user_licenses_user_id ON user_licenses(user_id);
CREATE INDEX IF NOT EXISTS idx_user_licenses_type ON user_licenses(user_id, license_type);

-- Enable RLS
ALTER TABLE user_licenses ENABLE ROW LEVEL SECURITY;

-- Policy: Users can read their own licenses
DROP POLICY IF EXISTS "Users can read own licenses" ON user_licenses;
CREATE POLICY "Users can read own licenses" ON user_licenses
  FOR SELECT
  USING (auth.uid() = user_id);

-- Policy: Users can insert their own licenses
DROP POLICY IF EXISTS "Users can insert own licenses" ON user_licenses;
CREATE POLICY "Users can insert own licenses" ON user_licenses
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Policy: Users can update their own licenses
DROP POLICY IF EXISTS "Users can update own licenses" ON user_licenses;
CREATE POLICY "Users can update own licenses" ON user_licenses
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Policy: Users can delete their own licenses
DROP POLICY IF EXISTS "Users can delete own licenses" ON user_licenses;
CREATE POLICY "Users can delete own licenses" ON user_licenses
  FOR DELETE
  USING (auth.uid() = user_id);

-- Function to automatically update updated_at
CREATE OR REPLACE FUNCTION update_user_licenses_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update updated_at
DROP TRIGGER IF EXISTS update_user_licenses_updated_at ON user_licenses;
CREATE TRIGGER update_user_licenses_updated_at
  BEFORE UPDATE ON user_licenses
  FOR EACH ROW
  EXECUTE FUNCTION update_user_licenses_updated_at();

-- Add comments
COMMENT ON TABLE user_licenses IS 'Stores user licenses and ID documents for cross-device persistence';
COMMENT ON COLUMN user_licenses.license_type IS 'Type of license: boating_license or id_document';
COMMENT ON COLUMN user_licenses.file_url IS 'URL to uploaded license/document file (stored in Supabase Storage)';

