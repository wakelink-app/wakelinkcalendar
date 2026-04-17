-- When booking status becomes 'completed', move deposit to awaiting_owner_report and set 24h deadline
-- Run after 096 (deposit_status columns exist). Uses BEFORE so we set NEW in one write.

CREATE OR REPLACE FUNCTION set_deposit_awaiting_owner_report()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF NEW.status = 'completed' AND (OLD.status IS NULL OR OLD.status <> 'completed')
     AND NEW.deposit_payment_intent_id IS NOT NULL
     AND (NEW.deposit_status IS NULL OR NEW.deposit_status = 'held') THEN
    NEW.deposit_status := 'awaiting_owner_report';
    NEW.deposit_report_deadline_at := NEW.end_time + INTERVAL '24 hours';
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_deposit_awaiting_report_on_completed ON bookings;
CREATE TRIGGER trigger_deposit_awaiting_report_on_completed
  BEFORE UPDATE OF status ON bookings
  FOR EACH ROW
  EXECUTE FUNCTION set_deposit_awaiting_owner_report();

COMMENT ON FUNCTION set_deposit_awaiting_owner_report IS 'On booking status=completed: set deposit_status=awaiting_owner_report, deposit_report_deadline_at=end_time+24h';
