-- Enable Realtime for booking_requests table
-- This allows owners to receive booking requests instantly via Supabase Realtime
-- Works in Expo Go when app is open/background

-- Enable Realtime replication for booking_requests table
ALTER PUBLICATION supabase_realtime ADD TABLE booking_requests;

-- Note: Realtime is enabled by default for new tables in Supabase
-- This migration ensures it's explicitly enabled
-- If you get an error that the table is already in the publication, that's fine - it means it's already enabled

