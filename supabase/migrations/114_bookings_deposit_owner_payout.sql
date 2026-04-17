-- Net USD to owner from deposit damage captures (separate from ride owner_payout_amount).
-- Backend capture-deposit should set this + deposit_captured_at so earnings can attribute by week.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS deposit_owner_payout_dollars NUMERIC(12, 2) DEFAULT 0;

COMMENT ON COLUMN public.bookings.deposit_owner_payout_dollars IS
  'Net amount (USD) credited to owner from deposit capture after platform fee; use with deposit_captured_at for earnings.';
