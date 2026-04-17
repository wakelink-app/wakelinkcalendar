-- Add location and jet_ski_type columns to booking_requests table
-- This ensures owners receive correct location, time, and type information

ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS renter_latitude DECIMAL(10, 8),
  ADD COLUMN IF NOT EXISTS renter_longitude DECIMAL(11, 8),
  ADD COLUMN IF NOT EXISTS jet_ski_type TEXT; -- 'wakelink', 'wakelink-lux', 'wakelink-grande', or 'two-skis'

-- Add index for location-based queries
CREATE INDEX IF NOT EXISTS idx_booking_requests_location ON booking_requests(renter_latitude, renter_longitude) WHERE renter_latitude IS NOT NULL AND renter_longitude IS NOT NULL;

-- Update the update_booking_state function to handle location and type
CREATE OR REPLACE FUNCTION update_booking_state(
  p_request_id UUID,
  p_new_status TEXT,
  p_updates JSONB DEFAULT '{}'::JSONB
)
RETURNS JSON AS $$
DECLARE
  v_request booking_requests%ROWTYPE;
  v_result JSON;
BEGIN
  -- Lock the row for update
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
  
  -- Check if already cancelled or rejected
  IF v_request.status IN ('CANCELLED', 'REJECTED') THEN
    RETURN json_build_object(
      'success', false,
      'error', 'Request is already ' || v_request.status
    );
  END IF;
  
  -- Update the request
  UPDATE booking_requests
  SET 
    status = p_new_status,
    updated_at = NOW(),
    listing_id = COALESCE((p_updates->>'listing_id')::TEXT, listing_id),
    listing_name = COALESCE((p_updates->>'listing_name')::TEXT, listing_name),
    listing_description = COALESCE((p_updates->>'listing_description')::TEXT, listing_description),
    listing_photos = CASE 
      WHEN p_updates ? 'listing_photos' THEN p_updates->'listing_photos'
      ELSE listing_photos
    END,
    listing_price_per_hour = COALESCE((p_updates->>'listing_price_per_hour')::DECIMAL, listing_price_per_hour),
    total_price = COALESCE((p_updates->>'total_price')::DECIMAL, total_price),
    pricing_type = COALESCE((p_updates->>'pricing_type')::TEXT, pricing_type),
    special_id = COALESCE((p_updates->>'special_id')::TEXT, special_id),
    special_label = COALESCE((p_updates->>'special_label')::TEXT, special_label),
    start_time = COALESCE((p_updates->>'start_time')::TEXT, start_time),
    end_time = COALESCE((p_updates->>'end_time')::TEXT, end_time),
    address = COALESCE((p_updates->>'address')::TEXT, address),
    special_notes = COALESCE((p_updates->>'special_notes')::TEXT, special_notes),
    signed_document_url = COALESCE((p_updates->>'signed_document_url')::TEXT, signed_document_url),
    cancelled_by = COALESCE((p_updates->>'cancelled_by')::TEXT, cancelled_by),
    rejected_by = COALESCE((p_updates->>'rejected_by')::TEXT, rejected_by),
    rejection_reason = COALESCE((p_updates->>'rejection_reason')::TEXT, rejection_reason),
    renter_latitude = COALESCE((p_updates->>'renter_latitude')::DECIMAL, renter_latitude),
    renter_longitude = COALESCE((p_updates->>'renter_longitude')::DECIMAL, renter_longitude),
    jet_ski_type = COALESCE((p_updates->>'jet_ski_type')::TEXT, jet_ski_type)
  WHERE id = p_request_id;
  
  -- Return success
  RETURN json_build_object(
    'success', true,
    'request_id', p_request_id,
    'status', p_new_status
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

