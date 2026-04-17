-- Add instant_book_enabled column to owner_listings table
-- This allows owners to enable/disable instant booking for their listings

ALTER TABLE owner_listings
  ADD COLUMN IF NOT EXISTS instant_book_enabled BOOLEAN DEFAULT true;

-- Create index for efficient filtering
CREATE INDEX IF NOT EXISTS idx_owner_listings_instant_book_enabled 
  ON owner_listings(instant_book_enabled) 
  WHERE instant_book_enabled = true;

-- Update existing listings to have instant booking enabled by default
UPDATE owner_listings
SET instant_book_enabled = true
WHERE instant_book_enabled IS NULL;

-- Comment
COMMENT ON COLUMN owner_listings.instant_book_enabled IS 'If true, this listing can be booked instantly without owner approval. Defaults to true for all existing listings.';

