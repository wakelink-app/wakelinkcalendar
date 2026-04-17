# Testing Booking Flow on Expo Go with One Device

## Method 1: Switch Between Accounts (Recommended)

### Step 1: Create Two Accounts

**Account 1 - Owner:**
1. Open app → Sign Up
2. Create account: `owner@test.com` (or any email)
3. Complete profile setup
4. Go to **Settings** → **Owner's Hub**
5. Complete owner setup (if needed)
6. In **Owner Hub**, toggle **"Online"** switch to ON (green)
7. Keep this account logged in

**Account 2 - Renter:**
1. Logout from owner account (Settings → Sign Out)
2. Sign Up with different email: `renter@test.com`
3. Complete profile setup
4. Keep this account logged in

### Step 2: Test the Flow

**As Renter (Current Account):**
1. Go to home screen
2. Select rental duration (e.g., "2 Hrs")
3. Tap "Continue"
4. Select jet ski type
5. Select date/time
6. On location screen, tap "Ping Owners"
7. ✅ Should see "Waiting for owner" screen

**Switch to Owner Account:**
1. Go to **Settings** → **Sign Out**
2. Login as `owner@test.com`
3. ✅ Should receive push notification: "New Booking Request!"
4. Tap the notification
5. ✅ Should navigate to booking flow
6. Follow the owner flow (select listing, send offer, etc.)

**Switch Back to Renter:**
1. Logout from owner
2. Login as `renter@test.com`
3. ✅ Should see owner's response/offer

---

## Method 2: Use Supabase Dashboard (Monitor in Real-Time)

### Step 1: Set Up Owner Account
1. Login as owner account
2. Go to Owner Hub → Toggle "Online" ON
3. Keep app open (or minimize)

### Step 2: Monitor in Supabase
1. Open Supabase Dashboard: https://supabase.com/dashboard
2. Go to **Table Editor** → `booking_requests`
3. Keep this tab open

### Step 3: Test as Renter
1. Logout and login as renter
2. Create booking request
3. **Watch Supabase Dashboard:**
   - ✅ New row appears in `booking_requests` table
   - ✅ Status is `'SEARCHING'`
   - ✅ `renter_latitude` and `renter_longitude` are set
   - ✅ `jet_ski_type` is set
   - ✅ `start_time` and `end_time` are set

### Step 4: Switch to Owner
1. Logout from renter
2. Login as owner
3. ✅ Should receive notification
4. Tap notification
5. **Watch Supabase Dashboard:**
   - ✅ Status changes to `'OWNER_LOCKED'`
   - ✅ `claimed_by_owner_id` is set

---

## Method 3: Use Console Logs (See Everything)

### Step 1: Start Expo Server
```bash
npm start
```

### Step 2: Watch Terminal/Console
The console shows detailed logs:
- `📝 [Booking Service] Creating booking request...`
- `✅ [Booking Service] Request created successfully`
- `🔍 [Booking Service] Finding nearby online owners...`
- `📤 [Push Notification] Starting notification send...`
- `📱 [Realtime] Showing local notification to owner`

### Step 3: Test Flow
1. Set owner account to "Online"
2. Switch to renter account
3. Create booking request
4. **Watch console** - you'll see:
   - Request creation
   - Owner discovery
   - Notification sending
   - Distance calculations

---

## Quick Testing Tips

### Tip 1: Keep Owner Account "Online"
- After logging in as owner, always toggle "Online" ON
- This ensures you receive notifications

### Tip 2: Use Different Emails
- `owner1@test.com` and `renter1@test.com`
- Makes it easy to remember which is which

### Tip 3: Check Notification Permissions
- Make sure notifications are enabled in iOS Settings
- Settings → Expo Go → Notifications → Allow

### Tip 4: Use Supabase Dashboard
- Real-time view of what's happening
- See booking requests as they're created
- Verify data is correct (location, time, type)

---

## Testing Checklist

**Before Testing:**
- [ ] Two accounts created (owner + renter)
- [ ] Owner account is "Online" in Owner Hub
- [ ] Notification permissions granted
- [ ] Supabase Dashboard open (optional but helpful)

**Test Flow:**
- [ ] Login as renter
- [ ] Create booking request
- [ ] Verify request appears in Supabase
- [ ] Logout and login as owner
- [ ] Receive notification
- [ ] Tap notification → Navigate to booking flow
- [ ] Claim request → Verify status changes in Supabase
- [ ] Complete owner flow (select listing, send offer)
- [ ] Switch back to renter → See owner's offer

---

## Troubleshooting

**No notification received?**
- Check owner is "Online" (green switch)
- Check notification permissions in iOS Settings
- Must be physical device (not simulator)
- Check console logs for errors

**Can't switch accounts?**
- Make sure you're logging out completely
- Settings → Sign Out (not just closing app)
- Wait for logout to complete before logging in

**Request expires too fast?**
- Booking requests expire in 5 seconds
- Switch accounts quickly
- Or increase expiration time in code temporarily

**Can't see booking requests?**
- Check Supabase Dashboard → Table Editor
- Make sure you're looking at `booking_requests` table
- Refresh the table view

---

## Pro Tip: Use Two Browser Tabs

1. **Tab 1:** Supabase Dashboard → Table Editor → `booking_requests`
2. **Tab 2:** Expo Go app

This way you can see the database update in real-time while testing!

