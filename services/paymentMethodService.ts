import AsyncStorage from '@react-native-async-storage/async-storage';
import { getUserStorageKey } from '../utils/auth';
import { setCachedPaymentMethods } from '../utils/paymentMethodCache';
import { supabase } from '../utils/supabase';
import { buildApiUrl, isApiConfigured, logApiConfigDebug } from '../constants/apiConfig';

declare const __DEV__: boolean;

// NOTE: Stripe Payment Sheet integration can be added later
// For now, we use a mock implementation that doesn't require native modules
// When ready to integrate Stripe:
// 1. Ensure Stripe native modules are properly linked
// 2. Uncomment the Stripe imports: import { initPaymentSheet, presentPaymentSheet } from '@stripe/stripe-react-native';
// 3. Update addPaymentMethod to use real Stripe Payment Sheet

const PAYMENT_METHODS_KEY = 'user_payment_methods';

export interface PaymentMethod {
  id: string;
  type: 'card';
  card: {
    brand: string;
    last4: string;
    expMonth: number;
    expYear: number;
  };
  created: string;
  isDefault?: boolean;
}

/**
 * Get all saved payment methods for the current user from Stripe backend
 * This is the source of truth - fetches from Stripe API, not local storage
 */
export async function getPaymentMethods(): Promise<PaymentMethod[]> {
  try {
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || !user.email) {
      return [];
    }

    // If API URL is not configured, fall back to local storage (never use relative path)
    if (!isApiConfigured()) {
      logApiConfigDebug('paymentMethodService.getPaymentMethods');
      console.warn('[Payment Methods] API URL not configured, falling back to local storage');
      const storageKey = await getUserStorageKey(PAYMENT_METHODS_KEY);
      const stored = await AsyncStorage.getItem(storageKey);
      const methods = stored ? JSON.parse(stored) : [];
      setCachedPaymentMethods(methods);
      return methods;
    }

    // Build absolute URL - guards against empty EXPO_PUBLIC_API_URL (relative path = wrong server)
    const fetchUrl = buildApiUrl(`/api/stripe/payment-methods?userId=${user.id}&email=${encodeURIComponent(user.email)}`);
    if (!fetchUrl) {
      console.warn('[Payment Methods] buildApiUrl returned empty - check EXPO_PUBLIC_API_URL');
      const storageKey = await getUserStorageKey(PAYMENT_METHODS_KEY);
      const stored = await AsyncStorage.getItem(storageKey);
      const methods = stored ? JSON.parse(stored) : [];
      setCachedPaymentMethods(methods);
      return methods;
    }

    logApiConfigDebug('paymentMethodService.getPaymentMethods');
    if (__DEV__) {
      console.log(`🌐 [Payment Methods] fetchUrl:`, fetchUrl.replace(/userId=[^&]+/, 'userId=***').replace(/email=[^&]+/, 'email=***'));
    }
    
    const response = await fetch(fetchUrl, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (__DEV__) {
      console.log(`📡 [Payment Methods] Response status: ${response.status} ${response.statusText}`);
    }

    if (!response.ok) {
      // If 404, endpoint might not exist yet (backend not updated)
      // Return empty array instead of throwing - user might not have a customer yet
      if (response.status === 404) {
        console.warn(`⚠️ [Payment Methods] Endpoint returned 404. This usually means:
1. Backend server hasn't been restarted with the new endpoint
2. EXPO_PUBLIC_API_URL doesn't point to backend (may point to landing page)
3. The endpoint path is incorrect`);
        // Fall through to return cached data
      } else {
        // Handle 502 errors gracefully - check status FIRST before parsing body
        if (response.status === 502) {
          // Try to parse body for logging, but always return empty array
          try {
            const contentType = response.headers.get("content-type") || "";
            let bodyAny: any = null;
            if (contentType.includes("application/json")) {
              bodyAny = await response.json().catch(() => null);
            } else {
              bodyAny = await response.text().catch(() => "");
            }
            const errorType = typeof bodyAny === "object" && bodyAny?.error ? bodyAny.error : "unknown";
            console.warn(`[Payment Methods] Server returned 502 (${errorType}). Stripe temporarily unavailable. Returning empty list.`);
          } catch (e) {
            console.warn("[Payment Methods] Server returned 502. Stripe temporarily unavailable. Returning empty list.");
          }
          return []; // Always return empty for 502 - don't crash the app
        }
        
        // For non-502 errors, parse and throw
        const contentType = response.headers.get("content-type") || "";
        let bodyAny: any = null;
        if (contentType.includes("application/json")) {
          bodyAny = await response.json().catch(() => null);
        } else {
          bodyAny = await response.text().catch(() => "");
        }
        console.error(`❌ [Payment Methods] Server error ${response.status}:`, bodyAny);
        throw new Error(`Failed to fetch payment methods: ${response.status}`);
      }
    } else {
      // Success - parse and return data
      const data = await response.json();
      if (__DEV__) {
        console.log(`✅ [Payment Methods] Response version: ${data.version || 'not provided'}`);
      }
      const methods: PaymentMethod[] = data.payment_methods || [];

      // Update local cache for offline access
      const storageKey = await getUserStorageKey(PAYMENT_METHODS_KEY);
      await AsyncStorage.setItem(storageKey, JSON.stringify(methods));
      setCachedPaymentMethods(methods);

      return methods;
    }
  } catch (error) {
    console.error('Error getting payment methods:', error);
  }

  // Fallback to cached data on any error or 404
  try {
    const storageKey = await getUserStorageKey(PAYMENT_METHODS_KEY);
    const stored = await AsyncStorage.getItem(storageKey);
    const methods = stored ? JSON.parse(stored) : [];
    return methods;
  } catch (cacheError) {
    return [];
  }
}

/**
 * Save payment methods for the current user
 */
async function savePaymentMethods(methods: PaymentMethod[]): Promise<void> {
  try {
    const storageKey = await getUserStorageKey(PAYMENT_METHODS_KEY);
    await AsyncStorage.setItem(storageKey, JSON.stringify(methods));
    // Update cache
    setCachedPaymentMethods(methods);
  } catch (error) {
    console.error('Error saving payment methods:', error);
  }
}

/**
 * Detect card brand from card number
 */
export function detectCardBrand(cardNumber: string): string {
  const cleaned = cardNumber.replace(/\s/g, '');
  
  if (/^4/.test(cleaned)) {
    return 'visa';
  } else if (/^5[1-5]/.test(cleaned)) {
    return 'mastercard';
  } else if (/^3[47]/.test(cleaned)) {
    return 'amex';
  } else if (/^6/.test(cleaned)) {
    return 'discover';
  }
  return ''; // return empty string if not detected yet
}

/**
 * Validate card number using Luhn algorithm
 */
function validateLuhn(cardNumber: string): boolean {
  const cleaned = cardNumber.replace(/\s/g, '');
  if (cleaned.length < 13 || cleaned.length > 19) {
    return false;
  }

  let sum = 0;
  let isEven = false;

  // Start from the rightmost digit
  for (let i = cleaned.length - 1; i >= 0; i--) {
    let digit = parseInt(cleaned[i], 10);

    if (isEven) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }

    sum += digit;
    isEven = !isEven;
  }

  return sum % 10 === 0;
}

/**
 * Add a payment method from card details
 */
export async function addPaymentMethodFromDetails(
  cardNumber: string,
  expMonth: number,
  expYear: number,
  cardholderName?: string
): Promise<PaymentMethod> {
  try {
    const cleanedNumber = cardNumber.replace(/\s/g, '');
    
    // Validate card number length
    if (cleanedNumber.length < 13 || cleanedNumber.length > 19) {
      throw new Error('Invalid card number');
    }
    
    // Validate using Luhn algorithm
    if (!validateLuhn(cleanedNumber)) {
      throw new Error('Invalid card number');
    }
    
    // Validate expiry
    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().getMonth() + 1;
    
    if (expYear < currentYear || (expYear === currentYear && expMonth < currentMonth)) {
      throw new Error('Card has expired');
    }
    
    if (expMonth < 1 || expMonth > 12) {
      throw new Error('Invalid expiry month');
    }
    
    const last4 = cleanedNumber.slice(-4);
    const brand = detectCardBrand(cleanedNumber);
    
    const paymentMethod: PaymentMethod = {
      id: `pm_${Date.now()}`,
      type: 'card',
      card: {
        brand,
        last4,
        expMonth,
        expYear,
      },
      created: new Date().toISOString(),
      isDefault: false,
    };

    // Only allow one payment method at a time - replace existing if any
    await savePaymentMethods([paymentMethod]);
    
    return paymentMethod;
  } catch (error: any) {
    console.error('Error adding payment method:', error);
    throw error;
  }
}

/**
 * Add a new payment method using Stripe Payment Sheet
 * This requires a backend endpoint to create a SetupIntent and return a client secret
 * For now, this uses a mock implementation for development/testing
 * @deprecated Use addPaymentMethodFromDetails instead
 */
export async function addPaymentMethod(
  publishableKey: string,
  setupIntentClientSecret?: string
): Promise<PaymentMethod | null> {
  // Legacy function - kept for backward compatibility
  throw new Error('Use addPaymentMethodFromDetails instead');
}

/**
 * Remove a payment method from Stripe
 */
export async function removePaymentMethod(paymentMethodId: string): Promise<void> {
  try {
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || !user.email) {
      throw new Error('User not authenticated');
    }

    // If API URL is not configured, fall back to local storage only
    if (!isApiConfigured()) {
      console.warn('[Payment Methods] API URL not configured, removing from local storage only');
      const methods = await getPaymentMethods();
      const filtered = methods.filter((m) => m.id !== paymentMethodId);
      await savePaymentMethods(filtered);
      return;
    }

    // Delete payment method from Stripe via backend (absolute URL only)
    const deleteUrl = buildApiUrl(`/api/stripe/payment-methods/${paymentMethodId}?userId=${user.id}&email=${encodeURIComponent(user.email)}`);
    if (!deleteUrl) {
      throw new Error('API URL not configured. Set EXPO_PUBLIC_API_URL to your backend URL.');
    }
    const response = await fetch(deleteUrl, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to remove payment method' }));
      throw new Error(errorData.error || `Failed to remove payment method: ${response.status}`);
    }

    // Remove from local cache
    const storageKey = await getUserStorageKey(PAYMENT_METHODS_KEY);
    const stored = await AsyncStorage.getItem(storageKey);
    const methods: PaymentMethod[] = stored ? JSON.parse(stored) : [];
    const filtered = methods.filter((m) => m.id !== paymentMethodId);
    await AsyncStorage.setItem(storageKey, JSON.stringify(filtered));
    setCachedPaymentMethods(filtered);
  } catch (error) {
    console.error('Error removing payment method:', error);
    throw error;
  }
}

/**
 * Set a payment method as default
 */
export async function setDefaultPaymentMethod(paymentMethodId: string): Promise<void> {
  try {
    const methods = await getPaymentMethods();
    const updated = methods.map((m) => ({
      ...m,
      isDefault: m.id === paymentMethodId,
    }));
    await savePaymentMethods(updated);
  } catch (error) {
    console.error('Error setting default payment method:', error);
    throw error;
  }
}

/**
 * Get the default payment method
 */
export async function getDefaultPaymentMethod(): Promise<PaymentMethod | null> {
  try {
    const methods = await getPaymentMethods();
    return methods.find((m) => m.isDefault) || methods[0] || null;
  } catch (error) {
    console.error('Error getting default payment method:', error);
    return null;
  }
}

