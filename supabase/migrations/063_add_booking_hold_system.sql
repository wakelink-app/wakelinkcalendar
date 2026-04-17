-- Add booking hold system for instant booking checkout
-- Prevents double-booking during checkout process

-- Add 'hold' status to booking_requests status constraint
ALTER TABLE booking_requests
  DROP CONSTRAINT IF EXISTS booking_requests_status_check;

ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_status_check 
  CHECK (status IN (
    'SEARCHING',
    'OWNER_LOCKED',
    'OWNER_SENT_OFFER',
    'RENTER_ACCEPTED',
    'DETAILS_SENT',
    'DOC_SIGNED',
    'COMPLETED',
    'CANCELLED',
    'REJECTED',
    'CONFIRMED',
    'hold',  -- New: temporary hold during checkout
    'expired'
  ));

-- Create index for holds (for availability filtering)
-- Note: We can't use NOW() in index predicate (not immutable), so we filter by expires_at in queries
CREATE INDEX IF NOT EXISTS idx_booking_requests_holds 
  ON booking_requests(listing_id, start_time, end_time, expires_at) 
  WHERE status = 'hold';

-- Create index for confirmed bookings (for availability filtering)
CREATE INDEX IF NOT EXISTS idx_booking_requests_confirmed 
  ON booking_requests(listing_id, start_time, end_time) 
  WHERE status IN ('CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED');

-- Function to create a booking hold (prevents double-booking during checkout)
CREATE OR REPLACE FUNCTION create_booking_hold(
  p_listing_id TEXT,
  p_renter_id TEXT,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ,
  p_pickup_latitude NUMERIC DEFAULT NULL,
  p_pickup_longitude NUMERIC DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_hold_id UUID;
  v_expires_at TIMESTAMPTZ;
  v_conflict_exists BOOLEAN;
BEGIN
  -- Validate inputs
  IF p_listing_id IS NULL OR p_renter_id IS NULL OR p_start_time IS NULL OR p_end_time IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Missing required parameters'
    );
  END IF;

  -- Validate time window
  IF p_end_time <= p_start_time THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'End time must be after start time'
    );
  END IF;

  -- Set hold expiration (10 minutes from now)
  v_expires_at := NOW() + INTERVAL '10 minutes';

  -- Check for conflicts: existing holds or confirmed bookings
  SELECT EXISTS (
    SELECT 1
    FROM booking_requests br
    WHERE br.listing_id = p_listing_id
      AND br.status IN ('hold', 'CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED')
      AND br.start_time IS NOT NULL
      AND br.end_time IS NOT NULL
      AND (
        -- Hold hasn't expired yet
        (br.status = 'hold' AND br.expires_at > NOW())
        OR
        -- Confirmed booking overlaps
        (br.status IN ('CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED'))
      )
      -- Overlap check: booking.start < desiredEnd AND booking.end > desiredStart
      AND (br.start_time::TEXT)::TIMESTAMPTZ < p_end_time
      AND (br.end_time::TEXT)::TIMESTAMPTZ > p_start_time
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
        AND (
          (br.status = 'hold' AND br.expires_at > NOW())
          OR
          (br.status IN ('CONFIRMED', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED'))
        )
        AND (br.start_time::TEXT)::TIMESTAMPTZ < p_end_time
        AND (br.end_time::TEXT)::TIMESTAMPTZ > p_start_time
    ) INTO v_conflict_exists;
  END IF;

  -- If conflict exists, return error
  IF v_conflict_exists THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'That time just got booked. Pick another time.'
    );
  END IF;

  -- Create hold
  v_hold_id := gen_random_uuid();

  INSERT INTO booking_requests (
    id,
    renter_id,
    listing_id,
    status,
    start_time,
    end_time,
    expires_at,
    pickup_latitude,
    pickup_longitude,
    created_at,
    updated_at
  ) VALUES (
    v_hold_id,
    p_renter_id,
    p_listing_id,
    'hold',
    p_start_time,
    p_end_time,
    v_expires_at,
    p_pickup_latitude,
    p_pickup_longitude,
    NOW(),
    NOW()
  );

  RETURN jsonb_build_object(
    'success', true,
    'hold_id', v_hold_id,
    'expires_at', v_expires_at
  );

EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'Error in create_booking_hold: %', SQLERRM;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Failed to create booking hold: ' || SQLERRM
    );
END;
$$;

-- Function to finalize booking from hold (convert hold to confirmed)
CREATE OR REPLACE FUNCTION finalize_booking_from_hold(
  p_hold_id UUID,
  p_payment_intent_id TEXT,
  p_total_price NUMERIC,
  p_renter_name TEXT DEFAULT NULL,
  p_pickup_address TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_booking RECORD;
  v_owner_id TEXT;
BEGIN
  -- Get hold details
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
    AND br.status = 'hold'
    AND br.expires_at > NOW();

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Hold not found or expired'
    );
  END IF;

  v_owner_id := v_booking.owner_id;

  -- Calculate hours
  DECLARE
    v_hours NUMERIC;
  BEGIN
    v_hours := EXTRACT(EPOCH FROM ((v_booking.end_time::TEXT)::TIMESTAMPTZ - (v_booking.start_time::TEXT)::TIMESTAMPTZ)) / 3600;
  END;

  -- Update hold to confirmed status
  UPDATE booking_requests
  SET 
    status = 'CONFIRMED',
    claimed_by_owner_id = v_owner_id,
    payment_intent_id = p_payment_intent_id,
    total_price = p_total_price,
    renter_name = COALESCE(p_renter_name, renter_name),
    address = COALESCE(p_pickup_address, address),
    expires_at = NULL, -- Remove expiration for confirmed bookings
    updated_at = NOW()
  WHERE id = p_hold_id;

  -- Create owner notification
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

  RETURN jsonb_build_object(
    'success', true,
    'booking_id', p_hold_id,
    'owner_id', v_owner_id
  );

EXCEPTION
  WHEN OTHERS THEN
    RAISE WARNING 'Error in finalize_booking_from_hold: %', SQLERRM;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Failed to finalize booking: ' || SQLERRM
    );
END;
$$;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION create_booking_hold(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, NUMERIC, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION create_booking_hold(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, NUMERIC, NUMERIC) TO anon;
GRANT EXECUTE ON FUNCTION finalize_booking_from_hold(UUID, TEXT, NUMERIC, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION finalize_booking_from_hold(UUID, TEXT, NUMERIC, TEXT, TEXT) TO anon;

-- Comment on functions
COMMENT ON FUNCTION create_booking_hold IS 'Creates a temporary booking hold (10 min expiration) to prevent double-booking during checkout. Returns error if time slot is already booked or held.';
COMMENT ON FUNCTION finalize_booking_from_hold IS 'Converts a booking hold to a confirmed booking after payment. Updates status to CONFIRMED and notifies owner.';

