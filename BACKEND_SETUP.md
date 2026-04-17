# Backend Setup for Push Notifications

This document describes how to set up the backend infrastructure for time-sensitive push notifications.

## Overview

The booking request system uses:
1. **Supabase** for database and atomic claim logic
2. **Apple Push Notification Service (APNs)** for iOS push notifications
3. **Expo Push Notifications** for development/testing

## Database Setup

### 1. Run Migrations

Execute the SQL migrations in `supabase/migrations/`:

```bash
# Using Supabase CLI
supabase db push

# Or manually in Supabase Dashboard > SQL Editor
# Run: supabase/migrations/001_create_booking_requests.sql
# Run: supabase/functions/claim_booking_request.sql
```

### 2. Verify Tables

Check that `booking_requests` table exists with:
- `id` (UUID, primary key)
- `renter_id` (TEXT)
- `renter_name` (TEXT, nullable)
- `hours` (INTEGER)
- `status` (TEXT: 'pending', 'claimed', 'expired')
- `expires_at` (TIMESTAMPTZ)
- `claimed_by_owner_id` (TEXT, nullable)
- `created_at` (TIMESTAMPTZ)
- `updated_at` (TIMESTAMPTZ)

## Push Notification Setup

### For Development (Expo)

1. **Install expo-notifications**:
   ```bash
   npx expo install expo-notifications
   ```

2. **Configure app.json**:
   ```json
   {
     "expo": {
       "plugins": [
         "expo-router",
         [
           "expo-notifications",
           {
             "icon": "./assets/notification-icon.png",
             "color": "#00B4DB",
             "sounds": ["./assets/notification-sound.wav"]
           }
         ]
       ],
       "ios": {
         "infoPlist": {
           "UIBackgroundModes": ["remote-notification"]
         }
       }
     }
   }
   ```

3. **Get Expo Push Token**:
   - The app automatically requests permissions and gets a push token
   - Store tokens in Supabase `user_push_tokens` table (create if needed)

### For Production (APNs)

1. **Set up APNs credentials**:
   - Create APNs Key in Apple Developer Portal
   - Upload to Expo or configure in your backend

2. **Create Supabase Edge Function** (recommended):

   Create `supabase/functions/send-booking-notification/index.ts`:

   ```typescript
   import { serve } from 'https://deno.land/std@0.168.0/http/server.ts'
   import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

   serve(async (req) => {
     const { booking_request_id, owner_ids } = await req.json()
     
     // Get owner push tokens from database
     const supabase = createClient(
       Deno.env.get('SUPABASE_URL')!,
       Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
     )
     
     // Fetch push tokens for owners
     const { data: tokens } = await supabase
       .from('user_push_tokens')
       .select('push_token, owner_id')
       .in('owner_id', owner_ids)
       .eq('is_active', true)
     
     // Send notifications via APNs
     // Use expo-server-sdk or native APNs library
     // ...
     
     return new Response(JSON.stringify({ success: true }), {
       headers: { 'Content-Type': 'application/json' },
     })
   })
   ```

3. **Call from bookingRequestService**:

   Update `services/bookingRequestService.ts` to call the edge function:

   ```typescript
   // After creating booking request
   const { data } = await supabase.functions.invoke('send-booking-notification', {
     body: {
       booking_request_id: request.id,
       owner_ids: nearbyOwners.map(o => o.id),
       renter_name: params.renterName,
       hours: params.hours,
     }
   })
   ```

## Atomic Claim Logic

The `claim_booking_request` function uses PostgreSQL row-level locking (`FOR UPDATE`) to ensure only one owner can claim a request.

### How it works:

1. **Row Locking**: `SELECT ... FOR UPDATE` locks the row
2. **Validation**: Checks status, expiration, and claim status
3. **Atomic Update**: Updates in a single transaction
4. **Return Result**: Returns success/error with details

### Testing:

```sql
-- Test claim function
SELECT claim_booking_request(
  'request-uuid-here',
  'owner_1'
);
```

## Expiration Handling

### Option 1: Database Function (Recommended)

Run periodically via Supabase cron or pg_cron:

```sql
SELECT expire_old_requests();
```

### Option 2: Edge Function

Create `supabase/functions/expire-requests/index.ts`:

```typescript
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

Deno.serve(async () => {
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  )
  
  const { data } = await supabase.rpc('expire_old_requests')
  
  return new Response(JSON.stringify({ expired: data }), {
    headers: { 'Content-Type': 'application/json' },
  })
})
```

Schedule via Supabase Dashboard > Database > Cron Jobs (every minute).

## Security Considerations

1. **Row Level Security**: Enabled on `booking_requests` table
2. **Atomic Operations**: All claim operations use transactions
3. **Server-Side Validation**: Expiration checked server-side, not client-side
4. **Idempotent Claims**: Same request cannot be claimed twice

## Environment Variables

Add to `.env` or Supabase secrets:

```
EXPO_PUBLIC_SUPABASE_URL=your-supabase-url
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
EXPO_PUBLIC_PROJECT_ID=your-expo-project-id
```

## Next Steps

1. Set up Supabase project and run migrations
2. Configure push notification credentials
3. Create edge function for sending notifications
4. Test with a real device (push notifications don't work in simulator)
5. Set up cron job for expiration cleanup

