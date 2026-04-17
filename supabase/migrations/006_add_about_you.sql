-- Add about_you column to user_profiles table
ALTER TABLE user_profiles
ADD COLUMN IF NOT EXISTS about_you TEXT;

