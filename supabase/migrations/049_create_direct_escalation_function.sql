-- Alternative: Database-level escalation check
-- This runs entirely in the database without needing HTTP calls
-- More efficient and doesn't require external cron or HTTP calls

-- Create a function that escalates requests directly in the database
CREATE OR REPLACE FUNCTION escalate_booking_requests_direct()
RETURNS TABLE (
  escalated_count INTEGER,
  escalated_request_ids UUID[]
) 
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now TIMESTAMPTZ := NOW();
  v_escalated_ids UUID[];
  v_request RECORD;
  v_big_radius_meters DECIMAL := 24140; -- 15 miles in meters
  v_eligible_owners RECORD;
BEGIN
  -- Find requests that need escalation
  FOR v_request IN
    SELECT 
      br.id,
      br.renter_id,
      br.renter_name,
      br.hours,
      br.start_time,
      br.end_time,
      br.renter_latitude,
      br.renter_longitude,
      br.jet_ski_type
    FROM booking_requests br
    WHERE br.status = 'SEARCHING'
      AND br.radius_stage = 'small'
      AND br.accept_deadline_at IS NOT NULL
      AND br.accept_deadline_at <= v_now
      AND br.claimed_by_owner_id IS NULL
      AND br.big_notified_at IS NULL
    FOR UPDATE -- Lock rows to prevent race conditions
  LOOP
    -- Atomically update the request to big radius stage
    UPDATE booking_requests
    SET 
      radius_stage = 'big',
      big_notified_at = v_now,
      updated_at = v_now
    WHERE id = v_request.id
      AND status = 'SEARCHING'
      AND radius_stage = 'small'
      AND claimed_by_owner_id IS NULL
      AND big_notified_at IS NULL;
    
    -- Check if update succeeded (row count = 1)
    IF FOUND THEN
      -- Add to escalated list
      v_escalated_ids := array_append(v_escalated_ids, v_request.id);
      
      -- Determine tier and quantity
      DECLARE
        v_tier_requested TEXT := NULL;
        v_quantity_requested INTEGER := 1;
      BEGIN
        IF v_request.jet_ski_type = 'two-skis' THEN
          v_quantity_requested := 2;
          v_tier_requested := NULL;
        ELSIF v_request.jet_ski_type = 'wakelink-lux' THEN
          v_tier_requested := 'lux';
          v_quantity_requested := 1;
        ELSIF v_request.jet_ski_type = 'wakelink-grande' THEN
          v_tier_requested := 'grande';
          v_quantity_requested := 1;
        ELSE
          v_tier_requested := 'standard';
          v_quantity_requested := 1;
        END IF;
        
        -- Get eligible owners in big radius
        -- Note: We can't send notifications from here, but we can log them
        -- The notification will be sent when the Edge Function is called
        -- For now, we'll just mark the request as escalated
        
        RAISE NOTICE 'Escalated request % to big radius. Eligible owners will be notified via Edge Function.', v_request.id;
      END;
    END IF;
  END LOOP;
  
  -- Return results
  RETURN QUERY SELECT 
    array_length(v_escalated_ids, 1)::INTEGER as escalated_count,
    v_escalated_ids as escalated_request_ids;
END;
$$;

-- Schedule it to run every minute using pg_cron
SELECT cron.schedule(
  'escalate-booking-requests-direct',
  '* * * * *', -- Every minute
  $$SELECT escalate_booking_requests_direct();$$
);

-- Comment
COMMENT ON FUNCTION escalate_booking_requests_direct IS 'Directly escalates booking requests in the database. Runs every minute via pg_cron. Marks requests for big radius escalation. Notifications are sent via Edge Function when request is accessed.';

