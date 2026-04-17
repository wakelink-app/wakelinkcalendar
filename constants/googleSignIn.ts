import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

/**
 * Stable native return URL for Supabase Google OAuth (matches app.json `scheme`: wakelink).
 *
 * Intentionally does **not** use `expo-auth-session` / `makeRedirectUri`: importing that package
 * loads `expo-crypto` at bundle evaluation and can throw before the login screen renders
 * (Expo Go and some startup paths — same class of issue as `googleCalendarSync.ts`).
 *
 * Register this URI exactly in Google Cloud + Supabase (see `.env.example`).
 * Also register `https://<project-ref>.supabase.co/auth/v1/callback` on the Web OAuth client
 * used in Supabase Dashboard → Auth → Google.
 */
const STABLE_NATIVE_OAUTH_REDIRECT = 'wakelink://auth/callback';

export function getGoogleSupabaseOAuthRedirectUri(): string {
  if (Platform.OS === 'web') {
    return Linking.createURL('/auth/callback');
  }
  if (
    Constants.executionEnvironment === ExecutionEnvironment.Standalone ||
    Constants.executionEnvironment === ExecutionEnvironment.Bare
  ) {
    return STABLE_NATIVE_OAUTH_REDIRECT;
  }
  // Expo Go: no expo-auth-session; Linking only (redirect may be exp:// — see dev warning below).
  return Linking.createURL('auth/callback', { scheme: 'wakelink' });
}

function trimEnv(key: string): string | undefined {
  if (typeof process === 'undefined') return undefined;
  const v = process.env[key];
  const s = v != null ? String(v).trim() : '';
  return s || undefined;
}

/** Optional: set in .env for documentation / future native flows. Must be OAuth client IDs, not Maps keys. */
export function getGoogleOAuthClientIdsFromEnv(): {
  web?: string;
  ios?: string;
  android?: string;
} {
  return {
    web: trimEnv('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID'),
    ios: trimEnv('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID'),
    android: trimEnv('EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID'),
  };
}

function looksLikeMapsApiKey(s: string): boolean {
  return s.startsWith('AIza');
}

function looksLikeGoogleOAuthClientId(s: string): boolean {
  return s.includes('.apps.googleusercontent.com');
}

/** Dev-only: catch common misconfiguration (Maps API key pasted as “Google client”). */
export function warnIfGoogleSignInOAuthEnvLooksWrong(): void {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;

  const ids = getGoogleOAuthClientIdsFromEnv();
  const pairs: [string, string | undefined][] = [
    ['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', ids.web],
    ['EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', ids.ios],
    ['EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID', ids.android],
  ];

  for (const [name, value] of pairs) {
    if (!value) continue;
    if (looksLikeMapsApiKey(value)) {
      console.warn(
        `[Google Sign-In] ${name} looks like a Maps/Places API key (AIza…). ` +
          'Supabase Google login uses OAuth 2.0 Client IDs (…apps.googleusercontent.com) + Client Secret in Supabase Dashboard → Auth → Google.',
      );
    } else if (!looksLikeGoogleOAuthClientId(value)) {
      console.warn(
        `[Google Sign-In] ${name} is set but does not look like an OAuth client ID (*.apps.googleusercontent.com).`,
      );
    }
  }

  const redirect = getGoogleSupabaseOAuthRedirectUri();
  if (
    Constants.executionEnvironment === ExecutionEnvironment.StoreClient &&
    !redirect.startsWith('wakelink://')
  ) {
    console.warn(
      `[Google Sign-In] Redirect URI is "${redirect}". Expo Go uses an exp:// redirect that changes with your network; ` +
        'Google OAuth needs a stable URL. Use a development build (`npx expo run:ios` / `run:android`) and register `wakelink://auth/callback`.',
    );
  }
}
