# Testing Guide - Booking Request System

## Prerequisites

1. **Physical iOS Device** (push notifications don't work in simulator)
2. **Supabase Project** set up with migrations run
3. **Expo Go** app installed on device OR development build

## Step 1: Set Up Supabase Database

### Run Migrations

1. Go to your Supabase Dashboard: https://supabase.com/dashboard
2. Select your project
3. Go to **SQL Editor**
4. Run the migration file:

```sql
-- Copy and paste contents of: supabase/migrations/001_create_booking_requests.sql
```

5. Run the claim function:

```sql
-- Copy and paste contents of: supabase/functions/claim_booking_request.sql
```

6. Verify tables exist:
   - Go to **Table Editor**
   - You should see `booking_requests` table

### Test Database Function

Run this in SQL Editor to test the claim function:

```sql
-- First, create a test request
INSERT INTO booking_requests (renter_id, renter_name, hours, status, expires_at)
VALUES ('test_renter', 'Test User', 2, 'pending', NOW() + INTERVAL '10 seconds')
RETURNING id;

-- Copy the returned ID, then test claim:
SELECT claim_booking_request(
  'PASTE_REQUEST_ID_HERE',
  'owner_1'
);
```

Expected: `{"success": true, ...}`

## Step 2: Configure Environment Variables

Create or update `.env` file in project root:

```env
EXPO_PUBLIC_SUPABASE_URL=your-supabase-project-url
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
EXPO_PUBLIC_PROJECT_ID=your-expo-project-id
```

To get your Expo Project ID:
```bash
npx expo whoami
npx expo projects:list
```

## Step 3: Start Development Server

```bash
npm start
# or
npx expo start
```

Then:
- Press `i` for iOS simulator (for UI testing, but notifications won't work)
- Scan QR code with Expo Go on physical device (for full testing)

## Step 4: Test the Flow

### As a Renter (Create Request)

1. **Open app on device**
2. **Navigate to rental duration screen**
   - From home, tap search/adventure button
   - Select rental duration (1-4 hours)
   - Tap "Continue"

3. **What should happen:**
   - Request created in Supabase
   - Push notification sent to nearby owners
   - You navigate to waiting screen

4. **Check Supabase:**
   - Go to **Table Editor** > `booking_requests`
   - You should see a new row with:
     - `status: 'pending'`
     - `expires_at: ~5 seconds from now`
     - `claimed_by_owner_id: null`

### As an Owner (Receive & Claim)

1. **Make sure owner is online:**
   - Go to Owner Hub
   - Toggle switch to "Online"

2. **Wait for push notification:**
   - Should appear within 1-2 seconds
   - Shows: "New Booking Request! [Renter] wants to rent for X hours"
   - Time-sensitive notification (appears even if app is closed)

3. **Tap the notification:**
   - Should deep link to booking flow screen
   - Shows "Processing Request..." briefly
   - Then navigates to owner response screen

4. **Check Supabase:**
   - Go to `booking_requests` table
   - The request should now have:
     - `status: 'claimed'`
     - `claimed_by_owner_id: 'owner_1'`

## Step 5: Test Edge Cases

### Test 1: Expiration
1. Create a request
2. Wait 6+ seconds
3. Try to claim it
4. **Expected:** Error message "Request has expired"

### Test 2: Double Claim (Race Condition)
1. Create a request
2. Have two owners try to claim simultaneously
3. **Expected:** Only first owner succeeds, second gets "already claimed" error

### Test 3: Offline Owner
1. Set owner to "Offline" in Owner Hub
2. Create a request
3. **Expected:** Owner does NOT receive notification

## Step 6: Debugging

### Check Push Notification Permissions

Add this to any screen temporarily:

```typescript
import * as Notifications from 'expo-notifications';

const checkPermissions = async () => {
  const { status } = await Notifications.getPermissionsAsync();
  console.log('Notification permission status:', status);
  
  const token = await Notifications.getExpoPushTokenAsync();
  console.log('Push token:', token.data);
};
```

### Check Supabase Connection

Add to any screen:

```typescript
import { supabase } from '../utils/supabase';

const testConnection = async () => {
  const { data, error } = await supabase
    .from('booking_requests')
    .select('*')
    .limit(1);
  
  console.log('Supabase connection:', error ? error : 'Success', data);
};
```

### View Logs

```bash
# In terminal where expo is running
# Or use React Native Debugger
# Or check device logs:
npx react-native log-ios
```

### Common Issues

**Issue: "No push notification received"**
- ✅ Check owner is online
- ✅ Check notification permissions granted
- ✅ Check device is physical (not simulator)
- ✅ Check Expo Go is running (or development build)

**Issue: "Failed to claim booking request"**
- ✅ Check Supabase migrations ran successfully
- ✅ Check `claim_booking_request` function exists
- ✅ Check request hasn't expired (5 seconds is very short!)
- ✅ Check request status is 'pending'

**Issue: "Request already claimed"**
- ✅ This is expected if another owner claimed first
- ✅ Test with only one owner online

**Issue: Database errors**
- ✅ Verify Supabase URL and key in `.env`
- ✅ Check RLS policies allow operations
- ✅ Verify table structure matches migration

## Step 7: Monitor in Real-Time

### Watch Supabase Table

1. Go to **Table Editor** > `booking_requests`
2. Click **Refresh** to see updates
3. Watch for:
   - New requests appearing
   - Status changing from 'pending' to 'claimed'
   - Expiration timestamps

### Watch App Logs

Keep terminal open to see:
- Request creation logs
- Notification sending logs
- Claim attempt logs
- Error messages

## Quick Test Checklist

- [ ] Supabase migrations run successfully
- [ ] Environment variables configured
- [ ] App runs on physical device
- [ ] Push notification permissions granted
- [ ] Owner can toggle online/offline
- [ ] Renter can create booking request
- [ ] Request appears in Supabase table
- [ ] Owner receives push notification
- [ ] Owner can claim request by tapping notification
- [ ] Request status updates to 'claimed' in Supabase
- [ ] Expired requests show error when claimed
- [ ] Offline owners don't receive notifications

## Expected Behavior Summary

✅ **Working correctly:**
- Request created → Notification sent → Owner taps → Claim succeeds → Navigate to response screen

❌ **Not working:**
- Request created → No notification (check permissions/online status)
- Notification received → Tap → Error claiming (check database/expiration)
- Multiple owners → Both claim (should only be one - race condition bug)

## Next Steps After Testing

Once basic flow works:
1. Test with multiple owners
2. Test expiration edge cases
3. Set up production push notifications (APNs)
4. Add analytics/logging
5. Optimize notification delivery speed

