/**
 * Google OAuth (Calendar readonly) for per-listing busy sync.
 * Set EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_CLIENT_ID in .env (Web application client in Google Cloud).
 * Authorized redirect URIs must be HTTPS on your payments API (see `getGoogleCalendarOAuthRedirectUri` in googleCalendarSync), not wakelink://.
 */
export const GOOGLE_OAUTH_DISCOVERY = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
} as const;

export const GOOGLE_CALENDAR_READONLY_SCOPE =
  'https://www.googleapis.com/auth/calendar.readonly';

export function getGoogleCalendarOAuthClientId(): string {
  const fromEnv =
    typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_GOOGLE_CALENDAR_OAUTH_CLIENT_ID;
  if (fromEnv && String(fromEnv).trim()) {
    return String(fromEnv).trim();
  }
  return '';
}
