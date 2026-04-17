import { logPaymentsApiColdStart } from '../../lib/bootLog.mjs';
import { sendJson } from '../../lib/http.mjs';
import { getSupabaseAdmin } from '../../lib/supabaseAdmin.mjs';
import { exchangeAuthorizationCode, fetchWorkspaces } from '../../lib/zohoBookings.mjs';

/**
 * GET /api/zoho/callback?code=&state=
 * Zoho redirects here after user consent. Exchanges code and responds with JSON (no Stripe logic).
 */
export default async function handler(req, res) {
  logPaymentsApiColdStart('api/zoho/callback');

  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
      return;
    }
    if (req.method === 'HEAD') {
      res.statusCode = 200;
      res.end();
      return;
    }

    const codeRaw = req.query?.code;
    const stateRaw = req.query?.state;
    const code = Array.isArray(codeRaw) ? codeRaw[0] : codeRaw ? String(codeRaw) : '';
    const state = Array.isArray(stateRaw) ? stateRaw[0] : stateRaw ? String(stateRaw) : '';
    const redirectUri = process.env.ZOHO_REDIRECT_URI;
    const clientId = process.env.ZOHO_CLIENT_ID;
    const clientSecret = process.env.ZOHO_CLIENT_SECRET;

    if (!clientId || !clientSecret || !redirectUri) {
      sendJson(res, 500, { ok: false, error: 'server_missing_zoho_env' });
      return;
    }

    if (!code || !state) {
      sendJson(res, 400, { ok: false, error: 'missing_code_or_state' });
      return;
    }

    const supabase = getSupabaseAdmin();
    const { data: stateRow, error: stErr } = await supabase
      .from('zoho_oauth_states')
      .select('owner_id, expires_at')
      .eq('state_token', state)
      .maybeSingle();

    if (stErr || !stateRow?.owner_id) {
      sendJson(res, 400, { ok: false, error: 'invalid_state' });
      return;
    }
    if (Date.parse(stateRow.expires_at) < Date.now()) {
      await supabase.from('zoho_oauth_states').delete().eq('state_token', state);
      sendJson(res, 400, { ok: false, error: 'state_expired' });
      return;
    }

    const accountsUsed = process.env.ZOHO_ACCOUNTS_DOMAIN || 'https://accounts.zoho.com';
    let tokenJson;
    try {
      tokenJson = await exchangeAuthorizationCode({
        code,
        accountsDomain: accountsUsed.replace(/\/$/, ''),
        redirectUri,
      });
    } catch (e) {
      console.error('[zoho/callback] token exchange', e);
      sendJson(res, 400, { ok: false, error: 'token_exchange_failed', message: String(e?.message || e) });
      return;
    }

    const refreshToken = tokenJson.refresh_token;
    const accessToken = tokenJson.access_token;
    if (!refreshToken || !accessToken) {
      sendJson(res, 400, { ok: false, error: 'invalid_token_response' });
      return;
    }

    const expiresInSec = Number(tokenJson.expires_in) || 3600;
    const accessExpiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
    const rawApi = tokenJson.api_domain ? String(tokenJson.api_domain) : 'www.zohoapis.com';
    const apiDomain = rawApi.startsWith('http')
      ? rawApi.replace(/\/$/, '')
      : `https://${rawApi.replace(/\/$/, '')}`;

    let workspaceId = null;
    try {
      const workspaces = await fetchWorkspaces(accessToken, apiDomain);
      if (workspaces.length) {
        workspaceId = String(workspaces[0].id || workspaces[0].workspace_id || '');
      }
    } catch (e) {
      console.warn('[zoho/callback] workspaces fetch failed (non-fatal)', e?.message || e);
    }

    const { error: upsertErr } = await supabase.from('owner_zoho_credentials').upsert(
      {
        owner_id: stateRow.owner_id,
        refresh_token: refreshToken,
        access_token: accessToken,
        access_expires_at: accessExpiresAt,
        api_domain: apiDomain,
        accounts_domain: accountsUsed.replace(/\/$/, ''),
        workspace_id: workspaceId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'owner_id' }
    );

    if (upsertErr) {
      console.error('[zoho/callback] credentials upsert failed', upsertErr);
      sendJson(res, 500, { ok: false, error: 'persist_failed', message: upsertErr.message });
      return;
    }

    await supabase
      .from('user_profiles')
      .update({ zoho_connected_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', stateRow.owner_id)
      .catch(() => {});

    await supabase.from('zoho_oauth_states').delete().eq('state_token', state);

    sendJson(res, 200, { ok: true });
  } catch (e) {
    console.error('[zoho/callback]', e);
    sendJson(res, 500, { ok: false, error: 'internal_error', message: String(e?.message || e) });
  }
}
