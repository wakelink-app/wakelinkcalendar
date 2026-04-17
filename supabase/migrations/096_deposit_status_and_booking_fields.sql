-- Deposit flow: add status and lifecycle fields to bookings
-- Deposit is held at checkout; after ride ends enters 24h owner-report window; then released or under_review

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS deposit_status TEXT,
  ADD COLUMN IF NOT EXISTS deposit_held_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deposit_report_deadline_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deposit_released_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deposit_captured_amount_cents INTEGER,
  ADD COLUMN IF NOT EXISTS deposit_captured_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deposit_reviewed_by TEXT,
  ADD COLUMN IF NOT EXISTS deposit_review_notes TEXT;

-- Ensure deposit_amount_cents default is $500 (50000 cents) for new rows; existing 50 was test value
UPDATE bookings SET deposit_amount_cents = 50000 WHERE deposit_payment_intent_id IS NOT NULL AND (deposit_amount_cents IS NULL OR deposit_amount_cents < 50000);

-- Constraint: allowed deposit statuses
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bookings_deposit_status_check'
  ) THEN
    ALTER TABLE bookings ADD CONSTRAINT bookings_deposit_status_check
      CHECK (deposit_status IS NULL OR deposit_status IN (
        'held',
        'awaiting_owner_report',
        'under_review',
        'partially_captured',
        'fully_captured',
        'released',
        'expired'
      ));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bookings_deposit_status ON bookings(deposit_status) WHERE deposit_status IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_deposit_report_deadline ON bookings(deposit_report_deadline_at) WHERE deposit_report_deadline_at IS NOT NULL;

COMMENT ON COLUMN bookings.deposit_status IS 'held | awaiting_owner_report | under_review | partially_captured | fully_captured | released | expired';
COMMENT ON COLUMN bookings.deposit_held_at IS 'When the deposit hold was placed at checkout';
COMMENT ON COLUMN bookings.deposit_report_deadline_at IS 'Ride end + 24h; owner must report issue before this to claim deposit';
COMMENT ON COLUMN bookings.deposit_released_at IS 'When the hold was released (no charge)';
COMMENT ON COLUMN bookings.deposit_captured_amount_cents IS 'Amount actually captured from hold (0 to deposit_amount_cents)';
COMMENT ON COLUMN bookings.deposit_captured_at IS 'When the capture was performed';
COMMENT ON COLUMN bookings.deposit_reviewed_by IS 'Admin user/id who reviewed and approved capture or release';
COMMENT ON COLUMN bookings.deposit_review_notes IS 'Admin notes for the deposit decision';
