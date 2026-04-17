-- Add online_status column to user_profiles table
-- This allows owners to be online/offline even when the app is closed
ALTER TABLE user_profiles 
ADD COLUMN IF NOT EXISTS online_status BOOLEAN DEFAULT false;

-- Create index for faster queries on online owners
CREATE INDEX IF NOT EXISTS idx_user_profiles_online_status 
ON user_profiles(online_status) 
WHERE online_status = true;

-- Add comment to column
COMMENT ON COLUMN user_profiles.online_status IS 'Indicates if the owner is currently online and available to receive booking requests';

-- Allow all authenticated users to read id and online_status from all profiles
-- This is needed so renters can find online owners
-- Note: This policy works alongside "Users can read own profile" - Supabase uses OR logic
DROP POLICY IF EXISTS "Anyone can read online_status" ON user_profiles;
CREATE POLICY "Anyone can read online_status" ON user_profiles
  FOR SELECT 
  USING (auth.role() = 'authenticated');

