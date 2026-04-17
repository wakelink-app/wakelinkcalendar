import {
  BOOKING_TIMER_DISPLAY_BIAS_MS,
  BOOKING_OVERTIME_FRACTION_PER_15_MIN,
  BOOKING_OVERTIME_FALLBACK_HOURLY_USD,
} from '../constants/bookingTimer';

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

/** Align the next JS timeout to the next wall-clock whole second (owner + renter sheets). */
export function msToNextWholeSecond(): number {
  const mod = Date.now() % 1000;
  return mod === 0 ? 1000 : 1000 - mod;
}

/** Renter / compact display: `h:mm:ss` (hours not zero-padded). */
export function formatMsAsHMS(ms: number): string {
  const totalSec = Math.floor(Math.max(0, ms) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${h}:${pad2(m)}:${pad2(s)}`;
}

export function splitBookingCountdownHms(milliseconds: number): {
  hoursMinutes: string;
  seconds: string;
} {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return {
    hoursMinutes: `${pad2(hours)}:${pad2(minutes)}`,
    seconds: pad2(seconds),
  };
}

export function splitBookingOvertimeHms(totalSeconds: number): {
  hoursMinutes: string;
  seconds: string;
} {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return {
    hoursMinutes: `+${pad2(hours)}:${pad2(minutes)}`,
    seconds: pad2(seconds),
  };
}

const FIVE_MIN_MS = 5 * 60 * 1000;
const FOUR_MIN_59_MS = 4 * 60 * 1000 + 59 * 1000;
const TWO_MIN_MS = 2 * 60 * 1000;
const ONE_MIN_59_MS = 1 * 60 * 1000 + 59 * 1000;

/** Same one-second band as legacy owner timer (`<= 5:00` and `> 4:59`). */
export function bookingTimerShouldFireFiveMinuteWarning(remainingMs: number): boolean {
  return remainingMs <= FIVE_MIN_MS && remainingMs > FOUR_MIN_59_MS;
}

/** Same one-second band as legacy owner timer (`<= 2:00` and `> 1:59`). */
export function bookingTimerShouldFireTwoMinuteWarning(remainingMs: number): boolean {
  return remainingMs <= TWO_MIN_MS && remainingMs > ONE_MIN_59_MS;
}

export function resolveBookingDurationMs(
  hours: number,
  timerDurationMs?: number | null
): number {
  const fromSnapshot =
    timerDurationMs != null && Number(timerDurationMs) > 0
      ? Math.round(Number(timerDurationMs))
      : null;
  return fromSnapshot ?? Math.max(1, hours || 1) * 60 * 60 * 1000;
}

export function computeBookingOvertimeChargeDollars(input: {
  overtimeSeconds: number;
  bookingPrice: number | null | undefined;
  bookingHours: number;
}): number {
  if (!Number.isFinite(input.overtimeSeconds) || input.overtimeSeconds <= 0) {
    return 0;
  }
  const hours = input.bookingHours > 0 ? input.bookingHours : 1;
  const hourlyRate =
    input.bookingPrice != null && input.bookingPrice > 0
      ? input.bookingPrice / hours
      : BOOKING_OVERTIME_FALLBACK_HOURLY_USD;
  const chargePer15Min = hourlyRate * BOOKING_OVERTIME_FRACTION_PER_15_MIN;
  /** Bill in 15-minute blocks from wall overtime; any positive overtime uses at least one block (avoids $0 until 15 full minutes). */
  const fifteenMinSec = 15 * 60;
  const chargeIntervals = Math.ceil(input.overtimeSeconds / fifteenMinSec);
  return Math.round(chargeIntervals * chargePer15Min * 100) / 100;
}

/** Dollar amount for one 15-minute overtime block at the effective hourly rate (total ÷ booked hours). */
export function computeBookingOvertimePer15MinUsd(input: {
  bookingPrice: number | null | undefined;
  bookingHours: number;
}): number {
  const hours = input.bookingHours > 0 ? input.bookingHours : 1;
  const hourlyRate =
    input.bookingPrice != null && input.bookingPrice > 0
      ? input.bookingPrice / hours
      : BOOKING_OVERTIME_FALLBACK_HOURLY_USD;
  return hourlyRate * BOOKING_OVERTIME_FRACTION_PER_15_MIN;
}

/**
 * Standalone owner timer screen (no pause row): `expectedEnd = start + hours·ms`.
 */
export function computeLegacyOwnerCountdownTick(
  startedAtMs: number,
  durationMs: number,
  nowMs: number
):
  | { phase: 'countdown'; remainingMs: number }
  | { phase: 'overtime'; overtimeSeconds: number } {
  const expectedEndMs = startedAtMs + durationMs;
  const remaining = expectedEndMs - nowMs + BOOKING_TIMER_DISPLAY_BIAS_MS;
  if (remaining > 0) {
    return { phase: 'countdown', remainingMs: remaining };
  }
  const overtimeMs = nowMs - expectedEndMs - BOOKING_TIMER_DISPLAY_BIAS_MS;
  const overtimeSeconds = Math.max(0, Math.floor(overtimeMs / 1000));
  return { phase: 'overtime', overtimeSeconds };
}

export function computeSyncedBookingTimerCore(input: {
  bookingStartedAt: string | null | undefined;
  bookingHours: number;
  timerDurationMs?: number | null;
  timerTotalPausedMs: number;
  timerPausedAt: string | null | undefined;
}): { remainingMs: number; isPaused: boolean; isOvertime: boolean; overtimeMs: number } {
  if (!input.bookingStartedAt) {
    return { remainingMs: 0, isPaused: false, isOvertime: false, overtimeMs: 0 };
  }
  const S = new Date(input.bookingStartedAt).getTime();
  if (!Number.isFinite(S)) {
    return { remainingMs: 0, isPaused: false, isOvertime: false, overtimeMs: 0 };
  }
  const D = resolveBookingDurationMs(input.bookingHours, input.timerDurationMs);
  const T = Math.max(0, input.timerTotalPausedMs || 0);
  const P = input.timerPausedAt ? new Date(input.timerPausedAt).getTime() : null;

  if (P != null && Number.isFinite(P)) {
    const frozenRemaining = Math.max(0, S + T + D - P);
    const remainingMs = Math.floor(frozenRemaining / 1000) * 1000;
    return { remainingMs, isPaused: true, isOvertime: false, overtimeMs: 0 };
  }

  const expectedEnd = S + T + D;
  const now = Date.now();
  const remaining = expectedEnd - now + BOOKING_TIMER_DISPLAY_BIAS_MS;
  if (remaining > 0) {
    return { remainingMs: remaining, isPaused: false, isOvertime: false, overtimeMs: 0 };
  }
  return {
    remainingMs: 0,
    isPaused: false,
    isOvertime: true,
    overtimeMs: Math.max(0, now - expectedEnd - BOOKING_TIMER_DISPLAY_BIAS_MS),
  };
}

/**
 * `start` / `end` unix ms for iOS Live Activity, aligned with the synced renter/host timer.
 * When paused, `endTimeMs` is `now + frozenRemaining` so the lock-screen countdown stays frozen until the next update.
 */
export function computeBookingLiveActivityTimes(input: {
  bookingStartedAt: string | null | undefined;
  bookingHours: number;
  timerDurationMs?: number | null;
  timerTotalPausedMs: number;
  timerPausedAt: string | null | undefined;
  /** For tests; defaults to `Date.now()`. */
  nowMs?: number;
}): { startTimeMs: number; endTimeMs: number } | null {
  if (!input.bookingStartedAt) return null;
  const S = new Date(input.bookingStartedAt).getTime();
  if (!Number.isFinite(S)) return null;
  const nowMs = input.nowMs ?? Date.now();
  const D = resolveBookingDurationMs(input.bookingHours, input.timerDurationMs);
  const T = Math.max(0, input.timerTotalPausedMs || 0);
  const P = input.timerPausedAt ? new Date(input.timerPausedAt).getTime() : null;

  if (P != null && Number.isFinite(P)) {
    const rawFrozen = Math.max(0, S + T + D - P);
    const frozenMs = Math.floor(rawFrozen / 1000) * 1000;
    return { startTimeMs: S, endTimeMs: nowMs + frozenMs };
  }

  const endWall = S + T + D + BOOKING_TIMER_DISPLAY_BIAS_MS;
  return { startTimeMs: S, endTimeMs: endWall };
}
