# Booking-Time Availability Filtering + Tier Matching Implementation

## Summary

Implemented server-side booking-time availability filtering with tier matching. The system now only notifies owners who have at least one listing of the exact requested tier available at the exact desired time.

## Implementation Details

### 1. Supabase RPC Function: `get_available_listings_for_time`

**Location:** `supabase/migrations/039_create_get_available_listings_for_time.sql`

**Function Signature:**
```sql
get_available_listings_for_time(
  p_desired_time TIMESTAMPTZ,
  p_tier TEXT
) RETURNS TABLE (owner_id TEXT, listing_ids TEXT[])
```

**Algorithm:**
1. **Candidate Listings**: Find all listings where `tier == selectedTier` AND `is_online == true`
2. **Exclude Booked**: Remove any listing that has a blocking booking containing `desiredTime`:
   - `start_time <= desiredTime AND desiredTime < end_time` (end is exclusive)
   - Blocking statuses: `'RENTER_ACCEPTED'`, `'DETAILS_SENT'`, `'DOC_SIGNED'`, `'COMPLETED'`
3. **Group by Owner**: Group remaining listings by `owner_id`
4. **Return Results**: Return owners with at least 1 available listing, including their `listing_ids`

**Key Features:**
- Checks both `booking_requests.listing_id` and `booking_items` (for multi-listing bookings)
- Exclusive end time: bookings ending exactly at `desiredTime` do NOT block
- Returns listing IDs for each owner (used in notifications)

### 2. Edge Function Updates

**Location:** `supabase/functions/send-booking-notification/index.ts`

**Changes:**
- When `start_time` is provided, calls `get_available_listings_for_time` RPC function
- Falls back to tier-only filtering if `start_time` is not provided (backward compatibility)
- Maintains `ownerListingMap` to track which listing IDs are available for each owner
- Includes `listing_ids` array in notification payload

**Notification Payload Updates:**
```typescript
{
  listing_id: availableListingIds[0], // First available listing (for backward compatibility)
  listing_ids: availableListingIds,   // All available listing IDs
  // ... other fields
}
```

### 3. Notification Service

**Location:** `services/pushNotificationService.ts`

**Status:** Already passes `start_time` to edge function (no changes needed)

## Core Rules

### Availability Check
A listing is "available" at `desiredTime` if there is NO blocking booking where:
```
booking.start_time <= desiredTime AND desiredTime < booking.end_time
```

**Important:** End time is exclusive (`<` not `<=`), so bookings ending exactly at `desiredTime` do NOT block.

### Tier Matching
- Only listings with the exact tier match are considered
- No cross-tier notifications (if Standard is booked but Lux is free, only notify when renter picks Lux)

### Owner Notification
- An owner is notified ONLY if they have >= 1 available listing for the selected tier at the desired time
- The notification includes all available `listing_id(s)` for that owner

## Examples

### Example 1: Owner with Multiple Tiers
**Owner has:** Standard + Grande + Lux listings

**Scenario:** Renter picks 1:00 PM + Grande
- If Grande is booked at 1:00 PM → Do NOT notify owner (even if Standard/Lux are free)
- If Grande is free at 1:00 PM → Notify owner with Grande listing_id

**Scenario:** Renter picks 1:00 PM + Lux
- Only check Lux availability
- Standard/Grande availability is irrelevant

### Example 2: Boundary Case
**Booking:** `start_time = '2024-01-15 13:00:00'`, `end_time = '2024-01-15 14:00:00'`
**Desired Time:** `'2024-01-15 14:00:00'` (exactly at booking end)

**Result:** Listing IS available (booking ends exactly at desiredTime, so it doesn't block)

## Testing

See `TEST_TIME_AVAILABILITY_FILTERING.md` for detailed test cases covering:
- Boundary conditions (booking ends exactly at desiredTime)
- Tier matching
- Multiple bookings
- Owner grouping

## Migration

To apply the changes:

1. **Run the migration:**
   ```sql
   -- Execute in Supabase SQL Editor
   -- File: supabase/migrations/039_create_get_available_listings_for_time.sql
   ```

2. **Deploy edge function updates:**
   ```bash
   # The edge function code is already updated
   # Deploy using your standard Supabase deployment process
   ```

## Backward Compatibility

- If `start_time` is not provided, the system falls back to tier-only filtering (existing behavior)
- The `listing_id` field in notifications is maintained for backward compatibility
- New `listing_ids` array field provides all available listings

## Notes

- All filtering is enforced server-side (Supabase RPC / Edge Function)
- Time formats are consistent (TIMESTAMPTZ)
- The implementation handles both single-listing bookings (`booking_requests.listing_id`) and multi-listing bookings (`booking_items`)

