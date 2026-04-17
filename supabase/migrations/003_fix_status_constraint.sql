-- Fix status constraint issue
-- Run this in Supabase SQL Editor if you get constraint violation errors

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

-- Add the correct constraint with all states
ALTER TABLE booking_requests
  ADD CONSTRAINT booking_requests_status_check 
  CHECK (status IN (
    'SEARCHING',
    'OWNER_LOCKED',
    'OWNER_SENT_OFFER',
    'RENTER_ACCEPTED',
    'DETAILS_SENT',
    'DOC_SIGNED',
    'CANCELLED',
    'REJECTED',
    'expired',
    'pending',  -- Keep old states for backward compatibility
    'claimed'
  ));

-- Update default status if not already set
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'booking_requests' 
        AND column_name = 'status' 
        AND column_default = '''SEARCHING''::text'
    ) THEN
        ALTER TABLE booking_requests
          ALTER COLUMN status SET DEFAULT 'SEARCHING';
    END IF;
END $$;

