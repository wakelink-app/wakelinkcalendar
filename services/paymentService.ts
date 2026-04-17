/**
 * Payment Service - Escrow/Hold Payment System
 * 
 * This service handles the payment flow:
 * 1. When booking is confirmed (RENTER_ACCEPTED): Create Payment Intent and hold funds
 * 2. When booking is completed (COMPLETED): Transfer held funds to owner (minus platform fee)
 * 3. When booking is cancelled: Refund held funds to renter
 * 
 * All operations require a backend API that handles Stripe operations securely.
 */

import { supabase } from '../utils/supabase';

// Type declaration for React Native/Expo global
declare const __DEV__: boolean;

// TODO: Replace with your backend API URL
const API_BASE_URL = process.env.EXPO_PUBLIC_API_URL || 'https://your-api.com';

/** Sent as `x-api-key` when your payments-api sets `PAYMENTS_API_KEY` (optional). */
const PAYMENTS_API_CLIENT_KEY = (process.env.EXPO_PUBLIC_PAYMENTS_API_KEY || '').trim();

/** 25% platform fee on ride payouts (75% net to owner). */
export const DEFAULT_PLATFORM_FEE_PERCENTAGE = 25.0; // 25% platform fee (75% to owner)

export type PaymentStatus = 'pending' | 'held' | 'pending_payout' | 'paid_out' | 'refunded' | 'failed' | 'cancelled';

export interface PaymentIntentResult {
  success: boolean;
  payment_intent_id?: string;
  client_secret?: string;
  error?: string;
}

export interface TransferResult {
  success: boolean;
  transfer_id?: string;
  error?: string;
}

export interface RefundResult {
  success: boolean;
  refund_id?: string;
  error?: string;
}

/**
 * Check if the payment API is configured and available
 */
const isApiAvailable = (): boolean => {
  return API_BASE_URL !== 'https://your-api.com' && API_BASE_URL.length > 0;
};

/**
 * Create a fetch with timeout
 */
const fetchWithTimeout = async (url: string, options: RequestInit, timeoutMs: number = 15000): Promise<Response> => {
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

/**
 * Create a Payment Intent and hold funds when booking is confirmed
 * This should be called when booking status changes to RENTER_ACCEPTED
 * 
 * Returns payment intent with status. If requires_action, client must handle 3DS.
 * Only proceed to confirm booking when status is requires_capture or succeeded.
 */
export async function holdPaymentForBooking(
  requestId: string,
  amount: number, // Amount in dollars (will be converted to cents)
  renterId: string,
  paymentMethodId?: string // Optional: if renter already has a saved payment method
): Promise<PaymentIntentResult & { requires_action?: boolean; next_action?: any }> {
  if (!renterId || renterId.trim() === '') {
    if (__DEV__) console.log('[Payment] holdPaymentForBooking: renterId required');
    return { success: false, error: 'Please sign in to complete this booking.' };
  }
  if (!isApiAvailable()) {
    return {
      success: false,
      error: 'Payment API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.',
    };
  }

  try {
    // Get booking details from bookings table (holds are stored here)
    // First try bookings table (for instant book holds)
    let { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('owner_id, total_price, listing_id')
      .eq('id', requestId)
      .single();

    // If not found in bookings, try booking_requests (for legacy flow)
    if (bookingError || !booking) {
      const { data: bookingRequest, error: bookingRequestError } = await supabase
        .from('booking_requests')
        .select('claimed_by_owner_id, total_price, stripe_connect_account_id')
        .eq('id', requestId)
        .single();

      if (bookingRequestError || !bookingRequest) {
        return {
          success: false,
          error: 'Booking not found',
        };
      }

      // Convert booking_requests format to match expected structure
      booking = {
        owner_id: bookingRequest.claimed_by_owner_id,
        total_price: bookingRequest.total_price,
        stripe_connect_account_id: bookingRequest.stripe_connect_account_id,
      };
    }

    // For bookings table, we need to get owner_id from listing and stripe_connect_account_id from user_profiles
    if (booking && booking.listing_id) {
      // Get owner_id from listing if not already set
      if (!booking.owner_id) {
        const { data: listing, error: listingError } = await supabase
          .from('owner_listings')
          .select('owner_id')
          .eq('id', booking.listing_id)
          .single();

        if (!listingError && listing) {
          booking.owner_id = listing.owner_id;
        }
      }

      // Get stripe_connect_account_id from user_profiles
      if (booking.owner_id && !booking.stripe_connect_account_id) {
        const { data: ownerProfile, error: profileError } = await supabase
          .from('user_profiles')
          .select('stripe_connect_account_id')
          .eq('id', booking.owner_id)
          .single();

        if (!profileError && ownerProfile) {
          booking.stripe_connect_account_id = ownerProfile.stripe_connect_account_id;
        }
      }
    }

    if (!booking || !booking.owner_id) {
      return {
        success: false,
        error: 'Booking has no owner assigned',
      };
    }

    // Use total_price from booking if provided, otherwise use amount parameter
    const bookingAmount = booking.total_price || amount;
    const amountInCents = Math.round(bookingAmount * 100);

    // Validate amount is in cents (should be >= 50 cents minimum)
    if (amountInCents < 50) {
      console.error('[PaymentService] Invalid amount - too small:', amountInCents);
      return {
        success: false,
        error: 'Amount must be at least $0.50',
      };
    }

    // Get Stripe customer ID (required)
    let stripeCustomerId: string | undefined;
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const { data: profile, error: profileError } = await supabase
          .from('user_profiles')
          .select('stripe_customer_id')
          .eq('id', user.id)
          .single();
        
        if (profileError) {
          console.error('[PaymentService] Error fetching user profile:', profileError);
          return {
            success: false,
            error: 'Failed to fetch user profile',
          };
        }

        if (!profile?.stripe_customer_id) {
          console.error('[PaymentService] Stripe customer ID not found for user');
          return {
            success: false,
            error: 'Stripe customer ID not found. Please add a payment method first.',
          };
        }

        stripeCustomerId = profile.stripe_customer_id;
      } else {
        return {
          success: false,
          error: 'User not authenticated',
        };
      }
    } catch (customerError) {
      console.error('[PaymentService] Error getting Stripe customer ID:', customerError);
      return {
        success: false,
        error: 'Failed to get Stripe customer ID',
      };
    }

    // Generate idempotency key to prevent double-charging
    const idempotencyKey = `pi_${requestId}_${Date.now()}`;

    // Log all parameters for debugging
    console.log('[PaymentService] Creating PaymentIntent with:', {
      amountInCents,
      paymentMethodId,
      stripeCustomerId,
      requestId,
      renterId,
      bookingAmount,
    });

    // Validate payment method is provided
    if (!paymentMethodId) {
      console.error('[PaymentService] payment_method_id is required but not provided');
      return {
        success: false,
        error: 'Payment method is required',
      };
    }

    // Call backend API to create Payment Intent
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/api/payments/create-payment-intent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          request_id: requestId,
          amount: amountInCents, // Amount in cents
          renter_id: renterId,
          owner_id: booking.owner_id,
          owner_stripe_account_id: booking.stripe_connect_account_id,
          currency: 'usd',
          payment_method_id: paymentMethodId,
          stripe_customer_id: stripeCustomerId, // Include customer ID if available
          idempotency_key: idempotencyKey,
          // Metadata for tracking
          metadata: {
            booking_request_id: requestId,
            booking_id: requestId, // For webhook matching
            renter_id: renterId,
            owner_id: booking.owner_id,
          },
        }),
      },
      15000
    );

    if (!response.ok) {
      let errorData;
      try {
        errorData = await response.json();
      } catch (parseError) {
        const text = await response.text().catch(() => 'Unknown error');
        console.error('[PaymentService] Failed to parse error response:', text);
        errorData = { message: `HTTP ${response.status}: ${text}` };
      }
      
      console.error('[PaymentService] PaymentIntent creation failed:', {
        status: response.status,
        statusText: response.statusText,
        error: errorData,
        amountInCents,
        paymentMethodId,
        stripeCustomerId,
      });
      
      return {
        success: false,
        error: errorData.error || errorData.message || 'Failed to create payment intent',
        type: errorData.type,
        code: errorData.code,
      };
    }

    const data = await response.json();

    // Handle different response formats
    if (data.success && data.paymentIntentId) {
      // Payment succeeded immediately
      const paymentIntentId = data.paymentIntentId;

      // Always store PaymentIntent on booking_requests (legacy/standard flow)
      await supabase
        .from('booking_requests')
        .update({
          payment_intent_id: paymentIntentId,
          payment_status: 'held',
        })
        .eq('id', requestId);

      // Also try to store on bookings (instant-book flow); ignore "no rows" cases
      await supabase
        .from('bookings')
        .update({
          stripe_payment_intent_id: paymentIntentId,
          payment_status: 'held',
        })
        .eq('id', requestId);

      return {
        success: true,
        payment_intent_id: paymentIntentId,
        requires_action: false,
      };
    }

    if (data.requiresAction && data.clientSecret && data.paymentIntentId) {
      // Payment requires 3DS authentication
      const paymentIntentId = data.paymentIntentId;

      // Always store PaymentIntent on booking_requests with pending status
      await supabase
        .from('booking_requests')
        .update({
          payment_intent_id: paymentIntentId,
          payment_status: 'pending',
        })
        .eq('id', requestId);

      // Also try to store on bookings (instant-book flow); ignore "no rows" cases
      await supabase
        .from('bookings')
        .update({
          stripe_payment_intent_id: paymentIntentId,
          payment_status: 'pending',
        })
        .eq('id', requestId);

      return {
        success: true,
        payment_intent_id: paymentIntentId,
        client_secret: data.clientSecret,
        requires_action: true,
      };
    }

    // Error response
    return {
      success: false,
      error: data.error || 'Payment failed',
      type: data.type,
      code: data.code,
    };
  } catch (error: any) {
    console.error('Error holding payment:', error);
    return {
      success: false,
      error: error.message || 'Failed to hold payment',
    };
  }
}

/**
 * Confirm Payment Intent after 3DS authentication
 * Call this after handling 3DS authentication on the client.
 */
export async function confirmPaymentIntent(
  paymentIntentId: string
): Promise<PaymentIntentResult & { requires_action?: boolean; next_action?: any }> {
  if (!isApiAvailable()) {
    return {
      success: false,
      error: 'Payment API not configured.',
    };
  }

  try {
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/api/payments/confirm-payment-intent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          payment_intent_id: paymentIntentId,
        }),
      },
      15000
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({ message: 'Failed to confirm payment intent' }));
      return {
        success: false,
        error: error.message || 'Failed to confirm payment intent',
      };
    }

    const data = await response.json();

    return {
      success: true,
      payment_intent_id: data.payment_intent_id,
      requires_action: data.requires_action || false,
      next_action: data.next_action || null,
    };
  } catch (error: any) {
    console.error('Error confirming payment intent:', error);
    return {
      success: false,
      error: error.message || 'Failed to confirm payment intent',
    };
  }
}

/**
 * Transfer held funds to owner when booking is completed
 * This should be called when booking status changes to COMPLETED
 * Calculates platform fee and transfers net amount to owner
 */
export async function transferPaymentToOwner(
  requestId: string,
  platformFeePercentage: number = DEFAULT_PLATFORM_FEE_PERCENTAGE
): Promise<TransferResult> {
  const apiAvailable = isApiAvailable();
  if (!apiAvailable && __DEV__) {
    console.warn('[PaymentService.transferPaymentToOwner] API not configured (EXPO_PUBLIC_API_URL). Will still update DB for display.');
  }

  try {
    // Get booking details
    const { data: booking, error: bookingError } = await supabase
      .from('booking_requests')
      .select('payment_intent_id, total_price, claimed_by_owner_id, stripe_connect_account_id, payment_status, platform_fee_percentage')
      .eq('id', requestId)
      .single();

    if (bookingError || !booking) {
      if (__DEV__) console.error('[PaymentService.transferPaymentToOwner] Booking not found:', requestId, bookingError);
      return {
        success: false,
        error: 'Booking not found',
      };
    }

    // Includes overtime when booking_requests.total_price was updated at COMPLETED (base + overtime).
    const totalAmount = booking.total_price || 0;
    const feePercentage = booking.platform_fee_percentage || platformFeePercentage;
    const platformFee = (totalAmount * feePercentage) / 100;
    const ownerPayout = totalAmount - platformFee;

    // When API is unavailable or no payment_intent: still update DB so Held Balance shows
    if (!booking.payment_intent_id || !apiAvailable) {
      if (__DEV__) {
        console.warn('[PaymentService.transferPaymentToOwner] No payment_intent_id or API unavailable. Updating DB for display only.', {
          requestId,
          payment_status: booking.payment_status,
          total_price: totalAmount,
        });
      }
      const { error: updateErr } = await supabase
        .from('booking_requests')
        .update({
          payment_status: 'pending_payout',
          payment_transferred_at: new Date().toISOString(),
          platform_fee_amount: platformFee,
          owner_payout_amount: ownerPayout,
        })
        .eq('id', requestId);
      if (updateErr && __DEV__) console.error('[PaymentService.transferPaymentToOwner] DB update failed:', updateErr);
      return {
        success: updateErr ? false : true,
        error: updateErr?.message,
      };
    }

    // Allow a bit of flexibility here:
    // - 'held'  → ideal, normal path
    // - 'pending' or null → likely held but status not updated correctly; still attempt capture
    // - 'pending_payout' → already captured and in held balance; treat as success
    // - 'paid_out', 'refunded', 'failed', 'cancelled' → do NOT attempt to capture again
    if (booking.payment_status === 'paid_out' || booking.payment_status === 'refunded' || booking.payment_status === 'failed' || booking.payment_status === 'cancelled') {
      console.warn('[PaymentService.transferPaymentToOwner] Not capturing payment due to final status', {
        requestId,
        payment_status: booking.payment_status,
      });
      return {
        success: false,
        error: `Payment is already finalized with status: ${booking.payment_status}`,
      };
    }

    if (booking.payment_status === 'pending_payout') {
      if (__DEV__) console.log('[PaymentService.transferPaymentToOwner] Already pending_payout:', requestId);
      return { success: true };
    }

    // Capture the payment from the renter (charge them)
    // Call backend API to capture payment intent
    const captureResponse = await fetchWithTimeout(
      `${API_BASE_URL}/api/payments/capture-payment`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          request_id: requestId,
          payment_intent_id: booking.payment_intent_id,
          total_amount: Math.round(totalAmount * 100), // Convert to cents
          currency: 'usd',
        }),
      },
      20000
    );

    if (!captureResponse.ok) {
      const error = await captureResponse.json().catch(() => ({ message: 'Failed to capture payment' }));
      return {
        success: false,
        error: error.message || 'Failed to capture payment',
      };
    }

    // Payment captured successfully - now mark as pending_payout (held in owner's balance)
    // Don't transfer to Stripe Connect yet - owner will cash out manually
    await supabase
      .from('booking_requests')
      .update({
        payment_status: 'pending_payout',
        payment_transferred_at: new Date().toISOString(), // When payment was captured/held
        platform_fee_amount: platformFee,
        owner_payout_amount: ownerPayout,
      })
      .eq('id', requestId);

    return {
      success: true,
      // No transfer_id yet - funds held in balance, will be transferred on cashout
    };
  } catch (error: any) {
    console.error('Error transferring payment:', error);
    return {
      success: false,
      error: error.message || 'Failed to transfer payment',
    };
  }
}

/**
 * Complete instant booking payment (capture + transfer to owner)
 * For bookings in the bookings table (instant bookings)
 * Captures the PaymentIntent and transfers funds to owner
 */
export async function completeInstantBookingPayment(
  bookingId: string,
  totalAmount: number
): Promise<{ success: boolean; error?: string; transfer_id?: string }> {
  console.log('[Payment] completeInstantBookingPayment called', { bookingId, totalAmount, apiUrl: API_BASE_URL });
  if (!isApiAvailable()) {
    console.log('[Payment] BLOCKED: API not configured');
    return {
      success: false,
      error: 'Payment API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.',
    };
  }

  try {
    const url = `${API_BASE_URL}/api/payments/complete-instant-booking`;
    console.log('[Payment] Fetching', url);
    const response = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(PAYMENTS_API_CLIENT_KEY ? { 'x-api-key': PAYMENTS_API_CLIENT_KEY } : {}),
        },
        body: JSON.stringify({
          booking_id: bookingId,
          total_amount: totalAmount,
        }),
      },
      30000 // 30 second timeout for payment operations
    );

    if (!response.ok) {
      const errorBody = await response.json().catch(() => ({ message: 'Failed to complete booking payment' }));
      console.log('[Payment] API error response', { status: response.status, body: errorBody });
      return {
        success: false,
        error: errorBody.message || errorBody.error || 'Failed to complete booking payment',
      };
    }

    const data = await response.json().catch(() => ({}));
    if (data.success === false) {
      return {
        success: false,
        error: data.message || data.error || 'Payment failed',
      };
    }
    if (data.error && !data.transfer_id) {
      return {
        success: false,
        error: typeof data.error === 'string' ? data.error : data.message || 'Payment failed',
      };
    }

    const apiTransferId = [data.transfer_id, data.stripe_connect_transfer_id].find(
      (x) => typeof x === 'string' && x.startsWith('tr_')
    ) as string | undefined;

    if (apiTransferId) {
      await supabase.from('bookings').update({ stripe_connect_transfer_id: apiTransferId }).eq('id', bookingId);
      return {
        success: true,
        transfer_id: apiTransferId,
      };
    }

    // Many backends return 200 + { success: true, message: "already completed" } without transfer_id.
    // Only treat as paid if Supabase shows funds were finalized (transfer or held payout state).
    const { data: bookingRow, error: bookingReadErr } = await supabase
      .from('bookings')
      .select('stripe_connect_transfer_id, payment_status')
      .eq('id', bookingId)
      .maybeSingle();

    if (bookingReadErr) {
      console.warn('[Payment] Could not verify booking payment row:', bookingReadErr.message);
    }

    const dbTransferId =
      typeof bookingRow?.stripe_connect_transfer_id === 'string' &&
      bookingRow.stripe_connect_transfer_id.startsWith('tr_')
        ? bookingRow.stripe_connect_transfer_id
        : undefined;
    const ps = bookingRow?.payment_status;
    const hasPayoutState = ps === 'paid_out' || ps === 'pending_payout';

    if (dbTransferId || hasPayoutState) {
      return {
        success: true,
        transfer_id: dbTransferId,
      };
    }

    console.warn('[Payment] complete-instant-booking returned OK but no transfer or payout state', {
      bookingId,
      bodyKeys: data && typeof data === 'object' ? Object.keys(data) : [],
      message: data?.message,
    });
    return {
      success: false,
      error:
        (typeof data?.message === 'string' && data.message) ||
        'Payment was not confirmed (no Connect transfer and no payout status on the booking). Update your server’s /api/payments/complete-instant-booking to capture in Stripe and return transfer_id, or set payment_status after capture.',
    };
  } catch (error: any) {
    console.error('[Payment] completeInstantBookingPayment exception:', error?.message || error);
    return {
      success: false,
      error: error.message || 'Failed to complete booking payment',
    };
  }
}

/**
 * After instant-booking capture, align Supabase `bookings` money columns with the final total
 * (base + overtime). Platform fee and owner payout are derived from the same percentage on the
 * full amount so overtime is split 25% / 75% like the base fare.
 */
export async function persistInstantBookingFinancialsAfterCapture(
  bookingId: string,
  finalTotalPriceDollars: number,
  /** When set, stored on `bookings.overtime_charges` (contract total stays in row semantics: total = base + OT). */
  overtimeDollars?: number
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data: row, error: selErr } = await supabase
      .from('bookings')
      .select('platform_fee_percentage')
      .eq('id', bookingId)
      .maybeSingle();

    if (selErr) {
      return { success: false, error: selErr.message };
    }

    const pct = Number(row?.platform_fee_percentage) || DEFAULT_PLATFORM_FEE_PERCENTAGE;
    const total = Number(finalTotalPriceDollars);
    if (!Number.isFinite(total) || total < 0) {
      return { success: false, error: 'Invalid total amount' };
    }

    const platformFee = Math.round(((total * pct) / 100) * 100) / 100;
    const ownerPayout = Math.round((total - platformFee) * 100) / 100;

    const ot = overtimeDollars !== undefined ? Number(overtimeDollars) : NaN;
    const otRounded = Number.isFinite(ot) && ot >= 0 ? Math.round(ot * 100) / 100 : NaN;
    /** Keep `total_price` as contract base; overtime lives in `overtime_charges` (matches capture + Stripe). */
    const baseOnly =
      Number.isFinite(otRounded) && otRounded >= 0
        ? Math.max(0, Math.round((total - otRounded) * 100) / 100)
        : total;
    const patch: Record<string, unknown> = {
      total_price: baseOnly,
      platform_fee_amount: platformFee,
      owner_payout_amount: ownerPayout,
      updated_at: new Date().toISOString(),
    };
    if (Number.isFinite(otRounded) && otRounded >= 0) {
      patch.overtime_charges = otRounded;
    }

    let { error: upErr } = await supabase.from('bookings').update(patch).eq('id', bookingId);

    if (upErr && patch.overtime_charges !== undefined) {
      const low = (upErr.message || '').toLowerCase();
      if (low.includes('overtime') || low.includes('column') || low.includes('schema')) {
        const { overtime_charges: _drop, ...patchNoOt } = patch;
        const retry = await supabase.from('bookings').update(patchNoOt).eq('id', bookingId);
        upErr = retry.error;
      }
    }

    if (upErr) {
      return { success: false, error: upErr.message };
    }
    return { success: true };
  } catch (e: any) {
    return { success: false, error: e?.message ?? 'Unknown error' };
  }
}

/**
 * Refund held funds to renter when booking is cancelled
 * Handles all payment states: held, pending_payout, and paid_out
 * For paid_out status, attempts to reverse the transfer and refund
 */
export async function refundPaymentToRenter(requestId: string): Promise<RefundResult> {
  if (!isApiAvailable()) {
    return {
      success: false,
      error: 'Payment API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.',
    };
  }

  try {
    // Get booking details
    const { data: booking, error: bookingError } = await supabase
      .from('booking_requests')
      .select('payment_intent_id, payment_status, total_price, stripe_connect_transfer_id')
      .eq('id', requestId)
      .single();

    if (bookingError || !booking) {
      console.error(`[Refund] Booking not found: ${requestId}`, bookingError);
      return {
        success: false,
        error: 'Booking not found',
      };
    }

    if (!booking.payment_intent_id) {
      // No payment intent means no payment was held, so nothing to refund
      // Still mark as refunded since there's nothing to refund
      console.log(`[Refund] No payment intent for booking ${requestId}, marking as refunded`);
      await supabase
        .from('booking_requests')
        .update({
          payment_status: 'refunded',
          platform_fee_amount: 0,
          owner_payout_amount: 0,
          payment_transferred_at: null,
          stripe_connect_transfer_id: null,
        })
        .eq('id', requestId);
      return {
        success: true,
        refund_id: undefined,
      };
    }

    if (booking.payment_status === 'refunded') {
      console.log(`[Refund] Payment already refunded for booking ${requestId}`);
      return {
        success: true,
        refund_id: undefined,
        error: 'Payment has already been refunded',
      };
    }

    console.log(`[Refund] Attempting to refund booking ${requestId}`, {
      payment_intent_id: booking.payment_intent_id,
      payment_status: booking.payment_status,
      total_price: booking.total_price,
    });

    // Call backend API to refund payment
    // Backend omits amount so Stripe refunds FULL charge - renter gets exact amount they paid
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/api/payments/refund`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          request_id: requestId,
          payment_intent_id: booking.payment_intent_id,
          payment_status: booking.payment_status,
          force_refund: true, // Force refund even if payment was transferred
          ...(booking.stripe_connect_transfer_id
            ? { stripe_connect_transfer_id: booking.stripe_connect_transfer_id }
            : {}),
        }),
      },
      20000 // Longer timeout for transfer reversals
    );

    if (!response.ok) {
      let errorMessage = 'Failed to refund payment';
      try {
        const errorData = await response.json();
        errorMessage = errorData.error || errorData.message || errorMessage;
        console.error(`[Refund] Backend error for booking ${requestId}:`, errorData);
      } catch (parseError) {
        const responseText = await response.text().catch(() => 'Unknown error');
        errorMessage = `Failed to refund payment: ${response.status} ${response.statusText} - ${responseText}`;
        console.error(`[Refund] Failed to parse error response for booking ${requestId}:`, responseText);
      }
      
      return {
        success: false,
        error: errorMessage,
      };
    }

    const data = await response.json();
    console.log(`[Refund] Successfully refunded booking ${requestId}:`, data);

    // Update booking with refund status
    await supabase
      .from('booking_requests')
      .update({
        payment_status: 'refunded',
        stripe_connect_transfer_id: null,
      })
      .eq('id', requestId);

    return {
      success: true,
      refund_id: data.refund_id,
    };
  } catch (error: any) {
    console.error(`[Refund] Error refunding payment for booking ${requestId}:`, error);
    return {
      success: false,
      error: error.message || 'Failed to refund payment',
    };
  }
}

/**
 * Refund instant booking (bookings table) — ride charge + security deposit PI (hold or captured).
 * Deposit: uncaptured → cancel via API; succeeded (incl. damage capture) → full refund via API when Stripe allows.
 * Ride: uses stripe_connect_transfer_id for Connect reversal when present (Stripe routes are not in minimal `payments-api/`).
 */

export async function refundInstantBookingPayment(bookingId: string): Promise<RefundResult> {
  if (!isApiAvailable()) {
    return {
      success: false,
      error: 'Payment API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.',
    };
  }

  try {
    const { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select(
        'id, stripe_payment_intent_id, total_price, payment_status, stripe_connect_transfer_id, deposit_payment_intent_id, deposit_status'
      )
      .eq('id', bookingId)
      .single();

    if (bookingError || !booking) {
      console.error(`[Refund] Instant booking not found: ${bookingId}`, bookingError);
      return { success: false, error: 'Booking not found' };
    }

    const rideAlreadyRefunded = booking.payment_status === 'refunded';
    const hadDepositPi = !!booking.deposit_payment_intent_id;
    const noDepositRefundWork =
      !hadDepositPi || booking.deposit_status === 'released' || booking.deposit_status === 'expired';

    if (rideAlreadyRefunded && noDepositRefundWork) {
      return { success: true, refund_id: undefined, error: 'Payment has already been refunded' };
    }

    const paymentStatus = booking.payment_status || 'pending_payout';

    let refundId: string | undefined;
    const hadRidePi = !!booking.stripe_payment_intent_id;

    // 1) Security deposit first — if this fails we have not changed the ride row yet.
    const depositStillHasPi =
      hadDepositPi && booking.deposit_status !== 'released' && booking.deposit_status !== 'expired';
    let attemptedDepositRefund = false;
    if (depositStillHasPi) {
      attemptedDepositRefund = true;
      const depResponse = await fetchWithTimeout(
        `${API_BASE_URL}/api/payments/refund`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            request_id: `${bookingId}:deposit`,
            payment_intent_id: booking.deposit_payment_intent_id,
            payment_status: booking.deposit_status || 'held',
            force_refund: true,
          }),
        },
        20000
      );
      if (!depResponse.ok) {
        const errorData = await depResponse.json().catch(() => ({}));
        const errMsg = errorData.error || errorData.message || `Deposit refund failed (${depResponse.status})`;
        console.error(`[Refund] Deposit release failed for ${bookingId}:`, errMsg);
        const isCaptured =
          booking.deposit_status === 'fully_captured' || booking.deposit_status === 'partially_captured';
        return {
          success: false,
          error: isCaptured
            ? `This deposit was already charged (${booking.deposit_status}). Automatic refund is not available: ${errMsg} Contact support with your booking id.`
            : 'Security deposit could not be released back to your card. Nothing else was changed.',
          refund_id: refundId,
        };
      }
      const { error: depDbErr } = await supabase
        .from('bookings')
        .update({
          deposit_status: 'released',
          deposit_released_at: new Date().toISOString(),
          deposit_payment_intent_id: null,
        })
        .eq('id', bookingId);
      if (depDbErr) {
        return {
          success: false,
          error: `Deposit was returned in Stripe but we could not update the booking: ${depDbErr.message}`,
          refund_id: refundId,
        };
      }
    }

    // 2) Ride payment (held / pending_payout / paid_out — server reverses Connect transfer when needed)
    let rideOk = !hadRidePi || rideAlreadyRefunded;
    if (hadRidePi && !rideAlreadyRefunded) {
      const response = await fetchWithTimeout(
        `${API_BASE_URL}/api/payments/refund`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            request_id: bookingId,
            payment_intent_id: booking.stripe_payment_intent_id,
            payment_status: paymentStatus,
            force_refund: true,
            ...(booking.stripe_connect_transfer_id
              ? { stripe_connect_transfer_id: booking.stripe_connect_transfer_id }
              : {}),
          }),
        },
        20000
      );

      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        refundId = data.refund_id;
        rideOk = true;
        const { error: rideDbErr } = await supabase
          .from('bookings')
          .update({
            payment_status: 'refunded',
            platform_fee_amount: 0,
            owner_payout_amount: 0,
            payment_transferred_at: null,
            stripe_connect_transfer_id: null,
          })
          .eq('id', bookingId);
        if (rideDbErr) {
          return {
            success: false,
            error: `Refund succeeded in Stripe but we could not update the booking: ${rideDbErr.message}`,
            refund_id: refundId,
          };
        }
      } else {
        const errorData = await response.json().catch(() => ({}));
        const errMsg = errorData.error || errorData.message || `Refund failed (${response.status})`;
        console.error(`[Refund] Ride refund failed for ${bookingId}:`, errMsg);
        rideOk = false;
      }
    } else if (__DEV__ && !hadRidePi) {
      console.log(`[Refund] No ride PaymentIntent for booking ${bookingId}, skipping ride refund`);
    }

    if (!rideOk && hadRidePi && !rideAlreadyRefunded) {
      return {
        success: false,
        error: attemptedDepositRefund
          ? 'Ride payment could not be refunded. Your security deposit was released; support can help finish the ride refund.'
          : 'Ride payment could not be refunded.',
        refund_id: refundId,
      };
    }

    return { success: true, refund_id: refundId };
  } catch (error: any) {
    console.error(`[Refund] Error refunding instant booking ${bookingId}:`, error);
    return {
      success: false,
      error: error.message || 'Failed to refund payment',
    };
  }
}

/** Payout result with structured error codes */
export type CashOutResult = {
  success: boolean;
  code?: string;
  message?: string;
  transferred_count?: number;
  total_amount?: number;
  error?: string; // legacy, for backward compat
};

/**
 * Cash out pending payments to owner's Stripe Connect account
 * Transfers all pending_payout bookings from BOTH booking_requests (legacy) and bookings (instant)
 */
export async function cashOutPendingPayments(
  ownerId: string,
  stripeConnectAccountId: string
): Promise<CashOutResult> {
  if (!isApiAvailable()) {
    return {
      success: false,
      code: 'API_NOT_CONFIGURED',
      message: 'Payment API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.',
      error: 'Payment API not configured. Please set EXPO_PUBLIC_API_URL in your .env file.',
    };
  }

  try {
    // Get pending_payout from BOTH tables (legacy booking_requests + instant bookings)
    const [legacyResult, instantResult] = await Promise.all([
      supabase
        .from('booking_requests')
        .select('id, payment_intent_id, owner_payout_amount, total_price, platform_fee_amount')
        .eq('claimed_by_owner_id', ownerId)
        .eq('payment_status', 'pending_payout')
        .neq('status', 'CANCELLED'),
      supabase
        .from('bookings')
        .select('id, stripe_payment_intent_id, owner_payout_amount, total_price')
        .eq('owner_id', ownerId)
        .eq('payment_status', 'pending_payout')
        .neq('status', 'cancelled'),
    ]);

    const legacyBookings = legacyResult.data || [];
    const instantBookings = (instantResult.data || []).map((b: any) => ({
      ...b,
      payment_intent_id: b.stripe_payment_intent_id,
    }));
    const pendingBookings = [...legacyBookings, ...instantBookings];

    if (pendingBookings.length === 0) {
      if (__DEV__) {
        console.log('[Payout Debug] No pending_payout rows found. ownerId:', ownerId, 'legacyCount:', legacyBookings.length, 'instantCount:', instantBookings.length);
      }
      return {
        success: false,
        code: 'NO_AVAILABLE_BALANCE',
        message: 'Your balance is still processing and is not ready for payout yet.',
        error: 'No pending payouts found. Your balance may still be processing.',
      };
    }

    // Calculate total amount to transfer
    const totalAmount = pendingBookings.reduce((sum: number, booking: any) => {
      const payout = booking.owner_payout_amount || 0;
      return sum + payout;
    }, 0);

    if (totalAmount <= 0) {
      return {
        success: false,
        code: 'NO_AVAILABLE_BALANCE',
        message: 'Total amount is zero or negative.',
        error: 'Total amount is zero or negative',
      };
    }

    // Build transfer items: each needs payment_intent_id + amount_cents for source_transaction (avoids "insufficient funds")
    const PLATFORM_FEE = 0.25; // 25% platform, 75% owner
    const transferItems = pendingBookings
      .filter((b: any) => b.payment_intent_id)
      .map((b: any) => {
        const payoutDollars = b.owner_payout_amount ?? (b.total_price ? b.total_price * (1 - PLATFORM_FEE) : 0);
        return {
          payment_intent_id: b.payment_intent_id,
          amount_cents: Math.round(payoutDollars * 100),
        };
      })
      .filter((t: any) => t.amount_cents > 0);

    if (transferItems.length === 0) {
      return {
        success: false,
        code: 'NO_AVAILABLE_BALANCE',
        message: 'No valid transfer items found.',
        error: 'No valid transfer items found',
      };
    }

    // Call backend API - uses source_transaction per charge to avoid "insufficient funds"
    const response = await fetchWithTimeout(
      `${API_BASE_URL}/api/payments/cashout-pending`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          owner_id: ownerId,
          owner_stripe_account_id: stripeConnectAccountId,
          booking_ids: pendingBookings.map((b: any) => b.id),
          transfer_items: transferItems,
          total_amount: Math.round(totalAmount * 100),
          currency: 'usd',
        }),
      },
      30000
    );

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Failed to cash out payments' }));
      const errMsg = errorData.error || errorData.message || 'Failed to cash out payments';
      const code = errorData.code === 'STRIPE_NOT_CONFIGURED' ? 'PAYOUTS_NOT_ENABLED' : 'CASHOUT_FAILED';
      return {
        success: false,
        code,
        message: errMsg,
        error: errMsg,
      };
    }

    const data = await response.json();

    // Update both tables to paid_out status + payment_transferred_at (so payout appears in Recent Payouts)
    const legacyIds = legacyBookings.map((b: any) => b.id);
    const instantIds = instantBookings.map((b: any) => b.id);
    const transferredAt = new Date().toISOString();

    if (legacyIds.length > 0) {
      const { error: legacyErr } = await supabase
        .from('booking_requests')
        .update({ payment_status: 'paid_out', payment_transferred_at: transferredAt })
        .in('id', legacyIds);
      if (legacyErr) console.error('Error updating legacy booking status:', legacyErr);
    }
    if (instantIds.length > 0) {
      const { error: instantErr } = await supabase
        .from('bookings')
        .update({ payment_status: 'paid_out', payment_transferred_at: transferredAt })
        .in('id', instantIds);
      if (instantErr) console.error('Error updating instant booking status:', instantErr);
    }

    return {
      success: true,
      message: 'Payout initiated successfully.',
      transferred_count: pendingBookings.length,
      total_amount: totalAmount,
    };
  } catch (error: any) {
    console.error('Error cashing out payments:', error);
    return {
      success: false,
      code: 'CASHOUT_FAILED',
      message: error.message || 'Failed to cash out payments',
      error: error.message || 'Failed to cash out payments',
    };
  }
}

/**
 * Get payment status for a booking
 */
export async function getPaymentStatus(requestId: string): Promise<{
  payment_status: PaymentStatus | null;
  payment_intent_id: string | null;
  total_price: number | null;
  platform_fee_amount: number | null;
  owner_payout_amount: number | null;
}> {
  try {
    const { data, error } = await supabase
      .from('booking_requests')
      .select('payment_status, payment_intent_id, total_price, platform_fee_amount, owner_payout_amount')
      .eq('id', requestId)
      .single();

    if (error || !data) {
      return {
        payment_status: null,
        payment_intent_id: null,
        total_price: null,
        platform_fee_amount: null,
        owner_payout_amount: null,
      };
    }

    return {
      payment_status: data.payment_status as PaymentStatus | null,
      payment_intent_id: data.payment_intent_id || null,
      total_price: data.total_price || null,
      platform_fee_amount: data.platform_fee_amount || null,
      owner_payout_amount: data.owner_payout_amount || null,
    };
  } catch (error) {
    console.error('Error getting payment status:', error);
    return {
      payment_status: null,
      payment_intent_id: null,
      total_price: null,
      platform_fee_amount: null,
      owner_payout_amount: null,
    };
  }
}

