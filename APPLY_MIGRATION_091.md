# Apply Migration 091: Unlink Stripe Account RPC

Run this migration so the Unlink Bank feature works reliably.

**In Supabase Dashboard → SQL Editor**, run:

```sql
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

GRANT EXECUTE ON FUNCTION public.unlink_stripe_account TO authenticated;
GRANT EXECUTE ON FUNCTION public.unlink_stripe_account TO service_role;
```

Or via CLI: `supabase db push`
