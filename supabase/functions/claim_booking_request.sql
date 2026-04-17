-- Atomic claim function with row locking
CREATE OR REPLACE FUNCTION claim_booking_request(
  p_request_id UUID,
  p_owner_id TEXT
)
RETURNS JSON AS $$
DECLARE
  v_request booking_requests%ROWTYPE;
  v_result JSON;
BEGIN
  -- Lock the row for update to prevent race conditions
  SELECT * INTO v_request
  FROM booking_requests
  WHERE id = p_request_id
  FOR UPDATE;
  
  -- Check if request exists
  IF NOT FOUND THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Request not found'
    );
  END IF;
  
  -- Check if already claimed
  IF v_request.claimed_by_owner_id IS NOT NULL THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Request already claimed by another owner',
      'claimed_by', v_request.claimed_by_owner_id
    );
  END IF;
  
  -- Check if expired - check both status and expires_at timestamp
  -- This ensures we catch expired requests even if expire_old_requests() hasn't run yet
  IF v_request.status = 'expired' OR (v_request.expires_at IS NOT NULL AND v_request.expires_at < NOW()) THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Request has expired'
    );
  END IF;
  
  -- Check if status is pending or SEARCHING (new state system)
  IF v_request.status NOT IN ('pending', 'SEARCHING') THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Request is not available for claiming',
      'current_status', v_request.status
    );
  END IF;
  
  -- Claim the request atomically
  UPDATE booking_requests
  SET 
    claimed_by_owner_id = p_owner_id,
    status = CASE 
      WHEN v_request.status = 'SEARCHING' THEN 'OWNER_LOCKED'
      ELSE 'claimed'  -- backward compatibility with 'pending' status
    END,
    updated_at = NOW()
  WHERE id = p_request_id;
  
  -- Return success with request data
  RETURN json_build_object(
    'success', true,
    'request_id', p_request_id,
    'owner_id', p_owner_id,
    'renter_id', v_request.renter_id,
    'renter_name', v_request.renter_name,
    'hours', v_request.hours
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

