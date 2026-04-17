-- Simplified escalation: Database function that can be called on-demand
-- The notification function automatically calls this, so no cron is needed

-- Create a function that escalates requests and can be called periodically
CREATE OR REPLACE FUNCTION check_and_escalate_requests()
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
BEGIN
  -- Atomically update requests that need escalation
  -- This marks them for big radius notification
  WITH escalated AS (
    UPDATE booking_requests
    SET 
      radius_stage = 'big',
      big_notified_at = v_now,
      updated_at = v_now
    WHERE status = 'SEARCHING'
      AND radius_stage = 'small'
      AND accept_deadline_at IS NOT NULL
      AND accept_deadline_at <= v_now
      AND claimed_by_owner_id IS NULL
      AND big_notified_at IS NULL
    RETURNING id
  )
  SELECT array_agg(id) INTO v_escalated_ids
  FROM escalated;
  
  -- Return results
  RETURN QUERY SELECT 
    COALESCE(array_length(v_escalated_ids, 1), 0)::INTEGER as escalated_count,
    COALESCE(v_escalated_ids, ARRAY[]::UUID[]) as escalated_request_ids;
END;
$$;

-- Comment
COMMENT ON FUNCTION check_and_escalate_requests IS 'Checks for requests that need escalation and marks them for big radius. Called automatically by the notification function, so no cron job is needed.';

