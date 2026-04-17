-- Add payment-related fields to bookings table
-- These fields track payment status and owner payout for instant bookings
-- Similar to booking_requests table payment fields

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS payment_status TEXT CHECK (payment_status IN ('pending', 'held', 'pending_payout', 'paid_out', 'refunded', 'failed', 'cancelled')),
  ADD COLUMN IF NOT EXISTS platform_fee_percentage DECIMAL DEFAULT 20.0, -- Platform takes 20% by default (80% to owner)
  ADD COLUMN IF NOT EXISTS platform_fee_amount DECIMAL,
  ADD COLUMN IF NOT EXISTS owner_payout_amount DECIMAL,
  ADD COLUMN IF NOT EXISTS payment_held_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_transferred_at TIMESTAMPTZ;

-- Add indexes for payment queries
CREATE INDEX IF NOT EXISTS idx_bookings_payment_status ON bookings(payment_status) WHERE payment_status IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_owner_payout ON bookings(owner_id, payment_status) WHERE owner_id IS NOT NULL AND payment_status = 'pending_payout';

-- Add comments to explain payment flow
COMMENT ON COLUMN bookings.payment_status IS 'Status of payment: pending (payment not started), held (funds held in escrow), pending_payout (funds captured, held in owner balance), paid_out (transferred to owner), refunded (refunded to renter), failed, cancelled';
COMMENT ON COLUMN bookings.owner_payout_amount IS 'Amount owner receives after platform fee (80% of total_price by default)';
COMMENT ON COLUMN bookings.platform_fee_amount IS 'Platform fee amount (20% of total_price by default)';
COMMENT ON COLUMN bookings.payment_transferred_at IS 'Timestamp when payment was captured/held (for pending_payout) or transferred to owner (for paid_out)';

