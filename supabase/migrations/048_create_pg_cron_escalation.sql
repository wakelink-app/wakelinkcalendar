-- Create a database function that calls the escalation Edge Function
-- This can be scheduled using pg_cron (Supabase's built-in cron)

-- First, enable pg_cron extension (if not already enabled)
CREATE EXTENSION IF NOT EXISTS pg_cron;

-- Create a function that calls the Edge Function via HTTP
CREATE OR REPLACE FUNCTION escalate_booking_requests_via_http()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_service_role_key TEXT;
  v_supabase_url TEXT;
  v_response http_response;
BEGIN
  -- Get service role key from secrets (you'll need to set this)
  -- For now, we'll use a placeholder - you need to set this via Supabase secrets
  v_service_role_key := current_setting('app.settings.service_role_key', true);
  v_supabase_url := current_setting('app.settings.supabase_url', true);
  
  -- If not set, use default (you'll need to configure these)
  IF v_service_role_key IS NULL THEN
    RAISE NOTICE 'Service role key not configured. Please set app.settings.service_role_key';
    RETURN;
  END IF;
  
  IF v_supabase_url IS NULL THEN
    v_supabase_url := 'https://slndttiivaqelwbapwjo.supabase.co';
  END IF;
  
  -- Call the Edge Function
  SELECT * INTO v_response
  FROM http_post(
    url := v_supabase_url || '/functions/v1/escalate-booking-requests',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_service_role_key
    )::jsonb,
    body := '{}'::jsonb
  );
  
  RAISE NOTICE 'Escalation function called: Status %', v_response.status;
END;
$$;

-- Schedule it to run every minute
-- Note: You may need to adjust the cron schedule syntax
SELECT cron.schedule(
  'escalate-booking-requests',
  '* * * * *', -- Every minute
  $$SELECT escalate_booking_requests_via_http();$$
);

-- Comment on function
COMMENT ON FUNCTION escalate_booking_requests_via_http IS 'Calls the escalate-booking-requests Edge Function via HTTP. Scheduled to run every minute via pg_cron.';

