// TypeScript / Metro: `__DEV__` is defined globally in app code.
declare const __DEV__: boolean;

/**
 * Shifts the visible countdown ~50ms “slower” than raw `end − now` so HMS matches wall-clock
 * perception (JS timers fire slightly early vs strict second boundaries).
 */
export const BOOKING_TIMER_DISPLAY_BIAS_MS = 50;

/**
 * __DEV__ only: speeds “elapsed since bookingStartedAt” on owner timer screens so you can reach
 * overtime and capture without waiting the full booking duration. Reads
 * `EXPO_PUBLIC_DEV_BOOKING_TIMER_ELAPSED_MULT` (e.g. `30` → 30× wall elapsed). Production / release: always `1`.
 * Stacks with the owner hub timer’s 13× preview toggle.
 */
export function getDevBookingTimerElapsedMult(): number {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return 1;
  const raw =
    (typeof process !== 'undefined' &&
      process.env?.EXPO_PUBLIC_DEV_BOOKING_TIMER_ELAPSED_MULT?.trim?.()) ||
    '';
  if (!raw) return 1;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 1) return 1;
  return Math.min(500, Math.floor(n));
}

/**
 * Overtime is billed in 15-minute blocks (any overtime past the window bills at least one block).
 * Each block uses this fraction of the booking’s effective hourly rate (`total price / booked hours`).
 * E.g. 0.25 → $25 per 15 min when effective rate is $100/hr.
 */
export const BOOKING_OVERTIME_FRACTION_PER_15_MIN = 0.25;

/** Used when price/hours are missing on the ride (matches legacy default hourly). */
export const BOOKING_OVERTIME_FALLBACK_HOURLY_USD = 120;
