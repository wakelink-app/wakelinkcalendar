# Stripe Re-integration Guide

Stripe has been cleanly stripped from the codebase. All API routes, UI, and service structure are preserved. Follow these steps to re-add Stripe.

## 1. Install Packages

```bash
# Root (mobile app)
npm install @stripe/stripe-react-native

# Backend
cd backend && npm install stripe
```

## 2. Backend Configuration

**backend/server.js:**
- Remove the early return in `create-account-link` (the block that returns 503 with STRIPE_NOT_CONFIGURED)
- Replace the Stripe stub at the top with the full initialization:

```javascript
const Stripe = require('stripe');
let stripe = null;

function getStripeInstance() {
  if (stripe) return stripe;
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (stripeKey) {
    stripe = new Stripe(stripeKey.trim(), {
      apiVersion: "2024-06-20",
      maxNetworkRetries: 2,
      timeout: 10000,
      telemetry: false,
    });
    return stripe;
  }
  return null;
}

try {
  if (process.env.STRIPE_SECRET_KEY) stripe = getStripeInstance();
} catch (e) { console.error('Stripe init error:', e); }
```

- Restore the full `test-connection` handler (see git history or STRIPE_SETUP.md)
- Add `STRIPE_SECRET_KEY` to backend `.env`

## 3. Mobile App Configuration

**constants/Stripe.ts:**
- Set `STRIPE_PUBLISHABLE_KEY` to your pk_test_... or pk_live_... key
- Or use `EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY` in `.env`

**components/SafeStripeProvider.tsx:**
- Uncomment the try/catch block that requires `@stripe/stripe-react-native`
- Add back: `import { STRIPE_PUBLISHABLE_KEY } from '../constants/Stripe';`

## 4. Environment Variables

| Location | Variable | Description |
|----------|----------|-------------|
| Backend .env | STRIPE_SECRET_KEY | sk_test_... or sk_live_... |
| App .env | EXPO_PUBLIC_STRIPE_PUBLISHABLE_KEY | pk_test_... or pk_live_... |
| App .env | EXPO_PUBLIC_API_URL | Backend URL for payment endpoints |

## 5. Verify

- Backend: `GET /api/stripe/test-connection` should return `status: 'connected'`
- App: Add payment method flow should open Stripe Checkout
- Owner hub: Stripe Connect onboarding should work

## Preserved Structure (No Changes Needed)

- `services/paymentService.ts` - API calls to backend
- `services/paymentMethodService.ts` - Fetches from `/api/stripe/payment-methods`
- `services/stripeStatusService.ts` - Reads from DB, refreshes via API
- `app/add-payment-method.tsx` - Uses create-setup-session
- All backend routes: `/api/stripe/*`, `/api/payments/*`
