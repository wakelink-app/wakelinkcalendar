-- Add user_id to affiliates so we can match one affiliate per app user (even without email)
ALTER TABLE public.affiliates
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES public.user_profiles(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_affiliates_user_id
  ON public.affiliates(user_id)
  WHERE user_id IS NOT NULL;

COMMENT ON COLUMN public.affiliates.user_id IS 'App user who owns this affiliate record. One affiliate per user.';
