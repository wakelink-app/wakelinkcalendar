-- Issues: add fields for deposit claim and admin review
ALTER TABLE issues
  ADD COLUMN IF NOT EXISTS requested_deposit_charge_cents INTEGER,
  ADD COLUMN IF NOT EXISTS admin_approved_charge_cents INTEGER,
  ADD COLUMN IF NOT EXISTS admin_reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS admin_review_status TEXT;

COMMENT ON COLUMN issues.requested_deposit_charge_cents IS 'Amount owner is claiming from deposit (optional)';
COMMENT ON COLUMN issues.admin_approved_charge_cents IS 'Amount admin approved to capture from deposit';
COMMENT ON COLUMN issues.admin_reviewed_at IS 'When admin reviewed the issue/deposit';
COMMENT ON COLUMN issues.admin_review_status IS 'e.g. released, captured_partial, captured_full, no_action';
