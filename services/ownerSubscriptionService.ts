/**
 * Owner subscription service — creates Stripe subscription via backend.
 * POST /api/stripe/create-owner-subscription
 */
declare const __DEV__: boolean;
import { supabase } from '../utils/supabase';
import { buildApiUrl, isApiConfigured } from '../constants/apiConfig';

const LOG = (tag: string, ...args: unknown[]) => {
  if (__DEV__) console.log(`[OwnerSubscription] ${tag}`, ...args);
};

export interface CreateOwnerSubscriptionResult {
  success: boolean;
  subscriptionId?: string;
  status?: string;
  error?: string;
  requiresCheckout?: boolean;
  checkoutUrl?: string;
}

const SUBSCRIPTION_TIMEOUT_MS = 12000;

const STRIPE_STATUS_MESSAGES: Record<string, string> = {
  requires_confirmation: 'Your payment needs one more confirmation step. Please try again.',
  requires_action: 'Authentication is required to complete this payment. Tap OK to verify.',
  requires_payment_method: 'Your card was declined. Please try a different card.',
  declined: 'Card declined. Try a different card.',
  card_declined: 'Card declined. Try a different card.',
  insufficient_funds: 'Insufficient funds. Try a different card.',
  expired_card: 'Card expired. Update your card.',
  incorrect_cvc: 'Invalid security code. Please check your card.',
  processing_error: 'Payment could not be processed. Please try again.',
  incomplete: 'Your subscription could not be completed. Please try again.',
  unpaid: 'Payment is unpaid. Please update your payment method.',
  past_due: 'Payment is past due. Please update your payment method.',
};

function formatError(raw: string | undefined): string {
  if (!raw?.trim()) return 'Your subscription could not be completed. Please try again.';
  const l = raw.toLowerCase().replace(/-/g, '_');
  const direct = STRIPE_STATUS_MESSAGES[l] || STRIPE_STATUS_MESSAGES[raw];
  if (direct) return direct;
  if (l.includes('declined')) return 'Card declined. Try a different card.';
  if (l.includes('insufficient') || l.includes('funds')) return 'Insufficient funds. Try a different card.';
  if (l.includes('expired')) return 'Card expired. Update your card.';
  if (l.includes('network') || l.includes('fetch')) return 'Network error. Check connection and try again.';
  if (l.includes('timeout') || l.includes('abort')) return 'Subscription timed out. Please try again.';
  if (l.includes('not configured') || l.includes('api')) return 'Payment service not configured.';
  if (l.includes('customer')) return 'Could not create payment profile. Please try again.';
  if (l.includes('requires_confirmation')) return 'Your payment needs one more confirmation step. Please try again.';
  if (l.includes('requires_action')) return 'Authentication is required. Tap OK to complete in browser.';
  if (l.includes('requires_payment_method')) return 'Your card was declined. Please try a different card.';
  return 'Your subscription could not be completed. Please try again.';
}

export async function createOwnerSubscription(
  paymentMethodId: string
): Promise<CreateOwnerSubscriptionResult> {
  LOG('creating subscription', { paymentMethodId: paymentMethodId?.slice(0, 15) + '...' });

  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      LOG('error', 'not authenticated');
      return { success: false, error: 'Not authenticated' };
    }

    if (!isApiConfigured()) {
      LOG('error', 'API not configured');
      return { success: false, error: 'API not configured' };
    }

    const url = buildApiUrl('/api/stripe/create-owner-subscription');
    if (!url) {
      LOG('error', 'Invalid API URL');
      return { success: false, error: 'Invalid API URL' };
    }

    LOG('backend request', { url: url.replace(/\/[^/]+$/, '/...'), userId: user.id?.slice(0, 8) });

    const controller = new AbortController();
    const timeoutId = setTimeout(() => {
      LOG('timeout', 'request aborted after', SUBSCRIPTION_TIMEOUT_MS, 'ms');
      controller.abort();
    }, SUBSCRIPTION_TIMEOUT_MS);

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: user.id, paymentMethodId }),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    LOG('backend response', { status: res.status, ok: res.ok });

    const rawText = await res.text();
    let data: Record<string, unknown> = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      LOG('error', 'invalid JSON response', rawText?.slice(0, 100));
      return { success: false, error: 'Invalid response from server. Please try again.' };
    }

    if (!res.ok) {
      const err = (data.error as string) || (data.message as string) || `Error ${res.status}`;
      LOG('backend error', { status: res.status, error: err });
      return { success: false, error: formatError(String(err)) };
    }

    if (data.requiresCheckout && data.checkoutUrl) {
      LOG('requires checkout', '3DS verification needed');
      return {
        success: false,
        requiresCheckout: true,
        checkoutUrl: String(data.checkoutUrl),
      };
    }

    const subId = (data.subscriptionId as string) || (data.subscription_id as string);
    const status = (data.status as string) || '';

    if (subId && (status === 'active' || status === 'trialing')) {
      LOG('success', { subscriptionId: subId, status });
      return { success: true, subscriptionId: subId, status };
    }

    if (subId && status) {
      LOG('non-active status', { subscriptionId: subId, status });
      const statusMsg: Record<string, string> = {
        incomplete: 'Payment could not be completed. Please try a different card.',
        requires_payment_method: 'Payment method failed. Please try a different card.',
        requires_action: 'Card verification required. Tap OK to complete in browser.',
        unpaid: 'Payment is unpaid. Please update your payment method.',
        past_due: 'Payment is past due. Please update your payment method.',
      };
      const msg = statusMsg[status] || `Subscription status: ${status}. Please try again.`;
      return { success: false, error: msg };
    }

    if (subId) {
      LOG('success', { subscriptionId: subId });
      return { success: true, subscriptionId: subId };
    }

    LOG('error', 'no subscription ID in response', data);
    return { success: false, error: formatError('No subscription ID in response') };
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Unknown error';
    const isAbort = msg.includes('abort') || msg.includes('AbortError');
    LOG('exception', isAbort ? 'timeout' : 'error', msg);
    return {
      success: false,
      error: isAbort ? 'Subscription timed out. Please try again.' : formatError(msg),
    };
  }
}
