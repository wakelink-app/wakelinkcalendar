# Owner Referral / Affiliate Implementation Summary

## 1. SQL Migration

**File:** `supabase/migrations/087_owner_referral_affiliate_system.sql`

Run: `supabase db push` or apply via Supabase Dashboard → SQL Editor.

Creates:
- **affiliates** – id, full_name, email, created_at
- **user_profiles** – referrer_id (FK to affiliates), referral_percent (default 25)
- **referral_payouts** – id, referrer_id, owner_id, booking_id, booking_request_id, booking_total, platform_fee_amount, referral_percent, referral_amount, status, created_at
- Unique constraints on booking_id and booking_request_id to prevent duplicate payouts

## 2. Backend Logic

**File:** `backend/server.js`

### createReferralPayoutIfEligible()
- Called when a booking is completed (payment captured)
- Loads owner’s referrer_id and referral_percent from user_profiles
- If referrer exists: platform_fee = booking_total × 0.20, referral_amount = platform_fee × (referral_percent / 100)
- Inserts into referral_payouts (skips if payout already exists)
- Rounds amounts to 2 decimals

### cancelReferralPayoutOnRefund()
- Called when a refund succeeds
- Sets referral_payout status to `cancelled` for that booking/booking_request

### Trigger points
1. **Instant bookings:** `POST /api/payments/complete-instant-booking` – after booking update to completed
2. **Legacy bookings:** `POST /api/payments/capture-payment` – after successful capture (uses request_id)
3. **Refunds:** `POST /api/payments/refund` – after successful refund, cancels referral payout

## 3. Frontend / Admin

- **services/referralService.ts** – Helper queries (use via backend admin API; RLS blocks direct client access)
- **REFERRAL_AFFILIATE_SETUP.md** – How to assign owners to referrers in Supabase

No admin UI added; assignment is done in Supabase Studio (SQL or Table Editor).

## 4. Admin API Endpoints (require x-admin-key)

- `GET /api/admin/referral-payouts?referrer_id=UUID` – All payouts for a referrer
- `GET /api/admin/referral-payouts/summary?referrer_id=UUID` – Total pending for referrer
- `GET /api/admin/referral-payouts/by-owner?owner_id=UUID` – Payouts for a specific owner
- `GET /api/admin/referral-payouts/all` – All referral payouts

## 5. Test Plan

### Setup
1. Apply migration 087
2. Create affiliate: `INSERT INTO affiliates (full_name, email) VALUES ('Test Referrer', 'ref@test.com') RETURNING id;`
3. Assign owner: `UPDATE user_profiles SET referrer_id = '<affiliate_id>', referral_percent = 25 WHERE id = '<owner_user_id>';`

### Test cases

| # | Scenario | Expected |
|---|----------|----------|
| 1 | Completed instant booking ($240) for referred owner | referral_payouts row: booking_total=240, platform_fee=48, referral_amount=12|
| 2 | Completed legacy booking (booking_requests) for referred owner | referral_payouts row with booking_request_id |
| 3 | Completed booking for owner with no referrer | No referral_payouts row |
| 4 | Same booking completed twice (retry) | No duplicate payout (unique constraint) |
| 5 | Booking cancelled before completion | No referral_payouts row |
| 6 | Booking completed then refunded | referral_payouts row: status='cancelled' |
| 7 | Owner with referral_percent=30, $100 booking | platform_fee=20, referral_amount=6 |
| 8 | Admin API: GET /referral-payouts?referrer_id=X | Returns payouts for that referrer |

### Manual verification
```sql
SELECT * FROM referral_payouts ORDER BY created_at DESC LIMIT 10;
SELECT * FROM user_profiles WHERE referrer_id IS NOT NULL;
```
