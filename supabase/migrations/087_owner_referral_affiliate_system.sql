-- Owner Referral / Affiliate Tracking System
-- When an owner was brought in by a referrer, completed bookings create referral payout records.
-- Referral = 25% of platform fee (platform fee = 25% of booking total).

-- 1. Create affiliates table (marketers/referrers)
CREATE TABLE IF NOT EXISTS public.affiliates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.affiliates IS 'Marketers/referrers who bring owners to the platform. Referral payouts are tracked per affiliate.';

-- 2. Add referrer fields to user_profiles (owners are users with role=owner)
-- owner_id in bookings = user_profiles.id
ALTER TABLE public.user_profiles
  ADD COLUMN IF NOT EXISTS referrer_id UUID REFERENCES public.affiliates(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS referral_percent NUMERIC(5,2) DEFAULT 25;

CREATE INDEX IF NOT EXISTS idx_user_profiles_referrer_id 
  ON public.user_profiles(referrer_id) 
  WHERE referrer_id IS NOT NULL;

COMMENT ON COLUMN public.user_profiles.referrer_id IS 'Affiliate who referred this owner. When set, completed bookings generate referral payouts.';
COMMENT ON COLUMN public.user_profiles.referral_percent IS 'Percent of platform fee paid to referrer (default 25).';

-- 3. Create referral_payouts table
-- Supports both instant bookings (bookings table) and legacy (booking_requests table)
CREATE TABLE IF NOT EXISTS public.referral_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_id UUID NOT NULL REFERENCES public.affiliates(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES public.user_profiles(id) ON DELETE CASCADE,
  booking_id UUID REFERENCES public.bookings(id) ON DELETE CASCADE,
  booking_request_id UUID REFERENCES public.booking_requests(id) ON DELETE CASCADE,
  booking_total NUMERIC(10,2) NOT NULL,
  platform_fee_amount NUMERIC(10,2) NOT NULL,
  referral_percent NUMERIC(5,2) NOT NULL,
  referral_amount NUMERIC(10,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT referral_payouts_one_booking_source CHECK (
    (booking_id IS NOT NULL AND booking_request_id IS NULL) OR
    (booking_id IS NULL AND booking_request_id IS NOT NULL)
  )
);

-- Unique constraint: no duplicate payout per booking
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_payouts_booking_unique 
  ON public.referral_payouts(booking_id) 
  WHERE booking_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_payouts_booking_request_unique 
  ON public.referral_payouts(booking_request_id) 
  WHERE booking_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_referral_payouts_referrer ON public.referral_payouts(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referral_payouts_owner ON public.referral_payouts(owner_id);
CREATE INDEX IF NOT EXISTS idx_referral_payouts_status ON public.referral_payouts(status);

COMMENT ON TABLE public.referral_payouts IS 'Referral payouts for affiliates when referred owners complete bookings. One row per completed booking.';

-- RLS: Backend uses service role (bypasses RLS). No policies = deny all for anon/authenticated.
-- Admin manages affiliates and views referral_payouts via Supabase Studio (service role).
ALTER TABLE public.affiliates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_payouts ENABLE ROW LEVEL SECURITY;
