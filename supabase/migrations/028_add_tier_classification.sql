-- Add tier classification fields to owner_listings table
-- Tier is automatically calculated based on listing attributes

ALTER TABLE owner_listings
  -- Basic jet ski information
  ADD COLUMN IF NOT EXISTS year INTEGER,
  ADD COLUMN IF NOT EXISTS make TEXT,
  ADD COLUMN IF NOT EXISTS model TEXT,
  ADD COLUMN IF NOT EXISTS seats INTEGER,
  ADD COLUMN IF NOT EXISTS length_ft DECIMAL,
  
  -- Quality and condition
  ADD COLUMN IF NOT EXISTS condition_rating INTEGER CHECK (condition_rating >= 1 AND condition_rating <= 5),
  ADD COLUMN IF NOT EXISTS damage_level TEXT CHECK (damage_level IN ('none', 'minor', 'major')),
  
  -- Registration and documentation
  ADD COLUMN IF NOT EXISTS hin TEXT, -- Hull Identification Number
  ADD COLUMN IF NOT EXISTS registration_url TEXT, -- URL to uploaded registration document
  
  -- Tier classification (auto-calculated, owners cannot set manually)
  ADD COLUMN IF NOT EXISTS tier TEXT CHECK (tier IN ('standard', 'lux', 'grande')) DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS tier_status TEXT CHECK (tier_status IN ('none', 'pending', 'approved', 'rejected')) DEFAULT 'none';

-- Create index for tier queries
CREATE INDEX IF NOT EXISTS idx_owner_listings_tier ON owner_listings(tier, tier_status);

-- Update photos requirement: minimum 6 photos for lux tier consideration
-- (photos_count is calculated from photos JSONB array length)

-- Comments
COMMENT ON COLUMN owner_listings.tier IS 'Auto-calculated tier: standard, lux, or grande. Owners cannot set manually.';
COMMENT ON COLUMN owner_listings.tier_status IS 'Status of tier classification: none (standard), pending (lux/grande awaiting review), approved, rejected';
COMMENT ON COLUMN owner_listings.condition_rating IS 'Overall condition rating from 1 (poor) to 5 (excellent)';
COMMENT ON COLUMN owner_listings.damage_level IS 'Damage level: none, minor, or major';
COMMENT ON COLUMN owner_listings.hin IS 'Hull Identification Number - required for lux tier';
COMMENT ON COLUMN owner_listings.registration_url IS 'URL to uploaded registration document - required for lux tier';

