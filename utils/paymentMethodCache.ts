import { getPaymentMethods, PaymentMethod } from '../services/paymentMethodService';

// Cache payment methods count for instant access
let cachedPaymentMethods: PaymentMethod[] = [];
let paymentMethodsCacheInitialized = false;

/**
 * Preload payment methods for instant checking
 */
export async function preloadPaymentMethods(): Promise<void> {
  try {
    const paymentMethods = await getPaymentMethods();
    cachedPaymentMethods = paymentMethods;
    paymentMethodsCacheInitialized = true;
  } catch (error) {
    console.error('Error preloading payment methods:', error);
    cachedPaymentMethods = [];
    paymentMethodsCacheInitialized = true;
  }
}

/**
 * Get cached payment methods (synchronous, instant)
 */
export function getCachedPaymentMethods(): PaymentMethod[] {
  return paymentMethodsCacheInitialized ? cachedPaymentMethods : [];
}

/**
 * Get cached payment methods count (synchronous, instant)
 */
export function getCachedPaymentMethodsCount(): number {
  return paymentMethodsCacheInitialized ? cachedPaymentMethods.length : 0;
}

/**
 * Check if cache is initialized
 */
export function isPaymentMethodsCacheInitialized(): boolean {
  return paymentMethodsCacheInitialized;
}

/**
 * Update cached payment methods
 */
export function setCachedPaymentMethods(methods: PaymentMethod[]): void {
  cachedPaymentMethods = methods;
  paymentMethodsCacheInitialized = true;
}

/**
 * Clear the payment methods cache (e.g., on logout)
 */
export function clearPaymentMethodsCache(): void {
  cachedPaymentMethods = [];
  paymentMethodsCacheInitialized = false;
}

