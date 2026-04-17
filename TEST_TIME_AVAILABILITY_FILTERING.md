# Booking Time Availability Filtering - Test Cases

## Overview
This document describes test cases for the `get_available_listings_for_time` RPC function, specifically focusing on boundary conditions for time-based availability filtering.

## Core Rule
A listing is "available" at `desiredTime` if there is NO blocking booking where:
```
booking.start_time <= desiredTime AND desiredTime < booking.end_time
```
**Note:** The end time is exclusive, meaning if a booking ends exactly at `desiredTime`, it does NOT block.

## Blocking Statuses
The following booking statuses block availability:
- `'RENTER_ACCEPTED'`
- `'DETAILS_SENT'`
- `'DOC_SIGNED'`
- `'COMPLETED'`

## Test Cases

### Test Case 1: Booking ends exactly at desiredTime (SHOULD NOT BLOCK)
**Setup:**
- Listing ID: `listing-123`
- Booking exists: `start_time = '2024-01-15 13:00:00'`, `end_time = '2024-01-15 14:00:00'`, `status = 'RENTER_ACCEPTED'`
- Desired time: `'2024-01-15 14:00:00'` (exactly at booking end)

**Expected Result:** Listing IS available (booking ends exactly at desiredTime, so it doesn't block)

**SQL Logic Check:**
```sql
-- Condition 1: start_time <= desiredTime
'2024-01-15 13:00:00' <= '2024-01-15 14:00:00' → TRUE

-- Condition 2: desiredTime < end_time (EXCLUSIVE)
'2024-01-15 14:00:00' < '2024-01-15 14:00:00' → FALSE

-- Combined: TRUE AND FALSE → FALSE (does NOT block)
```

### Test Case 2: Booking starts exactly at desiredTime (SHOULD BLOCK)
**Setup:**
- Listing ID: `listing-123`
- Booking exists: `start_time = '2024-01-15 14:00:00'`, `end_time = '2024-01-15 15:00:00'`, `status = 'RENTER_ACCEPTED'`
- Desired time: `'2024-01-15 14:00:00'` (exactly at booking start)

**Expected Result:** Listing IS NOT available (booking starts at desiredTime, so it blocks)

**SQL Logic Check:**
```sql
-- Condition 1: start_time <= desiredTime
'2024-01-15 14:00:00' <= '2024-01-15 14:00:00' → TRUE

-- Condition 2: desiredTime < end_time (EXCLUSIVE)
'2024-01-15 14:00:00' < '2024-01-15 15:00:00' → TRUE

-- Combined: TRUE AND TRUE → TRUE (DOES block)
```

### Test Case 3: DesiredTime falls within booking range (SHOULD BLOCK)
**Setup:**
- Listing ID: `listing-123`
- Booking exists: `start_time = '2024-01-15 13:00:00'`, `end_time = '2024-01-15 15:00:00'`, `status = 'RENTER_ACCEPTED'`
- Desired time: `'2024-01-15 14:30:00'` (within booking range)

**Expected Result:** Listing IS NOT available

**SQL Logic Check:**
```sql
-- Condition 1: start_time <= desiredTime
'2024-01-15 13:00:00' <= '2024-01-15 14:30:00' → TRUE

-- Condition 2: desiredTime < end_time (EXCLUSIVE)
'2024-01-15 14:30:00' < '2024-01-15 15:00:00' → TRUE

-- Combined: TRUE AND TRUE → TRUE (DOES block)
```

### Test Case 4: DesiredTime before booking starts (SHOULD NOT BLOCK)
**Setup:**
- Listing ID: `listing-123`
- Booking exists: `start_time = '2024-01-15 15:00:00'`, `end_time = '2024-01-15 16:00:00'`, `status = 'RENTER_ACCEPTED'`
- Desired time: `'2024-01-15 14:00:00'` (before booking starts)

**Expected Result:** Listing IS available

**SQL Logic Check:**
```sql
-- Condition 1: start_time <= desiredTime
'2024-01-15 15:00:00' <= '2024-01-15 14:00:00' → FALSE

-- Combined: FALSE AND ... → FALSE (does NOT block)
```

### Test Case 5: DesiredTime after booking ends (SHOULD NOT BLOCK)
**Setup:**
- Listing ID: `listing-123`
- Booking exists: `start_time = '2024-01-15 13:00:00'`, `end_time = '2024-01-15 14:00:00'`, `status = 'RENTER_ACCEPTED'`
- Desired time: `'2024-01-15 15:00:00'` (after booking ends)

**Expected Result:** Listing IS available

**SQL Logic Check:**
```sql
-- Condition 1: start_time <= desiredTime
'2024-01-15 13:00:00' <= '2024-01-15 15:00:00' → TRUE

-- Condition 2: desiredTime < end_time (EXCLUSIVE)
'2024-01-15 15:00:00' < '2024-01-15 14:00:00' → FALSE

-- Combined: TRUE AND FALSE → FALSE (does NOT block)
```

### Test Case 6: Non-blocking status (SHOULD NOT BLOCK)
**Setup:**
- Listing ID: `listing-123`
- Booking exists: `start_time = '2024-01-15 13:00:00'`, `end_time = '2024-01-15 15:00:00'`, `status = 'SEARCHING'` (non-blocking)
- Desired time: `'2024-01-15 14:00:00'` (within booking range)

**Expected Result:** Listing IS available (status is not blocking)

### Test Case 7: Multiple bookings, one blocks (SHOULD BLOCK)
**Setup:**
- Listing ID: `listing-123`
- Booking 1: `start_time = '2024-01-15 10:00:00'`, `end_time = '2024-01-15 12:00:00'`, `status = 'COMPLETED'`
- Booking 2: `start_time = '2024-01-15 13:00:00'`, `end_time = '2024-01-15 15:00:00'`, `status = 'RENTER_ACCEPTED'`
- Desired time: `'2024-01-15 14:00:00'` (within Booking 2 range)

**Expected Result:** Listing IS NOT available (Booking 2 blocks)

### Test Case 8: Tier matching
**Setup:**
- Listing 1: `id = 'listing-standard'`, `tier = 'standard'`, `is_online = true`
- Listing 2: `id = 'listing-lux'`, `tier = 'lux'`, `is_online = true`
- Desired time: `'2024-01-15 14:00:00'`
- Requested tier: `'lux'`

**Expected Result:** Only `listing-lux` should be returned (tier must match exactly)

### Test Case 9: Owner with multiple listings, one available
**Setup:**
- Owner: `owner-123`
- Listing 1: `id = 'listing-1'`, `tier = 'standard'`, `is_online = true` (has blocking booking)
- Listing 2: `id = 'listing-2'`, `tier = 'standard'`, `is_online = true` (no blocking booking)
- Desired time: `'2024-01-15 14:00:00'`
- Requested tier: `'standard'`

**Expected Result:** Owner should be notified with `listing-2` only (owner has at least 1 available listing)

## SQL Test Query

You can test the RPC function directly in Supabase SQL Editor:

```sql
-- Test Case 1: Booking ends exactly at desiredTime (should NOT block)
SELECT * FROM get_available_listings_for_time(
  '2024-01-15 14:00:00'::TIMESTAMPTZ,  -- desiredTime
  'standard'  -- tier
);

-- Expected: Listing should be available if booking ends at exactly 14:00:00
```

## Implementation Notes

1. **Time Format**: The function accepts `TIMESTAMPTZ` (timestamp with timezone), which includes both date and time.

2. **Exclusive End Time**: The end time is exclusive (`<` not `<=`), meaning if a booking ends exactly at the desired time, it does NOT block.

3. **Tier Matching**: Only listings with the exact tier match are considered (case-sensitive in database, but normalized in application code).

4. **Multi-listing Bookings**: The function checks both `booking_requests.listing_id` and `booking_items` table for multi-listing bookings.

5. **Owner Grouping**: Owners are only included if they have at least 1 available listing of the requested tier at the desired time.

