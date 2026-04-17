-- Optimize bookings and booking_requests queries for faster page loads
-- This migration adds composite indexes for common query patterns used in:
-- - Bookings page (renter view)
-- - Upcoming rides page (owner view)

-- ============================================
-- BOOKINGS TABLE OPTIMIZATIONS
-- ============================================

-- Composite index for renter bookings query (bookings page)
-- Query: SELECT ... FROM bookings WHERE renter_id = ? AND status IN ('confirmed', 'in_progress', 'completed') ORDER BY start_time
CREATE INDEX IF NOT EXISTS idx_bookings_renter_status_time 
  ON bookings(renter_id, status, start_time) 
  WHERE status IN ('confirmed', 'in_progress', 'completed');

-- Composite index for owner bookings query (upcoming rides page)
-- Query: SELECT ... FROM bookings WHERE owner_id = ? AND status IN ('confirmed', 'in_progress', 'completed') ORDER BY start_time
CREATE INDEX IF NOT EXISTS idx_bookings_owner_status_time 
  ON bookings(owner_id, status, start_time) 
  WHERE owner_id IS NOT NULL AND status IN ('confirmed', 'in_progress', 'completed');

-- Composite index for status filtering (used in both pages)
-- Query: SELECT ... FROM bookings WHERE status IN ('confirmed', 'in_progress', 'completed')
CREATE INDEX IF NOT EXISTS idx_bookings_status_in_progress_completed 
  ON bookings(status, start_time) 
  WHERE status IN ('confirmed', 'in_progress', 'completed');

-- ============================================
-- BOOKING_REQUESTS TABLE OPTIMIZATIONS
-- ============================================

-- Composite index for renter bookings query (bookings page)
-- Query: SELECT ... FROM booking_requests WHERE renter_id = ? AND status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED') ORDER BY created_at
CREATE INDEX IF NOT EXISTS idx_booking_requests_renter_active_status 
  ON booking_requests(renter_id, status, created_at) 
  WHERE status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED');

-- Composite index for owner bookings query (upcoming rides page)
-- Query: SELECT ... FROM booking_requests WHERE claimed_by_owner_id = ? AND status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED') ORDER BY created_at
CREATE INDEX IF NOT EXISTS idx_booking_requests_owner_active_status 
  ON booking_requests(claimed_by_owner_id, status, created_at) 
  WHERE claimed_by_owner_id IS NOT NULL AND status IN ('RENTER_ACCEPTED', 'DETAILS_SENT', 'DOC_SIGNED', 'COMPLETED');

-- Composite index for batch refund status queries
-- Query: SELECT id, refund_requested FROM booking_requests WHERE id IN (...)
-- Note: Primary key already covers this, but adding for completeness
CREATE INDEX IF NOT EXISTS idx_booking_requests_id_refund 
  ON booking_requests(id, refund_requested);

-- ============================================
-- OWNER_LISTINGS TABLE OPTIMIZATIONS
-- ============================================

-- Composite index for batch listing queries
-- Query: SELECT id, name, tier, photos, description FROM owner_listings WHERE id IN (...)
-- Note: Primary key already covers this, but adding for common fields
CREATE INDEX IF NOT EXISTS idx_owner_listings_id_common_fields 
  ON owner_listings(id) 
  INCLUDE (name, tier, photos, description);

-- ============================================
-- USER_PROFILES TABLE OPTIMIZATIONS
-- ============================================

-- Composite index for batch profile queries
-- Query: SELECT id, username, full_name, email, phone_number FROM user_profiles WHERE id IN (...)
-- Note: Primary key already covers this, but adding for common fields
CREATE INDEX IF NOT EXISTS idx_user_profiles_id_common_fields 
  ON user_profiles(id) 
  INCLUDE (username, full_name, email, phone_number);

-- ============================================
-- ANALYZE TABLES FOR QUERY OPTIMIZATION
-- ============================================

-- Update statistics for query planner
ANALYZE bookings;
ANALYZE booking_requests;
ANALYZE owner_listings;
ANALYZE user_profiles;


