# Apply Migration 090: Platform Fee 20% → 25%

This migration updates the platform fee from 20% to 25% (75% to owner, 25% to platform).

## Steps

1. In Supabase Dashboard → SQL Editor, run the contents of:
   ```
   supabase/migrations/090_update_platform_fee_to_25.sql
   ```

2. Or via CLI:
   ```bash
   supabase db push
   ```

## What it does

- Sets `platform_fee_percentage` default to 25.0 for `booking_requests` and `bookings`
- Updates existing rows with NULL or 20.0 to 25.0

## Already updated (no migration needed)

- `backend/server.js` – uses 25%
- `services/paymentService.ts` – uses 25%
- `app/owner-hub-earnings.tsx` – uses 25%
- `app/admin-affiliate-dashboard.tsx` – uses `lifetime_platform_fee` from DB (or 25% fallback)
- Docs: `REFERRAL_AFFILIATE_SETUP.md`, `PAYMENT_BACKEND_API.md`, `PAYMENT_ESCROW_FLOW.md`
