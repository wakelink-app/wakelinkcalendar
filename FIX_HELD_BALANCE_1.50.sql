-- Fix held balance stuck at $1.50
-- Run in Supabase SQL Editor

-- 1. DIAGNOSTIC: Find rows contributing to balance (run first to see the culprit)
SELECT 'bookings' as source, id, owner_id, status, payment_status, owner_payout_amount, total_price
FROM bookings
WHERE status = 'completed'
  AND payment_status IN ('held', 'pending_payout', 'pending', 'paid_out')
  AND (owner_payout_amount > 0 OR (owner_payout_amount IS NULL AND total_price > 0))
UNION ALL
SELECT 'booking_requests' as source, id::text, claimed_by_owner_id as owner_id, status, payment_status, owner_payout_amount, total_price
FROM booking_requests
WHERE status = 'COMPLETED'
  AND payment_status IN ('held', 'pending_payout', 'pending', 'paid_out')
  AND (owner_payout_amount > 0 OR (owner_payout_amount IS NULL AND total_price > 0));

-- 2. FIX: Mark held/pending_payout as refunded (these contribute to balance)
-- Only touches rows that would show in held balance

UPDATE bookings
SET payment_status = 'refunded', platform_fee_amount = 0, owner_payout_amount = 0, payment_transferred_at = NULL
WHERE status = 'completed'
  AND payment_status IN ('held', 'pending_payout', 'pending');

UPDATE booking_requests
SET payment_status = 'refunded', platform_fee_amount = 0, owner_payout_amount = 0, payment_transferred_at = NULL
WHERE status = 'COMPLETED'
  AND payment_status IN ('held', 'pending_payout', 'pending');
