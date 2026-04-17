-- Add deposit PaymentIntent ID to bookings table
-- This stores the $500 security deposit that's held separately from the booking payment

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS deposit_payment_intent_id TEXT,
  ADD COLUMN IF NOT EXISTS deposit_amount_cents INTEGER DEFAULT 50000; -- $500 in cents

-- Add index for deposit queries
CREATE INDEX IF NOT EXISTS idx_bookings_deposit_payment_intent ON bookings(deposit_payment_intent_id) 
  WHERE deposit_payment_intent_id IS NOT NULL;

-- Add comment
COMMENT ON COLUMN bookings.deposit_payment_intent_id IS 'Stripe PaymentIntent ID for $500 security deposit (held separately from booking payment)';
COMMENT ON COLUMN bookings.deposit_amount_cents IS 'Amount of security deposit in cents (default: $500 = 50000 cents)';

