-- Create issues table to store report data + deposit PaymentIntent ID
-- Admin will use Supabase Studio to review and manage issues

CREATE TABLE IF NOT EXISTS public.issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id UUID NOT NULL,
  reporter_user_id UUID NOT NULL REFERENCES user_profiles(id) ON DELETE CASCADE,
  reporter_role TEXT NOT NULL CHECK (reporter_role IN ('renter', 'owner')),
  issue_type TEXT NOT NULL,
  description TEXT NOT NULL,
  notes TEXT,
  photo_urls TEXT[] DEFAULT '{}',

  deposit_payment_intent_id TEXT, -- Stripe PI for deposit hold (manual capture PI)
  deposit_amount_cents INTEGER,   -- amount held
  charge_amount_cents INTEGER,     -- amount admin chose to charge (nullable)

  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted', 'under_review', 'resolved')),

  resolution TEXT CHECK (resolution IN ('released', 'charged_partial', 'charged_full', 'no_action')),

  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- Add indexes for common queries
CREATE INDEX IF NOT EXISTS issues_booking_id_idx ON public.issues(booking_id);
CREATE INDEX IF NOT EXISTS issues_status_idx ON public.issues(status);
CREATE INDEX IF NOT EXISTS issues_reporter_user_id_idx ON public.issues(reporter_user_id);

-- Enable Row Level Security
ALTER TABLE public.issues ENABLE ROW LEVEL SECURITY;

-- Allow authenticated users to insert issues where reporter_user_id = auth.uid()
CREATE POLICY "issues_insert_own"
  ON public.issues
  FOR INSERT
  TO authenticated
  WITH CHECK (reporter_user_id = auth.uid());

-- Allow users to read their own issues
CREATE POLICY "issues_select_own"
  ON public.issues
  FOR SELECT
  TO authenticated
  USING (reporter_user_id = auth.uid());

-- Do NOT create update/delete policy for users (server only via service role)

-- Add comments
COMMENT ON TABLE public.issues IS 'Tracks issues reported by owners or renters for bookings. Admin reviews in Supabase Studio.';
COMMENT ON COLUMN public.issues.deposit_payment_intent_id IS 'Stripe PaymentIntent ID for deposit hold (manual capture)';
COMMENT ON COLUMN public.issues.deposit_amount_cents IS 'Amount held in deposit (in cents)';
COMMENT ON COLUMN public.issues.charge_amount_cents IS 'Amount admin chose to charge (in cents, nullable)';
COMMENT ON COLUMN public.issues.resolution IS 'How the issue was resolved: released, charged_partial, charged_full, or no_action';

