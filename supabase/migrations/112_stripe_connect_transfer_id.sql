-- Persist Stripe Transfer id (tr_...) when ride payment is completed to Connect.
-- Refund handler reverses this transfer before refunding the PaymentIntent so Connect nets to zero on cancel.

ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS stripe_connect_transfer_id TEXT;

CREATE INDEX IF NOT EXISTS idx_bookings_stripe_connect_transfer_id
  ON public.bookings (stripe_connect_transfer_id)
  WHERE stripe_connect_transfer_id IS NOT NULL;

COMMENT ON COLUMN public.bookings.stripe_connect_transfer_id IS
  'Stripe transfer id to connected account after ride capture; reversed on full refund.';

ALTER TABLE public.booking_requests
  ADD COLUMN IF NOT EXISTS stripe_connect_transfer_id TEXT;

COMMENT ON COLUMN public.booking_requests.stripe_connect_transfer_id IS
  'Stripe transfer id to connected account when legacy flow sends transfer; reversed on full refund.';
