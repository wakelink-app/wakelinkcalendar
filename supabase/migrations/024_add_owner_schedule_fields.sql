-- Add owner schedule fields to user_profiles
-- This allows owners to set automatic online/offline schedules
ALTER TABLE user_profiles
  ADD COLUMN IF NOT EXISTS schedule_enabled BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS schedule_on_time TEXT, -- HH:mm format (e.g., "09:00")
  ADD COLUMN IF NOT EXISTS schedule_off_time TEXT, -- HH:mm format (e.g., "17:00")
  ADD COLUMN IF NOT EXISTS schedule_timezone TEXT; -- IANA timezone (e.g., "America/New_York")

-- Add comments
COMMENT ON COLUMN user_profiles.schedule_enabled IS 'Whether automatic schedule is enabled for owner online/offline status';
COMMENT ON COLUMN user_profiles.schedule_on_time IS 'Time when owner should automatically go online (HH:mm format)';
COMMENT ON COLUMN user_profiles.schedule_off_time IS 'Time when owner should automatically go offline (HH:mm format)';
COMMENT ON COLUMN user_profiles.schedule_timezone IS 'IANA timezone for schedule times (e.g., America/New_York)';

