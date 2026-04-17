import { logPaymentsApiColdStart } from '../../lib/bootLog.mjs';
import { sendJson } from '../../lib/http.mjs';

/**
 * GET|HEAD /api/zoho/health
 */
export default function handler(req, res) {
  logPaymentsApiColdStart('api/zoho/health');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
    return;
  }
  sendJson(res, 200, { ok: true });
}
