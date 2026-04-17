-- Fix COALESCE type mismatch in confirm_booking function
-- deposit_amount_cents was trying to COALESCE with p_deposit_payment_intent_id (TEXT) which caused type error

DROP FUNCTION IF EXISTS confirm_booking CASCADE;

CREATE OR REPLACE FUNCTION confirm_booking(
  p_hold_id UUID,
  p_payment_intent_id TEXT DEFAULT NULL,
  p_deposit_payment_intent_id TEXT DEFAULT NULL,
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
  v_error_message TEXT;
  v_step TEXT;
  v_hours NUMERIC;
BEGIN
  -- Validate inputs
  IF p_hold_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Missing required parameter: hold_id',
      'step', 'validation'
    );
  END IF;

  -- Get current user ID (must be authenticated)
  v_renter_id := auth.uid()::TEXT;
  IF v_renter_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'User must be authenticated',
      'step', 'authentication'
    );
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
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Hold not found, expired, or you do not have permission',
      'step', 'find_hold'
    );
  END IF;

  -- Verify payment intent ID matches (if both are provided)
  IF p_payment_intent_id IS NOT NULL 
     AND v_booking.stripe_payment_intent_id IS NOT NULL 
     AND v_booking.stripe_payment_intent_id != p_payment_intent_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Payment intent ID does not match the hold',
      'step', 'verify_payment_intent'
    );
  END IF;

  v_owner_id := v_booking.owner_id;

  -- Calculate total price (duration derived from start_time and end_time)
  v_hours := EXTRACT(EPOCH FROM (v_booking.end_time - v_booking.start_time)) / 3600;
  v_total_price := CAST(v_booking.price_per_hour AS NUMERIC) * v_hours;

  -- ATOMIC UPDATE: Convert hold to confirmed in bookings table
  -- Save pickup address, coordinates, and deposit PaymentIntent ID if provided
  BEGIN
    UPDATE bookings
    SET 
      status = 'confirmed',
      stripe_payment_intent_id = COALESCE(p_payment_intent_id, stripe_payment_intent_id),  -- TEXT: Only update if provided
      deposit_payment_intent_id = COALESCE(p_deposit_payment_intent_id, deposit_payment_intent_id),  -- TEXT: Store deposit PaymentIntent
      deposit_amount_cents = CASE 
        WHEN p_deposit_payment_intent_id IS NOT NULL THEN 50  -- INTEGER: $0.50 in cents (current deposit amount)
        ELSE deposit_amount_cents  -- INTEGER: Keep existing value if no new deposit
      END,
      total_price = v_total_price,  -- NUMERIC
      pickup_address = COALESCE(p_pickup_address, pickup_address),  -- TEXT
      pickup_latitude = COALESCE(p_pickup_latitude, pickup_latitude),  -- NUMERIC
      pickup_longitude = COALESCE(p_pickup_longitude, pickup_longitude),  -- NUMERIC
      expires_at = NULL,  -- Remove expiration for confirmed bookings
      updated_at = NOW()
    WHERE id = p_hold_id
      AND renter_id = v_renter_id  -- Double-check ownership
      AND status = 'hold'  -- Ensure still a hold
      AND expires_at > NOW();  -- Ensure not expired

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Failed to confirm booking: hold may have expired or been modified',
        'step', 'update_booking'
      );
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      RETURN jsonb_build_object(
        'success', false,
        'error', 'Error updating booking: ' || SQLERRM,
        'step', 'update_booking'
      );
  END;

  -- Create owner notification (if table exists)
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
      p_hold_id::TEXT,
      'BOOKING_CONFIRMED',
      'New Booking Confirmed',
      'A new instant booking has been confirmed',
      false,
      NOW()
    );
  EXCEPTION
    WHEN undefined_table THEN
      NULL;
    WHEN OTHERS THEN
      RAISE WARNING 'Could not create owner notification: %', SQLERRM;
  END;

  -- Return success with booking_id
  RETURN jsonb_build_object(
    'success', true,
    'booking_id', p_hold_id,
    'total_price', v_total_price,
    'owner_id', v_owner_id
  );

EXCEPTION
  WHEN OTHERS THEN
    -- Log error and return failure with step information
    -- Check error message to determine which step failed
    v_error_message := SQLERRM;
    v_step := 'unknown';
    
    -- Determine step based on error message
    IF v_error_message LIKE '%Missing required parameter%' OR v_error_message LIKE '%missing_required_parameters%' THEN
      v_step := 'validation';
    ELSIF v_error_message LIKE '%User must be authenticated%' OR v_error_message LIKE '%unauthorized%' THEN
      v_step := 'authentication';
    ELSIF v_error_message LIKE '%Hold not found%' OR v_error_message LIKE '%hold_not_found%' OR v_error_message LIKE '%expired%' THEN
      v_step := 'find_hold';
    ELSIF v_error_message LIKE '%Payment intent ID does not match%' OR v_error_message LIKE '%payment_intent_mismatch%' THEN
      v_step := 'verify_payment_intent';
    ELSIF v_error_message LIKE '%Failed to confirm booking%' OR v_error_message LIKE '%hold_update_failed%' OR v_error_message LIKE '%update_booking_failed%' OR v_error_message LIKE '%Error updating booking%' OR v_error_message LIKE '%COALESCE%' THEN
      v_step := 'update_booking';
    END IF;
    
    RAISE WARNING 'Error in confirm_booking (step: %): %', v_step, v_error_message;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Failed to confirm booking: ' || v_error_message,
      'step', v_step
    );
END;
$$;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC) TO anon;

-- Comment on function
COMMENT ON FUNCTION confirm_booking IS 'Atomically confirms a booking from hold. Accepts booking payment intent and deposit payment intent. Stores deposit PaymentIntent ID for damage claims. Fixed COALESCE type mismatch.';

