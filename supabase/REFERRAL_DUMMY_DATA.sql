-- Dummy data to see format of referral/affiliate tables
-- Run in Supabase SQL Editor after migration 087 is applied

-- 1. Insert a dummy affiliate
INSERT INTO affiliates (id, full_name, email, created_at)
VALUES (
  'a1b2c3d4-e5f6-4789-a012-345678901234',
  'Jane Marketer',
  'jane@example.com',
  NOW()
)
ON CONFLICT (id) DO NOTHING;

-- 2. Link an owner to this marketer (run ONE that applies to you)
-- A) By email - replace with your owner's email:
-- UPDATE user_profiles SET referrer_id = 'a1b2c3d4-e5f6-4789-a012-345678901234', referral_percent = 25 WHERE email = 'your-owner@example.com';

-- B) First user who has listings:
UPDATE user_profiles
SET referrer_id = 'a1b2c3d4-e5f6-4789-a012-345678901234',
    referral_percent = 25
WHERE id IN (SELECT owner_id FROM owner_listings LIMIT 1)
  AND referrer_id IS NULL;

-- C) First user with role = 'owner' (if B updated 0 rows):
UPDATE user_profiles
SET referrer_id = 'a1b2c3d4-e5f6-4789-a012-345678901234',
    referral_percent = 25
WHERE id = (SELECT id FROM user_profiles WHERE role = 'owner' LIMIT 1)
  AND referrer_id IS NULL;

-- 3. Insert a dummy referral payout (only if you have a completed booking + referred owner)
-- Instant booking format (booking_id set, booking_request_id null):
INSERT INTO referral_payouts (
  referrer_id,
  owner_id,
  booking_id,
  booking_request_id,
  booking_total,
  platform_fee_amount,
  referral_percent,
  referral_amount,
  status
)
SELECT
  'a1b2c3d4-e5f6-4789-a012-345678901234',
  up.id,
  b.id,
  NULL,
  240.00,
  48.00,
  25.00,
  12.00,
  'pending'
FROM user_profiles up
CROSS JOIN LATERAL (SELECT id FROM bookings WHERE status = 'completed' AND owner_id = up.id::text LIMIT 1) b
WHERE up.referrer_id = 'a1b2c3d4-e5f6-4789-a012-345678901234'
LIMIT 1;

-- If no instant bookings, try legacy format (booking_request_id set, booking_id null):
INSERT INTO referral_payouts (
  referrer_id,
  owner_id,
  booking_id,
  booking_request_id,
  booking_total,
  platform_fee_amount,
  referral_percent,
  referral_amount,
  status
)
SELECT
  'a1b2c3d4-e5f6-4789-a012-345678901234',
  up.id,
  NULL,
  br.id,
  240.00,
  48.00,
  25.00,
  12.00,
  'pending'
FROM user_profiles up
CROSS JOIN LATERAL (SELECT id FROM booking_requests WHERE status = 'COMPLETED' AND claimed_by_owner_id = up.id::text LIMIT 1) br
WHERE up.referrer_id = 'a1b2c3d4-e5f6-4789-a012-345678901234'
LIMIT 1;

-- View the format
SELECT '--- AFFILIATES ---' AS section;
SELECT * FROM affiliates;

SELECT '--- USER_PROFILES (with referrer) ---' AS section;
SELECT id, full_name, email, referrer_id, referral_percent
FROM user_profiles
WHERE referrer_id IS NOT NULL;

SELECT '--- REFERRAL_PAYOUTS ---' AS section;
SELECT * FROM referral_payouts ORDER BY created_at DESC LIMIT 5;

-- Owner lifetime earnings (after migration 088)
SELECT '--- OWNER_EARNINGS_SUMMARY (owner, lifetime earned, lifetime platform fee) ---' AS section;
SELECT * FROM owner_earnings_summary;

SELECT '--- AFFILIATE_OWNER_EARNINGS (marketer + their owners + each owner totals) ---' AS section;
SELECT * FROM affiliate_owner_earnings;
