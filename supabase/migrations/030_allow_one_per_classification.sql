-- Update set_listing_online function to allow one listing per classification online
-- You can have 1 Standard, 1 Grande, and 1 Lux online at the same time
-- But you can also have multiple of the same classification (e.g., 2 Grande)
-- The limit is 1 per classification, but you can have multiple of the same classification

CREATE OR REPLACE FUNCTION set_listing_online(p_listing_id TEXT)
RETURNS JSON AS $$
DECLARE
  v_owner_id UUID;
  v_listing_name TEXT;
  v_listing_tier TEXT;
  v_online_count_same_tier INTEGER;
  v_max_per_tier INTEGER := 1; -- Limit per classification (only 1 of each tier)
BEGIN
  -- Get current user's ID
  v_owner_id := auth.uid();
  
  IF v_owner_id IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'User not authenticated'
    );
  END IF;

  -- Verify the listing belongs to the current user and get its tier
  SELECT name, tier INTO v_listing_name, v_listing_tier
  FROM owner_listings
  WHERE id = p_listing_id AND owner_id = v_owner_id;

  IF v_listing_name IS NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Listing not found or access denied'
    );
  END IF;

  -- If listing has no tier, treat it as 'standard'
  IF v_listing_tier IS NULL THEN
    v_listing_tier := 'standard';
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

  -- Count how many listings of the same tier are currently online for this owner
  SELECT COUNT(*) INTO v_online_count_same_tier
  FROM owner_listings
  WHERE owner_id = v_owner_id 
    AND is_online = true 
    AND COALESCE(tier, 'standard') = v_listing_tier;

  -- If already at max for this tier, return error
  IF v_online_count_same_tier >= v_max_per_tier THEN
    RETURN json_build_object(
      'success', false,
      'error', format('You can only have %s %s listing(s) online at a time. Please turn another %s listing offline first.', 
        v_max_per_tier, 
        CASE v_listing_tier 
          WHEN 'grande' THEN 'Grande' 
          WHEN 'lux' THEN 'Luxe' 
          ELSE 'Standard' 
        END,
        CASE v_listing_tier 
          WHEN 'grande' THEN 'Grande' 
          WHEN 'lux' THEN 'Luxe' 
          ELSE 'Standard' 
        END)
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
    'tier', v_listing_tier,
    'online_count_same_tier', v_online_count_same_tier + 1
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Update comment
COMMENT ON FUNCTION set_listing_online(TEXT) IS 'Sets a listing online. Allows 1 listing per classification (Standard, Grande, Lux) online at a time per owner.';
COMMENT ON COLUMN owner_listings.is_online IS 'Whether this listing is currently online (1 per classification per owner can be online at a time)';

