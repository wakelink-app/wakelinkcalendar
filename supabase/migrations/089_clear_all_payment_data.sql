-- Clear all payment/dollar amounts from the app
-- Renter side: held amount in escrow -> 0
-- Owner side: balance, earnings, payouts -> 0
-- Run this migration to reset all payment data (e.g. for testing/fresh start)

-- 1. booking_requests: Mark all with payment data as refunded (excluded from earnings & held)
UPDATE booking_requests
SET
  payment_status = 'refunded',
  platform_fee_amount = 0,
  owner_payout_amount = 0,
  payment_transferred_at = NULL
WHERE
  payment_status IS NOT NULL
  AND payment_status NOT IN ('refunded', 'failed', 'cancelled');

-- 2. bookings: Mark all with payment data as refunded; cancel active rides so held amount = 0
-- For confirmed/in_progress: cancel so renter held amount clears
UPDATE bookings
SET
  status = 'cancelled',
  payment_status = 'refunded',
  platform_fee_amount = 0,
  owner_payout_amount = 0,
  payment_transferred_at = NULL
WHERE
  status IN ('confirmed', 'in_progress');

-- For completed: just mark refunded so owner earnings = 0
UPDATE bookings
SET
  payment_status = 'refunded',
  platform_fee_amount = 0,
  owner_payout_amount = 0,
  payment_transferred_at = NULL
WHERE
  status = 'completed'
  AND (payment_status IS NULL OR payment_status NOT IN ('refunded', 'failed', 'cancelled'));
