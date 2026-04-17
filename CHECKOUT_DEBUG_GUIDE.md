# Checkout "Renter profile not found" - Debug Guide

## Exact cause: A, B, or C?

| Cause | Meaning | How to verify |
|-------|---------|---------------|
| **A) Missing profile row** | User exists in auth.users but no row in user_profiles | Run SQL below - user_profiles returns 0 rows |
| **B) Wrong id from frontend** | Frontend sends wrong/empty renter_id | Check frontend log: `renter_id_field_value` |
| **C) Wrong table/query on backend** | Backend queries wrong table or column | Check backend log: `exact_query`, `table` |

---

## 1. Frontend: Confirm & Pay handler

**File:** `app/booking-checkout.tsx`

**Request body sent (field name for renter id is `renter_id`):**
```json
{
  "request_id": "temp_<UUID>_<timestamp>",
  "amount": <cents>,
  "renter_id": "<auth_user_uuid>",
  "payment_method_id": "pm_xxx",
  "currency": "usd",
  "idempotency_key": "ride_...",
  "metadata": {
    "booking_id": "temp_...",
    "renter_id": "<auth_user_uuid>",
    "type": "ride_payment"
  }
}
```

**Frontend logs (before fetch):**
- `supabase.auth.getUser().data.user.id`
- `renterId (used as renter_id in request)`
- `RUN_THIS_SQL: SELECT * FROM user_profiles WHERE id = '<id>';`
- `request_body_sent` (full JSON)
- `renter_id_field_value`

---

## 2. Backend: create-payment-intent route

**Extracts:** `renter_id` from `req.body`  
**Uses for lookup:** `userId = renterIdStr` (renter_id trimmed)  
**Passes to:** `createCustomerScopedPaymentIntent({ userId: renterIdStr })`

---

## 3. Backend: createCustomerScopedPaymentIntent lookup

**Tables tried (in order):**
1. `user_profiles` - `SELECT id, email, stripe_customer_id FROM user_profiles WHERE id = :userId`
2. `profiles` - if user_profiles returns no row

**Backend logs:**
- `request_body_received`
- `renter_id_from_request`
- `userId_passed_to_lookup`
- `exact_query: SELECT ... FROM user_profiles WHERE id = '...'`
- `profile_lookup_result: { table, found, userId, error }`

---

## 4. Run this SQL in Supabase

Replace `<AUTH_USER_ID>` with the id from frontend log.

```sql
SELECT * FROM user_profiles WHERE id = '<AUTH_USER_ID>';
SELECT * FROM profiles WHERE id = '<AUTH_USER_ID>';
SELECT id, email FROM auth.users WHERE id = '<AUTH_USER_ID>';
```

**Interpretation:**
- user_profiles has row → Backend should find it (check backend logs for error)
- user_profiles has 0 rows, auth.users has row → **A) Missing profile row**
- Frontend renter_id ≠ auth user id → **B) Wrong id**
- Backend logs show wrong table/query → **C) Wrong table**

---

## 5. Fix for A) Missing profile row

The `handle_new_user` trigger (migration 004) should create user_profiles on signup. If it didn't run (e.g. OAuth, pre-migration user):

**Manual fix:** Insert the row in Supabase SQL Editor:
```sql
INSERT INTO user_profiles (id, email, full_name)
SELECT id, email, COALESCE(raw_user_meta_data->>'name', email)
FROM auth.users
WHERE id = '<AUTH_USER_ID>'
ON CONFLICT (id) DO NOTHING;
```

The backend auth fallback also creates the row when `auth.admin.getUserById` succeeds - ensure `SUPABASE_SERVICE_ROLE_KEY` is set on Vercel.
