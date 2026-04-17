-- IMPORTANT: If your table structure doesn't match the migration, run these fixes FIRST:
-- 
-- 1. Make max_uses nullable (to allow unlimited uses):
-- ALTER TABLE promo_codes ALTER COLUMN max_uses DROP NOT NULL;
--
-- 2. Add 'active' column if missing:
-- ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;
--
-- 3. Add timestamp columns if missing:
-- ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ;
-- ALTER TABLE promo_codes ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

-- Example promo codes - Run this in Supabase SQL Editor to create test codes
-- You can modify these values as needed
--
-- IMPORTANT: Each user can only redeem each promo code ONCE
-- The system automatically prevents duplicate redemptions using:
--   - Database UNIQUE constraint on (user_id, promo_code_id)
--   - Edge function validation that checks existing redemptions
--
-- role_scope options:
--   'both' - Available to both renters and owners
--   'renter' - Available only to renters

-- ============================================
-- CODES FOR BOTH RENTERS AND OWNERS (role_scope = 'both')
-- ============================================

-- Example 1: Credit promo code ($50 credit, unlimited uses, available to all)
-- Note: If max_uses is NOT NULL, use 999999 for "unlimited" instead of NULL
-- ON CONFLICT means: if code already exists, do nothing (won't error)
INSERT INTO promo_codes (code, type, value, role_scope, max_uses)
VALUES (
  'WELCOME50',
  'credit',
  '{"amount": 50}'::jsonb,
  'both',  -- Available to both renters and owners
  999999  -- Use large number for unlimited if column doesn't allow NULL
)
ON CONFLICT (code) DO NOTHING;

-- ============================================
-- CODES FOR RENTERS ONLY (role_scope = 'renter')
-- ============================================

-- Example 2: Renter-only credit ($25, 50 uses max)
INSERT INTO promo_codes (code, type, value, role_scope, max_uses)
VALUES (
  'RENTER25',
  'credit',
  '{"amount": 25}'::jsonb,
  'renter',  -- Available only to renters
  50
)
ON CONFLICT (code) DO NOTHING;

-- Example 3: Platform fee waiver for all users (2 weeks, unlimited uses)
INSERT INTO promo_codes (code, type, value, role_scope, max_uses)
VALUES (
  'NOFEES2WEEKS',
  'waive_platform_fee',
  '{"weeks": 2}'::jsonb,
  'both',  -- Available to both renters and owners
  999999
)
ON CONFLICT (code) DO NOTHING;

-- Example 4: Credit with expiration (starts in 1 week, expires in 1 month)
-- Note: If starts_at/expires_at columns don't exist, use Example 1 instead
-- INSERT INTO promo_codes (code, type, value, role_scope, max_uses, starts_at, expires_at)
-- VALUES (
--   'LAUNCH100',
--   'credit',
--   '{"amount": 100}'::jsonb,
--   'both',
--   999999,
--   NOW() + INTERVAL '1 week',
--   NOW() + INTERVAL '1 month'
-- );

-- Alternative Example 4: Credit without expiration (use this if starts_at/expires_at don't exist)
INSERT INTO promo_codes (code, type, value, role_scope, max_uses)
VALUES (
  'LAUNCH100',
  'credit',
  '{"amount": 100}'::jsonb,
  'both',
  999999
)
ON CONFLICT (code) DO NOTHING;

-- Example 5: Renter-only credit ($50, unlimited uses)
INSERT INTO promo_codes (code, type, value, role_scope, max_uses)
VALUES (
  'RENTER50',
  'credit',
  '{"amount": 50}'::jsonb,
  'renter',  -- Available only to renters
  999999
)
ON CONFLICT (code) DO NOTHING;


-- Example 7: Platform fee waiver - 3 months
INSERT INTO promo_codes (code, type, value, role_scope, max_uses)
VALUES (
  'FREETHREE',
  'waive_platform_fee',
  '{"months": 3}'::jsonb,
  'both',
  999999  -- Use large number for unlimited if column doesn't allow NULL
)
ON CONFLICT (code) DO NOTHING;

-- Note: All codes are automatically normalized to UPPERCASE by the database trigger
-- You can insert 'welcome50' and it will be stored as 'WELCOME50'

-- ============================================
-- BEFORE RUNNING: Check if codes already exist
-- ============================================

-- View all existing promo codes:
-- SELECT code, type, role_scope, max_uses FROM promo_codes ORDER BY created_at DESC;

-- To check if a specific code already exists:
-- SELECT * FROM promo_codes WHERE code = 'WELCOME50';

-- ============================================
-- USEFUL QUERIES
-- ============================================

-- To view all promo codes:
-- SELECT * FROM promo_codes ORDER BY created_at DESC;

-- To delete an existing code (if you want to recreate it):
-- DELETE FROM promo_codes WHERE code = 'WELCOME50';

-- To update an existing code instead of inserting:
-- UPDATE promo_codes 
-- SET value = '{"amount": 50}'::jsonb, max_uses = 999999 
-- WHERE code = 'WELCOME50';

-- To deactivate a promo code (only works if 'active' column exists):
-- UPDATE promo_codes SET active = false WHERE code = 'WELCOME50';
-- 
-- If 'active' column doesn't exist, you can delete the code instead:
-- DELETE FROM promo_codes WHERE code = 'WELCOME50';

-- To check redemptions for a code:
-- SELECT pr.*, up.email 
-- FROM promo_redemptions pr
-- JOIN auth.users au ON pr.user_id = au.id
-- JOIN user_profiles up ON up.id = au.id
-- WHERE pr.promo_code_id = (SELECT id FROM promo_codes WHERE code = 'WELCOME50');

