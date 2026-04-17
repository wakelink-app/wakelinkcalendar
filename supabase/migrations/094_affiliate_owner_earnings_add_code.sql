-- Add affiliate code to affiliate_owner_earnings view (for admin dashboard)
CREATE OR REPLACE VIEW public.affiliate_owner_earnings AS
SELECT
  a.id AS affiliate_id,
  a.full_name AS affiliate_name,
  a.email AS affiliate_email,
  a.code AS affiliate_code,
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
