# Booking Request System - Implementation Summary

## Overview

The booking request system has been rebuilt to use **backend-driven push notifications** with atomic claim logic. This replaces the previous UI-based request cards with time-sensitive iOS push notifications.

## Key Features

### 1. Backend-First Architecture
- **Supabase Database**: Stores booking requests with expiration timestamps
- **Atomic Claim Logic**: PostgreSQL function with row-level locking prevents race conditions
- **Server-Side Expiration**: 5-second expiration enforced in database, not client

### 2. Push Notifications
- **Time-Sensitive Notifications**: iOS notifications with `interruption-level: time-sensitive`
- **Deep Linking**: Tapping notification opens `/booking-flow?request_id=XYZ`
- **First-Come-First-Served**: First owner to tap wins the request

### 3. Race Condition Safety
- **Row Locking**: `SELECT ... FOR UPDATE` ensures only one owner can claim
- **Atomic Transactions**: All checks and updates happen in single database transaction
- **Idempotent Operations**: Same request cannot be claimed twice

## Files Created

### Database
- `supabase/migrations/001_create_booking_requests.sql` - Table schema with indexes and triggers
- `supabase/functions/claim_booking_request.sql` - Atomic claim function

### Services
- `services/bookingRequestService.ts` - Backend service for booking requests
- `services/pushNotificationService.ts` - Push notification handling

### Screens
- `app/booking-flow.tsx` - Handles claim logic when owner taps notification

### Documentation
- `BACKEND_SETUP.md` - Complete setup instructions for backend infrastructure

## Files Modified

### Updated
- `app/rental-duration.tsx` - Now creates backend booking requests and sends push notifications
- `app/_layout.tsx` - Sets up push notification handlers and deep linking
- `app/owner-hub.tsx` - Removed "New Requests" card (replaced by push notifications)

## How It Works

### Renter Flow
1. Renter selects rental duration
2. System creates `booking_request` record with:
   - `status: 'pending'`
   - `expires_at: now + 5 seconds`
   - `claimed_by_owner_id: null`
3. System finds nearby online owners
4. Push notifications sent to all eligible owners
5. Renter waits for owner response

### Owner Flow
1. Owner receives time-sensitive push notification
2. Owner taps notification → deep links to `/booking-flow?request_id=XYZ`
3. `booking-flow.tsx` calls `claim_booking_request()` function
4. Database atomically:
   - Locks the row
   - Validates: status === 'pending', expires_at > now, claimed_by_owner_id IS NULL
   - Updates: sets `claimed_by_owner_id` and `status = 'claimed'`
5. If successful → navigate to owner response screen
6. If failed → show error (already claimed/expired)

### Expiration
- Requests automatically expire after 5 seconds
- Status changes to 'expired' if not claimed
- Expiration checked server-side in claim function
- Optional: Run `expire_old_requests()` function periodically

## Security Features

1. **Server-Side Validation**: All expiration and claim checks happen in database
2. **Row-Level Locking**: Prevents concurrent claims
3. **Atomic Operations**: Single transaction ensures consistency
4. **No Client Timers**: Expiration enforced server-side only

## Next Steps

1. **Set up Supabase**:
   - Run migrations in Supabase Dashboard
   - Verify tables and functions created

2. **Configure Push Notifications**:
   - Install `expo-notifications` (already done)
   - Set up APNs credentials for production
   - Create edge function for sending notifications (see BACKEND_SETUP.md)

3. **Test on Device**:
   - Push notifications require physical device
   - Test claim logic with multiple owners
   - Verify expiration works correctly

4. **Production Deployment**:
   - Set up Supabase Edge Functions
   - Configure APNs credentials
   - Set up cron job for expiration cleanup

## Important Notes

- **No UI Request Cards**: Removed from owner-hub (replaced by push notifications)
- **Online/Offline Status**: Still works - only online owners receive notifications
- **5-Second Window**: Very short window ensures quick response
- **First Tap Wins**: Race condition handled by database locking

## Dependencies Added

- `expo-notifications` - For push notification handling

## Database Schema

```sql
booking_requests (
  id UUID PRIMARY KEY,
  renter_id TEXT,
  renter_name TEXT,
  hours INTEGER,
  status TEXT CHECK (status IN ('pending', 'claimed', 'expired')),
  expires_at TIMESTAMPTZ,
  claimed_by_owner_id TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ
)
```

## API Functions

- `createBookingRequest()` - Creates request with 5-second expiration
- `claimBookingRequest()` - Atomically claims request (database function)
- `getNearbyOnlineOwners()` - Finds eligible owners for notifications
- `sendBookingRequestNotification()` - Sends push notifications

