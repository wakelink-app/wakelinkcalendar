-- Create dedicated bookings table for Instant Book
-- Separate from booking_requests (legacy request/approval flow)

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  listing_id TEXT NOT NULL,
  renter_id TEXT NOT NULL,
  owner_id TEXT,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('hold', 'confirmed', 'cancelled')),
  expires_at TIMESTAMPTZ,  -- Only for holds (10 min expiration)
  stripe_payment_intent_id TEXT,
  total_price NUMERIC,
  pickup_latitude NUMERIC,
  pickup_longitude NUMERIC,
  pickup_address TEXT,
  renter_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for efficient queries
CREATE INDEX IF NOT EXISTS idx_bookings_listing_time ON bookings(listing_id, start_time, end_time);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status);
CREATE INDEX IF NOT EXISTS idx_bookings_holds ON bookings(listing_id, start_time, end_time, expires_at) 
  WHERE status = 'hold';
CREATE INDEX IF NOT EXISTS idx_bookings_confirmed ON bookings(listing_id, start_time, end_time) 
  WHERE status = 'confirmed';
CREATE INDEX IF NOT EXISTS idx_bookings_renter ON bookings(renter_id);
CREATE INDEX IF NOT EXISTS idx_bookings_owner ON bookings(owner_id) WHERE owner_id IS NOT NULL;

-- Trigger to update updated_at
CREATE TRIGGER update_bookings_updated_at
  BEFORE UPDATE ON bookings
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Enable Row Level Security
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;

-- RLS Policies
-- Users can read their own bookings (as renter or owner)
CREATE POLICY "Users can read own bookings" ON bookings
  FOR SELECT USING (
    renter_id = auth.uid()::TEXT 
    OR owner_id = auth.uid()::TEXT
  );

-- Authenticated users can create bookings (for holds)
CREATE POLICY "Authenticated users can create bookings" ON bookings
  FOR INSERT WITH CHECK (auth.uid()::TEXT = renter_id);

-- Users can update their own bookings (for confirming holds)
CREATE POLICY "Users can update own bookings" ON bookings
  FOR UPDATE USING (renter_id = auth.uid()::TEXT);

-- Comment on table
COMMENT ON TABLE bookings IS 'Dedicated table for Instant Book. Stores holds (status=hold, expires_at set) and confirmed bookings (status=confirmed, expires_at null). Separate from booking_requests which is for legacy request/approval flow.';

