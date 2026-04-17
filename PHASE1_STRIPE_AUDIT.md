# Phase 1 — Stripe Extraction Audit

## Summary of Findings

### Actively Used Stripe Code (KEEP)
- **payments.tsx** — Inline add-card flow with openAuthSessionAsync, verify-setup-session, deep link handling, retry logic. Primary renter card flow.
- **owner-hub-earnings.tsx** — Owner bank/Connect flow: createConnectAccount, createAccountLink, openOnboardingUrl, deep link listener for stripe/return, status refresh.
- **stripeService.ts** — Core API: createConnectAccount, createAccountLink, getAccountStatusByUserId, openOnboardingUrl, unlinkAccount, etc.
- **paymentMethodService.ts** — getPaymentMethods, removePaymentMethod (calls backend /api/stripe/payment-methods).
- **paymentService.ts** — Booking payment, refund, cashOut (uses Stripe via backend).
- **Backend server.js** — All /api/stripe/* routes, /payment-success, /payment-cancel, /stripe-return, /stripe-refresh.
- **_layout.tsx** — Deep link handlers: payment-success, subscription-success, payment-cancel, subscription-cancel.
- **owner-subscription-payment.tsx** — Owner subscription checkout (Stripe Checkout).
- **cacheService.ts** — getCachedStripeStatus (used by booking-confirmed, bookings).
- **stripeStatusService.ts** — getStripeConnectStatus, updateStripeConnectStatus.
- **profileService.ts** — stripe_connect_account_id, stripe_customer_id, etc.
- **constants/Stripe.ts** — STRIPE_PUBLISHABLE_KEY placeholder.
- **Database** — stripe_customer_id, stripe_connect_account_id, stripe_* fields in migrations.

### Duplicate / Dead Stripe Code (REMOVE or DISABLE)
1. **add-payment-method.tsx** — Dead screen. Uses openBrowserAsync (broken return flow). No navigation to it. Duplicate of payments inline flow.
2. **owner-hub.tsx** — Dead Stripe code: stripeOnboarded, isCheckingStripe, isStartingOnboarding, checkStripeOnboardingStatus, handleStartStripeOnboarding. Never rendered in UI. Bank setup lives in owner-hub-earnings only.
3. **SafeStripeProvider.tsx** — Unused (Stripe stripped). No imports.
4. **StripeCardField.tsx** — Unused. No imports.
5. **StripeCheckoutWebView.tsx** — Unused. No imports.

### Risky / Incomplete
- **owner-hub** used returnUrl `wakelink://owner-hub` (dead code path) vs **owner-hub-earnings** uses `wakelink://stripe/return` (correct).
- **_layout** does NOT handle `stripe/return` or `stripe/refresh` — when app opens fresh from Connect return, no one navigates to owner-hub-earnings.

### Preserved for Re-integration
- Backend Stripe routes, env vars, DB schema.
- stripeService, paymentMethodService, paymentService.
- constants/Stripe.ts, .cursor/rules/stripe-customer-management.mdc.

---

## Phase 1 Changes Implemented

### 1. _layout.tsx
- **Added** `handleStripeConnectReturnDeepLink` for `stripe/return` and `stripe/refresh` URLs.
- **Added** calls in `handleInitialURL` and `handleURL` so app opens to owner-hub-earnings when returning from Stripe Connect onboarding.

### 2. owner-hub.tsx
- **Removed** dead Stripe code: stripeOnboarded, isCheckingStripe, isStartingOnboarding, checkStripeOnboardingStatus, handleStartStripeOnboarding.
- **Removed** useFocusEffect call to checkStripeOnboardingStatus.
- **Removed** imports: stripeService, Linking, WebBrowser.
- Bank setup now lives only in owner-hub-earnings (single canonical flow).

### 3. add-payment-method.tsx
- **Replaced** with redirect to /payments. Duplicate broken flow removed; canonical add-card flow is in payments.tsx.

### 4. owner-hub-earnings.tsx
- **Fixed** duplicate StyleSheet keys (identityVerificationBanner, etc.) that caused TS1117.

### 5. Stripe components (SafeStripeProvider, StripeCardField, StripeCheckoutWebView)
- **Added** TODO Phase 3 comments. Left in place for re-integration; no imports, no runtime impact.
