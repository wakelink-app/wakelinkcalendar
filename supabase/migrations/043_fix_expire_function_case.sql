-- Fix expire_old_requests() function to use lowercase 'expired' instead of uppercase 'EXPIRED'
-- This ensures consistency with the status constraint and code checks

CREATE OR REPLACE FUNCTION expire_old_requests()
RETURNS INTEGER AS $$
DECLARE
  expired_count INTEGER;
BEGIN
  UPDATE booking_requests
  SET status = 'expired', updated_at = NOW()
  WHERE status = 'SEARCHING' AND expires_at < NOW() AND claimed_by_owner_id IS NULL;
  
  GET DIAGNOSTICS expired_count = ROW_COUNT;
  RETURN expired_count;
END;
$$ LANGUAGE plpgsql;

