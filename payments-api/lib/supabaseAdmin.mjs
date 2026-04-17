import { createClient } from '@supabase/supabase-js';

let singleton = null;

export function getSupabaseAdmin() {
  if (singleton) return singleton;
  const url = process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('missing_supabase_service_env');
  }
  singleton = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return singleton;
}

/**
 * @param {import('http').IncomingMessage} req
 * @returns {Promise<{ user: import('@supabase/supabase-js').User | null, error: string | null }>}
 */
export async function getUserFromBearer(req) {
  const raw = req.headers.authorization || '';
  const m = /^Bearer\s+(\S+)$/i.exec(raw);
  if (!m) return { user: null, error: 'missing_bearer' };
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.auth.getUser(m[1]);
  if (error || !data?.user) {
    return { user: null, error: error?.message || 'invalid_token' };
  }
  return { user: data.user, error: null };
}
