-- Atomic function to accept a booking request
-- Validates deadline, re-checks eligibility, and atomically claims the request
-- Prevents race conditions and double-acceptance

CREATE OR REPLACE FUNCTION accept_booking_request(
  p_request_id UUID,
  p_owner_id TEXT,
  p_listing_ids TEXT[] DEFAULT NULL -- Array of listing IDs for multi-listing bookings
)
RETURNS JSON AS $$
DECLARE
  v_request booking_requests%ROWTYPE;
  v_now TIMESTAMPTZ := NOW();
  v_result JSON;
  v_eligible_count INTEGER;
BEGIN
  -- Lock the request row for update
  SELECT * INTO v_request
  FROM booking_requests
  WHERE id = p_request_id
  FOR UPDATE;
  
  -- Check if request exists
  IF NOT FOUND THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Booking request not found'
    );
  END IF;
  
  -- Check if request is still open (SEARCHING status)
  IF v_request.status != 'SEARCHING' THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Request is already %s', v_request.status)
    );
  END IF;
  
  -- Check if request is already claimed
  IF v_request.claimed_by_owner_id IS NOT NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', format('Request already claimed by owner %s', v_request.claimed_by_owner_id)
    );
  END IF;
  
  -- Check if accept deadline has passed (only for small radius stage)
  IF v_request.radius_stage = 'small' AND v_request.accept_deadline_at IS NOT NULL THEN
    IF v_now > v_request.accept_deadline_at THEN
      RETURN json_build_object(
        'success', false,
        'error', 'Accept deadline has passed. Request may be escalated to big radius.'
      );
    END IF;
  END IF;
  
  -- Re-check eligibility: verify owner has available listings matching tier/time/quantity
  -- This prevents accepting if availability changed since notification was sent
  IF v_request.start_time IS NOT NULL AND v_request.end_time IS NOT NULL THEN
    -- Determine tier and quantity from jet_ski_type
    DECLARE
      v_tier_requested TEXT := NULL;
      v_quantity_requested INTEGER := 1;
    BEGIN
      IF v_request.jet_ski_type = 'two-skis' THEN
        v_quantity_requested := 2;
        v_tier_requested := NULL; -- Any tier for two-skis
      ELSIF v_request.jet_ski_type = 'wakelink-lux' THEN
        v_tier_requested := 'lux';
        v_quantity_requested := 1;
      ELSIF v_request.jet_ski_type = 'wakelink-grande' THEN
        v_tier_requested := 'grande';
        v_quantity_requested := 1;
      ELSE
        v_tier_requested := 'standard';
        v_quantity_requested := 1;
      END IF;
      
      -- Check if owner is still eligible using the eligibility function
      SELECT COUNT(*) INTO v_eligible_count
      FROM get_eligible_owners_for_request(
        v_request.start_time::TIMESTAMPTZ,
        v_request.end_time::TIMESTAMPTZ,
        v_tier_requested,
        v_quantity_requested,
        v_request.renter_latitude,
        v_request.renter_longitude,
        CASE 
          WHEN v_request.radius_stage = 'small' THEN 11265 -- 7 miles in meters
          WHEN v_request.radius_stage = 'big' THEN 24140 -- 15 miles in meters
          ELSE NULL
        END
      )
      WHERE owner_id = p_owner_id;
      
      IF v_eligible_count = 0 THEN
        RETURN json_build_object(
          'success', false,
          'error', 'Owner no longer eligible. Availability may have changed or listings are outside radius.'
        );
      END IF;
    END;
  END IF;
  
  -- Atomically claim the request
  UPDATE booking_requests
  SET 
    claimed_by_owner_id = p_owner_id,
    status = 'OWNER_LOCKED',
    updated_at = v_now
  WHERE id = p_request_id
    AND status = 'SEARCHING'
    AND claimed_by_owner_id IS NULL;
  
  -- Check if update succeeded (row count = 1)
  IF NOT FOUND THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Failed to claim request. It may have been claimed by another owner.'
    );
  END IF;
  
  -- Return success
  RETURN json_build_object(
    'success', true,
    'request_id', p_request_id,
    'status', 'OWNER_LOCKED',
    'owner_id', p_owner_id
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Comment on function
COMMENT ON FUNCTION accept_booking_request IS 'Atomically accepts a booking request. Validates deadline, re-checks eligibility, and prevents race conditions. Returns JSON with success status and error message if failed.';

-- Grant execute permission
GRANT EXECUTE ON FUNCTION accept_booking_request TO authenticated;
GRANT EXECUTE ON FUNCTION accept_booking_request TO anon;

