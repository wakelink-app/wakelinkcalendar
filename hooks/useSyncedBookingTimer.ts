import { useEffect, useMemo, useState } from 'react';
import {
  computeSyncedBookingTimerCore,
  formatMsAsHMS,
  msToNextWholeSecond,
} from '../utils/bookingTimerCore';

export { formatMsAsHMS };

export type SyncedTimerTick = {
  headline: string;
  value: string;
  isPaused: boolean;
  isOvertime: boolean;
};

export function computeSyncedBookingTimer(input: {
  bookingStartedAt: string | null | undefined;
  bookingHours: number;
  /** When set (from host at start), must match owner `timerRide.hours` in ms. */
  timerDurationMs?: number | null;
  timerTotalPausedMs: number;
  timerPausedAt: string | null | undefined;
}): { remainingMs: number; isPaused: boolean; isOvertime: boolean; overtimeMs: number } {
  return computeSyncedBookingTimerCore(input);
}

/**
 * Live countdown matching owner hub logic: expected end = start + scheduled duration + total paused,
 * frozen display while booking_timer_paused_at is set.
 * Re-renders on each wall second (aligned timeouts), same cadence as the owner timer sheet.
 */
export function useSyncedBookingTimer(input: {
  bookingStartedAt: string | null | undefined;
  bookingHours: number;
  timerDurationMs?: number | null;
  timerTotalPausedMs: number;
  timerPausedAt: string | null | undefined;
}): SyncedTimerTick {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let handle: ReturnType<typeof setTimeout> | null = null;

    const schedule = () => {
      if (cancelled) return;
      handle = setTimeout(() => {
        if (cancelled) return;
        setTick((t) => t + 1);
        if (cancelled) return;
        schedule();
      }, msToNextWholeSecond());
    };

    schedule();

    return () => {
      cancelled = true;
      if (handle != null) {
        clearTimeout(handle);
      }
    };
  }, []);

  return useMemo(() => {
    void tick;
    const { remainingMs, isPaused, isOvertime, overtimeMs } = computeSyncedBookingTimer(input);
    if (isPaused) {
      return {
        headline: 'Paused',
        value: formatMsAsHMS(remainingMs),
        isPaused: true,
        isOvertime: false,
      };
    }
    if (isOvertime) {
      return {
        headline: 'Overtime',
        value: formatMsAsHMS(overtimeMs),
        isPaused: false,
        isOvertime: true,
      };
    }
    return {
      headline: 'Time remaining',
      value: formatMsAsHMS(remainingMs),
      isPaused: false,
      isOvertime: false,
    };
  }, [
    tick,
    input.bookingStartedAt,
    input.bookingHours,
    input.timerDurationMs,
    input.timerTotalPausedMs,
    input.timerPausedAt,
  ]);
}
