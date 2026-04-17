-- Add online status columns to owner_listings table
-- This enables "only one listing online at a time" per owner

-- Add columns
ALTER TABLE owner_listings
  ADD COLUMN IF NOT EXISTS is_online BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS online_started_at TIMESTAMPTZ;

-- Create index for efficient queries of online listings
CREATE INDEX IF NOT EXISTS idx_owner_listings_is_online ON owner_listings(is_online) WHERE is_online = true;
CREATE INDEX IF NOT EXISTS idx_owner_listings_owner_online ON owner_listings(owner_id, is_online) WHERE is_online = true;

-- RPC Function: Set a listing online (automatically turns all other owner listings offline)
CREATE OR REPLACE FUNCTION set_listing_online(p_listing_id TEXT)
RETURNS JSON AS $$
DECLARE
  v_owner_id UUID;
  v_listing_name TEXT;
BEGIN
  -- Get current user's ID
  v_owner_id := auth.uid();
  
  IF v_owner_id IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'User not authenticated'
    );
  END IF;

  -- Verify the listing belongs to the current user
  SELECT name INTO v_listing_name
  FROM owner_listings
  WHERE id = p_listing_id AND owner_id = v_owner_id;

  IF v_listing_name IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Listing not found or access denied'
    );
  END IF;

  -- Atomically: Turn all owner's listings offline, then turn the selected one online
  UPDATE owner_listings
  SET 
    is_online = false,
    online_started_at = NULL
  WHERE owner_id = v_owner_id;

  UPDATE owner_listings
  SET 
    is_online = true,
    online_started_at = NOW()
  WHERE id = p_listing_id AND owner_id = v_owner_id;

  RETURN json_build_object(
    'success', true,
    'listing_id', p_listing_id,
    'listing_name', v_listing_name,
    'owner_id', v_owner_id
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- RPC Function: Set a listing offline
CREATE OR REPLACE FUNCTION set_listing_offline(p_listing_id TEXT)
RETURNS JSON AS $$
DECLARE
  v_owner_id UUID;
  v_listing_name TEXT;
BEGIN
  -- Get current user's ID
  v_owner_id := auth.uid();
  
  IF v_owner_id IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'User not authenticated'
    );
  END IF;

  -- Verify the listing belongs to the current user
  SELECT name INTO v_listing_name
  FROM owner_listings
  WHERE id = p_listing_id AND owner_id = v_owner_id;

  IF v_listing_name IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Listing not found or access denied'
    );
  END IF;

  -- Turn the listing offline
  UPDATE owner_listings
  SET 
    is_online = false,
    online_started_at = NULL
  WHERE id = p_listing_id AND owner_id = v_owner_id;

  RETURN json_build_object(
    'success', true,
    'listing_id', p_listing_id,
    'listing_name', v_listing_name,
    'owner_id', v_owner_id
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute permissions to authenticated users
GRANT EXECUTE ON FUNCTION set_listing_online(TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION set_listing_offline(TEXT) TO authenticated;

-- Comments
COMMENT ON COLUMN owner_listings.is_online IS 'Whether this listing is currently online (only one listing per owner can be online at a time)';
COMMENT ON COLUMN owner_listings.online_started_at IS 'Timestamp when this listing was set online';
COMMENT ON FUNCTION set_listing_online(TEXT) IS 'Atomically sets a listing online and turns all other owner listings offline';
COMMENT ON FUNCTION set_listing_offline(TEXT) IS 'Sets a listing offline';

