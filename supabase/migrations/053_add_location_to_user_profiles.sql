-- Add latitude and longitude columns to user_profiles table
-- These are needed for radius-based filtering of owners

ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS latitude DECIMAL(10, 8),
  ADD COLUMN IF NOT EXISTS longitude DECIMAL(11, 8);

-- Add index for location-based queries
CREATE INDEX IF NOT EXISTS idx_user_profiles_location ON user_profiles(latitude, longitude) WHERE latitude IS NOT NULL AND longitude IS NOT NULL;

-- Comment on columns
COMMENT ON COLUMN user_profiles.latitude IS 'User location latitude (for radius filtering)';
COMMENT ON COLUMN user_profiles.longitude IS 'User location longitude (for radius filtering)';

