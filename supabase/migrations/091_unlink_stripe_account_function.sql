-- RPC function to unlink Stripe Connect account
-- Runs as invoker; updates only the current user's row (auth.uid())
-- Use when direct client update fails (e.g. RLS edge cases)

CREATE OR REPLACE FUNCTION public.unlink_stripe_account()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  UPDATE public.user_profiles
  SET stripe_connect_account_id = null
  WHERE id = auth.uid();
END;
$$;

COMMENT ON FUNCTION public.unlink_stripe_account IS 'Clears stripe_connect_account_id for the current user. Call via supabase.rpc(''unlink_stripe_account'').';

GRANT EXECUTE ON FUNCTION public.unlink_stripe_account TO authenticated;
GRANT EXECUTE ON FUNCTION public.unlink_stripe_account TO service_role;
