# Clear All Payment Data (Migration 089)

Sets all dollar amounts to **$0** on both renter and owner sides.

## Option 1: Run migration (Supabase)

```bash
supabase db push
# or apply 089_clear_all_payment_data.sql manually in Supabase SQL Editor
```

## Option 2: Admin Hub (in-app)

1. Long-press Support page to open Admin Hub
2. Request & verify admin code
3. Tap **Clear All Payments**
4. Confirm

This calls the backend API to clear the database and clears local payout history on the current device.

## What gets cleared

- **Renter**: Held amount in escrow → $0 (booking_requests + bookings marked refunded; active bookings cancelled)
- **Owner**: Balance, weekly/monthly earnings, payouts → $0 (payment_status set to refunded)
- **Local**: Owner payout history (AsyncStorage) on the device that triggered the clear
