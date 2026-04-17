-- Admin one-time codes (emailed to wakelinkllc@gmail.com) and session tokens
-- Backend only; RLS not needed for service role

CREATE TABLE IF NOT EXISTS public.admin_one_time_codes (
  code TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.admin_sessions (
  token TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Optional: index for cleanup of expired rows
CREATE INDEX IF NOT EXISTS admin_one_time_codes_expires_at_idx ON public.admin_one_time_codes(expires_at);
CREATE INDEX IF NOT EXISTS admin_sessions_expires_at_idx ON public.admin_sessions(expires_at);

COMMENT ON TABLE public.admin_one_time_codes IS 'One-time admin codes sent to wakelinkllc@gmail.com for in-app admin unlock';
COMMENT ON TABLE public.admin_sessions IS 'Short-lived admin session tokens after code verification';
