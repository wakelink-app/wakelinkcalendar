import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { getUserStorageKey } from '../utils/auth';
import { supabase } from '../utils/supabase';
import { buildApiUrl, isApiConfigured } from '../constants/apiConfig';

// Complete the web browser session when done
WebBrowser.maybeCompleteAuthSession();

const STRIPE_ACCOUNT_KEY = 'stripe_connected_account_id';
const STRIPE_ONBOARDING_KEY = 'stripe_onboarding_complete';

// Fallback for services that don't use apiConfig yet
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://your-api.com';

/**
 * Check if the API is configured and available
 */
const isApiAvailable = (): boolean => {
  return isApiConfigured() || (API_BASE_URL !== 'https://your-api.com' && API_BASE_URL.length > 0);
};

/**
 * Create a fetch with timeout
 */
const fetchWithTimeout = async (url: string, options: RequestInit, timeoutMs: number = 10000): Promise<Response> => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  
  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    throw error;
  }
};

interface StripeAccount {
  accountId: string;
  email?: string;
  type?: string; // 'express', 'standard', 'custom'
  detailsSubmitted: boolean;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
}

interface AccountLinkResponse {
  url: string;
  expires_at: number;
}

interface PayoutResponse {
  id: string;
  amount: number;
  status: string;
  arrival_date: number;
}

export const stripeService = {
  /**
   * Get the connected Stripe account ID from storage (user-specific)
   */
  async getConnectedAccountId(): Promise<string | null> {
    try {
      const storageKey = await getUserStorageKey(STRIPE_ACCOUNT_KEY);
      return await AsyncStorage.getItem(storageKey);
    } catch (error) {
      console.error('Error getting Stripe account ID:', error);
      return null;
    }
  },

  /**
   * Save the connected Stripe account ID (user-specific)
   */
  async saveConnectedAccountId(accountId: string): Promise<void> {
    try {
      const storageKey = await getUserStorageKey(STRIPE_ACCOUNT_KEY);
      await AsyncStorage.setItem(storageKey, accountId);
    } catch (error) {
      console.error('Error saving Stripe account ID:', error);
    }
  },

  /**
   * Check if onboarding is complete (user-specific)
   */
  async isOnboardingComplete(): Promise<boolean> {
    try {
      const accountId = await this.getConnectedAccountId();
      if (!accountId) return false;

      const onboardingKey = await getUserStorageKey(STRIPE_ONBOARDING_KEY);
      const onboardingStatus = await AsyncStorage.getItem(onboardingKey);
      return onboardingStatus === 'true';
    } catch (error) {
      console.error('Error checking onboarding status:', error);
      return false;
    }
  },

  /**
   * Mark onboarding as complete (user-specific)
   */
  async markOnboardingComplete(): Promise<void> {
    try {
      const onboardingKey = await getUserStorageKey(STRIPE_ONBOARDING_KEY);
      await AsyncStorage.setItem(onboardingKey, 'true');
    } catch (error) {
      console.error('Error marking onboarding complete:', error);
    }
  },

  /**
   * Clear onboarding status (user-specific)
   * Use this when API check shows onboarding is not actually complete
   */
  async clearOnboardingStatus(): Promise<void> {
    try {
      const onboardingKey = await getUserStorageKey(STRIPE_ONBOARDING_KEY);
      await AsyncStorage.removeItem(onboardingKey);
    } catch (error) {
      console.error('Error clearing onboarding status:', error);
    }
  },

  /**
   * Create a Stripe Connect account (via backend API)
   */
  async createConnectAccount(email?: string): Promise<StripeAccount | null> {
    // If API is not available, show helpful error
    if (!isApiAvailable()) {
      throw new Error('Backend API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.');
    }

    try {
      // Get current user ID from Supabase
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        throw new Error('User not authenticated');
      }

      const userId = user.id;
      const ownerEmail = email || user.email;
      
      const response = await fetchWithTimeout(
        `${API_BASE_URL}/api/stripe/create-account`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            userId,
            ownerId: userId, // Backward compatibility
            email: ownerEmail,
          }),
        },
        15000
      );

      if (!response.ok) {
        // Check for deployment not found first
        let errorText = '';
        try {
          errorText = await response.text();
          if (errorText && errorText.includes('DEPLOYMENT_NOT_FOUND')) {
            console.error('[Stripe Service] Backend deployment not found!');
            console.error('[Stripe Service] Deploy backend: cd backend && vercel --prod');
            console.error('[Stripe Service] Current API URL:', API_BASE_URL);
            return null; // Return null gracefully - don't throw
          }
        } catch (e) {
          // Couldn't read response, continue with normal error handling
        }
        
        // Handle 502 StripeConnectionError gracefully
        if (response.status === 502) {
          try {
            if (!errorText) {
              errorText = await response.text();
            }
            try {
              const errorData = JSON.parse(errorText);
              const errorType = errorData.error || "unknown";
              console.warn(`[Stripe Create Account] Server returned 502 (${errorType}). Stripe temporarily unavailable.`);
            } catch (e) {
              console.warn('[Stripe Create Account] Server returned 502. Stripe temporarily unavailable.');
            }
          } catch (e) {
            console.warn('[Stripe Create Account] Server returned 502. Stripe temporarily unavailable.');
          }
          return null; // Return null gracefully - don't throw
        }
        
        // For non-502 errors, parse and throw
        const errorData = await response.json().catch(() => ({ message: 'Failed to create Stripe account' }));
        throw new Error(errorData.message || 'Failed to create Stripe account');
      }

      const data = await response.json();
      await this.saveConnectedAccountId(data.accountId);
      
      return data;
    } catch (error: any) {
      console.error('Error creating Stripe account:', error);
      throw error; // Re-throw to let caller handle
    }
  },

  /**
   * Create an account link for onboarding (via backend API)
   */
  async createAccountLink(accountId: string, refreshUrl: string, returnUrl: string): Promise<string | null> {
    // If API is not available, return null (onboarding won't work without backend)
    if (!isApiAvailable()) {
      console.warn('Stripe API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.');
      return null;
    }

    try {
      // Get current user ID from Supabase to ensure account is saved to database
      const { data: { user } } = await supabase.auth.getUser();
      const userId = user?.id;

      const response = await fetchWithTimeout(
        `${API_BASE_URL}/api/stripe/create-account-link`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            accountId,
            refreshUrl,
            returnUrl,
            userId, // Include userId to ensure account is saved to database
          }),
        },
        10000
      );

      if (!response.ok) {
        // Check for deployment not found first
        let errorText = '';
        try {
          errorText = await response.text();
          if (errorText && errorText.includes('DEPLOYMENT_NOT_FOUND')) {
            console.error('[Stripe Service] Backend deployment not found!');
            console.error('[Stripe Service] Deploy backend: cd backend && vercel --prod');
            console.error('[Stripe Service] Current API URL:', API_BASE_URL);
            return null; // Return null gracefully - don't throw
          }
        } catch (e) {
          // Couldn't read response, continue with normal error handling
        }
        
        // Handle 502 StripeConnectionError gracefully - check status FIRST
        if (response.status === 502) {
          try {
            if (!errorText) {
              errorText = await response.text();
            }
            try {
              const errorData = JSON.parse(errorText);
              const errorType = errorData.error || "unknown";
              console.warn(`[Stripe Account Link] Server returned 502 (${errorType}). Stripe temporarily unavailable.`);
            } catch (e) {
              console.warn('[Stripe Account Link] Server returned 502. Stripe temporarily unavailable.');
            }
          } catch (e) {
            console.warn('[Stripe Account Link] Server returned 502. Stripe temporarily unavailable.');
          }
          return null; // Return null gracefully - don't throw
        }
        
        // For non-502 errors, parse and throw with detailed error info
        let errorMessage = `Failed to create account link (${response.status})`;
        let errorDetails = null;
        let requestId = null;
        try {
          const errorText = await response.text();
          try {
            const errorData = JSON.parse(errorText);
            // Use the new structured error format from backend
            errorMessage = errorData.error || errorMessage;
            errorDetails = errorData.details || null;
            requestId = errorData.requestId || null;
            
            // Log comprehensive error details
            console.error('[Stripe Account Link] API Error Response:', {
              status: response.status,
              error: errorMessage,
              details: errorDetails,
              requestId: requestId,
              type: errorData.type || null,
              code: errorData.code || null,
            });
            
            // Build detailed error message for user
            if (errorDetails) {
              errorMessage = `${errorMessage}: ${errorDetails}`;
            }
            if (requestId) {
              errorMessage += ` (Request ID: ${requestId})`;
            }
          } catch (e) {
            // Not JSON, use text as error message
            console.error('[Stripe Account Link] API Error Response (text):', errorText);
            errorMessage = errorText || errorMessage;
          }
        } catch (e) {
          // Couldn't read response body, log status
          console.error('[Stripe Account Link] API Error Status:', response.status, response.statusText);
        }
        throw new Error(errorMessage);
      }

      const data: AccountLinkResponse = await response.json();
      return data.url;
    } catch (error: any) {
      console.error('Error creating account link:', error.message || error);
      // Only log if it's not a network error
      if (error.name !== 'TypeError' && error.name !== 'AbortError') {
        console.error('Error details:', error);
      }
      return null;
    }
  },

  /**
   * Get account status (via backend API)
   */
  async getAccountStatus(accountId: string): Promise<StripeAccount | null> {
    // Skip API call if API is not configured
    if (!isApiAvailable()) {
      // Return null silently - API not configured yet
      return null;
    }

    try {
      const response = await fetchWithTimeout(
        `${API_BASE_URL}/api/stripe/account-status/${accountId}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        },
        5000
      );

      if (!response.ok) {
        // Check for deployment not found first
        let errorText = '';
        try {
          errorText = await response.text();
          if (errorText && errorText.includes('DEPLOYMENT_NOT_FOUND')) {
            console.error('[Stripe Service] Backend deployment not found!');
            console.error('[Stripe Service] Deploy backend: cd backend && vercel --prod');
            console.error('[Stripe Service] Current API URL:', API_BASE_URL);
            return null; // Return null gracefully - don't throw
          }
        } catch (e) {
          // Couldn't read response, continue with normal error handling
        }
        
        // Handle 502 StripeConnectionError gracefully
        if (response.status === 502) {
          console.warn('[Stripe Account Status] Server returned 502. Stripe temporarily unavailable.');
          return null; // Return null gracefully - don't throw
        }
        
        // Try to get error details from response
        let errorMessage = `Failed to get account status (${response.status})`;
        try {
          if (!errorText) {
            errorText = await response.text();
          }
          try {
            const errorData = JSON.parse(errorText);
            errorMessage = errorData.details || errorData.error || errorMessage;
            console.error('[Stripe Account Status] API Error:', {
              status: response.status,
              error: errorData.error,
              details: errorData.details,
              requestId: errorData.requestId,
            });
          } catch (e) {
            // Not JSON, use text
            console.error('[Stripe Account Status] API Error (text):', errorText);
          }
        } catch (e) {
          console.error('[Stripe Account Status] API Error Status:', response.status, response.statusText);
        }
        
        // For 404, account might not exist - return null instead of throwing
        if (response.status === 404) {
          console.warn('[Stripe Account Status] Account not found (404). Returning null.');
          return null;
        }
        
        throw new Error(errorMessage);
      }

      const data = await response.json();
      return data;
    } catch (error: any) {
      // Only log error if it's not a network/timeout error (API might not be set up)
      if (error.name !== 'TypeError' && error.name !== 'AbortError') {
        console.error('Error getting account status:', error);
      }
      return null;
    }
  },

  /**
   * Get account status by user ID (via backend API)
   * This is the preferred method - backend looks up account ID from database
   */
  async getAccountStatusByUserId(userId?: string): Promise<StripeAccount | null> {
    if (!isApiAvailable()) {
      return null;
    }

    try {
      // Get current user if userId not provided
      let targetUserId = userId;
      if (!targetUserId) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          return null;
        }
        targetUserId = user.id;
      }

      const response = await fetchWithTimeout(
        `${API_BASE_URL}/api/stripe/account-status-by-user/${targetUserId}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        },
        5000
      );

      if (!response.ok) {
        // Try to get error message from response
        let errorMessage = `Failed to get account status by user (${response.status})`;
        let errorText = '';
        try {
          errorText = await response.text();
          try {
            const errorData = JSON.parse(errorText);
            errorMessage = errorData.error || errorMessage;
            console.error('[Stripe Service] API Error Response:', errorData);
          } catch (e) {
            // Not JSON, use text as error message
            console.error('[Stripe Service] API Error Response (text):', errorText);
            errorMessage = errorText || errorMessage;
          }
        } catch (e) {
          // Couldn't read response body
          console.error('[Stripe Service] API Error Status:', response.status, response.statusText);
        }
        
        // Check for deployment not found or 404 - backend not available at this URL
        if (response.status === 404 || (errorText && (errorText.includes('DEPLOYMENT_NOT_FOUND') || errorText.includes('NOT_FOUND') || errorText.includes('page could not be found')))) {
          if (response.status === 404) {
            console.warn('[Stripe Service] Backend returned 404. Check EXPO_PUBLIC_API_URL - it may point to frontend (wakelink.vercel.app) instead of backend (e.g. wakelink-api.vercel.app). Deploy: cd backend && vercel --prod');
          } else {
            console.warn('[Stripe Service] Backend deployment not found. Deploy: cd backend && vercel --prod');
          }
          return null;
        }
        
        throw new Error(errorMessage);
      }

      const data = await response.json();
      return data;
    } catch (error: any) {
      if (error.name !== 'TypeError' && error.name !== 'AbortError') {
        console.error('Error getting account status by user:', error);
      }
      return null;
    }
  },

  /**
   * Unlink Stripe Connect account from user (clears from DB so user can re-link)
   * Tries backend API first; falls back to direct Supabase update if API unavailable
   */
  async unlinkAccount(userId: string): Promise<{ success: boolean; error?: string }> {
    const clearLocal = async () => {
      await this.clearOnboardingStatus();
      try {
        const storageKey = await getUserStorageKey(STRIPE_ACCOUNT_KEY);
        await AsyncStorage.removeItem(storageKey);
      } catch (_) {}
    };

    if (isApiAvailable()) {
      try {
        const response = await fetchWithTimeout(
          `${API_BASE_URL}/api/stripe/unlink-account`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId }),
          },
          10000
        );
        const data = await response.json().catch(() => ({}));
        if (response.ok) {
          await clearLocal();
          return { success: true };
        }
        console.warn('[Stripe] Unlink API failed', response.status, data?.error, '- trying direct Supabase');
      } catch (error: any) {
        console.warn('[Stripe] Unlink API error:', error?.message, '- trying direct Supabase');
      }
    }

    // Fallback 1: direct Supabase update (user can update own profile via RLS)
    try {
      const { data, error } = await supabase
        .from('user_profiles')
        .update({ stripe_connect_account_id: null })
        .eq('id', userId)
        .select('id')
        .maybeSingle();
      if (!error && data) {
        await clearLocal();
        return { success: true };
      }
      if (error) console.warn('[Stripe] Unlink direct update failed:', error.message);
    } catch (e: any) {
      console.warn('[Stripe] Unlink direct update error:', e?.message);
    }

    // Fallback 2: RPC function (runs as current user, no userId needed)
    try {
      const { error } = await supabase.rpc('unlink_stripe_account');
      if (!error) {
        await clearLocal();
        return { success: true };
      }
      console.error('[Stripe] Unlink RPC error:', error);
      return { success: false, error: error.message || 'Failed to unlink account' };
    } catch (error: any) {
      console.error('[Stripe] Unlink error:', error);
      return { success: false, error: error.message || 'Failed to unlink account' };
    }
  },

  /**
   * Open onboarding URL in browser (for immediate opening)
   * Uses openAuthSessionAsync for better deep link handling
   */
  async openOnboardingUrl(accountLinkUrl: string): Promise<void> {
    // Use openAuthSessionAsync for better deep link redirect handling
    await WebBrowser.openAuthSessionAsync(accountLinkUrl, 'wakelink://');
  },

  /**
   * Start the Stripe Connect onboarding flow
   * Opens Stripe's secure form where users can link their bank account
   * @deprecated Use createAccountLink and openOnboardingUrl directly for faster performance
   */
  async startOnboarding(): Promise<boolean> {
    try {
      let accountId = await this.getConnectedAccountId();
      
      // Create account if it doesn't exist
      if (!accountId) {
        // Get user email for account creation
        const { data: { user } } = await supabase.auth.getUser();
        const userEmail = user?.email;
        
        const account = await this.createConnectAccount(userEmail);
        if (!account) {
          return false;
        }
        accountId = account.accountId;
      }

      // Create account link with Express onboarding deep links
      // Use proper deep link format - Stripe will redirect to this after onboarding
      const returnUrl = 'wakelink://owner-hub-earnings';
      const refreshUrl = 'wakelink://owner-hub-earnings';
      
      const accountLinkUrl = await this.createAccountLink(accountId, refreshUrl, returnUrl);
      
      if (!accountLinkUrl) {
        throw new Error('Failed to create account link. Please check your backend API configuration.');
      }

      // Open Stripe Connect onboarding in browser immediately
      // This is Stripe's secure form where users enter their bank account details
      await this.openOnboardingUrl(accountLinkUrl);

      // Don't wait for result - status will be checked when user returns via deep link
      // This makes the UI more responsive
      return true;
    } catch (error: any) {
      console.error('Error starting onboarding:', error);
      throw error; // Re-throw to let caller handle
    }
  },

  /**
   * Create a payout (via backend API)
   */
  async createPayout(accountId: string, amount: number): Promise<PayoutResponse | null> {
    // If API is not available, throw a helpful error
    if (!isApiAvailable()) {
      throw new Error('Stripe API not configured. Please set up your backend API to process payouts.');
    }

    try {
      // TODO: Get ownerId from auth context
      const ownerId = 'owner_1';
      
      const response = await fetchWithTimeout(
        `${API_BASE_URL}/api/stripe/create-payout`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            accountId,
            ownerId,
            amount: Math.round(amount * 100), // Convert to cents
          }),
        },
        15000
      );

      if (!response.ok) {
        const error = await response.json().catch(() => ({ message: 'Failed to create payout' }));
        throw new Error(error.message || 'Failed to create payout');
      }

      const data: PayoutResponse = await response.json();
      return data;
    } catch (error: any) {
      console.error('Error creating payout:', error);
      throw error;
    }
  },

  /**
   * Get Stripe Connect account available balance (actual Stripe balance)
   * Used for "Available to Cash Out" - reflects real funds on connected account
   */
  /**
   * Get Stripe Connect account balance (available + pending in dollars).
   * Returns { available, pending, currency } - real connected account balance.
   */
  async getConnectAccountBalance(ownerId: string): Promise<{ available: number; pending: number; currency: string } | null> {
    const url = buildApiUrl(`/api/payments/connect-account-balance?owner_id=${encodeURIComponent(ownerId)}`) ||
      `${API_BASE_URL}/api/payments/connect-account-balance?owner_id=${encodeURIComponent(ownerId)}`;
    if (!url || !isApiAvailable()) {
      return null;
    }

    try {
      const response = await fetchWithTimeout(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }, 8000);

      if (!response.ok) {
        if (__DEV__) {
          const errText = await response.text().catch(() => '');
          console.warn('[Stripe] getConnectAccountBalance non-ok:', response.status, errText?.slice(0, 200));
        }
        return null;
      }

      const data = await response.json();
      if (data.error) {
        if (__DEV__) console.warn('[Stripe] getConnectAccountBalance error in body:', data.error);
        return null;
      }
      if (data.connected_account_id == null) {
        return null;
      }
      const available = typeof data.available === 'number' ? data.available : (data.available_cents ?? 0) / 100;
      const pending = typeof data.pending === 'number' ? data.pending : (data.pending_cents ?? 0) / 100;
      return { available, pending, currency: data.currency || 'usd' };
    } catch (error: any) {
      if (error.name !== 'TypeError' && error.name !== 'AbortError') {
        console.error('[Stripe] getConnectAccountBalance error:', error);
      }
      return null;
    }
  },

  /**
   * Create a REAL Stripe payout from connected account balance to owner's bank.
   * Uses connected account available balance as source of truth.
   * Structure prepared for instant payouts (method: 'instant') when account is eligible.
   */
  async createPayoutFromBalance(ownerId: string): Promise<{
    success: boolean;
    payout_id?: string;
    amount?: number;
    amount_cents?: number;
    status?: string;
    method?: string;
    arrival_date?: number;
    error?: string;
    code?: string;
  }> {
    const url = buildApiUrl('/api/payments/create-payout') || `${API_BASE_URL}/api/payments/create-payout`;
    if (!url || !isApiAvailable()) {
      return { success: false, error: 'Payment API not configured.', code: 'API_NOT_CONFIGURED' };
    }

    try {
      const response = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ owner_id: ownerId }),
        },
        15000
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        return {
          success: false,
          error: data.error || 'Failed to create payout.',
          code: data.code || 'PAYOUT_FAILED',
        };
      }

      return {
        success: true,
        payout_id: data.payout_id,
        amount: data.amount,
        amount_cents: data.amount_cents,
        status: data.status,
        method: data.method,
        arrival_date: data.arrival_date,
      };
    } catch (error: any) {
      console.error('[Stripe] createPayoutFromBalance error:', error);
      return {
        success: false,
        error: error.message || 'Failed to create payout.',
        code: 'PAYOUT_FAILED',
      };
    }
  },

  /**
   * Get Stripe payouts from connected account to bank (actual payout records).
   * Use this for "Recent Payouts" - real Stripe payout objects, not transfers.
   * @param fetchAllPages When true, follows Stripe-style pagination (limit + starting_after + has_more) so lifetime history loads; backends that ignore extra params still return one page.
   */
  async getConnectAccountPayouts(
    ownerId: string,
    options?: { fetchAllPages?: boolean }
  ): Promise<{ id: string; amount: number; date: string; created: number; status: string; method?: string }[]> {
    const basePath = `/api/payments/connect-account-payouts?owner_id=${encodeURIComponent(ownerId)}`;
    const baseUrl =
      buildApiUrl(basePath) || `${API_BASE_URL}/api/payments/connect-account-payouts?owner_id=${encodeURIComponent(ownerId)}`;
    if (!baseUrl || !isApiAvailable()) {
      return [];
    }

    const mapRow = (p: {
      id: string;
      amount?: number;
      amount_cents?: number;
      date?: string;
      created?: number;
      status?: string;
      method?: string;
    }) => ({
      id: p.id,
      amount: typeof p.amount === 'number' ? p.amount : (p.amount_cents ?? 0) / 100,
      date: p.date || (p.created ? new Date(p.created * 1000).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : ''),
      created: p.created ?? 0,
      status: p.status || 'pending',
      method: p.method,
    });

    const fetchOnePage = async (limit: number | undefined, startingAfter?: string) => {
      let url = baseUrl;
      const join = url.includes('?') ? '&' : '?';
      if (limit != null) {
        url = `${url}${join}limit=${limit}`;
      }
      if (startingAfter) {
        url = `${url}&starting_after=${encodeURIComponent(startingAfter)}`;
      }
      const response = await fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers: { 'Content-Type': 'application/json' },
        },
        12000
      );
      if (!response.ok) {
        return { rows: [] as ReturnType<typeof mapRow>[], hasMore: false, rawCount: 0 };
      }
      const data = await response.json();
      const payouts = data.payouts || [];
      const rows = payouts.map(mapRow);
      const explicitHasMore = data.has_more === true;
      const explicitNoMore = data.has_more === false;
      const pageLimit = limit ?? rows.length;
      const inferredMore = !explicitNoMore && pageLimit > 0 && rows.length === pageLimit;
      const hasMore = explicitHasMore || (!explicitNoMore && inferredMore && !!options?.fetchAllPages);
      return { rows, hasMore, rawCount: rows.length };
    };

    try {
      if (!options?.fetchAllPages) {
        const { rows } = await fetchOnePage(undefined, undefined);
        return rows.sort((a, b) => b.created - a.created);
      }

      const byId = new Map<string, ReturnType<typeof mapRow>>();
      let startingAfter: string | undefined;
      const pageSize = 100;
      for (let page = 0; page < 50; page++) {
        const { rows, hasMore } = await fetchOnePage(pageSize, startingAfter);
        if (rows.length === 0) break;
        for (const r of rows) {
          byId.set(r.id, r);
        }
        const last = rows[rows.length - 1];
        startingAfter = last?.id;
        if (!hasMore || rows.length < pageSize) break;
      }
      return Array.from(byId.values()).sort((a, b) => b.created - a.created);
    } catch (error: any) {
      if (error.name !== 'TypeError' && error.name !== 'AbortError') {
        console.error('[Stripe] getConnectAccountPayouts error:', error);
      }
      return [];
    }
  },

  /**
   * Get Stripe transfers to connected account (platform → connected account).
   * Use for "This Week / This Month" earnings - owner's share received.
   */
  async getConnectAccountTransfers(ownerId: string): Promise<{ id: string; amount: number; date: string; created: number; status: string }[]> {
    const url = buildApiUrl(`/api/payments/connect-account-transfers?owner_id=${encodeURIComponent(ownerId)}`) ||
      `${API_BASE_URL}/api/payments/connect-account-transfers?owner_id=${encodeURIComponent(ownerId)}`;
    if (!url || !isApiAvailable()) {
      return [];
    }

    try {
      const response = await fetchWithTimeout(url, {
        method: 'GET',
        headers: { 'Content-Type': 'application/json' },
      }, 8000);

      if (!response.ok) {
        return [];
      }

      const data = await response.json();
      const transfers = data.transfers || [];
      return transfers.map((t: { id: string; amount: number; date: string; created?: number; status?: string }) => ({
        id: t.id,
        amount: t.amount,
        date: t.date,
        created: t.created ?? 0,
        status: t.status || 'paid',
      }));
    } catch (error: any) {
      if (error.name !== 'TypeError' && error.name !== 'AbortError') {
        console.error('[Stripe] getConnectAccountTransfers error:', error);
      }
      return [];
    }
  },

  /**
   * Get payout history (via backend API)
   */
  async getPayoutHistory(accountId: string): Promise<PayoutResponse[]> {
    // If API is not available, return empty array
    if (!isApiAvailable()) {
      return [];
    }

    try {
      const response = await fetchWithTimeout(
        `${API_BASE_URL}/api/stripe/payouts/${accountId}`,
        {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        },
        10000
      );

      if (!response.ok) {
        throw new Error('Failed to get payout history');
      }

      const data = await response.json();
      return data.payouts || [];
    } catch (error: any) {
      // Only log if it's not a network error
      if (error.name !== 'TypeError' && error.name !== 'AbortError') {
        console.error('Error getting payout history:', error);
      }
      return [];
    }
  },

  /** Self-serve Stripe Express sign-in URL (stable; safe to copy/share). Optional `?email=` when provided. */
  getStripeExpressSelfServeLoginUrl(fallbackEmail: string | null): string {
    const base = 'https://connect.stripe.com/express_login';
    const em = fallbackEmail?.trim();
    if (em) return `${base}?email=${encodeURIComponent(em)}`;
    return base;
  },

  /**
   * URL for the connected owner's Stripe Express Dashboard (transactions, payouts, bank deposits).
   * 1) POST /api/stripe/create-express-login-link { userId } — backend must verify userId owns
   *    stripe_connect_account_id, then stripe.accounts.createLoginLink(accountId) and return { url }.
   * 2) Fallback: https://connect.stripe.com/express_login — optional ?email= so the sign-in screen can prefill.
   */
  async getExpressDashboardUrl(params: {
    userId: string;
    connectAccountId: string | null;
    fallbackEmail: string | null;
  }): Promise<string | null> {
    const { userId, connectAccountId, fallbackEmail } = params;
    if (isApiAvailable() && connectAccountId) {
      try {
        const endpoint =
          buildApiUrl('/api/stripe/create-express-login-link') ||
          `${API_BASE_URL}/api/stripe/create-express-login-link`;
        if (endpoint) {
          const response = await fetchWithTimeout(
            endpoint,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ userId }),
            },
            10000
          );
          if (response.ok) {
            const data = await response.json().catch(() => ({}));
            if (typeof data?.url === 'string' && data.url.startsWith('http')) {
              return data.url;
            }
          }
        }
      } catch (e) {
        if (__DEV__) console.warn('[Stripe] create-express-login-link unavailable, using self-serve:', e);
      }
    }
    return this.getStripeExpressSelfServeLoginUrl(fallbackEmail);
  },

  async openExpressDashboard(params: {
    userId: string;
    connectAccountId: string | null;
    fallbackEmail: string | null;
  }): Promise<{ ok: boolean; error?: string }> {
    const openUrl = await this.getExpressDashboardUrl(params);
    if (!openUrl) {
      return { ok: false, error: 'Could not open Stripe.' };
    }
    try {
      await this.openOnboardingUrl(openUrl);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : 'Could not open Stripe.' };
    }
  },
};

