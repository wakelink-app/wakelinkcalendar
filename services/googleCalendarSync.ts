/**
 * Google Calendar OAuth + busy fetch without `expo-auth-session`.
 * That package pulls `expo-crypto` / native `ExpoCrypto`, which is missing in Expo Go for some SDK builds.
 * This flow uses PKCE (S256) via pure JS `js-sha256` + `expo-web-browser` + `expo-linking`.
 *
 * **Redirect bridge (separate from Supabase login):**
 * - Google `redirect_uri` must be **HTTPS** on the same host as `EXPO_PUBLIC_API_URL`, e.g.
 *   `https://wakelink-api.vercel.app/api/oauth/google-calendar-callback` (payments-api route).
 * - Do **not** send `wakelink:///google-calendar-sync` (or any custom scheme) to Google — it returns `invalid_request`.
 * - After Google hits the HTTPS page, the server returns HTML that opens `wakelink://google-calendar-sync?…`
 *   so the app receives `code` / `state` (see `app/_layout.tsx`). Supabase login still uses `wakelink://auth/callback` only.
 */
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import sha256 from 'js-sha256';
import { buildApiUrl, isApiConfigured } from '../constants/apiConfig';
import {
  GOOGLE_CALENDAR_READONLY_SCOPE,
  GOOGLE_OAUTH_DISCOVERY,
  getGoogleCalendarOAuthClientId,
} from '../constants/googleCalendarOAuth';

const EVENTS_FIELDS = 'nextPageToken,items(id,status,start,end,transparency)';

/** RFC 7636 unreserved charset for code_verifier */
const PKCE_CHARSET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';

export type GoogleBusyRange = { start: string; end: string };

function generateCodeVerifier(length = 64): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += PKCE_CHARSET[Math.floor(Math.random() * PKCE_CHARSET.length)];
  }
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function codeChallengeS256(verifier: string): string {
  // `js-sha256` typings omit `array` / `arrayBuffer`; runtime exposes both.
  const digest = (sha256 as unknown as { array: (msg: string) => number[] }).array(verifier);
  return base64UrlEncode(new Uint8Array(digest));
}

function queryPick(url: string, key: string): string | undefined {
  const parsed = Linking.parse(url);
  const q = parsed.queryParams ?? {};
  const v = q[key];
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && v[0] != null) return String(v[0]);
  const re = new RegExp(`[?&#]${key}=([^&?#]+)`);
  const m = url.match(re);
  if (!m?.[1]) return undefined;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return m[1];
  }
}

function parseOAuthReturnUrl(url: string): {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
} {
  const rawDesc = queryPick(url, 'error_description');
  let errorDescription: string | undefined;
  if (rawDesc) {
    try {
      errorDescription = decodeURIComponent(rawDesc.replace(/\+/g, ' '));
    } catch {
      errorDescription = rawDesc;
    }
  }
  return {
    code: queryPick(url, 'code'),
    state: queryPick(url, 'state'),
    error: queryPick(url, 'error'),
    errorDescription,
  };
}

function formatGoogleUserFacingOAuthFailure(error: string, errorDescription?: string): string {
  const blob = `${error} ${errorDescription ?? ''}`.toLowerCase();
  if (
    blob.includes('disallowed_useragent') ||
    blob.includes('oauth 2.0 policy') ||
    blob.includes("doesn't comply") ||
    blob.includes('does not comply') ||
    blob.includes('keeping apps secure')
  ) {
    return [
      'Google blocked sign-in because the login page did not open in a supported browser (they block embedded webviews).',
      '',
      'This app opens Safari/Chrome (system browser) for Calendar OAuth. In Expo Go, use a dev build (npx expo run:ios / run:android) if it still fails.',
      'Only set EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_USE_SYSTEM_BROWSER=0 to debug with in-app auth (Google may block it).',
      '',
      'In Google Cloud Console: OAuth consent screen must include the Calendar scope; if the app is in Testing, add your Google account under Test users.',
    ].join('\n');
  }
  return errorDescription?.trim() || error;
}

/**
 * Calendar OAuth always uses the **system browser** (`Linking.openURL` → Safari / Chrome) so Google
 * never sees an embedded WebView. Set EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_USE_SYSTEM_BROWSER=0 only
 * to opt into `openAuthSessionAsync` (Custom Tabs / in-app) for debugging — not recommended.
 */
function useSystemBrowserForGoogleCalendarOAuth(): boolean {
  const v =
    typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_USE_SYSTEM_BROWSER : undefined;
  if (v === '0' || v === 'false') return false;
  return true;
}

/** Path segment used in `getGoogleCalendarOAuthRedirectUri` — must match deep-link handling in `app/_layout.tsx`. */
export const GOOGLE_CALENDAR_OAUTH_PATH_MARKER = 'google-calendar-sync';

function isCalendarOAuthReturnUrl(url: string, redirectUri: string): boolean {
  if (!url) return false;
  if (url.startsWith(redirectUri)) return true;
  // HTTPS callback (same path, with query) after Google redirect — e.g. in-app auth session.
  if (redirectUri.startsWith('https://')) {
    const base = redirectUri.split('?')[0];
    if (url.startsWith(base) && (url.includes('code=') || url.includes('error='))) return true;
  }
  // App deep link after payments-api page does location.replace(wakelink://…).
  if (!url.includes(GOOGLE_CALENDAR_OAUTH_PATH_MARKER)) return false;
  return url.includes('code=') || url.includes('error=');
}

async function openGoogleCalendarOAuthInSystemBrowser(
  authUrl: string,
  redirectUri: string
): Promise<Awaited<ReturnType<typeof WebBrowser.openAuthSessionAsync>>> {
  return await new Promise((resolve, reject) => {
    let settled = false;
    const timeoutMs = 10 * 60 * 1000;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(tid);
      sub.remove();
      fn();
    };

    const sub = Linking.addEventListener('url', ({ url }) => {
      if (!isCalendarOAuthReturnUrl(url, redirectUri)) return;
      finish(() => resolve({ type: 'success', url }));
    });

    const tid = setTimeout(() => {
      finish(() =>
        reject(
          new Error('Google sign-in timed out. Return to the app after you finish in the browser.')
        )
      );
    }, timeoutMs);

    void Linking.openURL(authUrl).catch((e: unknown) => {
      finish(() => reject(e instanceof Error ? e : new Error(String(e))));
    });
  });
}

async function openGoogleAuthSession(authUrl: string, redirectUri: string) {
  if (useSystemBrowserForGoogleCalendarOAuth()) {
    return openGoogleCalendarOAuthInSystemBrowser(authUrl, redirectUri);
  }

  const opts: Parameters<typeof WebBrowser.openAuthSessionAsync>[2] = {
    ...(Platform.OS === 'ios' ? { preferEphemeralSession: true } : {}),
  };
  if (Platform.OS === 'android') {
    try {
      const tabs = await WebBrowser.getCustomTabsSupportingBrowsersAsync();
      const pkg =
        tabs.preferredBrowserPackage ??
        tabs.defaultBrowserPackage ??
        (tabs.browserPackages?.includes('com.android.chrome') ? 'com.android.chrome' : undefined);
      if (pkg) {
        opts.browserPackage = pkg;
      }
    } catch {
      /* ignore */
    }
  }
  return WebBrowser.openAuthSessionAsync(authUrl, redirectUri, opts);
}

/**
 * Google OAuth Web clients reject custom-scheme redirect_uri (e.g. wakelink:///…).
 * Use an https URL on your deployed payments API, then let that page hand off to the app.
 *
 * Optional override: EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_REDIRECT_URI (full https URL).
 */
function isAllowedCalendarOAuthHttpsRedirect(u: string): boolean {
  const s = u.trim();
  if (/^https:\/\//i.test(s)) return true;
  // Google allows http loopback for some Web client testing
  if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(s)) return true;
  return false;
}

/** When API URL is unset or not https, use this bridge (override via EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_FALLBACK_REDIRECT). */
function getFallbackHttpsCalendarRedirectUri(): string {
  const fromEnv =
    typeof process !== 'undefined' &&
    process.env?.EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_FALLBACK_REDIRECT?.trim();
  if (fromEnv && isAllowedCalendarOAuthHttpsRedirect(fromEnv)) {
    return fromEnv.trim();
  }
  return 'https://wakelink-api.vercel.app/api/oauth/google-calendar-callback';
}

const CALENDAR_OAUTH_CALLBACK_PATH = '/api/oauth/google-calendar-callback';

export function getGoogleCalendarOAuthRedirectUri(): string {
  const override =
    typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_REDIRECT_URI?.trim();
  if (override) {
    if (!isAllowedCalendarOAuthHttpsRedirect(override)) {
      throw new Error(
        'EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_REDIRECT_URI must be https://… (or http://localhost / http://127.0.0.1 for local testing). Never use wakelink:// or exp:// as the redirect_uri sent to Google.',
      );
    }
    const o = override.trim();
    if (/wakelink:|^exp:/i.test(o)) {
      throw new Error(
        'EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_REDIRECT_URI must not use wakelink:// or exp:// — Google rejects custom schemes. Use https://…/api/oauth/google-calendar-callback on your payments API.',
      );
    }
    return o;
  }

  const built = isApiConfigured() ? buildApiUrl(CALENDAR_OAUTH_CALLBACK_PATH) : '';
  if (built && /^https:\/\//i.test(built)) {
    return built;
  }

  const fallback = getFallbackHttpsCalendarRedirectUri();
  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(
      '[Google Calendar OAuth] EXPO_PUBLIC_API_URL missing or not https — using fallback redirect_uri:',
      fallback,
    );
  }
  return fallback;
}

async function fetchCalendarBusyRanges(accessToken: string): Promise<GoogleBusyRange[]> {
  const timeMin = new Date().toISOString();
  const timeMax = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  const ranges: GoogleBusyRange[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 12; page++) {
    const qs = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '250',
      fields: EVENTS_FIELDS,
    });
    if (pageToken) qs.set('pageToken', pageToken);

    const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?${qs.toString()}`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`Google Calendar returned ${res.status}. ${t.slice(0, 240)}`);
    }

    const data = (await res.json()) as {
      nextPageToken?: string;
      items?: Array<{
        status?: string;
        transparency?: string;
        start?: { dateTime?: string; date?: string };
        end?: { dateTime?: string; date?: string };
      }>;
    };

    for (const ev of data.items ?? []) {
      if (ev.status === 'cancelled') continue;
      if (ev.transparency === 'transparent') continue;

      let startIso: string | null = null;
      let endIso: string | null = null;

      if (ev.start?.dateTime) {
        startIso = new Date(ev.start.dateTime).toISOString();
      } else if (ev.start?.date) {
        startIso = `${ev.start.date}T00:00:00.000Z`;
      }

      if (ev.end?.dateTime) {
        endIso = new Date(ev.end.dateTime).toISOString();
      } else if (ev.end?.date) {
        endIso = `${ev.end.date}T00:00:00.000Z`;
      }

      if (!startIso || !endIso) continue;
      const s = Date.parse(startIso);
      const e = Date.parse(endIso);
      if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
      ranges.push({ start: startIso, end: endIso });
    }

    pageToken = data.nextPageToken;
    if (!pageToken) break;
  }

  return ranges;
}

/**
 * OAuth browser flow + primary calendar read. Returns busy intervals for the next ~90 days.
 * Caller should persist with {@link import('./ownerListingsService').updateListingGoogleCalendarBusyRanges}.
 */
export async function fetchGooglePrimaryCalendarBusyRanges(): Promise<GoogleBusyRange[]> {
  const clientId = getGoogleCalendarOAuthClientId();
  if (!clientId) {
    throw new Error('Set EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_CLIENT_ID for Google Calendar sync.');
  }

  const redirectUri = getGoogleCalendarOAuthRedirectUri();
  if (/wakelink:|^exp:/i.test(redirectUri)) {
    throw new Error(
      '[Google Calendar OAuth] Internal error: redirect_uri must be https:// (never wakelink:// or exp://). Check env and rebuild.',
    );
  }

  const codeVerifier = generateCodeVerifier(64);
  const codeChallenge = codeChallengeS256(codeVerifier);
  const state = generateCodeVerifier(32);

  // Calendar-only keeps consent narrower; openid/profile are not required for events.list.
  const scope = GOOGLE_CALENDAR_READONLY_SCOPE;

  const authParams = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    access_type: 'offline',
    prompt: 'consent',
  });

  const authUrl = `${GOOGLE_OAUTH_DISCOVERY.authorizationEndpoint}?${authParams.toString()}`;

  console.log('Google Calendar OAuth redirect_uri:', redirectUri);
  console.log('Google Calendar OAuth URL:', authUrl);
  console.log('[Google Calendar OAuth] response_type=code access_type=offline prompt=consent scope=', scope);

  const result = await openGoogleAuthSession(authUrl, redirectUri);

  if (result.type === 'cancel' || result.type === 'dismiss') {
    throw new Error('Google sign-in was cancelled.');
  }

  if (result.type !== 'success' || !('url' in result) || !result.url) {
    throw new Error('Google sign-in did not complete.');
  }

  const { code, state: returnedState, error, errorDescription } = parseOAuthReturnUrl(result.url);
  if (error) {
    throw new Error(formatGoogleUserFacingOAuthFailure(error, errorDescription));
  }
  if (!code) {
    throw new Error('Missing authorization code from Google.');
  }
  if (returnedState !== state) {
    throw new Error('OAuth state mismatch. Try again.');
  }

  const tokenBody = new URLSearchParams({
    code,
    client_id: clientId,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
    code_verifier: codeVerifier,
  });

  const tokenRes = await fetch(GOOGLE_OAUTH_DISCOVERY.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody.toString(),
  });

  if (!tokenRes.ok) {
    const t = await tokenRes.text();
    throw new Error(`Token exchange failed (${tokenRes.status}): ${t.slice(0, 280)}`);
  }

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };

  if (tokenJson.error) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || 'Token exchange rejected.'
    );
  }
  if (!tokenJson.access_token) {
    throw new Error('Google did not return an access token.');
  }

  return fetchCalendarBusyRanges(tokenJson.access_token);
}
