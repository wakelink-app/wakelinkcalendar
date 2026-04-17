-- Add payment-related fields to booking_requests table
-- These fields track Stripe payment intents and payment status

ALTER TABLE booking_requests
  ADD COLUMN IF NOT EXISTS payment_intent_id TEXT,
  ADD COLUMN IF NOT EXISTS payment_status TEXT CHECK (payment_status IN ('pending', 'held', 'pending_payout', 'paid_out', 'refunded', 'failed', 'cancelled')),
  ADD COLUMN IF NOT EXISTS stripe_connect_account_id TEXT,
  ADD COLUMN IF NOT EXISTS platform_fee_percentage DECIMAL DEFAULT 20.0, -- Platform takes 20% by default (80% to owner)
  ADD COLUMN IF NOT EXISTS platform_fee_amount DECIMAL,
  ADD COLUMN IF NOT EXISTS owner_payout_amount DECIMAL,
  ADD COLUMN IF NOT EXISTS payment_held_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_transferred_at TIMESTAMPTZ;

-- Add indexes for payment queries
CREATE INDEX IF NOT EXISTS idx_booking_requests_payment_intent ON booking_requests(payment_intent_id) WHERE payment_intent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_booking_requests_payment_status ON booking_requests(payment_status) WHERE payment_status IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_booking_requests_stripe_account ON booking_requests(stripe_connect_account_id) WHERE stripe_connect_account_id IS NOT NULL;

-- Add comment to explain payment flow
COMMENT ON COLUMN booking_requests.payment_intent_id IS 'Stripe Payment Intent ID created when booking is confirmed';
COMMENT ON COLUMN booking_requests.payment_status IS 'Status of payment: pending (payment not started), held (funds held in escrow), transferred (paid to owner), refunded (refunded to renter), failed, cancelled';
COMMENT ON COLUMN booking_requests.stripe_connect_account_id IS 'Stripe Connect account ID of the owner for receiving payouts';

