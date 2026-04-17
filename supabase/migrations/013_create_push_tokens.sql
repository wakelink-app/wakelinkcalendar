-- Create push tokens table to store Expo push notification tokens
-- This allows sending notifications to users even when the app is closed

CREATE TABLE IF NOT EXISTS user_push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  push_token TEXT NOT NULL,
  device_id TEXT, -- Optional: to identify multiple devices per user
  platform TEXT NOT NULL CHECK (platform IN ('ios', 'android', 'web')),
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, push_token) -- One token per user (or use device_id for multiple devices)
);

-- Create indexes for faster lookups
CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_id ON user_push_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_user_push_tokens_active ON user_push_tokens(user_id, is_active) WHERE is_active = true;

-- Function to automatically update updated_at
CREATE OR REPLACE FUNCTION update_user_push_tokens_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Trigger to update updated_at
DROP TRIGGER IF EXISTS update_user_push_tokens_updated_at ON user_push_tokens;
CREATE TRIGGER update_user_push_tokens_updated_at
  BEFORE UPDATE ON user_push_tokens
  FOR EACH ROW
  EXECUTE FUNCTION update_user_push_tokens_updated_at();

-- Enable Row Level Security
ALTER TABLE user_push_tokens ENABLE ROW LEVEL SECURITY;

-- Policy: Users can manage their own push tokens
DROP POLICY IF EXISTS "Users can manage own push tokens" ON user_push_tokens;
CREATE POLICY "Users can manage own push tokens" ON user_push_tokens
  FOR ALL USING (auth.uid() = user_id);

-- Policy: Service role can read all tokens (for sending notifications)
-- This is needed for the edge function to send notifications
-- Note: Edge functions use service role key, so they bypass RLS
-- But we add this policy for clarity and future use

COMMENT ON TABLE user_push_tokens IS 'Stores Expo push notification tokens for sending notifications to users even when app is closed';

