import { supabase } from '../utils/supabase';

export function roundMoney2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * Single source for instant-booking capture total: DB `total_price` + `overtime_charges`,
 * with UI timer values as fallback when DB lags by one tick.
 */
export async function resolveInstantBookingCaptureTotal(input: {
  bookingId: string;
  localBaseDollars: number;
  localOvertimeDollars: number;
  /** Owner chose not to bill overtime at end — capture base only (ignore accumulated `overtime_charges` in DB). */
  waiveOvertime?: boolean;
}): Promise<{ finalTotalDollars: number; baseDollars: number; overtimeDollars: number }> {
  const { data, error } = await supabase
    .from('bookings')
    .select('total_price, overtime_charges')
    .eq('id', input.bookingId)
    .maybeSingle();

  if (error) {
    console.warn('[instantBookingFinancials] bookings read:', error.message);
  }

  const localBase = Math.max(0, Number(input.localBaseDollars) || 0);
  const otLocal = Math.max(0, Number(input.localOvertimeDollars) || 0);

  const tpRaw = Number(data?.total_price);
  const otRaw = Number(data?.overtime_charges);
  const tpFinite = Number.isFinite(tpRaw) && tpRaw > 0 ? tpRaw : 0;
  const otDb = Number.isFinite(otRaw) && otRaw >= 0 ? otRaw : 0;

  if (input.waiveOvertime) {
    /** Some rows stored full capture in `total_price` while `overtime_charges` holds the OT slice — avoid double-adding. */
    const looksWaiveCombined =
      otDb > 0 &&
      tpFinite > otDb &&
      Math.abs(roundMoney2(tpFinite - otDb) - localBase) < 0.05;
    if (looksWaiveCombined) {
      return {
        baseDollars: roundMoney2(localBase),
        overtimeDollars: 0,
        finalTotalDollars: roundMoney2(localBase),
      };
    }
    const base = tpFinite > 0 ? tpFinite : localBase;
    return {
      baseDollars: roundMoney2(base),
      overtimeDollars: 0,
      finalTotalDollars: roundMoney2(base),
    };
  }

  /** Some rows stored full capture in `total_price` while `overtime_charges` holds the OT slice — avoid double-adding. */
  const looksLikeCombinedTotal =
    otDb > 0 &&
    tpFinite > otDb &&
    Math.abs(roundMoney2(tpFinite - otDb) - localBase) < 0.05;

  if (looksLikeCombinedTotal) {
    return {
      baseDollars: roundMoney2(localBase),
      overtimeDollars: roundMoney2(otDb),
      finalTotalDollars: roundMoney2(tpFinite),
    };
  }

  const base =
    tpFinite > 0 ? tpFinite : localBase;
  const overtime = roundMoney2(Math.max(otDb, otLocal));

  return {
    baseDollars: roundMoney2(base),
    overtimeDollars: overtime,
    finalTotalDollars: roundMoney2(base + overtime),
  };
}
