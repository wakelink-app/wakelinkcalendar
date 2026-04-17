-- Update reserve_slot and confirm_booking to use bookings table (not booking_requests)
-- Instant Book must use dedicated bookings table

-- Function 1: Reserve a time slot atomically (UPDATED to use bookings table)
CREATE OR REPLACE FUNCTION reserve_slot(
  p_listing_id TEXT,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_hold_id UUID;
  v_expires_at TIMESTAMPTZ;
  v_renter_id TEXT;
  v_owner_id TEXT;
  v_conflict_exists BOOLEAN;
BEGIN
  -- Validate inputs
  IF p_listing_id IS NULL OR p_start_time IS NULL OR p_end_time IS NULL THEN
    RAISE EXCEPTION 'missing_required_parameters' USING MESSAGE = 'Missing required parameters: listing_id, start_time, end_time';
  END IF;

  -- Validate time window
  IF p_end_time <= p_start_time THEN
    RAISE EXCEPTION 'invalid_time_window' USING MESSAGE = 'End time must be after start time';
  END IF;

  -- Get current user ID (must be authenticated)
  v_renter_id := auth.uid()::TEXT;
  IF v_renter_id IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING MESSAGE = 'User must be authenticated';
  END IF;

  -- Get owner_id from listing
  SELECT owner_id INTO v_owner_id
  FROM owner_listings
  WHERE id = p_listing_id;

  IF v_owner_id IS NULL THEN
    RAISE EXCEPTION 'listing_not_found' USING MESSAGE = 'Listing not found';
  END IF;

  -- Set hold expiration (10 minutes from now)
  v_expires_at := NOW() + INTERVAL '10 minutes';

  -- ATOMIC CHECK: Check for blocking overlaps in bookings table
  -- Blocking conditions:
  -- 1. status='confirmed' (any confirmed booking)
  -- 2. status='hold' AND expires_at > NOW() (active hold)
  SELECT EXISTS (
    SELECT 1
    FROM bookings b
    WHERE b.listing_id = p_listing_id
      AND b.status IN ('hold', 'confirmed')
      -- Overlap condition: requested_start < existing_end AND requested_end > existing_start
      AND b.start_time < p_end_time
      AND b.end_time > p_start_time
      -- Blocking condition: confirmed OR active hold
      AND (
        b.status = 'confirmed'
        OR
        (b.status = 'hold' AND b.expires_at IS NOT NULL AND b.expires_at > NOW())
      )
  ) INTO v_conflict_exists;

  -- If conflict exists, raise exception
  IF v_conflict_exists THEN
    RAISE EXCEPTION 'slot_not_available' USING MESSAGE = 'That time just got booked. Pick another time.';
  END IF;

  -- ATOMIC INSERT: Create hold in bookings table
  v_hold_id := gen_random_uuid();

  INSERT INTO bookings (
    id,
    listing_id,
    renter_id,
    owner_id,
    start_time,
    end_time,
    status,
    expires_at,
    created_at,
    updated_at
  ) VALUES (
    v_hold_id,
    p_listing_id,
    v_renter_id,
    v_owner_id,
    p_start_time,
    p_end_time,
    'hold',
    v_expires_at,
    NOW(),
    NOW()
  );

  -- Return success with hold_id and expires_at
  RETURN jsonb_build_object(
    'success', true,
    'hold_id', v_hold_id,
    'expires_at', v_expires_at
  );

EXCEPTION
  WHEN OTHERS THEN
    -- Re-raise known exceptions
    IF SQLSTATE = 'P0001' THEN
      RAISE;
    END IF;
    -- Log and return error for unknown exceptions
    RAISE WARNING 'Error in reserve_slot: %', SQLERRM;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Failed to reserve slot: ' || SQLERRM
    );
END;
$$;

-- Function 2: Confirm booking from hold (UPDATED to use bookings table)
CREATE OR REPLACE FUNCTION confirm_booking(
  p_hold_id UUID,
  p_payment_intent_id TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_booking RECORD;
  v_owner_id TEXT;
  v_total_price NUMERIC;
  v_renter_id TEXT;
BEGIN
  -- Validate inputs
  IF p_hold_id IS NULL OR p_payment_intent_id IS NULL THEN
    RAISE EXCEPTION 'missing_required_parameters' USING MESSAGE = 'Missing required parameters: hold_id, payment_intent_id';
  END IF;

  -- Get current user ID (must be authenticated)
  v_renter_id := auth.uid()::TEXT;
  IF v_renter_id IS NULL THEN
    RAISE EXCEPTION 'unauthorized' USING MESSAGE = 'User must be authenticated';
  END IF;

  -- Get hold details and verify ownership from bookings table
  SELECT 
    b.id,
    b.renter_id,
    b.listing_id,
    b.owner_id,
    b.start_time,
    b.end_time,
    ol.price_per_hour
  INTO v_booking
  FROM bookings b
  JOIN owner_listings ol ON ol.id = b.listing_id
  WHERE b.id = p_hold_id
    AND b.renter_id = v_renter_id  -- Ensure user owns this hold
    AND b.status = 'hold'
    AND b.expires_at > NOW();  -- Ensure hold hasn't expired

  IF NOT FOUND THEN
    RAISE EXCEPTION 'hold_not_found' USING MESSAGE = 'Hold not found, expired, or you do not have permission';
  END IF;

  v_owner_id := v_booking.owner_id;

  -- Calculate total price (duration derived from start_time and end_time)
  DECLARE
    v_hours NUMERIC;
  BEGIN
    v_hours := EXTRACT(EPOCH FROM (v_booking.end_time - v_booking.start_time)) / 3600;
    v_total_price := CAST(v_booking.price_per_hour AS NUMERIC) * v_hours;
  END;

  -- ATOMIC UPDATE: Convert hold to confirmed in bookings table
  UPDATE bookings
  SET 
    status = 'confirmed',
    stripe_payment_intent_id = p_payment_intent_id,
    total_price = v_total_price,
    expires_at = NULL,  -- Remove expiration for confirmed bookings
    updated_at = NOW()
  WHERE id = p_hold_id
    AND renter_id = v_renter_id  -- Double-check ownership
    AND status = 'hold'  -- Ensure still a hold
    AND expires_at > NOW();  -- Ensure not expired

  IF NOT FOUND THEN
    RAISE EXCEPTION 'hold_update_failed' USING MESSAGE = 'Failed to confirm booking: hold may have expired or been modified';
  END IF;

  -- Create owner notification (if table exists)
  INSERT INTO owner_notifications (
    owner_id,
    booking_request_id,
    type,
    title,
    message,
    read,
    created_at
  )
  SELECT 
    v_owner_id,
    p_hold_id::TEXT,  -- Use booking ID as reference
    'BOOKING_CONFIRMED',
    'New Booking Confirmed',
    'A new instant booking has been confirmed',
    false,
    NOW()
  WHERE EXISTS (
    SELECT 1 FROM information_schema.tables 
    WHERE table_name = 'owner_notifications'
  );

  -- Return success with booking_id
  RETURN jsonb_build_object(
    'success', true,
    'booking_id', p_hold_id,
    'owner_id', v_owner_id,
    'total_price', v_total_price
  );

EXCEPTION
  WHEN OTHERS THEN
    -- Re-raise known exceptions
    IF SQLSTATE = 'P0001' THEN
      RAISE;
    END IF;
    -- Log and return error for unknown exceptions
    RAISE WARNING 'Error in confirm_booking: %', SQLERRM;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Failed to confirm booking: ' || SQLERRM
    );
END;
$$;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION reserve_slot(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;
GRANT EXECUTE ON FUNCTION reserve_slot(TEXT, TIMESTAMPTZ, TIMESTAMPTZ) TO anon;
GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT) TO anon;

-- Comment on functions
COMMENT ON FUNCTION reserve_slot IS 'Atomically reserves a time slot for a listing using bookings table. Creates a hold (status=hold, expires in 10 min) if slot is available. Raises exception if slot is already booked or held. Returns hold_id and expires_at on success.';
COMMENT ON FUNCTION confirm_booking IS 'Converts a booking hold to a confirmed booking after payment using bookings table. Verifies hold ownership, expiration, and updates status to confirmed. Returns booking_id on success.';

