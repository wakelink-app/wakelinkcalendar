-- Expire 20-day trial for test user 04f90c16-fb4d-442a-b8d2-4b8003257880
-- Sets owner_trial_started_at to 21 days ago at 3:00 AM UTC so trial appears expired
-- (3 AM chosen so user is likely offline when they next open the app)
UPDATE user_profiles
SET
  owner_trial_started_at = (CURRENT_DATE - INTERVAL '21 days') + INTERVAL '3 hours',
  owner_subscription_active = false
WHERE id = '04f90c16-fb4d-442a-b8d2-4b8003257880';
