# Payment Escrow/Hold Flow - Implementation Summary

## Overview

The app now implements an **escrow/hold payment system** where:
1. 💰 **Payment is held** when renter confirms booking (RENTER_ACCEPTED)
2. ✅ **Payment is transferred to owner** when booking is completed (COMPLETED)
3. ↩️ **Payment is refunded** if booking is cancelled

## How It Works

### 1. Booking Confirmation → Hold Payment

When a renter accepts an owner's offer:
- Booking status changes to `RENTER_ACCEPTED`
- Payment Intent is created via backend API
- Funds are **held** (not immediately charged) using Stripe's manual capture
- Payment status in database is set to `'held'`

**Location**: `services/bookingService.ts` → `renterAcceptOffer()`

### 2. Booking Completion → Transfer to Owner

When booking is marked as completed:
- Booking status changes to `COMPLETED`
- Payment Intent is **captured** (charges the renter)
- Funds are **transferred** to owner's Stripe Connect account
- Platform fee (default 25%) is automatically deducted
- Payment status in database is set to `'transferred'`

**Location**: `services/bookingService.ts` → `updateBookingState()` when status = `COMPLETED`

### 3. Booking Cancellation → Refund

When booking is cancelled:
- Booking status changes to `CANCELLED`
- Payment Intent is **refunded** to renter
- Payment status in database is set to `'refunded'`

**Location**: `services/bookingService.ts` → `cancelBookingRequest()`

## Database Schema

New fields added to `booking_requests` table:
- `payment_intent_id` - Stripe Payment Intent ID
- `payment_status` - Status: `pending`, `held`, `transferred`, `refunded`, `failed`, `cancelled`
- `stripe_connect_account_id` - Owner's Stripe Connect account ID
- `platform_fee_percentage` - Platform fee percentage (default 25%)
- `platform_fee_amount` - Calculated platform fee amount
- `owner_payout_amount` - Amount transferred to owner
- `payment_held_at` - Timestamp when payment was held
- `payment_transferred_at` - Timestamp when payment was transferred

**Migration**: `supabase/migrations/013_add_payment_fields.sql`

## Files Created/Modified

### Created Files:
1. **`services/paymentService.ts`** - Payment service with escrow functions
2. **`supabase/migrations/013_add_payment_fields.sql`** - Database migration
3. **`PAYMENT_BACKEND_API.md`** - Backend API implementation guide
4. **`PAYMENT_ESCROW_FLOW.md`** - This file (summary)

### Modified Files:
1. **`services/bookingService.ts`** - Integrated payment holds, transfers, and refunds

## Backend API Required

You need to implement these endpoints in your backend:

1. **POST** `/api/payments/create-payment-intent` - Hold payment when booking confirmed
2. **POST** `/api/payments/transfer-to-owner` - Transfer to owner when completed
3. **POST** `/api/payments/refund` - Refund when cancelled

See **`PAYMENT_BACKEND_API.md`** for detailed implementation guide.

## Setup Steps

### 1. Run Database Migration

```sql
-- Run in Supabase SQL Editor
-- File: supabase/migrations/013_add_payment_fields.sql
```

### 2. Set Backend API URL

Add to your `.env` file:
```
EXPO_PUBLIC_API_URL=https://your-backend-api.com
```

### 3. Implement Backend Endpoints

Follow the guide in `PAYMENT_BACKEND_API.md` to implement the three required endpoints.

### 4. Test Payment Flow

1. Create a booking request
2. Owner sends offer with price
3. Renter accepts → Payment should be held
4. Complete booking → Payment should transfer to owner
5. Cancel booking → Payment should be refunded

## Platform Fee

- **Default**: 25% platform fee (75% to owner)
- **Configurable**: Can be set per booking via `platform_fee_percentage` field
- **Calculation**: `platform_fee = total_price * (platform_fee_percentage / 100)`
- **Owner Payout**: `owner_payout = total_price - platform_fee`
- **How it works**: The full amount is charged to the renter. When owner cashes out, 75% is transferred to owner's Stripe Connect account, and 25% remains in the platform's Stripe account automatically.

## Error Handling

The payment system is designed to be **resilient**:
- If payment hold fails, booking confirmation still succeeds (payment can be held later)
- If payment transfer fails, booking completion still succeeds (transfer can be done manually later)
- If refund fails, cancellation still succeeds (refund can be processed manually)

All payment errors are logged but don't break the booking flow.

## Stripe Connect Accounts

Owners need to complete Stripe Connect onboarding before they can receive payments:
- See `app/owner-hub-earnings.tsx` for onboarding flow
- Stripe Connect account ID should be stored in `booking_requests.stripe_connect_account_id`
- If owner doesn't have account linked, transfer will fail gracefully

## Payment Status Tracking

You can check payment status for any booking:
```typescript
import { getPaymentStatus } from './services/paymentService';

const status = await getPaymentStatus(requestId);
// Returns: payment_status, payment_intent_id, total_price, platform_fee_amount, owner_payout_amount
```

## Next Steps

1. ✅ Database migration created
2. ✅ Payment service created
3. ✅ Integration into booking flow complete
4. ⏳ **Backend API implementation** (see `PAYMENT_BACKEND_API.md`)
5. ⏳ **Testing** - Test with Stripe test mode first
6. ⏳ **Production** - Switch to live Stripe keys when ready

## Security Notes

- ✅ Secret key is NOT used in mobile app (only publishable key)
- ✅ All payment operations happen on backend
- ✅ Payment Intents use manual capture to hold funds
- ✅ Platform fee is calculated server-side
- ✅ All transfers go through Stripe Connect

