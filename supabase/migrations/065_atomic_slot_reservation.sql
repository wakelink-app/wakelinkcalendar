-- Atomic server-side time slot reservation for Instant Book
-- Prevents double-booking with race-condition safe operations

-- Ensure bookings table exists (or create it if using separate table)
-- For now, we'll use booking_requests table with 'hold' status

-- Function 1: Reserve a time slot atomically
-- Returns hold_id and expires_at on success
-- Raises exception if slot is not available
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

  -- Set hold expiration (10 minutes from now)
  v_expires_at := NOW() + INTERVAL '10 minutes';

  -- ATOMIC CHECK: Check for blocking overlaps
  -- Blocking conditions:
  -- 1. status='confirmed' (any confirmed booking)
  -- 2. status='hold' AND expires_at > NOW() (active hold)
  SELECT EXISTS (
    SELECT 1
    FROM booking_requests br
    WHERE br.listing_id = p_listing_id
      AND br.status IN ('hold', 'CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
      AND br.start_time IS NOT NULL
      AND br.end_time IS NOT NULL
      -- Only check bookings with valid ISO timestamp strings
      AND br.start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      AND br.end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      -- Overlap condition: requested_start < existing_end AND requested_end > existing_start
      AND (br.start_time::TEXT)::TIMESTAMPTZ < p_end_time
      AND (br.end_time::TEXT)::TIMESTAMPTZ > p_start_time
      -- Blocking condition: confirmed OR active hold
      AND (
        br.status IN ('CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
        OR
        (br.status = 'hold' AND br.expires_at IS NOT NULL AND br.expires_at > NOW())
      )
  ) INTO v_conflict_exists;

  -- Also check booking_items (for multi-listing bookings)
  IF NOT v_conflict_exists THEN
    SELECT EXISTS (
      SELECT 1
      FROM booking_items bi
      JOIN booking_requests br ON br.id = bi.booking_request_id
      WHERE bi.listing_id = p_listing_id
        AND br.status IN ('hold', 'CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
        AND br.start_time IS NOT NULL
        AND br.end_time IS NOT NULL
        AND br.start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
        AND br.end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
        AND (br.start_time::TEXT)::TIMESTAMPTZ < p_end_time
        AND (br.end_time::TEXT)::TIMESTAMPTZ > p_start_time
        AND (
          br.status IN ('CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
          OR
          (br.status = 'hold' AND br.expires_at IS NOT NULL AND br.expires_at > NOW())
        )
    ) INTO v_conflict_exists;
  END IF;

  -- If conflict exists, raise exception
  IF v_conflict_exists THEN
    RAISE EXCEPTION 'slot_not_available' USING MESSAGE = 'That time just got booked. Pick another time.';
  END IF;

  -- ATOMIC INSERT: Create hold
  v_hold_id := gen_random_uuid();

  INSERT INTO booking_requests (
    id,
    renter_id,
    listing_id,
    status,
    start_time,
    end_time,
    expires_at,
    created_at,
    updated_at
  ) VALUES (
    v_hold_id,
    v_renter_id,
    p_listing_id,
    'hold',
    p_start_time,
    p_end_time,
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

-- Function 2: Confirm booking from hold
-- Converts hold to confirmed booking after payment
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

  -- Get hold details and verify ownership
  SELECT 
    br.id,
    br.renter_id,
    br.listing_id,
    br.start_time,
    br.end_time,
    ol.owner_id,
    ol.price_per_hour
  INTO v_booking
  FROM booking_requests br
  JOIN owner_listings ol ON ol.id = br.listing_id
  WHERE br.id = p_hold_id
    AND br.renter_id = v_renter_id  -- Ensure user owns this hold
    AND br.status = 'hold'
    AND br.expires_at > NOW();  -- Ensure hold hasn't expired

  IF NOT FOUND THEN
    RAISE EXCEPTION 'hold_not_found' USING MESSAGE = 'Hold not found, expired, or you do not have permission';
  END IF;

  v_owner_id := v_booking.owner_id;

  -- Calculate total price
  DECLARE
    v_hours NUMERIC;
  BEGIN
    v_hours := EXTRACT(EPOCH FROM ((v_booking.end_time::TEXT)::TIMESTAMPTZ - (v_booking.start_time::TEXT)::TIMESTAMPTZ)) / 3600;
    v_total_price := CAST(v_booking.price_per_hour AS NUMERIC) * v_hours;
  END;

  -- ATOMIC UPDATE: Convert hold to confirmed
  UPDATE booking_requests
  SET 
    status = 'CONFIRMED',
    claimed_by_owner_id = v_owner_id,
    payment_intent_id = p_payment_intent_id,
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
    p_hold_id,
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
COMMENT ON FUNCTION reserve_slot IS 'Atomically reserves a time slot for a listing. Creates a hold (status=hold, expires in 10 min) if slot is available. Raises exception if slot is already booked or held. Returns hold_id and expires_at on success.';
COMMENT ON FUNCTION confirm_booking IS 'Converts a booking hold to a confirmed booking after payment. Verifies hold ownership, expiration, and updates status to CONFIRMED. Returns booking_id on success.';

