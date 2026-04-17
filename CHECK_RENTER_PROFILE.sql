-- Run this in Supabase SQL Editor to diagnose "Renter profile not found"
-- Replace <AUTH_USER_ID> with the id from frontend log: supabase.auth.getUser().data.user.id

-- 1. Check user_profiles (backend queries this)
SELECT * FROM user_profiles WHERE id = '<AUTH_USER_ID>';

-- 2. Check profiles (if your project uses this table)
SELECT * FROM profiles WHERE id = '<AUTH_USER_ID>';

-- 3. Check auth.users (user must exist here if signed in)
SELECT id, email, created_at FROM auth.users WHERE id = '<AUTH_USER_ID>';

-- 4. List all tables in public schema
SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('user_profiles', 'profiles');
