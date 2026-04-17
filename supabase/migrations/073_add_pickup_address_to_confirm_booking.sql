-- Add pickup address, latitude, and longitude to confirm_booking function
-- This ensures the address is saved when booking is confirmed

-- Drop all existing overloads of confirm_booking to avoid ambiguity
-- CASCADE will drop dependent objects if any exist
DROP FUNCTION IF EXISTS confirm_booking CASCADE;

CREATE OR REPLACE FUNCTION confirm_booking(
  p_hold_id UUID,
  p_payment_intent_id TEXT DEFAULT NULL,
  p_pickup_address TEXT DEFAULT NULL,
  p_pickup_latitude NUMERIC DEFAULT NULL,
  p_pickup_longitude NUMERIC DEFAULT NULL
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
  IF p_hold_id IS NULL THEN
    RAISE EXCEPTION 'missing_required_parameters' USING MESSAGE = 'Missing required parameter: hold_id';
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
    b.stripe_payment_intent_id,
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

  -- Verify payment intent ID matches (if both are provided)
  IF p_payment_intent_id IS NOT NULL 
     AND v_booking.stripe_payment_intent_id IS NOT NULL 
     AND v_booking.stripe_payment_intent_id != p_payment_intent_id THEN
    RAISE EXCEPTION 'payment_intent_mismatch' USING MESSAGE = 'Payment intent ID does not match the hold';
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
  -- Save pickup address and coordinates if provided
  UPDATE bookings
  SET 
    status = 'confirmed',
    stripe_payment_intent_id = COALESCE(p_payment_intent_id, stripe_payment_intent_id),  -- Only update if provided
    total_price = v_total_price,
    pickup_address = COALESCE(p_pickup_address, pickup_address),
    pickup_latitude = COALESCE(p_pickup_latitude, pickup_latitude),
    pickup_longitude = COALESCE(p_pickup_longitude, pickup_longitude),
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
  -- Wrap in exception handler to gracefully handle missing table
  BEGIN
    INSERT INTO owner_notifications (
      owner_id,
      booking_request_id,
      type,
      title,
      message,
      read,
      created_at
    ) VALUES (
      v_owner_id,
      p_hold_id::TEXT,  -- Use booking ID as reference
      'BOOKING_CONFIRMED',
      'New Booking Confirmed',
      'A new instant booking has been confirmed',
      false,
      NOW()
    );
  EXCEPTION
    WHEN undefined_table THEN
      -- Table doesn't exist, silently skip notification
      NULL;
    WHEN OTHERS THEN
      -- Any other error with notifications, log but don't fail the booking
      RAISE WARNING 'Could not create owner notification: %', SQLERRM;
  END;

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

-- Grant execute permissions (needed after DROP CASCADE)
-- With default parameters, we grant on the full signature
-- PostgreSQL will handle calls with fewer parameters automatically
GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT, TEXT, NUMERIC, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT, TEXT, NUMERIC, NUMERIC) TO anon;

-- Update comment
COMMENT ON FUNCTION confirm_booking IS 'Converts a booking hold to a confirmed booking after payment using bookings table. Saves pickup address and coordinates if provided. Verifies hold ownership, expiration, and updates status to confirmed. Returns booking_id on success.';

