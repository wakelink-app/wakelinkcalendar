import { logPaymentsApiColdStart } from '../../lib/bootLog.mjs';
import { sendJson } from '../../lib/http.mjs';
import { getSupabaseAdmin, getUserFromBearer } from '../../lib/supabaseAdmin.mjs';

/**
 * POST /api/zoho/disconnect
 */
export default async function handler(req, res) {
  logPaymentsApiColdStart('api/zoho/disconnect');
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

    const supabase = getSupabaseAdmin();
    await supabase.from('owner_zoho_credentials').delete().eq('owner_id', user.id);
    await supabase
      .from('user_profiles')
      .update({ zoho_connected_at: null, updated_at: new Date().toISOString() })
      .eq('id', user.id);

    sendJson(res, 200, { ok: true });
  } catch (e) {
    console.error('[zoho/disconnect]', e);
    sendJson(res, 500, { ok: false, error: 'internal_error' });
  }
}
