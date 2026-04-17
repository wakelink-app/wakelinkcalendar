# Test Owner Setup Guide

## Quick Setup for Testing

### Step 1: Set Owner Online
1. Open the app as an **Owner**
2. Go to **Owner Hub** (tap the owner icon/tab)
3. Find the **Online/Offline toggle switch** at the top
4. **Turn it ON** (switch should show "Online")

### Step 2: Test as Renter
1. Switch to **Renter mode** (or use a different device/profile)
2. Go to the home screen
3. Select rental duration (1-4 hours)
4. Tap **Continue**
5. The owner should receive a push notification!

## Test Owner Details

The test owner is already configured:
- **ID**: `1` (matches `owner_1` in code)
- **Name**: "Miami Beach Rentals"
- **Location**: Miami Beach area (25.7907, -80.1300)
- **Status**: Controlled by the Online/Offline switch in Owner Hub

## Important Notes

- The owner must be **Online** to receive notifications
- The owner must be within **25 miles** of the renter's location
- The owner location is set to Miami Beach coordinates
- If testing in a different location, the owner might not be found

## Troubleshooting

**No owners found?**
- Make sure the owner switch is **ON** in Owner Hub
- Check that you're testing in Miami area (or update owner location in `utils/location.ts`)

**Owner not receiving notifications?**
- Verify the owner ID matches: should be `'1'` or `'owner_1'`
- Check AsyncStorage: `owner_online_status` should be `'true'`
- Make sure push notification permissions are granted

## Location Testing

If you're testing outside Miami, you can:
1. Update owner location in `utils/location.ts` (DUMMY_OWNERS array)
2. Or use your current location and update the owner coordinates to be within 25 miles

