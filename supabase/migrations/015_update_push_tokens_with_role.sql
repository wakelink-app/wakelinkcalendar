-- Update push_tokens table to use device_id as primary identifier and add role
-- This ensures renters don't receive owner notifications

-- Drop existing constraints
ALTER TABLE user_push_tokens DROP CONSTRAINT IF EXISTS user_push_tokens_user_id_push_token_key;

-- Add role column if it doesn't exist
ALTER TABLE user_push_tokens ADD COLUMN IF NOT EXISTS role TEXT;

-- For existing rows without device_id, generate a unique device_id based on user_id and push_token
-- This ensures all rows have a device_id before we make it NOT NULL
UPDATE user_push_tokens 
SET device_id = COALESCE(device_id, gen_random_uuid()::text)
WHERE device_id IS NULL;

-- Make device_id required and unique (one token per device)
ALTER TABLE user_push_tokens ALTER COLUMN device_id SET NOT NULL;

-- Create unique constraint on device_id (one token per device)
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_push_tokens_device_id ON user_push_tokens(device_id);

-- Create index for role filtering (for edge function queries)
CREATE INDEX IF NOT EXISTS idx_user_push_tokens_role ON user_push_tokens(role) WHERE role = 'owner';

-- Create index for user_id + role lookups
CREATE INDEX IF NOT EXISTS idx_user_push_tokens_user_role ON user_push_tokens(user_id, role) WHERE role = 'owner';

-- Update existing rows: set role to NULL (will be set on next token registration)
-- Note: This is safe because we'll filter by role='owner' in the edge function
UPDATE user_push_tokens SET role = NULL WHERE role IS NULL;

COMMENT ON COLUMN user_push_tokens.device_id IS 'Unique device identifier - used as primary key for upsert';
COMMENT ON COLUMN user_push_tokens.role IS 'User role: owner or renter. Only owners receive booking request notifications.';

