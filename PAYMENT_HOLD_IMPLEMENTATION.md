# Payment Hold & Time Slot Reservation Implementation

## Overview

This implementation provides a secure payment hold system with atomic time slot reservation. When a user taps "Confirm & Pay":

1. ✅ **Time slot is held atomically** (prevents double-booking)
2. ✅ **Payment is authorized/held** (not captured yet)
3. ✅ **Booking is only confirmed** after Stripe confirms payment is authorized
4. ✅ **Webhooks ensure reliability** even if app closes
5. ✅ **Auto-expiration** cleans up expired holds

## Flow

### 1. User Enters Checkout
- `reserve_slot()` RPC is called atomically
- Creates a hold in `bookings` table with `status='hold'` and `expires_at` (10 minutes)
- Returns `hold_id` to client

### 2. User Taps "Confirm & Pay"

#### Step 1: Create PaymentIntent (Hold Funds)
- Client calls `holdPaymentForBooking()`
- Backend creates PaymentIntent with:
  - `capture_method: "manual"` (authorize but don't charge)
  - `idempotency_key` (prevents double-charging)
  - `metadata.booking_id` (for webhook matching)
- Returns `payment_intent_id` and `client_secret`

#### Step 2: Handle 3DS (if required)
- If `requires_action: true`, payment needs 3DS authentication
- Client calls `confirmPaymentIntent()` after handling 3DS
- Backend confirms the PaymentIntent

#### Step 3: Verify Payment Authorization
- Client checks payment status via `/api/payments/payment-intent-status`
- Only proceed if status is `requires_capture` or `succeeded`
- These statuses mean funds are authorized/held

#### Step 4: Confirm Booking
- Client calls `confirm_booking()` RPC with `hold_id` and `payment_intent_id`
- Function atomically:
  - Verifies hold exists and hasn't expired
  - Verifies payment_intent_id matches
  - Updates booking to `status='confirmed'`
  - Removes `expires_at`
- Returns `booking_id`

### 3. Webhook Handlers (Server-Side Safety)

Stripe webhooks ensure booking status is updated even if client disconnects:

- **`payment_intent.amount_capturable_updated`**: Payment authorized → Update booking `payment_status='held'`
- **`payment_intent.payment_failed`**: Payment failed → Release hold (`status='cancelled'`)
- **`payment_intent.canceled`**: Payment canceled → Release hold (`status='cancelled'`)

### 4. Auto-Expiration

Cron job calls `/api/bookings/expire-holds` every minute:
- Finds holds where `expires_at < NOW()`
- Marks them as `status='expired'`
- Cancels associated PaymentIntents (if still cancelable)

## Key Features

### ✅ Atomic Time Slot Reservation
- `reserve_slot()` uses database constraints to prevent double-booking
- Checks for conflicts before inserting
- Returns error if slot already taken

### ✅ Payment Hold (Not Charge)
- Uses `capture_method: "manual"` to authorize funds
- Funds are held but not charged until ride completion
- Later: Call `capture()` to charge when ride is completed

### ✅ 3DS Support
- Handles `requires_action` status for 3DS authentication
- Client must complete 3DS before confirming booking
- Backend confirms PaymentIntent after 3DS

### ✅ Idempotency
- Uses idempotency keys on PaymentIntent creation
- Prevents double-charging on retries
- Format: `pi_{hold_id}_{timestamp}`

### ✅ Webhook Reliability
- Server-side handlers update booking status
- Works even if app closes during payment
- Handles all payment state transitions

### ✅ Auto-Expiration
- Holds expire after 10 minutes
- Expired holds are cleaned up automatically
- PaymentIntents are canceled for expired holds

## Database Schema

### `bookings` table
- `id`: UUID (hold_id/booking_id)
- `status`: 'hold' | 'confirmed' | 'expired' | 'cancelled'
- `stripe_payment_intent_id`: PaymentIntent ID
- `expires_at`: Timestamp (NULL for confirmed bookings)
- `renter_id`, `owner_id`, `listing_id`, `start_time`, `end_time`

### Payment Status Flow
- `pending` → PaymentIntent created
- `held` → Payment authorized (requires_capture)
- `pending_payout` → Payment captured, waiting for owner cashout
- `paid_out` → Transferred to owner
- `refunded` → Refunded to renter
- `failed` → Payment failed
- `cancelled` → Payment canceled

## API Endpoints

### Backend
- `POST /api/payments/create-payment-intent` - Create PaymentIntent with hold
- `POST /api/payments/confirm-payment-intent` - Confirm after 3DS
- `GET /api/payments/payment-intent-status` - Check payment status
- `POST /api/webhooks/stripe` - Stripe webhook handler
- `POST /api/bookings/expire-holds` - Expire old holds (cron)

### Database RPC
- `reserve_slot(p_listing_id, p_start_time, p_end_time)` - Atomically reserve slot
- `confirm_booking(p_hold_id, p_payment_intent_id)` - Confirm booking from hold
- `expire_old_holds()` - Expire old holds (called by cron)

## Client Functions

### `holdPaymentForBooking()`
- Creates PaymentIntent with manual capture
- Returns payment_intent_id, client_secret, requires_action

### `confirmPaymentIntent()`
- Confirms PaymentIntent after 3DS
- Returns updated status

## Setup

### 1. Environment Variables
```bash
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
SUPABASE_URL=https://...
SUPABASE_SERVICE_ROLE_KEY=...
```

### 2. Stripe Webhook
Configure webhook endpoint in Stripe Dashboard:
- URL: `https://your-api.com/api/webhooks/stripe`
- Events:
  - `payment_intent.amount_capturable_updated`
  - `payment_intent.payment_failed`
  - `payment_intent.canceled`
  - `payment_intent.succeeded`

### 3. Cron Job
Set up cron job to call `/api/bookings/expire-holds` every minute:
- Vercel Cron: `vercel.json` with schedule
- Or use Supabase Edge Function with pg_cron

## Testing

### Test Payment Hold
1. Create a hold via `reserve_slot()`
2. Create PaymentIntent with test card
3. Verify status is `requires_capture`
4. Confirm booking
5. Verify booking status is `confirmed`

### Test 3DS
1. Use test card requiring 3DS: `4000002500003155`
2. Verify `requires_action` status
3. Complete 3DS authentication
4. Verify payment is authorized
5. Confirm booking

### Test Expiration
1. Create a hold
2. Wait 10+ minutes
3. Call `expire_old_holds()`
4. Verify hold is expired
5. Verify PaymentIntent is canceled

## Notes

- **Owner Approval**: If you want owner approval before confirming:
  - Keep `status='hold'` with `pending_owner_approval=true`
  - Only confirm after owner accepts
  - Cancel PaymentIntent if owner rejects

- **Capture Timing**: Payment is captured later (when ride completes):
  - Call `POST /api/payments/capture-payment`
  - This charges the renter
  - Then transfer to owner

- **Error Handling**: All errors are handled gracefully:
  - Hold expiration → User must select new time
  - Payment failure → Hold is released
  - 3DS failure → User can retry

