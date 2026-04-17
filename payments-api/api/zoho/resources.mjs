import { logPaymentsApiColdStart } from '../../lib/bootLog.mjs';
import { sendJson } from '../../lib/http.mjs';
import { getSupabaseAdmin, getUserFromBearer } from '../../lib/supabaseAdmin.mjs';
import { getValidAccessTokenForOwner, fetchResources } from '../../lib/zohoBookings.mjs';

/**
 * GET /api/zoho/resources?service_id=optional
 * Returns real resources when Zoho is connected; otherwise a placeholder payload.
 */
export default async function handler(req, res) {
  logPaymentsApiColdStart('api/zoho/resources');
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
    return;
  }
  if (req.method === 'HEAD') {
    res.statusCode = 200;
    res.end();
    return;
  }

  try {
    const { user, error: authErr } = await getUserFromBearer(req);
    if (!user?.id) {
      sendJson(res, 401, { ok: false, error: authErr || 'unauthorized' });
      return;
    }

    const sid = req.query?.service_id;
    const serviceId = Array.isArray(sid) ? sid[0] : sid ? String(sid) : '';

    const supabase = getSupabaseAdmin();
    const { data: cred } = await supabase
      .from('owner_zoho_credentials')
      .select('workspace_id, refresh_token')
      .eq('owner_id', user.id)
      .maybeSingle();

    if (!cred?.refresh_token || !cred?.workspace_id) {
      sendJson(res, 200, {
        ok: true,
        resources: [],
        placeholder: true,
        message: 'Zoho not connected or workspace not ready — connect in the app first.',
      });
      return;
    }

    try {
      const { accessToken, apiDomain } = await getValidAccessTokenForOwner(user.id);
      const resources = await fetchResources(accessToken, apiDomain, serviceId || null);
      sendJson(res, 200, {
        ok: true,
        placeholder: false,
        resources: resources.map((r) => ({
          id: String(r.id),
          name: r.name || 'Resource',
        })),
      });
    } catch (e) {
      if (e?.code === 'not_connected') {
        sendJson(res, 200, {
          ok: true,
          resources: [],
          placeholder: true,
          message: 'Not connected to Zoho.',
        });
        return;
      }
      console.warn('[zoho/resources] fetch failed, returning placeholder', e?.message || e);
      sendJson(res, 200, {
        ok: true,
        resources: [],
        placeholder: true,
        message: String(e?.message || 'upstream_error'),
      });
    }
  } catch (e) {
    console.error('[zoho/resources]', e);
    sendJson(res, 500, { ok: false, error: e?.message || 'internal_error' });
  }
}
