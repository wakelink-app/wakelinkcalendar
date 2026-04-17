# Apply Migration 084: Fix Deposit Amount COALESCE Error

## Problem

The `confirm_booking` function was trying to COALESCE a TEXT (deposit_payment_intent_id) with an INTEGER (deposit_amount_cents), causing a SQL type mismatch error:

```
COALESCE types text and integer cannot be matched
```

## Solution

Migration 084 fixes this by using a CASE statement instead of COALESCE for `deposit_amount_cents`.

## How to Apply

1. **Open Supabase Dashboard**
   - Go to: https://supabase.com/dashboard
   - Select your project

2. **Navigate to SQL Editor**
   - Click "SQL Editor" in the left sidebar
   - Click "New query"

3. **Run the Migration**
   - Copy the contents of `supabase/migrations/084_fix_deposit_amount_coalesce.sql`
   - Paste into the SQL Editor
   - Click "Run" or press Cmd/Ctrl + Enter

4. **Verify**
   - The function should be updated without errors
   - Try creating a booking to confirm it works

## What Changed

- Changed `deposit_amount_cents = COALESCE(p_deposit_payment_intent_id, deposit_amount_cents, 50000)` 
- To: `deposit_amount_cents = CASE WHEN p_deposit_payment_intent_id IS NOT NULL THEN 50 ELSE deposit_amount_cents END`
- This properly sets deposit amount to 50 cents ($0.50) when a deposit PaymentIntent is provided

---

**Migration file:** `supabase/migrations/084_fix_deposit_amount_coalesce.sql`


