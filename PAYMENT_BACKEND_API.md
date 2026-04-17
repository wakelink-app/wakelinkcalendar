# Payment Backend API Implementation Guide

This document describes the backend API endpoints required for the escrow/hold payment system.

## Overview

The payment system works as follows:
1. **Booking Confirmed (RENTER_ACCEPTED)**: Payment Intent is created and funds are held
2. **Booking Completed (COMPLETED)**: Payment is captured (charged to renter) and held in owner's balance (pending_payout status)
3. **Owner Cashes Out**: All pending payments are transferred to owner's Stripe Connect account
4. **Booking Cancelled**: Held funds are refunded to renter

## Required API Endpoints

### 1. Create Payment Intent (Hold Funds)

**POST** `/api/payments/create-payment-intent`

Creates a Stripe Payment Intent to hold funds when booking is confirmed.

**Request Body:**
```json
{
  "request_id": "booking_request_uuid",
  "amount": 15000,  // Amount in cents
  "renter_id": "user_id",
  "owner_stripe_account_id": "acct_xxxxx",  // Optional: if owner has Stripe Connect account
  "currency": "usd",
  "payment_method_id": "pm_xxxxx",  // Optional: if renter has saved payment method
  "metadata": {
    "booking_request_id": "booking_request_uuid",
    "renter_id": "user_id",
    "owner_id": "owner_id"
  }
}
```

**Response:**
```json
{
  "payment_intent_id": "pi_xxxxx",
  "client_secret": "pi_xxxxx_secret_xxxxx"  // Only if payment method needs confirmation
}
```

**Backend Implementation (Node.js/Express):**
```javascript
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

app.post('/api/payments/create-payment-intent', async (req, res) => {
  try {
    const {
      request_id,
      amount,
      renter_id,
      owner_stripe_account_id,
      currency = 'usd',
      payment_method_id,
      metadata
    } = req.body;

    // Create Payment Intent
    const paymentIntent = await stripe.paymentIntents.create({
      amount,
      currency,
      payment_method: payment_method_id,  // Optional
      confirm: payment_method_id ? true : false,  // Auto-confirm if payment method provided
      capture_method: 'manual',  // IMPORTANT: Manual capture to hold funds
      metadata: {
        ...metadata,
        request_id,
      },
      // If owner has Stripe Connect account, we'll transfer to them later
      // For now, funds go to platform account
    });

    res.json({
      payment_intent_id: paymentIntent.id,
      client_secret: paymentIntent.client_secret,  // Only if confirmation needed
    });
  } catch (error) {
    console.error('Error creating payment intent:', error);
    res.status(500).json({ error: error.message });
  }
});
```

### 2. Capture Payment (Charge Renter)

**POST** `/api/payments/capture-payment`

Captures the payment intent when booking is completed. Charges the renter but holds funds in escrow for owner (doesn't transfer to Stripe Connect yet).

**Request Body:**
```json
{
  "request_id": "booking_request_uuid",
  "payment_intent_id": "pi_xxxxx",
  "total_amount": 15000,  // Amount in cents
  "currency": "usd"
}
```

**Response:**
```json
{
  "success": true,
  "payment_intent_id": "pi_xxxxx"
}
```

**Backend Implementation (Node.js/Express):**
```javascript
app.post('/api/payments/capture-payment', async (req, res) => {
  try {
    const {
      request_id,
      payment_intent_id,
      total_amount,
      currency = 'usd'
    } = req.body;

    // Capture the Payment Intent to actually charge the customer
    const paymentIntent = await stripe.paymentIntents.retrieve(payment_intent_id);
    
    if (paymentIntent.status === 'requires_capture') {
      // Capture the payment intent
      await stripe.paymentIntents.capture(payment_intent_id);
    } else if (paymentIntent.status !== 'succeeded') {
      throw new Error(`Payment Intent is in invalid state: ${paymentIntent.status}`);
    }

    res.json({
      success: true,
      payment_intent_id: paymentIntent.id,
    });
  } catch (error) {
    console.error('Error capturing payment:', error);
    res.status(500).json({ error: error.message });
  }
});
```

### 3. Cash Out Pending Payments (Transfer to Owner)

**POST** `/api/payments/cashout-pending`

Transfers all pending payments to owner's Stripe Connect account when owner requests cashout.

**Request Body:**
```json
{
  "request_id": "booking_request_uuid",
  "payment_intent_id": "pi_xxxxx",
  "owner_stripe_account_id": "acct_xxxxx",
  "total_amount": 10000,  // Total in cents ($100)
  "platform_fee": 2500,  // Platform fee in cents (25% = $25)
  "owner_payout": 7500,  // Amount to transfer to owner in cents (75% = $75)
  "currency": "usd"
}
```

**Response:**
```json
{
  "transfer_id": "tr_xxxxx",
  "success": true
}
```

**Backend Implementation (Node.js/Express):**
```javascript
app.post('/api/payments/transfer-to-owner', async (req, res) => {
  try {
    const {
      request_id,
      payment_intent_id,
      owner_stripe_account_id,
      total_amount,
      platform_fee,
      owner_payout,
      currency = 'usd'
    } = req.body;

    // First, capture the Payment Intent to actually charge the customer
    const paymentIntent = await stripe.paymentIntents.retrieve(payment_intent_id);
    
    if (paymentIntent.status !== 'requires_capture') {
      // If already captured, just create transfer
      // If not in correct state, throw error
      if (paymentIntent.status === 'succeeded') {
        // Already captured, proceed with transfer
      } else {
        throw new Error(`Payment Intent is in invalid state: ${paymentIntent.status}`);
      }
    } else {
      // Capture the payment intent
      await stripe.paymentIntents.capture(paymentIntent_id);
    }

    // Create transfer to owner's Stripe Connect account
    const transfer = await stripe.transfers.create({
      amount: owner_payout,
      currency,
      destination: owner_stripe_account_id,
      metadata: {
        request_id,
        payment_intent_id,
      },
    });

    // Platform fee is automatically kept in your Stripe account
    // (it's the difference between total_amount and owner_payout)

    res.json({
      transfer_id: transfer.id,
      success: true,
    });
  } catch (error) {
    console.error('Error transferring payment:', error);
    res.status(500).json({ error: error.message });
  }
});
```

### 4. Refund Payment to Renter

**POST** `/api/payments/refund`

Refunds held funds to renter when booking is cancelled. **Connect net-zero:** if a separate `Transfer` (`tr_…`) was created to the owner’s Connect account when the ride completed, the app sends `stripe_connect_transfer_id`. The server must **reverse that transfer first** (pull funds back to the platform), then refund the PaymentIntent. Otherwise the renter is refunded but the host’s Connect balance keeps the transferred amount.

**Request Body:**
```json
{
  "request_id": "booking_request_uuid",
  "payment_intent_id": "pi_xxxxx",
  "payment_status": "pending_payout",
  "force_refund": true,
  "stripe_connect_transfer_id": "tr_xxxxx"
}
```

`stripe_connect_transfer_id` is optional (omit for old rows or holds with no transfer yet).

**Response:**
```json
{
  "refund_id": "re_xxxxx",
  "success": true
}
```

**Backend Implementation (Node.js/Express):**
```javascript
app.post('/api/payments/refund', async (req, res) => {
  try {
    const {
      request_id,
      payment_intent_id,
      stripe_connect_transfer_id,
    } = req.body;

    if (!payment_intent_id) {
      return res.status(400).json({ error: 'payment_intent_id required' });
    }

    // 1) If ride completed created a Transfer to Connect, reverse it first so platform can fund the card refund.
    if (stripe_connect_transfer_id && String(stripe_connect_transfer_id).startsWith('tr_')) {
      try {
        await stripe.transfers.createReversal(stripe_connect_transfer_id, {
          metadata: { request_id: String(request_id || ''), reason: 'booking_cancelled_or_refunded' },
        });
      } catch (revErr) {
        const msg = revErr?.message || String(revErr);
        // Idempotent-ish: already reversed, or insufficient balance on Connect — log and continue to refund attempt
        if (!/already been fully reversed|has already been reversed/i.test(msg)) {
          console.warn('[refund] transfer reversal warning:', stripe_connect_transfer_id, msg);
        }
      }
    }

    const paymentIntent = await stripe.paymentIntents.retrieve(payment_intent_id);

    if (paymentIntent.status === 'requires_capture') {
      await stripe.paymentIntents.cancel(payment_intent_id);
      return res.json({ refund_id: null, success: true, message: 'uncaptured_payment_cancelled' });
    }

    if (paymentIntent.status === 'succeeded') {
      const refundParams = {
        payment_intent: payment_intent_id,
        metadata: { request_id: String(request_id || ''), reason: 'booking_cancelled' },
      };
      // Destination / Connect charges: pull back transfer + application fee when applicable
      if (paymentIntent.transfer_data?.destination) {
        refundParams.reverse_transfer = true;
      }
      if (paymentIntent.application_fee_amount) {
        refundParams.refund_application_fee = true;
      }

      const refund = await stripe.refunds.create(refundParams);
      return res.json({ refund_id: refund.id, success: true });
    }

    if (paymentIntent.status === 'canceled') {
      return res.json({ refund_id: null, success: true, message: 'Payment was already cancelled' });
    }

    throw new Error(`Cannot refund payment in status: ${paymentIntent.status}`);
  } catch (error) {
    console.error('Error refunding payment:', error);
    res.status(500).json({ error: error.message });
  }
});
```

**Recommended (new transfers):** when creating transfers in `complete-instant-booking` / `transfer-to-owner`, set `source_transaction` to the **Charge** id (`paymentIntent.latest_charge`) so Stripe can tie the transfer to the charge. Full refunds may then auto-reverse linked transfers; still persist `transfer.id` to `stripe_connect_transfer_id` for explicit reversal when needed.

**This repo’s `payments-api/`** is a minimal Vercel project (`GET /api/health`, `GET /api/oauth/google-calendar-callback` only). **Stripe payment routes** (`/api/payments/*`, etc.) must be implemented and hosted on a separate backend; point `EXPO_PUBLIC_API_URL` at that host. Optional JSON field **`amount`**: integer cents for a partial refund on a succeeded PaymentIntent.

## Environment Variables

Set these in your backend:

```bash
STRIPE_SECRET_KEY=sk_live_YOUR_SECRET_KEY_FROM_STRIPE_DASHBOARD
```

## Important Notes

1. **Manual Capture**: Payment Intents must use `capture_method: 'manual'` to hold funds without immediately charging.

2. **Platform Fee**: The platform fee is 25% of the booking (75% goes to owner). When you transfer the owner payout (75%) to the owner's Stripe Connect account, the 25% platform fee automatically remains in your Stripe account.

3. **Stripe Connect**: Owners must complete Stripe Connect onboarding before they can receive transfers. See `STRIPE_SETUP.md` for Connect setup.

4. **Error Handling**: All payment operations should have proper error handling and logging. Failures should be logged but shouldn't break the booking flow (payments can be processed manually later if needed).

5. **Webhooks**: Consider setting up Stripe webhooks to handle payment status changes and failures:
   - `payment_intent.succeeded`
   - `payment_intent.payment_failed`
   - `transfer.created`
   - `refund.created`

6. **Security**: 
   - Never expose your Stripe secret key in the mobile app
   - Always validate requests on the backend
   - Use authentication to ensure only authorized users can trigger payments
   - Store payment intent IDs securely in your database

## Testing

Use Stripe test mode for development:
- Test publishable key: `pk_test_...`
- Test secret key: `sk_test_...`
- Test cards: https://stripe.com/docs/testing

