-- Add role column to user_profiles table
-- This allows the system to distinguish between owners and renters
ALTER TABLE user_profiles 
ADD COLUMN IF NOT EXISTS role TEXT;

-- Create index for faster queries on owners
CREATE INDEX IF NOT EXISTS idx_user_profiles_role 
ON user_profiles(role) 
WHERE role = 'owner';

-- Add comment to column
COMMENT ON COLUMN user_profiles.role IS 'User role: owner or renter. Only owners receive booking request notifications.';

