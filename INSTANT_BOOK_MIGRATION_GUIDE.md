# Instant Book Migration Guide

## Overview

Instant Book now uses a **dedicated `bookings` table** separate from `booking_requests` (legacy request/approval flow).

## Database Changes

### Migration Order (Run in Supabase SQL Editor):

1. **066_create_bookings_table_instant_book.sql**
   - Creates `bookings` table for Instant Book
   - Fields: id, listing_id, renter_id, owner_id, start_time, end_time, status, expires_at, stripe_payment_intent_id, etc.
   - **NO `hours` column** - duration is derived from (end_time - start_time)
   - RLS policies for security

2. **067_update_reserve_slot_use_bookings_table.sql**
   - Updates `reserve_slot()` to use `bookings` table (not `booking_requests`)
   - Updates `confirm_booking()` to use `bookings` table (not `booking_requests`)
   - Both functions now work with the dedicated table

3. **068_update_availability_filtering_use_bookings_table.sql**
   - Updates `get_available_owners_for_map()` to check `bookings` table
   - Also checks `booking_requests` (for legacy flow compatibility)
   - Excludes active holds and confirmed bookings from both tables

## Table Structure

### `bookings` Table (Instant Book)
```sql
- id uuid (PK)
- listing_id text
- renter_id text
- owner_id text
- start_time timestamptz
- end_time timestamptz
- status text ('hold', 'confirmed', 'cancelled')
- expires_at timestamptz (only for holds, NULL for confirmed)
- stripe_payment_intent_id text
- total_price numeric
- pickup_latitude numeric
- pickup_longitude numeric
- pickup_address text
- renter_name text
- created_at timestamptz
- updated_at timestamptz
```

**Key Differences from `booking_requests`:**
- ✅ NO `hours` column (duration calculated from start_time/end_time)
- ✅ Simpler status: 'hold', 'confirmed', 'cancelled'
- ✅ Dedicated for Instant Book only

### `booking_requests` Table (Legacy)
- Still used for request/approval flow
- Has `hours` column (NOT NULL)
- Complex statuses: 'SEARCHING', 'OWNER_LOCKED', etc.
- **Instant Book does NOT touch this table**

## Flow

### 1. Reserve Slot (Checkout Screen Mount)
```typescript
supabase.rpc('reserve_slot', {
  p_listing_id: listingId,
  p_start_time: startDate.toISOString(),
  p_end_time: endDate.toISOString(),
})
```
- Inserts into `bookings` table with `status='hold'`
- Sets `expires_at = NOW() + 10 minutes`
- Returns `hold_id` and `expires_at`

### 2. Confirm Booking (After Payment)
```typescript
supabase.rpc('confirm_booking', {
  p_hold_id: holdId,
  p_payment_intent_id: paymentIntentId,
})
```
- Updates `bookings` row: `status='confirmed'`, `expires_at=NULL`
- Saves `stripe_payment_intent_id`
- Returns `booking_id`

### 3. Availability Filtering
- Checks `bookings` table for active holds and confirmed bookings
- Also checks `booking_requests` (legacy flow compatibility)
- Excludes overlapping time slots

## Testing Checklist

- [ ] Run all 3 migrations in order
- [ ] Test checkout flow: reserve slot → confirm booking
- [ ] Verify holds expire after 10 minutes
- [ ] Test double-booking prevention (try booking same slot twice)
- [ ] Verify availability filtering excludes active holds
- [ ] Confirm `booking_requests` table is NOT touched by Instant Book

## Notes

- Instant Book and legacy request/approval flow are now completely separate
- `bookings` table is dedicated to Instant Book
- `booking_requests` table remains for legacy flow only
- Both tables are checked for availability to prevent conflicts

