/**
 * Backend API configuration - single source of truth for EXPO_PUBLIC_API_URL.
 *
 * CRITICAL: This must point to your BACKEND/API Vercel project, NOT your landing page.
 * - Landing page: marketing site (wakelink.com, etc.) - does NOT handle /api/stripe/*
 * - Backend: API project (e.g. wakelink-api.vercel.app) - handles Stripe, payments, admin
 *
 * Deploy backend: cd backend && vercel --prod
 * Set in Vercel (backend project): STRIPE_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

const RAW_URL = (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_API_URL) || '';
const API_URL = RAW_URL.trim();

/** True if API is configured with a valid absolute URL */
export function isApiConfigured(): boolean {
  if (!API_URL) return false;
  if (API_URL === 'https://your-api.com') return false;
  return API_URL.startsWith('http://') || API_URL.startsWith('https://');
}

/** Get the backend API base URL. Never use for relative paths - always absolute. */
export function getApiUrl(): string {
  return API_URL;
}

/**
 * Build an absolute URL for a backend endpoint.
 * Guards against empty API_URL (which would produce relative paths and hit wrong server).
 */
export function buildApiUrl(path: string): string {
  if (!API_URL) {
    if (__DEV__) {
      console.warn('[API Config] EXPO_PUBLIC_API_URL is empty - fetch would use relative path and hit wrong server');
    }
    return '';
  }
  if (!API_URL.startsWith('http://') && !API_URL.startsWith('https://')) {
    if (__DEV__) {
      console.warn('[API Config] EXPO_PUBLIC_API_URL must start with http:// or https://');
    }
    return '';
  }
  const base = API_URL.replace(/\/$/, '');
  const p = path.startsWith('/') ? path : `/${path}`;
  return `${base}${p}`;
}

/**
 * Debug log - call at app startup or when making first API request.
 * Does NOT log any secrets.
 */
export function logApiConfigDebug(context?: string): void {
  if (!__DEV__) return;
  const env = 'development';
  const configured = isApiConfigured();
  const urlSafe = API_URL
    ? `${API_URL.substring(0, 40)}${API_URL.length > 40 ? '...' : ''}`
    : '(empty)';
  const exampleFetchUrl = configured
    ? buildApiUrl('/api/stripe/payment-methods?userId=***&email=***') || '(build failed)'
    : '(empty URL = relative path = wrong server)';
  console.log(`🔍 [API Config] ${context || 'check'}: env=${env} configured=${configured}`);
  console.log(`🔍 [API Config] EXPO_PUBLIC_API_URL=${urlSafe}`);
  console.log(`🔍 [API Config] example fetchUrl=${exampleFetchUrl}`);
  if (!configured) {
    console.warn('[API Config] Set EXPO_PUBLIC_API_URL in .env to your BACKEND Vercel URL (not landing page). Empty = relative path = wrong server.');
  }
}
