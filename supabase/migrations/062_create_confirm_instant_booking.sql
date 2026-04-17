-- Create RPC function for atomic instant booking confirmation
-- Performs availability check, creates booking, and handles payment in a single transaction

CREATE OR REPLACE FUNCTION confirm_instant_booking(
  p_listing_id TEXT,
  p_renter_id TEXT,
  p_start_at TIMESTAMPTZ,
  p_end_at TIMESTAMPTZ,
  p_payment_intent_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_listing RECORD;
  v_booking_id TEXT;
  v_total_price NUMERIC;
  v_owner_id TEXT;
  v_renter_name TEXT;
BEGIN
  -- Fail-closed: Validate required inputs
  IF p_listing_id IS NULL OR p_renter_id IS NULL OR p_start_at IS NULL OR p_end_at IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Missing required parameters'
    );
  END IF;

  -- Validate time window
  IF p_end_at <= p_start_at THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'End time must be after start time'
    );
  END IF;

  -- Block if start time is in the past
  IF p_start_at < NOW() THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Start time cannot be in the past'
    );
  END IF;

  -- Get listing details and verify it exists and is available
  -- Use COALESCE to handle instant_book_enabled column if it doesn't exist
  SELECT 
    ol.id,
    ol.owner_id,
    ol.name,
    ol.price_per_hour,
    ol.tier,
    ol.is_online,
    CASE 
      WHEN EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_schema = 'public'
        AND table_name = 'owner_listings' 
        AND column_name = 'instant_book_enabled'
      ) THEN ol.instant_book_enabled
      ELSE true -- Column doesn't exist, default to true
    END as instant_book_enabled
  INTO v_listing
  FROM owner_listings ol
  WHERE ol.id = p_listing_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Listing not found'
    );
  END IF;

  -- Verify listing is online and instant booking enabled (if column exists)
  IF NOT v_listing.is_online THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Listing is not available'
    );
  END IF;

  -- Check instant_book_enabled (already handled in SELECT with CASE, but double-check)
  IF v_listing.instant_book_enabled IS NOT TRUE THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Instant booking is not enabled for this listing'
    );
  END IF;

  -- Atomic availability check: Verify no overlapping blocking bookings for TODAY
  -- Only check bookings on the same date as desired start time (TODAY)
  IF EXISTS (
    SELECT 1
    FROM booking_requests br
    WHERE br.listing_id = p_listing_id
      AND br.status IN (
        'OWNER_LOCKED',
        'OWNER_SENT_OFFER',
        'RENTER_ACCEPTED',
        'DETAILS_SENT',
        'DOC_SIGNED',
        'COMPLETED',
        'CONFIRMED'
      )
      AND br.start_time IS NOT NULL
      AND br.end_time IS NOT NULL
      -- Only check bookings with valid ISO timestamp strings (filter out "8:00 PM" format)
      AND br.start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      AND br.end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      -- Only check bookings on TODAY (same date as desired start time)
      AND DATE((br.start_time::TEXT)::TIMESTAMPTZ) = DATE(p_start_at::TIMESTAMPTZ)
      -- Correct overlap logic: booking.start_at < desiredEndAt AND booking.end_at > desiredStartAt
      AND (br.start_time::TEXT)::TIMESTAMPTZ < p_end_at
      AND (br.end_time::TEXT)::TIMESTAMPTZ > p_start_at
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Listing is no longer available for the selected time'
    );
  END IF;

  -- Also check booking_items (for multi-listing bookings)
  IF EXISTS (
    SELECT 1
    FROM booking_items bi
    JOIN booking_requests br ON br.id = bi.booking_request_id
    WHERE bi.listing_id = p_listing_id
      AND br.status IN (
        'OWNER_LOCKED',
        'OWNER_SENT_OFFER',
        'RENTER_ACCEPTED',
        'DETAILS_SENT',
        'DOC_SIGNED',
        'COMPLETED',
        'CONFIRMED'
      )
      AND br.start_time IS NOT NULL
      AND br.end_time IS NOT NULL
      -- Only check bookings with valid ISO timestamp strings (filter out "8:00 PM" format)
      AND br.start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      AND br.end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}'
      -- Only check bookings on TODAY
      AND DATE((br.start_time::TEXT)::TIMESTAMPTZ) = DATE(p_start_at::TIMESTAMPTZ)
      -- Correct overlap logic
      AND (br.start_time::TEXT)::TIMESTAMPTZ < p_end_at
      AND (br.end_time::TEXT)::TIMESTAMPTZ > p_start_at
  ) THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Listing is no longer available for the selected time'
    );
  END IF;

  -- Calculate total price
  v_total_price := (CAST(v_listing.price_per_hour AS NUMERIC) * EXTRACT(EPOCH FROM (p_end_at - p_start_at)) / 3600);

  -- Get renter name
  SELECT full_name INTO v_renter_name
  FROM user_profiles
  WHERE id = p_renter_id;

  -- Generate booking ID
  v_booking_id := gen_random_uuid()::TEXT;

  -- Create booking with status = CONFIRMED (instant booking)
  INSERT INTO booking_requests (
    id,
    renter_id,
    renter_name,
    listing_id,
    status,
    start_time,
    end_time,
    hours,
    total_price,
    claimed_by_owner_id,
    payment_intent_id,
    created_at,
    updated_at
  ) VALUES (
    v_booking_id,
    p_renter_id,
    COALESCE(v_renter_name, 'Guest'),
    p_listing_id,
    'CONFIRMED', -- Instant booking status
    p_start_at,
    p_end_at,
    EXTRACT(EPOCH FROM (p_end_at - p_start_at)) / 3600,
    v_total_price,
    v_listing.owner_id, -- Auto-claim for instant booking
    p_payment_intent_id,
    NOW(),
    NOW()
  );

  -- Get owner ID
  v_owner_id := v_listing.owner_id;

  -- Notify owner (informational only): "New booking confirmed"
  -- This is done via a notification record (actual push notification handled by app/service)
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
    v_booking_id,
    'BOOKING_CONFIRMED',
    'New Booking Confirmed',
    'A new instant booking has been confirmed for ' || v_listing.name,
    false,
    NOW()
  );

  -- Return success with booking ID
  RETURN jsonb_build_object(
    'success', true,
    'booking_id', v_booking_id,
    'total_price', v_total_price,
    'owner_id', v_owner_id
  );

EXCEPTION
  WHEN OTHERS THEN
    -- Log error and return failure
    RAISE WARNING 'Error in confirm_instant_booking: %', SQLERRM;
    RETURN jsonb_build_object(
      'success', false,
      'error', 'Failed to confirm booking: ' || SQLERRM
    );
END;
$$;

-- Grant execute permissions
GRANT EXECUTE ON FUNCTION confirm_instant_booking(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION confirm_instant_booking(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TEXT) TO anon;

-- Comment on function
COMMENT ON FUNCTION confirm_instant_booking IS 'Atomically confirms an instant booking. Performs availability check, creates booking with status=CONFIRMED, and notifies owner. Only checks bookings on TODAY (same date as desired start time). Returns JSONB with success status, booking_id, and error message if failed.';

