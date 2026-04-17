/**
 * Single definition of half-open style overlap used across app + DB:
 * intervals [aStart, aEnd) and [bStart, bEnd) conflict iff aStart < bEnd && aEnd > bStart.
 * DB uses strict < and > on timestamptz endpoints (same condition).
 */
export function intervalsOverlap(
  aStartMs: number,
  aEndMs: number,
  bStartMs: number,
  bEndMs: number
): boolean {
  return aStartMs < bEndMs && aEndMs > bStartMs;
}

/** Minimum gap between end of one rental and start of the next on the same listing (ms). */
export const RENTAL_TURNAROUND_BUFFER_MS = 30 * 60 * 1000;

/**
 * True if candidate rental [cStart, cEnd) cannot be placed: it overlaps an existing [bStart, bEnd),
 * OR the gap between them is smaller than the turnaround buffer (exclusive gap required).
 */
export function intervalsTooCloseForRental(
  cStartMs: number,
  cEndMs: number,
  bStartMs: number,
  bEndMs: number,
  bufferMs: number = RENTAL_TURNAROUND_BUFFER_MS
): boolean {
  if (cStartMs < bEndMs && cEndMs > bStartMs) return true;
  if (cEndMs <= bStartMs) return bStartMs - cEndMs < bufferMs;
  if (bEndMs <= cStartMs) return cStartMs - bEndMs < bufferMs;
  return false;
}

/** booking_requests / booking_items rows that block a listing for a time window */
export const BLOCKING_BOOKING_REQUEST_STATUSES = [
  'OWNER_LOCKED',
  'OWNER_SENT_OFFER',
  'RENTER_ACCEPTED',
  'DETAILS_SENT',
  'DOC_SIGNED',
  'COMPLETED',
  'CONFIRMED',
] as const;
