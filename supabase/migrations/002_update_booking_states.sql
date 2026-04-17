-- Update booking_requests table to support complete flow

-- First, update existing rows to have valid statuses
UPDATE booking_requests
SET status = CASE
  WHEN status = 'pending' THEN 'SEARCHING'
  WHEN status = 'claimed' THEN 'OWNER_LOCKED'
  WHEN status = 'expired' THEN 'expired'
  ELSE 'SEARCHING'  -- Default for any other unknown status
END
WHERE status NOT IN ('SEARCHING', 'OWNER_LOCKED', 'OWNER_SENT_OFFER', 'RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'CANCELLED', 'REJECTED', 'expired');

-- Now drop the old constraint
ALTER TABLE booking_requests 
  DROP CONSTRAINT IF EXISTS booking_requests_status_check;

-- Add new columns for complete flow
ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS listing_id TEXT,
  ADD COLUMN IF NOT EXISTS listing_name TEXT,
  ADD COLUMN IF NOT EXISTS listing_description TEXT,
  ADD COLUMN IF NOT EXISTS listing_photos JSONB,
  ADD COLUMN IF NOT EXISTS listing_price_per_hour DECIMAL,
  ADD COLUMN IF NOT EXISTS start_time TEXT,
  ADD COLUMN IF NOT EXISTS end_time TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS special_notes TEXT,
  ADD COLUMN IF NOT EXISTS signed_document_url TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_by TEXT,
  ADD COLUMN IF NOT EXISTS rejected_by TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

-- Update status constraint to include all states
ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_status_check 
  CHECK (status IN (
    'SEARCHING',
    'OWNER_LOCKED',
    'OWNER_SENT_OFFER',
    'RENTER_ACCEPTED',
    'DETAILS_SENT',
    'DOC_SIGNED',
    'CANCELLED',
    'REJECTED',
    'expired'  -- Keep for backward compatibility
  ));

-- Update default status
ALTER TABLE booking_requests
  ALTER COLUMN status SET DEFAULT 'SEARCHING';

-- Add indexes for state queries
CREATE INDEX IF NOT EXISTS idx_booking_requests_status ON booking_requests(status);
CREATE INDEX IF NOT EXISTS idx_booking_requests_owner ON booking_requests(claimed_by_owner_id) WHERE claimed_by_owner_id IS NOT NULL;

-- Function to update booking state atomically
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
    rejection_reason = COALESCE((p_updates->>'rejection_reason')::TEXT, rejection_reason)
  WHERE id = p_request_id;
  
  -- Return success
  RETURN json_build_object(
    'success', true,
    'request_id', p_request_id,
    'status', p_new_status
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

