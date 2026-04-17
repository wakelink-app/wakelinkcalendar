/**
 * Shared owner "end booking" data layer: classify instant vs legacy, capture instant payments,
 * clear timer columns. UI (alerts, sheets, navigation) stays in screens.
 */

import { supabase } from '../utils/supabase';

declare const __DEV__: boolean;

/** Lazy imports avoid Metro circular-init issues so this module always exports its public API. */

export type OwnerEndBookingKind = 'instant' | 'legacy' | 'none';

/** Match owner-hub-upcoming-rides: booking_requests wins if present in both. */
export async function classifyOwnerEndBookingLegacyFirst(
  bookingId: string
): Promise<OwnerEndBookingKind> {
  const { data: br } = await supabase.from('booking_requests').select('id').eq('id', bookingId).maybeSingle();
  if (br) return 'legacy';
  const { data: b } = await supabase.from('bookings').select('id').eq('id', bookingId).maybeSingle();
  return b ? 'instant' : 'none';
}

/** Match owner-hub-booking-timer: bookings table wins if present in both. */
export async function classifyOwnerEndBookingInstantFirst(
  bookingId: string
): Promise<OwnerEndBookingKind> {
  const { data: b } = await supabase.from('bookings').select('id').eq('id', bookingId).maybeSingle();
  if (b) return 'instant';
  const { data: br } = await supabase.from('booking_requests').select('id').eq('id', bookingId).maybeSingle();
  return br ? 'legacy' : 'none';
}

export function ownerEndBookingFinalPriceDollars(input: {
  price?: number | null;
  hours?: number | null;
  overtimeDollars: number;
}): number {
  const base = Number(input.price) || (Number(input.hours) || 0) * 120;
  return base + Math.max(0, Number(input.overtimeDollars) || 0);
}

export async function clearBookingRequestTimerColumnsForEnd(bookingId: string): Promise<void> {
  try {
    await supabase
      .from('booking_requests')
      .update({
        booking_started_at: null,
        booking_timer_duration_ms: null,
        booking_timer_total_paused_ms: 0,
        booking_timer_paused_at: null,
      })
      .eq('id', bookingId);
  } catch (e) {
    if (__DEV__) console.warn('[endBookingCore] clearBookingRequestTimerColumns:', e);
  }
}

export async function clearBookingsTableTimerColumns(bookingId: string): Promise<void> {
  try {
    await supabase
      .from('bookings')
      .update({
        booking_started_at: null,
        booking_timer_duration_ms: null,
        booking_timer_total_paused_ms: 0,
        booking_timer_paused_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', bookingId);
  } catch (e) {
    if (__DEV__) console.warn('[endBookingCore] clearBookingsTableTimerColumns:', e);
  }
}

export type InstantEndPaymentOk = {
  ok: true;
  finalTotalDollars: number;
  overtimeDollars: number;
};

export type InstantEndPaymentFail = { ok: false; error: string };

export type InstantEndPaymentResult = InstantEndPaymentOk | InstantEndPaymentFail;

/**
 * Resolve totals, capture + persist instant booking payment, optionally clear timer fields on `bookings`.
 */
export async function runInstantBookingEndPayment(
  bookingId: string,
  localBaseDollars: number,
  localOvertimeDollars: number,
  options?: { clearBookingsTimerFields?: boolean; waiveOvertime?: boolean }
): Promise<InstantEndPaymentResult> {
  try {
    const [{ resolveInstantBookingCaptureTotal }, { completeInstantBookingPayment, persistInstantBookingFinancialsAfterCapture }] =
      await Promise.all([import('./instantBookingFinancials'), import('./paymentService')]);

    const captureTotals = await resolveInstantBookingCaptureTotal({
      bookingId,
      localBaseDollars: Number(localBaseDollars) || 0,
      localOvertimeDollars: Number(localOvertimeDollars) || 0,
      waiveOvertime: Boolean(options?.waiveOvertime),
    });

    const paymentResult = await completeInstantBookingPayment(
      bookingId,
      captureTotals.finalTotalDollars
    );
    if (!paymentResult.success) {
      return {
        ok: false,
        error: paymentResult.error || 'Could not charge the renter. Please try again.',
      };
    }

    const persistFin = await persistInstantBookingFinancialsAfterCapture(
      bookingId,
      captureTotals.finalTotalDollars,
      captureTotals.overtimeDollars
    );
    if (!persistFin.success && __DEV__) {
      console.warn('[endBookingCore] persistInstantBookingFinancialsAfterCapture:', persistFin.error);
    }

    if (options?.clearBookingsTimerFields) {
      await clearBookingsTableTimerColumns(bookingId);
    }

    return {
      ok: true,
      finalTotalDollars: captureTotals.finalTotalDollars,
      overtimeDollars: captureTotals.overtimeDollars,
    };
  } catch (e) {
    if (__DEV__) console.error('[endBookingCore] runInstantBookingEndPayment:', e);
    return { ok: false, error: 'Could not charge the renter. Please try again.' };
  }
}

export type LegacyEndCompletionResult =
  | { ok: true }
  | { ok: false; error: string };

export async function runLegacyBookingEndCompletion(
  bookingRequestId: string,
  finalPriceDollars: number
): Promise<LegacyEndCompletionResult> {
  const { updateBookingState } = await import('./bookingService');
  const result = await updateBookingState(bookingRequestId, 'COMPLETED', {
    total_price: finalPriceDollars,
  });
  if (!result.success) {
    return { ok: false, error: result.error || 'Failed to end booking.' };
  }
  return { ok: true };
}
