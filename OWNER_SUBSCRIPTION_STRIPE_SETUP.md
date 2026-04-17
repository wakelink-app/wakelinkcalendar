# Owner Subscription — Stripe Setup

To make the Owner Hub subscription flow work correctly with Stripe, you need the following.

## 1. Stripe Price ID

**Configured:** `price_1TC8RT0VkAz3wy2xJWAMeRLl` ($20/month)

## 2. Environment Variable

Add to your **backend** `.env` (or Vercel env vars):

```
STRIPE_OWNER_SUBSCRIPTION_PRICE_ID=price_1TC8RT0VkAz3wy2xJWAMeRLl
```

## 3. Backend Endpoint

Create **POST** `/api/stripe/create-owner-subscription`:

**Request body:**
```json
{
  "userId": "uuid-from-supabase",
  "paymentMethodId": "pm_xxxxxxxxxxxxx"
}
```

**Backend logic:**
1. Get `stripe_customer_id` from `user_profiles` for `userId`
2. If no customer exists → create Stripe customer, save to DB, use new ID
3. Ensure payment method belongs to customer (attach if needed)
4. Create subscription:
   ```javascript
   const subscription = await stripe.subscriptions.create({
     customer: stripeCustomerId,
     default_payment_method: paymentMethodId,
     items: [{ price: process.env.STRIPE_OWNER_SUBSCRIPTION_PRICE_ID }],
     payment_behavior: 'default_incomplete', // or 'error_if_incomplete'
     expand: ['latest_invoice.payment_intent'],
   });
   ```
5. Return: `{ subscriptionId: subscription.id, status: subscription.status }`

**Response:**
```json
{
  "subscriptionId": "sub_xxxxxxxxxxxxx",
  "status": "active"
}
```

## 4. Client Update

The app (`OwnerSubscriptionBottomSheet`) will call this endpoint instead of directly updating the profile. The backend returns the real Stripe subscription ID (`sub_xxx`), which gets stored in `owner_subscription_stripe_subscription_id`.

## Summary — What You Need

| Item | Where | Example |
|------|-------|---------|
| **Price ID** | Stripe Dashboard → Products → Add price | `price_1TC8RT0VkAz3wy2xJWAMeRLl` |
| **STRIPE_OWNER_SUBSCRIPTION_PRICE_ID** | Backend `.env` / Vercel | `price_1TC8RT0VkAz3wy2xJWAMeRLl` |
| **stripe_customer_id** | `user_profiles` table (from add-card flow) | `cus_xxxxxxxxxxxxx` |
| **payment_method_id** | From saved cards (user taps one) | `pm_xxxxxxxxxxxxx` |

## Database Fields Used

- `user_profiles.stripe_customer_id` — Must exist (created when user adds first card)
- `user_profiles.owner_subscription_active` — Set `true` on success
- `user_profiles.owner_subscription_stripe_subscription_id` — Store `sub_xxx` from Stripe
- `user_profiles.owner_subscription_expires_at` — Optional: from `subscription.current_period_end`
- `user_profiles.owner_subscription_status` — Optional: `subscription.status`

## Webhooks (Optional but Recommended)

Handle `customer.subscription.updated` and `customer.subscription.deleted` to keep `owner_subscription_active` in sync when users cancel or Stripe retries fail.
