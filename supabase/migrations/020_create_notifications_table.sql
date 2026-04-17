-- Create notifications table for cross-device persistence
-- This replaces AsyncStorage-based notification storage
CREATE TABLE IF NOT EXISTS notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('booking_confirmed', 'booking_finished', 'booking_cancelled', 'system', 'booking_request', 'owner_booking_confirmed')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data JSONB, -- Additional notification data (e.g., actionUrl, booking_id, etc.)
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Create indexes for efficient queries
CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON notifications(user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read_at) WHERE read_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC);

-- Enable RLS
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

-- Policy: Users can read their own notifications
DROP POLICY IF EXISTS "Users can read own notifications" ON notifications;
CREATE POLICY "Users can read own notifications" ON notifications
  FOR SELECT
  USING (auth.uid() = user_id);

-- Policy: Users can insert their own notifications
DROP POLICY IF EXISTS "Users can insert own notifications" ON notifications;
CREATE POLICY "Users can insert own notifications" ON notifications
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

-- Policy: Users can update their own notifications (for marking as read)
DROP POLICY IF EXISTS "Users can update own notifications" ON notifications;
CREATE POLICY "Users can update own notifications" ON notifications
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Policy: Service role can insert notifications for any user (for system notifications)
-- Note: Edge functions use service role key, so they bypass RLS

-- Add comments
COMMENT ON TABLE notifications IS 'Stores in-app notifications for cross-device persistence';
COMMENT ON COLUMN notifications.type IS 'Notification type: booking_confirmed, booking_finished, booking_cancelled, system, booking_request, owner_booking_confirmed';
COMMENT ON COLUMN notifications.data IS 'JSON data for notification (e.g., actionUrl, booking_id)';
COMMENT ON COLUMN notifications.read_at IS 'Timestamp when notification was marked as read (NULL if unread)';

