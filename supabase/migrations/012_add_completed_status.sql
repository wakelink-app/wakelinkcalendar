-- Add COMPLETED status to booking_requests constraint
-- This allows bookings to be marked as completed when ended

-- Drop all existing status constraints (in case of naming conflicts)
DO $$ 
DECLARE
    r RECORD;
BEGIN
    FOR r IN (
        SELECT constraint_name 
        FROM information_schema.table_constraints 
        WHERE table_name = 'booking_requests' 
        AND constraint_type = 'CHECK'
        AND constraint_name LIKE '%status%'
    ) LOOP
        EXECUTE 'ALTER TABLE booking_requests DROP CONSTRAINT IF EXISTS ' || quote_ident(r.constraint_name);
    END LOOP;
END $$;

-- Add the correct constraint with all states including COMPLETED
ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_status_check 
  CHECK (status IN (
    'SEARCHING',
    'OWNER_LOCKED',
    'OWNER_SENT_OFFER',
    'RENTER_ACCEPTED',
    'DETAILS_SENT',
    'DOC_SIGNED',
    'COMPLETED',  -- Added for end booking functionality
    'CANCELLED',
    'REJECTED',
    'expired',
    'pending',  -- Keep old states for backward compatibility
    'claimed'   -- Keep old states for backward compatibility
  ));

