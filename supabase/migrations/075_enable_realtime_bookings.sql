-- Enable Realtime for bookings table
-- This allows real-time synchronization of booking status changes between Owner and Renter
-- Works in Expo Go when app is open/background

-- Enable Realtime replication for bookings table
ALTER PUBLICATION supabase_realtime ADD TABLE bookings;

-- Note: Realtime is enabled by default for new tables in Supabase
-- This migration ensures it's explicitly enabled
-- If you get an error that the table is already in the publication, that's fine - it means it's already enabled

