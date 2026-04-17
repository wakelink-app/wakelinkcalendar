-- Function to check if email is already in use
-- This function bypasses RLS to allow checking email availability during signup
CREATE OR REPLACE FUNCTION check_email_availability(check_email TEXT)
RETURNS BOOLEAN AS $$
DECLARE
  email_exists BOOLEAN;
BEGIN
  -- Check if email exists in auth.users (case-insensitive)
  SELECT EXISTS(
    SELECT 1 
    FROM auth.users 
    WHERE LOWER(TRIM(email)) = LOWER(TRIM(check_email))
  ) INTO email_exists;
  
  -- Return true if email is available (doesn't exist), false if taken
  RETURN NOT email_exists;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- Grant execute permission to authenticated and anonymous users
GRANT EXECUTE ON FUNCTION check_email_availability(TEXT) TO anon;
GRANT EXECUTE ON FUNCTION check_email_availability(TEXT) TO authenticated;

