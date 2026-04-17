# Fix Stripe Checkout Return Flow (Vercel Login)

If you see a **Vercel login** page instead of returning to the app after Stripe Checkout, Vercel's **Deployment Protection** is blocking our return routes.

## Return Flow (Fixed)

1. **Stripe Checkout** completes → redirects to our backend
2. **Backend routes** (public, no auth):
   - `/payment-success?session_id={CHECKOUT_SESSION_ID}` – add card
   - `/payment-cancel` – add card cancelled
   - `/subscription-success?session_id={CHECKOUT_SESSION_ID}` – subscription
   - `/subscription-cancel` – subscription cancelled
   - `/stripe-return` – Stripe Connect onboarding return
   - `/stripe-refresh` – Stripe Connect session refresh
3. **Our pages** show "Done! X out & return to app" with a link to `wakelink://`
4. **User taps** → app opens via deep link, payments refresh

## Fix: Disable Deployment Protection for Backend

1. Go to [Vercel Dashboard](https://vercel.com/dashboard)
2. Open your **backend** project (the one with `EXPO_PUBLIC_API_URL`)
3. **Settings** → **Deployment Protection**
4. Set protection to **None**

This makes `/payment-success`, `/payment-cancel`, etc. publicly accessible.

## Environment: BACKEND_URL (Vercel)

**Set in Vercel Dashboard → Backend Project → Settings → Environment Variables:**

```
BACKEND_URL=https://wakelink-api.vercel.app
```

- If set: Stripe redirect URLs use this (always public production)
- If unset: Backend uses `https://wakelink-api.vercel.app` (hardcoded fallback)
- **Never** rely on `VERCEL_URL` alone – it can be a preview/protected deployment URL

## Verify

1. Add card in app → complete in Stripe
2. See "Done! Card connected ✅" page (not Vercel login)
3. Tap "X out & return to app" → app opens, new card appears
