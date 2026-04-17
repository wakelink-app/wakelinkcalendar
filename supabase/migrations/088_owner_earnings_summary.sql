-- Owner lifetime earnings summary
-- Shows each owner with total earnings and total platform fee from completed bookings

CREATE OR REPLACE VIEW public.owner_earnings_summary AS
WITH instant_earnings AS (
  SELECT
    b.owner_id::uuid AS owner_id,
    COALESCE(SUM(b.owner_payout_amount), 0) AS owner_earnings,
    COALESCE(SUM(b.platform_fee_amount), 0) AS platform_fee
  FROM bookings b
  WHERE b.status = 'completed'
    AND b.owner_id IS NOT NULL
    AND b.payment_status IN ('pending_payout', 'paid_out')
  GROUP BY b.owner_id
),
legacy_earnings AS (
  SELECT
    br.claimed_by_owner_id::uuid AS owner_id,
    COALESCE(SUM(br.owner_payout_amount), 0) AS owner_earnings,
    COALESCE(SUM(br.platform_fee_amount), 0) AS platform_fee
  FROM booking_requests br
  WHERE br.status = 'COMPLETED'
    AND br.claimed_by_owner_id IS NOT NULL
    AND br.payment_status IN ('pending_payout', 'paid_out')
  GROUP BY br.claimed_by_owner_id
),
combined AS (
  SELECT owner_id, owner_earnings, platform_fee FROM instant_earnings
  UNION ALL
  SELECT owner_id, owner_earnings, platform_fee FROM legacy_earnings
)
SELECT
  c.owner_id,
  up.full_name AS owner_name,
  up.email AS owner_email,
  ROUND(SUM(c.owner_earnings)::numeric, 2) AS lifetime_owner_earnings,
  ROUND(SUM(c.platform_fee)::numeric, 2) AS lifetime_platform_fee,
  ROUND((SUM(c.owner_earnings) + SUM(c.platform_fee))::numeric, 2) AS lifetime_booking_total
FROM combined c
JOIN user_profiles up ON up.id = c.owner_id
GROUP BY c.owner_id, up.full_name, up.email;

COMMENT ON VIEW public.owner_earnings_summary IS 'Per-owner lifetime totals: earnings (75%), platform fee (25%), and total from completed bookings';

-- Affiliates with their referred owners and each owner's lifetime totals
CREATE OR REPLACE VIEW public.affiliate_owner_earnings AS
SELECT
  a.id AS affiliate_id,
  a.full_name AS affiliate_name,
  a.email AS affiliate_email,
  up.id AS owner_id,
  up.full_name AS owner_name,
  up.email AS owner_email,
  COALESCE(oes.lifetime_owner_earnings, 0) AS lifetime_owner_earnings,
  COALESCE(oes.lifetime_platform_fee, 0) AS lifetime_platform_fee,
  COALESCE(oes.lifetime_booking_total, 0) AS lifetime_booking_total
FROM affiliates a
JOIN user_profiles up ON up.referrer_id = a.id
LEFT JOIN owner_earnings_summary oes ON oes.owner_id = up.id
ORDER BY a.full_name, oes.lifetime_owner_earnings DESC NULLS LAST;

COMMENT ON VIEW public.affiliate_owner_earnings IS 'Affiliates with their referred owners and each owner lifetime earnings + platform fee';

-- Grant read access (backend uses service role; views readable for admin)
GRANT SELECT ON public.owner_earnings_summary TO authenticated;
GRANT SELECT ON public.owner_earnings_summary TO service_role;
GRANT SELECT ON public.affiliate_owner_earnings TO authenticated;
GRANT SELECT ON public.affiliate_owner_earnings TO service_role;
