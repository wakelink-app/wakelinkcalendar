-- Persist overtime (USD) on instant bookings so end-of-ride capture matches timer + ride-details.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS overtime_charges NUMERIC NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.bookings.overtime_charges IS
  'Overtime billed in USD (per completed 15-minute buckets). Final capture = total_price + overtime_charges; platform fee applies to the combined total.';
