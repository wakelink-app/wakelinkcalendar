-- Update set_listing_online function to allow ALL listings to be online
-- No limits - owners can have unlimited listings online at the same time
-- This allows all listings to automatically be online when owner hub toggle is on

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

  -- Check if listing is already online
  IF EXISTS (SELECT 1 FROM owner_listings WHERE id = p_listing_id AND is_online = true) THEN
    RETURN json_build_object(
      'success', true,
      'listing_id', p_listing_id,
      'listing_name', v_listing_name,
      'owner_id', v_owner_id,
      'message', 'Listing is already online'
    );
  END IF;

  -- Turn the selected listing online (no constraints - allow unlimited)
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

-- Update comment
COMMENT ON FUNCTION set_listing_online(TEXT) IS 'Sets a listing online. No limits - owners can have unlimited listings online at the same time.';
COMMENT ON COLUMN owner_listings.is_online IS 'Whether this listing is currently online (unlimited listings can be online at a time)';
