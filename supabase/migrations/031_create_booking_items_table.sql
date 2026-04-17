-- Create booking_items table for multi-listing bookings (2 skis feature)
-- This allows one booking_request to have multiple listings (e.g., 2 jet skis)

CREATE TABLE IF NOT EXISTS booking_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_request_id UUID NOT NULL REFERENCES booking_requests(id) ON DELETE CASCADE,
  listing_id TEXT NOT NULL,
  listing_name TEXT,
  listing_description TEXT,
  listing_photos JSONB,
  price_per_hour DECIMAL,
  total_price DECIMAL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create indexes for efficient queries
CREATE INDEX IF NOT EXISTS idx_booking_items_booking_request_id ON booking_items(booking_request_id);
CREATE INDEX IF NOT EXISTS idx_booking_items_listing_id ON booking_items(listing_id);

-- Enable RLS
ALTER TABLE booking_items ENABLE ROW LEVEL SECURITY;

-- Policy: Anyone can read booking items (for booking details)
CREATE POLICY "Anyone can read booking items" ON booking_items
  FOR SELECT USING (true);

-- Policy: Authenticated users can create booking items
CREATE POLICY "Authenticated users can create booking items" ON booking_items
  FOR INSERT WITH CHECK (true);

-- Policy: Users can update booking items
CREATE POLICY "Users can update booking items" ON booking_items
  FOR UPDATE USING (true);

-- Policy: Users can delete booking items
CREATE POLICY "Users can delete booking items" ON booking_items
  FOR DELETE USING (true);

-- Function to automatically update updated_at
CREATE OR REPLACE FUNCTION update_booking_items_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update updated_at
DROP TRIGGER IF EXISTS update_booking_items_updated_at ON booking_items;
CREATE TRIGGER update_booking_items_updated_at
  BEFORE UPDATE ON booking_items
  FOR EACH ROW
  EXECUTE FUNCTION update_booking_items_updated_at();

-- Comment on table
COMMENT ON TABLE booking_items IS 'Stores multiple listings per booking request (for 2 skis / family ride feature)';
COMMENT ON COLUMN booking_items.booking_request_id IS 'References the parent booking_request';
COMMENT ON COLUMN booking_items.listing_id IS 'The owner_listings.id for this item';

