import { logPaymentsApiColdStart } from '../../lib/bootLog.mjs';
import { sendJson } from '../../lib/http.mjs';
import { getSupabaseAdmin, getUserFromBearer } from '../../lib/supabaseAdmin.mjs';
import { getValidAccessTokenForOwner, fetchServices } from '../../lib/zohoBookings.mjs';

/**
 * GET /api/zoho/services
 */
export default async function handler(req, res) {
  logPaymentsApiColdStart('api/zoho/services');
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

    const supabase = getSupabaseAdmin();
    const { data: cred, error: cErr } = await supabase
      .from('owner_zoho_credentials')
      .select('workspace_id, api_domain')
      .eq('owner_id', user.id)
      .maybeSingle();

    if (cErr || !cred?.workspace_id) {
      sendJson(res, 400, {
        ok: false,
        error: 'zoho_workspace_missing',
        message:
          'Reconnect Zoho from the app — workspace was not saved. If this persists, ensure your Zoho user has a Bookings workspace.',
      });
      return;
    }

    const { accessToken, apiDomain } = await getValidAccessTokenForOwner(user.id);
    const services = await fetchServices(accessToken, apiDomain, cred.workspace_id);

    sendJson(res, 200, {
      ok: true,
      workspace_id: cred.workspace_id,
      services: services.map((s) => ({
        id: String(s.id),
        name: s.name || 'Service',
        service_type: s.service_type || null,
      })),
    });
  } catch (e) {
    if (e?.code === 'not_connected') {
      sendJson(res, 400, { ok: false, error: 'not_connected' });
      return;
    }
    console.error('[zoho/services]', e);
    sendJson(res, 500, { ok: false, error: e?.message || 'internal_error' });
  }
}
