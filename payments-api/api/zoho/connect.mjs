import { randomBytes } from 'crypto';
import { logPaymentsApiColdStart } from '../../lib/bootLog.mjs';
import { sendJson, readJsonBody } from '../../lib/http.mjs';
import { getSupabaseAdmin, getUserFromBearer } from '../../lib/supabaseAdmin.mjs';

const DEFAULT_SCOPES =
  process.env.ZOHO_SCOPES ||
  'aaaserver.profile.READ,zohobookings.data.READ,zohobookings.data.CREATE';

/**
 * POST /api/zoho/connect
 * Authenticated owner: persists OAuth state, returns Zoho authorize URL (client opens it → user is redirected to Zoho).
 * Body optional: { accountsDomain?: string }
 */
export default async function handler(req, res) {
  logPaymentsApiColdStart('api/zoho/connect');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
    return;
  }

  try {
    const { user, error: authErr } = await getUserFromBearer(req);
    if (!user?.id) {
      sendJson(res, 401, { ok: false, error: authErr || 'unauthorized' });
      return;
    }

    const clientId = process.env.ZOHO_CLIENT_ID;
    const clientSecret = process.env.ZOHO_CLIENT_SECRET;
    const redirectUri = process.env.ZOHO_REDIRECT_URI;
    if (!clientId || !clientSecret || !redirectUri) {
      sendJson(res, 500, { ok: false, error: 'server_missing_zoho_env' });
      return;
    }

    let body = {};
    try {
      body = await readJsonBody(req);
    } catch {
      body = {};
    }
    const accountsDomain = (
      typeof body.accountsDomain === 'string' && body.accountsDomain.startsWith('http')
        ? body.accountsDomain
        : process.env.ZOHO_ACCOUNTS_DOMAIN || 'https://accounts.zoho.com'
    ).replace(/\/$/, '');

    const state = randomBytes(24).toString('hex');
    const supabase = getSupabaseAdmin();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const { error: insErr } = await supabase.from('zoho_oauth_states').insert({
      owner_id: user.id,
      state_token: state,
      expires_at: expiresAt,
    });

    if (insErr) {
      console.error('[zoho/connect] state insert failed', insErr);
      sendJson(res, 500, { ok: false, error: 'state_persist_failed' });
      return;
    }

    const u = new URL(`${accountsDomain}/oauth/v2/auth`);
    u.searchParams.set('response_type', 'code');
    u.searchParams.set('client_id', clientId);
    u.searchParams.set('scope', DEFAULT_SCOPES);
    u.searchParams.set('redirect_uri', redirectUri);
    u.searchParams.set('access_type', 'offline');
    u.searchParams.set('prompt', 'consent');
    u.searchParams.set('state', state);

    sendJson(res, 200, {
      ok: true,
      authorizeUrl: u.toString(),
      accountsDomain,
    });
  } catch (e) {
    console.error('[zoho/connect]', e);
    sendJson(res, 500, { ok: false, error: 'internal_error' });
  }
}
