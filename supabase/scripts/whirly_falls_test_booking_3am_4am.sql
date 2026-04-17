-- Run once in Supabase SQL Editor (postgres role bypasses RLS).
-- Fake confirmed booking for listing name matching "whirly" + "falls" (e.g. The Whirly Falls).
-- Window: today 03:00–04:00 in America/New_York. Change the zone or use explicit timestamps if needed.

INSERT INTO public.bookings (
  listing_id,
  renter_id,
  owner_id,
  start_time,
  end_time,
  status,
  expires_at
)
SELECT
  ol.id,
  '28a63e96-ebe0-4afd-9121-029ec89bad78',
  '6c45e00b-ea51-48cc-b37c-7e565fc888a0',
  ((CURRENT_DATE + TIME '03:00') AT TIME ZONE 'America/New_York'),
  ((CURRENT_DATE + TIME '04:00') AT TIME ZONE 'America/New_York'),
  'confirmed',
  NULL
FROM public.owner_listings ol
WHERE ol.owner_id::text = '6c45e00b-ea51-48cc-b37c-7e565fc888a0'
  AND lower(ol.name) LIKE '%whirly%'
  AND lower(ol.name) LIKE '%fall%'
LIMIT 1
RETURNING id, listing_id, start_time, end_time, status;

-- Cleanup (run when finished testing):
-- DELETE FROM public.bookings
-- WHERE renter_id = '28a63e96-ebe0-4afd-9121-029ec89bad78'
--   AND listing_id IN (
--     SELECT id FROM public.owner_listings
--     WHERE lower(name) LIKE '%whirly%' AND lower(name) LIKE '%fall%'
--   );
