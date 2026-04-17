# Stripe Redirect URL Audit – Summary

## Endpoints That Create Stripe Sessions/Links

| Endpoint | Mode | success_url | cancel_url | return_url | refresh_url |
|----------|------|-------------|-------------|------------|-------------|
| `POST /api/stripe/create-setup-session` | setup | `{base}/payment-success?session_id={CHECKOUT_SESSION_ID}` | `{base}/payment-cancel` | – | – |
| `POST /api/create-checkout-session` | subscription | `{base}/subscription-success?session_id={CHECKOUT_SESSION_ID}` | `{base}/subscription-cancel` | – | – |
| `POST /api/stripe/create-account-link` | account_onboarding | – | – | `{base}/stripe-return` | `{base}/stripe-refresh` |
| `POST /api/stripe/send-account-link-email` | account_onboarding | – | – | `{base}/stripe-return` | `{base}/stripe-refresh` |

## Base URL Logic

- **If `BACKEND_URL` is set:** Use it (trimmed, with `https://` if missing).
- **Otherwise:** Use `https://wakelink-api.vercel.app`.

`VERCEL_URL` is no longer used for redirects to avoid preview/protected URLs.

## Public Return Routes (No Auth)

| Route | Purpose |
|-------|---------|
| `/payment-success` | Add card success |
| `/payment-cancel` | Add card cancelled |
| `/subscription-success` | Subscription success |
| `/subscription-cancel` | Subscription cancelled |
| `/stripe-return` | Stripe Connect onboarding return |
| `/stripe-refresh` | Stripe Connect session refresh |

## Logging

Each Stripe session/link creation logs:

```
[StripeRedirect] endpoint=create-setup-session mode=setup baseSource=BACKEND_URL base=https://wakelink-api.vercel.app
[StripeRedirect] success_url=https://wakelink-api.vercel.app/payment-success?session_id={CHECKOUT_SESSION_ID}
[StripeRedirect] cancel_url=https://wakelink-api.vercel.app/payment-cancel
```

## App Configuration

- **scheme:** `wakelink` (in `app.json`)
- **Deep link handlers** in `_layout.tsx`:
  - `payment-success` → `/payments`, clear cache, alert
  - `payment-cancel` → `/payments`
  - `subscription-success` → `/owner-hub`, alert
  - `subscription-cancel` → `/owner-hub`
  - `stripe/return`, `stripe/refresh` → handled in `owner-hub-earnings.tsx`

## Vercel Setup

1. **Deployment Protection:** Set to **None** for the backend project.
2. **Environment variable:** `BACKEND_URL=https://wakelink-api.vercel.app` (optional but recommended).
