-- Update set_listing_online function to allow up to 2 listings online at a time
-- Instead of turning all other listings offline, check if there are already 2 online

CREATE OR REPLACE FUNCTION set_listing_online(p_listing_id TEXT)
RETURNS JSON AS $$
DECLARE
  v_owner_id UUID;
  v_listing_name TEXT;
  v_online_count INTEGER;
  v_max_online INTEGER := 2;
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

  -- Count how many listings are currently online for this owner
  SELECT COUNT(*) INTO v_online_count
  FROM owner_listings
  WHERE owner_id = v_owner_id AND is_online = true;

  -- If already at max, return error
  IF v_online_count >= v_max_online THEN
    RETURN json_build_object(
      'success', false,
      'error', format('You can only have %s listings online at a time. Please turn another listing offline first.', v_max_online)
    );
  END IF;

  -- Turn the selected listing online
  UPDATE owner_listings
  SET 
    is_online = true,
    online_started_at = NOW()
  WHERE id = p_listing_id AND owner_id = v_owner_id;

  RETURN json_build_object(
    'success', true,
    'listing_id', p_listing_id,
    'listing_name', v_listing_name,
    'owner_id', v_owner_id,
    'online_count', v_online_count + 1
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Update comment
COMMENT ON FUNCTION set_listing_online(TEXT) IS 'Sets a listing online. Allows up to 2 listings online at a time per owner.';
COMMENT ON COLUMN owner_listings.is_online IS 'Whether this listing is currently online (up to 2 listings per owner can be online at a time)';


