-- Complete database setup for Wakelink
-- Run this file in Supabase SQL Editor to set up all required tables

-- ============================================
-- 1. BOOKING REQUESTS TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS booking_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  renter_id TEXT NOT NULL,
  renter_name TEXT,
  hours INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'SEARCHING' CHECK (status IN (
    'SEARCHING',
    'CLAIMED',
    'EXPIRED',
    'RENTER_ACCEPTED',
    'RENTER_REJECTED',
    'DETAILS_SENT',
    'DOC_SIGNED',
    'COMPLETED',
    'CANCELLED'
  )),
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_by_owner_id TEXT,
  listing_id TEXT,
  listing_name TEXT,
  listing_description TEXT,
  listing_photos JSONB,
  price_per_hour DECIMAL,
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ,
  address TEXT,
  special_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for booking_requests
CREATE INDEX IF NOT EXISTS idx_booking_requests_status_expires ON booking_requests(status, expires_at) WHERE status = 'SEARCHING';
CREATE INDEX IF NOT EXISTS idx_booking_requests_renter ON booking_requests(renter_id);
CREATE INDEX IF NOT EXISTS idx_booking_requests_claimed_by ON booking_requests(claimed_by_owner_id) WHERE claimed_by_owner_id IS NOT NULL;

-- ============================================
-- 2. USER PROFILES TABLE
-- ============================================
CREATE TABLE IF NOT EXISTS user_profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username TEXT UNIQUE,
  email TEXT NOT NULL,
  phone_number TEXT,
  full_name TEXT,
  photo_url TEXT,
  total_bookings INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_profiles_username ON user_profiles(username);
CREATE INDEX IF NOT EXISTS idx_user_profiles_email ON user_profiles(email);

-- ============================================
-- 3. HELPER FUNCTIONS
-- ============================================

-- Function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Function to expire old booking requests
CREATE OR REPLACE FUNCTION expire_old_requests()
RETURNS INTEGER AS $$
DECLARE
  expired_count INTEGER;
BEGIN
  UPDATE booking_requests
  SET status = 'EXPIRED', updated_at = NOW()
  WHERE status = 'SEARCHING' AND expires_at < NOW() AND claimed_by_owner_id IS NULL;
  
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END;
$$ LANGUAGE plpgsql;

-- Function to create user profile on signup
CREATE OR REPLACE FUNCTION handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.user_profiles (id, username, email, phone_number, full_name)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'username',
    NEW.email,
    NEW.raw_user_meta_data->>'phone_number',
    COALESCE(NEW.raw_user_meta_data->>'name', NEW.raw_user_meta_data->>'username')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ============================================
-- 4. TRIGGERS
-- ============================================

-- Trigger for booking_requests updated_at
DROP TRIGGER IF EXISTS update_booking_requests_updated_at ON booking_requests;
CREATE TRIGGER update_booking_requests_updated_at
  BEFORE UPDATE ON booking_requests
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Trigger for user_profiles updated_at
DROP TRIGGER IF EXISTS update_user_profiles_updated_at ON user_profiles;
CREATE TRIGGER update_user_profiles_updated_at
  BEFORE UPDATE ON user_profiles
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Trigger to create profile on user signup
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION handle_new_user();

-- ============================================
-- 5. ROW LEVEL SECURITY (RLS)
-- ============================================

-- Enable RLS on booking_requests
ALTER TABLE booking_requests ENABLE ROW LEVEL SECURITY;

-- Policies for booking_requests
DROP POLICY IF EXISTS "Anyone can read booking requests" ON booking_requests;
CREATE POLICY "Anyone can read booking requests" ON booking_requests
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "Authenticated users can create booking requests" ON booking_requests;
CREATE POLICY "Authenticated users can create booking requests" ON booking_requests
  FOR INSERT WITH CHECK (true);

DROP POLICY IF EXISTS "Owners can update booking requests" ON booking_requests;
CREATE POLICY "Owners can update booking requests" ON booking_requests
  FOR UPDATE USING (true);

-- Enable RLS on user_profiles
ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;

-- Policies for user_profiles
DROP POLICY IF EXISTS "Users can read own profile" ON user_profiles;
CREATE POLICY "Users can read own profile" ON user_profiles
  FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON user_profiles;
CREATE POLICY "Users can update own profile" ON user_profiles
  FOR UPDATE USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON user_profiles;
CREATE POLICY "Users can insert own profile" ON user_profiles
  FOR INSERT WITH CHECK (auth.uid() = id);

