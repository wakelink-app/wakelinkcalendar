-- confirm_booking: set deposit as held at checkout ($500), deposit_status = 'held', deposit_held_at = now()
-- deposit_report_deadline_at stays NULL until ride ends (set by trigger or backend)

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
  IF p_hold_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Missing required parameter: hold_id', 'step', 'validation');
  END IF;

  v_renter_id := auth.uid()::TEXT;
  IF v_renter_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'User must be authenticated', 'step', 'authentication');
  END IF;

  SELECT b.id, b.renter_id, b.listing_id, b.owner_id, b.start_time, b.end_time, b.stripe_payment_intent_id, ol.price_per_hour
  INTO v_booking
  FROM bookings b
  JOIN owner_listings ol ON ol.id = b.listing_id
  WHERE b.id = p_hold_id AND b.renter_id = v_renter_id AND b.status = 'hold' AND b.expires_at > NOW();

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'error', 'Hold not found, expired, or you do not have permission', 'step', 'find_hold');
  END IF;

  IF p_payment_intent_id IS NOT NULL AND v_booking.stripe_payment_intent_id IS NOT NULL AND v_booking.stripe_payment_intent_id != p_payment_intent_id THEN
    RETURN jsonb_build_object('success', false, 'error', 'Payment intent ID does not match the hold', 'step', 'verify_payment_intent');
  END IF;

  v_owner_id := v_booking.owner_id;
  v_hours := EXTRACT(EPOCH FROM (v_booking.end_time - v_booking.start_time)) / 3600;
  v_total_price := CAST(v_booking.price_per_hour AS NUMERIC) * v_hours;

  BEGIN
    UPDATE bookings
    SET 
      status = 'confirmed',
      stripe_payment_intent_id = COALESCE(p_payment_intent_id, stripe_payment_intent_id),
      deposit_payment_intent_id = COALESCE(p_deposit_payment_intent_id, deposit_payment_intent_id),
      deposit_amount_cents = CASE WHEN p_deposit_payment_intent_id IS NOT NULL THEN 50000 ELSE deposit_amount_cents END,
      deposit_status = CASE WHEN p_deposit_payment_intent_id IS NOT NULL THEN 'held' ELSE deposit_status END,
      deposit_held_at = CASE WHEN p_deposit_payment_intent_id IS NOT NULL THEN NOW() ELSE deposit_held_at END,
      deposit_report_deadline_at = CASE WHEN p_deposit_payment_intent_id IS NOT NULL THEN NULL ELSE deposit_report_deadline_at END,
      total_price = v_total_price,
      pickup_address = COALESCE(p_pickup_address, pickup_address),
      pickup_latitude = COALESCE(p_pickup_latitude, pickup_latitude),
      pickup_longitude = COALESCE(p_pickup_longitude, pickup_longitude),
      expires_at = NULL,
      updated_at = NOW()
    WHERE id = p_hold_id AND renter_id = v_renter_id AND status = 'hold' AND expires_at > NOW();

    IF NOT FOUND THEN
      RETURN jsonb_build_object('success', false, 'error', 'Failed to confirm booking: hold may have expired or been modified', 'step', 'update_booking');
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      RETURN jsonb_build_object('success', false, 'error', 'Error updating booking: ' || SQLERRM, 'step', 'update_booking');
  END;

  BEGIN
    INSERT INTO owner_notifications (owner_id, booking_request_id, type, title, message, read, created_at)
    VALUES (v_owner_id, p_hold_id::TEXT, 'BOOKING_CONFIRMED', 'New Booking Confirmed', 'A new instant booking has been confirmed', false, NOW());
  EXCEPTION WHEN undefined_table THEN NULL; WHEN OTHERS THEN RAISE WARNING 'Could not create owner notification: %', SQLERRM;
  END;

  RETURN jsonb_build_object('success', true, 'booking_id', p_hold_id, 'total_price', v_total_price, 'owner_id', v_owner_id);

EXCEPTION
  WHEN OTHERS THEN
    v_error_message := SQLERRM;
    v_step := 'unknown';
    IF v_error_message LIKE '%Missing required parameter%' OR v_error_message LIKE '%missing_required_parameters%' THEN v_step := 'validation';
    ELSIF v_error_message LIKE '%User must be authenticated%' OR v_error_message LIKE '%unauthorized%' THEN v_step := 'authentication';
    ELSIF v_error_message LIKE '%Hold not found%' OR v_error_message LIKE '%hold_not_found%' OR v_error_message LIKE '%expired%' THEN v_step := 'find_hold';
    ELSIF v_error_message LIKE '%Payment intent ID does not match%' OR v_error_message LIKE '%payment_intent_mismatch%' THEN v_step := 'verify_payment_intent';
    ELSIF v_error_message LIKE '%Failed to confirm booking%' OR v_error_message LIKE '%hold_update_failed%' OR v_error_message LIKE '%Error updating booking%' OR v_error_message LIKE '%COALESCE%' THEN v_step := 'update_booking';
    END IF;
    RAISE WARNING 'Error in confirm_booking (step: %): %', v_step, v_error_message;
    RETURN jsonb_build_object('success', false, 'error', 'Failed to confirm booking: ' || v_error_message, 'step', v_step);
END;
$$;

GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC) TO authenticated;
GRANT EXECUTE ON FUNCTION confirm_booking(UUID, TEXT, TEXT, TEXT, NUMERIC, NUMERIC) TO anon;
COMMENT ON FUNCTION confirm_booking IS 'Confirms hold to booking. Stores deposit PI, sets deposit_status=held, deposit_held_at=now(), deposit_amount_cents=50000.';
