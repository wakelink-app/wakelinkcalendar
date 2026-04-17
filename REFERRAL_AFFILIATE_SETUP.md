# Owner Referral / Affiliate System

When an owner was brought in by a marketer/referrer, every completed booking for that owner creates a referral payout record. Referral = 25% of platform fee (platform fee = 25% of booking total).

## Assigning an Owner to a Referrer

### Option A: Use Admin App (easiest)

1. **Run migrations** in Supabase: `087_owner_referral_affiliate_system.sql` and `088_owner_earnings_summary.sql` (creates `affiliates` table)
2. Set `EXPO_PUBLIC_API_URL` in `.env` to your backend URL
3. Go to **Support** → long-press → **Admin** → verify code → **Affiliates**
4. **Assign**: Enter marketer name (or pick existing), owner email (or pick), tap Assign

### Option B: Supabase SQL

### 1. Create an Affiliate (if needed)

In **Supabase Studio** → SQL Editor:

```sql
INSERT INTO affiliates (full_name, email)
VALUES ('Jane Marketer', 'jane@example.com')
RETURNING id, full_name, email, created_at;
```

Note the returned `id` (UUID).

### 2. Assign Owner to Referrer

**Option A: By owner email**

```sql
UPDATE user_profiles
SET referrer_id = 'YOUR_AFFILIATE_UUID_HERE',
    referral_percent = 25
WHERE email = 'owner@example.com';
```

**Option B: By owner user ID**

```sql
UPDATE user_profiles
SET referrer_id = 'YOUR_AFFILIATE_UUID_HERE',
    referral_percent = 25
WHERE id = 'OWNER_USER_UUID_HERE';
```

Replace `YOUR_AFFILIATE_UUID_HERE` with the affiliate's `id` from step 1. Default `referral_percent` is 25; change if needed.

### 3. Verify

```sql
SELECT up.id, up.full_name, up.email, up.referrer_id, up.referral_percent, a.full_name AS referrer_name
FROM user_profiles up
LEFT JOIN affiliates a ON a.id = up.referrer_id
WHERE up.referrer_id IS NOT NULL;
```

## Admin API Endpoints (require x-admin-key)

- `GET /api/admin/referral-payouts?referrer_id=UUID` – All payouts for a referrer
- `GET /api/admin/referral-payouts/summary?referrer_id=UUID` – Total pending amount for referrer
- `GET /api/admin/referral-payouts/by-owner?owner_id=UUID` – Payouts for a specific owner
- `GET /api/admin/referral-payouts/all` – All referral payouts (bookings that generated payouts)
- `GET /api/admin/owner-earnings` – All owners with lifetime_owner_earnings, lifetime_platform_fee
- `GET /api/admin/affiliate-owner-earnings` – Affiliates with their referred owners and each owner's lifetime totals

## Owner Earnings Views (Supabase SQL)

- `owner_earnings_summary` – Per owner: owner_name, owner_email, lifetime_owner_earnings, lifetime_platform_fee, lifetime_booking_total
- `affiliate_owner_earnings` – Per affiliate: their referred owners with each owner's lifetime totals

## Tables

- **affiliates** – Marketers/referrers (id, full_name, email, created_at)
- **user_profiles** – `referrer_id`, `referral_percent` (default 25)
- **referral_payouts** – One row per completed booking for referred owners

## Business Logic

- Platform fee = 25% of booking total
- Referrer commission = 25% of platform fee (configurable via `referral_percent`)
- Example: $240 booking → $48 platform fee → $12 referral payout
- Only completed bookings; no payouts for canceled or refunded
- Unique constraint prevents duplicate payouts per booking
