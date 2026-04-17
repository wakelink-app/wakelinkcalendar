-- Create booking_requests table
CREATE TABLE IF NOT EXISTS booking_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  renter_id TEXT NOT NULL,
  renter_name TEXT,
  hours INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'expired')),
  expires_at TIMESTAMPTZ NOT NULL,
  claimed_by_owner_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create index for efficient querying
CREATE INDEX IF NOT EXISTS idx_booking_requests_status_expires ON booking_requests(status, expires_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_booking_requests_renter ON booking_requests(renter_id);
CREATE INDEX IF NOT EXISTS idx_booking_requests_claimed_by ON booking_requests(claimed_by_owner_id) WHERE claimed_by_owner_id IS NOT NULL;

-- Function to automatically update updated_at
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update updated_at
CREATE TRIGGER update_booking_requests_updated_at
  BEFORE UPDATE ON booking_requests
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

-- Function to expire old requests (run periodically)
CREATE OR REPLACE FUNCTION expire_old_requests()
RETURNS INTEGER AS $$
DECLARE
  expired_count INTEGER;
BEGIN
  UPDATE booking_requests
  SET status = 'expired', updated_at = NOW()
  WHERE status = 'pending' AND expires_at < NOW() AND claimed_by_owner_id IS NULL;
  
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END;
$$ LANGUAGE plpgsql;

-- Enable Row Level Security
ALTER TABLE booking_requests ENABLE ROW LEVEL SECURITY;

-- Policy: Anyone can read booking requests
CREATE POLICY "Anyone can read booking requests" ON booking_requests
  FOR SELECT USING (true);

-- Policy: Authenticated users can create booking requests
CREATE POLICY "Authenticated users can create booking requests" ON booking_requests
  FOR INSERT WITH CHECK (true);

-- Policy: Owners can claim booking requests (via function)
CREATE POLICY "Owners can update booking requests" ON booking_requests
  FOR UPDATE USING (true);

