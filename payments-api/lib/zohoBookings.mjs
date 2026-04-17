import { getSupabaseAdmin } from './supabaseAdmin.mjs';

const DEFAULT_ACCOUNTS = 'https://accounts.zoho.com';
const DEFAULT_API = 'https://www.zohoapis.com';

/** @param {string} iso */
export function formatZohoBookingTime(iso, timeZone) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) throw new Error('invalid_time');
  const tz = timeZone && timeZone.length ? timeZone : 'UTC';
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(d);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const mon = (map.month || '').replace('.', '');
  const day = map.day || '01';
  const year = map.year || '1970';
  const hour = map.hour || '00';
  const minute = map.minute || '00';
  const second = map.second || '00';
  return `${day}-${mon}-${year} ${hour}:${minute}:${second}`;
}

export async function exchangeAuthorizationCode({ code, accountsDomain, redirectUri }) {
  const clientId = process.env.ZOHO_CLIENT_ID;
  const clientSecret = process.env.ZOHO_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('missing_zoho_client_env');
  const base = (accountsDomain || DEFAULT_ACCOUNTS).replace(/\/$/, '');
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    code,
  });
  const res = await fetch(`${base}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json.error || json.message || res.statusText;
    throw new Error(`zoho_token_exchange_failed:${msg}`);
  }
  return json;
}

export async function refreshAccessToken({ refreshToken, accountsDomain }) {
  const clientId = process.env.ZOHO_CLIENT_ID;
  const clientSecret = process.env.ZOHO_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error('missing_zoho_client_env');
  const base = (accountsDomain || DEFAULT_ACCOUNTS).replace(/\/$/, '');
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });
  const res = await fetch(`${base}/oauth/v2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json.error || json.message || res.statusText;
    throw new Error(`zoho_refresh_failed:${msg}`);
  }
  return json;
}

/**
 * @returns {Promise<{ accessToken: string, apiDomain: string, accountsDomain: string }>}
 */
export async function getValidAccessTokenForOwner(ownerId) {
  const supabase = getSupabaseAdmin();
  const { data: row, error } = await supabase
    .from('owner_zoho_credentials')
    .select('*')
    .eq('owner_id', ownerId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!row?.refresh_token) {
    const err = new Error('zoho_not_connected');
    err.code = 'not_connected';
    throw err;
  }

  const apiDomain = (row.api_domain || DEFAULT_API).replace(/\/$/, '');
  const accountsDomain = (row.accounts_domain || DEFAULT_ACCOUNTS).replace(/\/$/, '');

  const exp = row.access_expires_at ? Date.parse(row.access_expires_at) : 0;
  const now = Date.now();
  if (row.access_token && exp > now + 60_000) {
    return { accessToken: row.access_token, apiDomain, accountsDomain };
  }

  const refreshed = await refreshAccessToken({
    refreshToken: row.refresh_token,
    accountsDomain,
  });
  const accessToken = refreshed.access_token;
  if (!accessToken) throw new Error('zoho_no_access_token');

  const expiresInSec = Number(refreshed.expires_in) || 3600;
  const accessExpiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString();
  const nextApi = refreshed.api_domain
    ? `https://${String(refreshed.api_domain).replace(/^https?:\/\//, '')}`
    : apiDomain;

  await supabase
    .from('owner_zoho_credentials')
    .update({
      access_token: accessToken,
      access_expires_at: accessExpiresAt,
      api_domain: nextApi,
    })
    .eq('owner_id', ownerId);

  return { accessToken, apiDomain: nextApi.replace(/\/$/, ''), accountsDomain };
}

export async function zohoBookingsGet(accessToken, apiDomain, pathAndQuery) {
  const base = (apiDomain || DEFAULT_API).replace(/\/$/, '');
  const url = `${base}/bookings/v1/json/${pathAndQuery.replace(/^\//, '')}`;
  const res = await fetch(url, {
    headers: { Authorization: `Zoho-oauthtoken ${accessToken}` },
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

export async function fetchWorkspaces(accessToken, apiDomain) {
  const { ok, json } = await zohoBookingsGet(accessToken, apiDomain, 'workspaces');
  if (!ok || json?.response?.status !== 'success') {
    throw new Error(`zoho_workspaces_failed:${JSON.stringify(json).slice(0, 400)}`);
  }
  const data = json?.response?.returnvalue?.data;
  return Array.isArray(data) ? data : [];
}

export async function fetchServices(accessToken, apiDomain, workspaceId) {
  const q = new URLSearchParams({ workspace_id: workspaceId });
  const { ok, json } = await zohoBookingsGet(accessToken, apiDomain, `services?${q.toString()}`);
  if (!ok || json?.response?.status !== 'success') {
    throw new Error(`zoho_services_failed:${JSON.stringify(json).slice(0, 400)}`);
  }
  const data = json?.response?.returnvalue?.data;
  return Array.isArray(data) ? data : [];
}

export async function fetchResources(accessToken, apiDomain, serviceId) {
  const q = new URLSearchParams();
  if (serviceId) q.set('service_id', serviceId);
  const path = q.toString() ? `resources?${q.toString()}` : 'resources';
  const { ok, json } = await zohoBookingsGet(accessToken, apiDomain, path);
  if (!ok || json?.response?.status !== 'success') {
    throw new Error(`zoho_resources_failed:${JSON.stringify(json).slice(0, 400)}`);
  }
  const data = json?.response?.returnvalue?.data;
  return Array.isArray(data) ? data : [];
}

export async function createZohoAppointment({
  accessToken,
  apiDomain,
  serviceId,
  resourceId,
  fromTime,
  toTime,
  timeZone,
  customerDetails,
  notes,
}) {
  const base = (apiDomain || DEFAULT_API).replace(/\/$/, '');
  const body = new URLSearchParams();
  body.set('service_id', String(serviceId).trim());
  body.set('resource_id', String(resourceId).trim());
  body.set('from_time', fromTime);
  body.set('to_time', toTime);
  if (timeZone) body.set('timezone', timeZone);
  body.set('customer_details', JSON.stringify(customerDetails));

  if (notes) body.set('notes', notes);

  const res = await fetch(`${base}/bookings/v1/json/appointment`, {
    method: 'POST',
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

export function truncateErr(msg, max = 480) {
  const s = String(msg || '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
