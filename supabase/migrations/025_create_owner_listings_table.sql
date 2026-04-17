-- Create owner_listings table for cross-device persistence
-- This stores owner listings (jet ski rental listings) per user
CREATE TABLE IF NOT EXISTS owner_listings (
  id TEXT PRIMARY KEY,
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  photos JSONB NOT NULL DEFAULT '[]'::jsonb, -- Array of image URLs
  price_per_hour TEXT NOT NULL,
  special_packages JSONB NOT NULL DEFAULT '[]'::jsonb, -- Array of {hours: string, price: string}
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create indexes for efficient queries
CREATE INDEX IF NOT EXISTS idx_owner_listings_owner_id ON owner_listings(owner_id);
CREATE INDEX IF NOT EXISTS idx_owner_listings_created_at ON owner_listings(created_at DESC);

-- Enable RLS
ALTER TABLE owner_listings ENABLE ROW LEVEL SECURITY;

-- Policy: Users can read their own listings
DROP POLICY IF EXISTS "Users can read own listings" ON owner_listings;
CREATE POLICY "Users can read own listings" ON owner_listings
  FOR SELECT
  USING (auth.uid() = owner_id);

-- Policy: Users can insert their own listings
DROP POLICY IF EXISTS "Users can insert own listings" ON owner_listings;
CREATE POLICY "Users can insert own listings" ON owner_listings
  FOR INSERT
  WITH CHECK (auth.uid() = owner_id);

-- Policy: Users can update their own listings
DROP POLICY IF EXISTS "Users can update own listings" ON owner_listings;
CREATE POLICY "Users can update own listings" ON owner_listings
  FOR UPDATE
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

-- Policy: Users can delete their own listings
DROP POLICY IF EXISTS "Users can delete own listings" ON owner_listings;
CREATE POLICY "Users can delete own listings" ON owner_listings
  FOR DELETE
  USING (auth.uid() = owner_id);

-- Function to automatically update updated_at
CREATE OR REPLACE FUNCTION update_owner_listings_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update updated_at
DROP TRIGGER IF EXISTS update_owner_listings_updated_at ON owner_listings;
CREATE TRIGGER update_owner_listings_updated_at
  BEFORE UPDATE ON owner_listings
  FOR EACH ROW
  EXECUTE FUNCTION update_owner_listings_updated_at();

-- Comment on table
COMMENT ON TABLE owner_listings IS 'Stores owner jet ski rental listings for cross-device persistence';
COMMENT ON COLUMN owner_listings.photos IS 'Array of image URLs stored in Supabase Storage';
COMMENT ON COLUMN owner_listings.special_packages IS 'Array of special package objects: [{hours: string, price: string}]';

