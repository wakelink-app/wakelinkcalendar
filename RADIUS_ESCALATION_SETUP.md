# Radius Escalation Setup Guide

## Overview

The radius escalation system notifies owners in a small radius (7 miles) first, then escalates to a big radius (15 miles) if no one accepts within 90 seconds.

## Database Migrations

Run these migrations in order:

1. `046_add_radius_escalation_fields.sql` - Adds radius_stage, small_notified_at, big_notified_at, accept_deadline_at fields
2. `047_create_accept_booking_request_function.sql` - Creates atomic acceptance function

## Edge Functions

### 1. send-booking-notification
- Updated to check request state and determine if this is initial notification or escalation
- Sets `small_notified_at` for initial notifications
- Sets `big_notified_at` for escalations

### 2. escalate-booking-requests (NEW)
- Cron function that runs every minute
- Finds requests ready for escalation (deadline passed, no accepts)
- Atomically updates radius_stage to prevent race conditions
- Calls send-booking-notification to notify big radius owners

## Setting Up the Cron Job

### Option 1: Supabase Dashboard (Recommended)

1. Go to Supabase Dashboard → Edge Functions
2. Find `escalate-booking-requests` function
3. Go to Settings → Cron Jobs
4. Add a new cron job:
   - **Schedule**: `* * * * *` (every minute)
   - **Function**: `escalate-booking-requests`
   - **Method**: `GET` or `POST`

### Option 2: Supabase CLI

Add to `supabase/config.toml`:

```toml
[functions.escalate-booking-requests]
cron = "* * * * *"
```

Then deploy:
```bash
supabase functions deploy escalate-booking-requests
```

### Option 3: External Cron Service

Use a service like cron-job.org or EasyCron to call:
```
POST https://YOUR_PROJECT.supabase.co/functions/v1/escalate-booking-requests
Headers:
  Authorization: Bearer YOUR_SERVICE_ROLE_KEY
```

## Acceptance Flow

When an owner taps "Accept" on a notification:

1. Call `acceptBookingRequest(requestId, ownerId, listingIds)` from `bookingService.ts`
2. This calls the `accept_booking_request` RPC function which:
   - Checks request is still SEARCHING
   - Checks deadline hasn't passed (for small radius)
   - Re-validates owner eligibility (tier + availability + quantity + radius)
   - Atomically claims the request (prevents race conditions)
   - Returns success or error

## Testing

### Test Case 1: Small radius owner accepts
1. Create request → small radius owners notified
2. Owner accepts within 90 seconds → request claimed
3. Cron runs → no escalation (request already claimed)

### Test Case 2: No accepts, escalation happens
1. Create request → small radius owners notified
2. Wait 90+ seconds → no accepts
3. Cron runs → big radius owners notified
4. Request has `radius_stage='big'` and `big_notified_at` set

### Test Case 3: Owner accepts after deadline
1. Create request → small radius owners notified
2. Wait 90+ seconds → deadline passes
3. Owner tries to accept → rejected (deadline passed)
4. Cron escalates → big radius owners notified

### Test Case 4: Race condition prevention
1. Owner accepts at same time cron escalates
2. Atomic update ensures only one succeeds
3. If owner accepts first → no escalation
4. If cron escalates first → owner acceptance fails

## Monitoring

Check logs for:
- `[Escalation Cron]` - Escalation sweep logs
- `[Edge Function] ESCALATION:` - When escalation happens
- `[Edge Function] INITIAL:` - When initial notification sent
- `accept_booking_request` - Acceptance attempts and results

## Configuration

Constants in code:
- `ACCEPT_WINDOW_SECONDS = 90` (in `bookingService.ts`)
- `SMALL_RADIUS_MILES = 7` (in notification function)
- `BIG_RADIUS_MILES = 15` (in notification function)

Adjust these as needed for your use case.

