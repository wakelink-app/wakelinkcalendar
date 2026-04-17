# Testing Trial Expiration

To test when the 60-day trial is over, you have several options:

## Option 1: Update Database via Supabase Dashboard (Easiest)

1. Open your Supabase Dashboard
2. Go to **Table Editor** → `user_profiles`
3. Find your user's row
4. Update `owner_trial_started_at` to a date **more than 60 days ago**
   - Example: If today is `2024-01-15`, set it to `2023-11-10` (66 days ago)
   - Or use SQL: `UPDATE user_profiles SET owner_trial_started_at = NOW() - INTERVAL '61 days' WHERE email = 'your-email@example.com';`

5. Also set `owner_subscription_active` to `false` if you want to test the full expired flow
6. Refresh the app and try to access Owner's Hub

## Option 2: Use Supabase SQL Editor

Run this SQL query in Supabase SQL Editor:

```sql
-- Set trial start date to 61 days ago (trial expired)
UPDATE user_profiles 
SET owner_trial_started_at = NOW() - INTERVAL '61 days',
    owner_subscription_active = false
WHERE id = 'your-user-id-here';
```

Replace `'your-user-id-here'` with your actual user ID.

## Option 3: Temporarily Change the Check (For Quick Testing)

If you want to test immediately without changing the database:

1. Open `app/owner-hub.tsx`
2. Find line 87: `if (daysSinceTrialStart < 60) {`
3. Temporarily change it to: `if (daysSinceTrialStart < 0) {` (always expired)
   - Or use: `if (daysSinceTrialStart < -1) {` to make it expire in 1 day

**⚠️ Remember to change it back to `60` after testing!**

## Option 4: Create a Test Utility Function (Advanced)

Add this to your app temporarily:

```typescript
// In a test file or console
import { updateUserProfile } from './services/profileService';
import { supabase } from './utils/supabase';

async function expireTrial() {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return;

  // Set trial start to 61 days ago
  const expiredDate = new Date();
  expiredDate.setDate(expiredDate.getDate() - 61);
  
  await updateUserProfile({
    owner_trial_started_at: expiredDate.toISOString(),
    owner_subscription_active: false,
  });
  
  console.log('Trial expired! Try accessing Owner Hub.');
}
```

## What to Expect

When the trial is expired:
1. User tries to access Owner's Hub
2. App checks trial date (61+ days ago)
3. User is redirected to `/owner-subscription-payment` page
4. User must subscribe to continue using Owner's Hub

## Reset Trial (To Test Again)

To reset and start a new trial:

```sql
UPDATE user_profiles 
SET owner_trial_started_at = NULL,
    owner_subscription_active = false
WHERE id = 'your-user-id-here';
```

Or set `owner_trial_started_at` to `NOW()` to start fresh.

