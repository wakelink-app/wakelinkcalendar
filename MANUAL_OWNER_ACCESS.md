# Manual Owner Hub Access Setup

This guide shows you how to manually grant yourself access to the Owner Hub for testing purposes.

## Quick SQL Query

Run this in your Supabase SQL Editor:

```sql
-- Grant owner access with 60-day trial
UPDATE user_profiles 
SET 
  role = 'owner',
  owner_trial_started_at = NOW(),
  owner_subscription_active = false
WHERE email = 'your-email@example.com';
```

Replace `'your-email@example.com'` with your actual email address.

## Alternative: Grant Permanent Access (Until Changed)

```sql
-- Grant owner access with fake subscription (permanent)
UPDATE user_profiles 
SET 
  role = 'owner',
  owner_subscription_active = true,
  owner_subscription_stripe_subscription_id = 'manual_access_test',
  owner_trial_started_at = NULL
WHERE email = 'your-email@example.com';
```

## Find Your User ID

If you need to use user ID instead of email:

```sql
SELECT id, email, role, owner_subscription_active, owner_trial_started_at 
FROM user_profiles 
WHERE email = 'your-email@example.com';
```

## What Gets Checked

The Owner Hub checks for:
1. ✅ `role = 'owner'` in `user_profiles`
2. ✅ Either:
   - Active subscription: `owner_subscription_active = true` AND `owner_subscription_stripe_subscription_id IS NOT NULL`
   - OR active trial: `owner_trial_started_at` within the last 60 days

## After Updating

1. Close and reopen the app (or refresh if using Expo Go)
2. Navigate to Settings → Owner Hub
3. You should now have access!

## Reverting Changes

To remove owner access:

```sql
UPDATE user_profiles 
SET 
  role = NULL,
  owner_subscription_active = false,
  owner_subscription_stripe_subscription_id = NULL,
  owner_trial_started_at = NULL
WHERE email = 'your-email@example.com';
```

