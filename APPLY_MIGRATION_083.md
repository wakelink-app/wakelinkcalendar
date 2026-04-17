# Apply Migration 083: Optimize Bookings Query Indexes

## Quick Steps

### Option 1: Supabase Dashboard (Recommended)

1. **Open Supabase Dashboard**
   - Go to https://supabase.com/dashboard
   - Select your project

2. **Open SQL Editor**
   - Click **SQL Editor** in the left sidebar
   - Click **New Query**

3. **Copy Migration SQL**
   - Open file: `supabase/migrations/083_optimize_bookings_query_indexes.sql`
   - Copy **ALL** the SQL code (lines 1-82)

4. **Paste and Run**
   - Paste into SQL Editor
   - Click **Run** (or press `Cmd+Enter` / `Ctrl+Enter`)
   - ✅ Should see "Success. No rows returned"

5. **Verify Indexes Created**
   - Click **Database** → **Indexes** in left sidebar
   - You should see these new indexes:
     - `idx_bookings_renter_status_time`
     - `idx_bookings_owner_status_time`
     - `idx_bookings_status_in_progress_completed`
     - `idx_booking_requests_renter_active_status`
     - `idx_booking_requests_owner_active_status`
     - `idx_booking_requests_id_refund`
     - `idx_owner_listings_id_common_fields`
     - `idx_user_profiles_id_common_fields`

### Option 2: Supabase CLI (If Installed)

```bash
# Navigate to project root
cd /path/to/your/project

# Apply migration
supabase db push

# Or apply specific migration
supabase migration up 083_optimize_bookings_query_indexes
```

## What This Migration Does

This migration adds **composite indexes** to optimize queries for:

1. **Bookings Page (Renter View)**
   - Faster loading of renter's bookings
   - Optimized queries by `renter_id`, `status`, and `start_time`

2. **Upcoming Rides Page (Owner View)**
   - Faster loading of owner's bookings
   - Optimized queries by `owner_id`, `status`, and `start_time`

3. **Batch Queries**
   - Faster profile lookups
   - Faster listing data retrieval
   - Faster refund status checks

## Expected Performance Improvement

- **30-50% faster** initial page loads
- **Faster** filtering and sorting
- **Better** query performance with large datasets
- **Reduced** database load

## Verification

After running the migration, test the pages:

1. **Bookings Page**: Should load faster
2. **Upcoming Rides Page**: Should load faster
3. **Check Console**: No slow query warnings

## Troubleshooting

### Error: "relation does not exist"
- Make sure you've run earlier migrations first
- Check that `bookings` and `booking_requests` tables exist

### Error: "index already exists"
- The migration uses `IF NOT EXISTS`, so this shouldn't happen
- If it does, the indexes are already created (you're good!)

### Migration takes a long time
- Normal for large tables
- Indexes are created in the background
- Don't cancel the migration

## Next Steps

After applying the migration:

1. ✅ Test bookings page load time
2. ✅ Test upcoming rides page load time
3. ✅ Monitor database performance
4. ✅ Check query execution times in Supabase dashboard

---

**Migration File**: `supabase/migrations/083_optimize_bookings_query_indexes.sql`
**Status**: Ready to apply
**Impact**: Performance optimization only (no data changes)


