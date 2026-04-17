/**
 * Schedule utility functions for owner online/offline scheduling
 */

/** Per-date partial blackouts: each value is [start HH:mm, end HH:mm) in `timezone` */
export type ScheduleDayBlackoutMap = Record<string, [string, string][]>;

export interface ScheduleConfig {
  enabled: boolean;
  onTime: string; // HH:mm format
  offTime: string; // HH:mm format
  timezone?: string; // IANA timezone, defaults to device timezone
  /** YYYY-MM-DD in `timezone` — full days off when schedule is enabled */
  blockedDates?: string[];
  /** Partial blackouts on specific calendar dates */
  dayBlackouts?: ScheduleDayBlackoutMap;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MINUTES_PER_DAY = 24 * 60;

/**
 * Validate time string format (HH:mm)
 */
export function isValidTimeFormat(timeStr: string): boolean {
  const timeRegex = /^([0-1]?[0-9]|2[0-3]):[0-5][0-9]$/;
  return timeRegex.test(timeStr);
}

/**
 * Parse HH:mm time string to minutes since midnight
 */
export function parseTimeToMinutes(timeStr: string): number {
  const [hours, minutes] = timeStr.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * True if any two valid segments overlap (same semantics as {@link isMinutesInsideDayBlackouts}:
 * each pair is [start, end) with end exclusive). Identical ranges count as overlapping.
 */
export function scheduleBlackoutSegmentsOverlap(segments: [string, string][]): boolean {
  const spans: [number, number][] = [];
  for (const [a, b] of segments) {
    if (!isValidTimeFormat(a) || !isValidTimeFormat(b)) continue;
    const sa = parseTimeToMinutes(a);
    const eb = parseTimeToMinutes(b);
    if (sa >= eb) continue;
    spans.push([sa, eb]);
  }
  if (spans.length < 2) return false;
  spans.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let maxEnd = spans[0][1];
  for (let i = 1; i < spans.length; i++) {
    const [s, e] = spans[i];
    if (s < maxEnd) return true;
    if (e > maxEnd) maxEnd = e;
  }
  return false;
}

/** Calendar date string (YYYY-MM-DD) for a moment in an IANA timezone */
export function formatDateInTimeZone(date: Date, ianaTimeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: ianaTimeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }
}

/** Normalize DB / cache values to sorted unique YYYY-MM-DD strings */
export function normalizeScheduleBlockedDates(raw: unknown): string[] {
  if (!raw) return [];
  if (!Array.isArray(raw)) return [];
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const t = item.trim();
    if (!ISO_DATE_RE.test(t)) continue;
    out.add(t);
  }
  return [...out].sort();
}

export function scheduleBlockedDatesKey(dates: string[] | undefined | null): string {
  return normalizeScheduleBlockedDates(dates ?? []).join(',');
}

export function normalizeScheduleDayBlackouts(raw: unknown): ScheduleDayBlackoutMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: ScheduleDayBlackoutMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!ISO_DATE_RE.test(k)) continue;
    if (!Array.isArray(v)) continue;
    const intervals: [string, string][] = [];
    for (const pair of v) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const a = typeof pair[0] === 'string' ? pair[0].trim() : '';
      const b = typeof pair[1] === 'string' ? pair[1].trim() : '';
      if (!isValidTimeFormat(a) || !isValidTimeFormat(b)) continue;
      if (parseTimeToMinutes(a) >= parseTimeToMinutes(b)) continue;
      intervals.push([a, b]);
    }
    if (intervals.length > 0) {
      out[k] = intervals.sort((x, y) => x[0].localeCompare(y[0]));
    }
  }
  return out;
}

export function scheduleDayBlackoutsKey(map: ScheduleDayBlackoutMap | undefined | null): string {
  const n = normalizeScheduleDayBlackouts(map ?? {});
  return Object.keys(n)
    .sort()
    .map((k) => `${k}:${n[k].map(([a, b]) => `${a}-${b}`).join(';')}`)
    .join('|');
}

/** Wall-clock minutes since midnight in an IANA timezone (for schedule + blackouts). */
export function getWallClockMinutesInTimeZone(date: Date, ianaTimeZone: string): number {
  try {
    const dtf = new Intl.DateTimeFormat('en-GB', {
      timeZone: ianaTimeZone,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = dtf.formatToParts(date);
    const h = parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
    const m = parseInt(parts.find((p) => p.type === 'minute')?.value ?? '0', 10);
    return h * 60 + m;
  } catch {
    return date.getHours() * 60 + date.getMinutes();
  }
}

function isMinutesInsideDayBlackouts(
  dateYmd: string,
  minutesSinceMidnight: number,
  map: ScheduleDayBlackoutMap | undefined
): boolean {
  const segs = map?.[dateYmd];
  if (!segs?.length) return false;
  for (const [a, b] of segs) {
    const am = parseTimeToMinutes(a);
    const bm = parseTimeToMinutes(b);
    if (am < bm && minutesSinceMidnight >= am && minutesSinceMidnight < bm) {
      return true;
    }
  }
  return false;
}

/**
 * Determine if owner should be online based on schedule
 * @param config Schedule configuration
 * @param currentOnlineStatus Current manual online status (used if schedule disabled)
 * @returns boolean indicating if owner should be online
 */
export function shouldBeOnlineNow(
  config: ScheduleConfig,
  currentOnlineStatus: boolean
): boolean {
  // If schedule is disabled, return current manual status
  if (!config.enabled) {
    return currentOnlineStatus;
  }

  const tz = config.timezone || getDeviceTimezone();
  const today = formatDateInTimeZone(new Date(), tz);
  const blocked = normalizeScheduleBlockedDates(config.blockedDates);
  if (blocked.includes(today)) {
    return false;
  }

  const onMinutes = parseTimeToMinutes(config.onTime);
  const offMinutes = parseTimeToMinutes(config.offTime);
  const nowMinutes = getWallClockMinutesInTimeZone(new Date(), tz);

  const dayMap = normalizeScheduleDayBlackouts(config.dayBlackouts);

  // Handle normal schedule (onTime <= offTime)
  // Example: 9:00 AM to 5:00 PM
  if (onMinutes <= offMinutes) {
    if (nowMinutes < onMinutes || nowMinutes >= offMinutes) {
      return false;
    }
    return !isMinutesInsideDayBlackouts(today, nowMinutes, dayMap);
  }

  // Handle overnight schedule (onTime > offTime)
  // Example: 10:00 PM to 6:00 AM
  const inOvernightWindow = nowMinutes >= onMinutes || nowMinutes < offMinutes;
  if (!inOvernightWindow) {
    return false;
  }
  return !isMinutesInsideDayBlackouts(today, nowMinutes, dayMap);
}

/**
 * Format minutes since midnight to HH:mm string
 */
export function formatMinutesToTime(minutes: number): string {
  const clamped = Math.max(0, Math.min(minutes, MINUTES_PER_DAY - 1));
  const hours = Math.floor(clamped / 60);
  const mins = clamped % 60;
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

/** 12-hour label like `6:00 AM` (matches owner schedule pickers). */
export function minutesToDisplayAmPm(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(totalMinutes, MINUTES_PER_DAY - 1));
  const h24 = Math.floor(clamped / 60);
  const mins = clamped % 60;
  const displayHour = h24 > 12 ? h24 - 12 : h24 === 0 ? 12 : h24;
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  return `${displayHour}:${String(mins).padStart(2, '0')} ${ampm}`;
}

/** Inverse of {@link minutesToDisplayAmPm} for filtering picker rows. */
export function parseDisplayAmPmToMinutes(displayTime: string): number {
  const parts = displayTime.trim().split(/\s+/);
  if (parts.length < 2) return 0;
  const ampm = parts[parts.length - 1]!.toUpperCase();
  const timePart = parts.slice(0, -1).join(' ');
  const [hStr, mStr = '0'] = timePart.split(':');
  let h24 = parseInt(hStr, 10);
  const min = parseInt(mStr, 10) || 0;
  if (Number.isNaN(h24) || Number.isNaN(min)) return 0;
  if (ampm === 'PM' && h24 !== 12) h24 += 12;
  if (ampm === 'AM' && h24 === 12) h24 = 0;
  if (ampm !== 'AM' && ampm !== 'PM') return 0;
  return Math.max(0, Math.min(h24 * 60 + min, MINUTES_PER_DAY - 1));
}

export function displayAmPmToHHmm(display: string): string {
  return formatMinutesToTime(parseDisplayAmPmToMinutes(display));
}

/** Every `step`-minute boundary for default-hours pickers (full local day). */
export function buildFullDayPickerDisplaySlots(stepMinutes = 15): string[] {
  const set = new Set<number>();
  for (let t = 0; t < MINUTES_PER_DAY; t += stepMinutes) {
    set.add(t);
  }
  set.add(0);
  set.add(MINUTES_PER_DAY - 1);
  return [...set].sort((a, b) => a - b).map(minutesToDisplayAmPm);
}

/**
 * Picker labels for blackout start/end: only inside the owner's daily online window
 * (same semantics as `owner_rental_allowed_by_schedule` for on/off in owner TZ).
 */
export function buildOnlineWindowPickerDisplaySlots(
  onHHmm: string,
  offHHmm: string,
  stepMinutes = 15
): string[] {
  if (!isValidTimeFormat(onHHmm) || !isValidTimeFormat(offHHmm)) return [];
  const onM = parseTimeToMinutes(onHHmm);
  const offM = parseTimeToMinutes(offHHmm);
  if (onM === offM) return [];

  const set = new Set<number>();

  if (onM < offM) {
    for (let t = onM; t <= offM; t += stepMinutes) {
      if (t >= 0 && t < MINUTES_PER_DAY) set.add(t);
    }
    set.add(onM);
    set.add(offM);
  } else {
    for (let t = 0; t <= offM; t += stepMinutes) {
      if (t >= 0 && t < MINUTES_PER_DAY) set.add(t);
    }
    for (let t = onM; t < MINUTES_PER_DAY; t += stepMinutes) {
      set.add(t);
    }
    set.add(0);
    set.add(offM);
    set.add(onM);
    set.add(MINUTES_PER_DAY - 1);
  }

  return [...set].sort((a, b) => a - b).map(minutesToDisplayAmPm);
}

/** True when every valid segment lies entirely in the online window (no overlap with offline gap overnight). */
export function scheduleBlackoutSegmentsInsideOnlineWindow(
  segments: [string, string][],
  onHHmm: string,
  offHHmm: string
): boolean {
  if (segments.length === 0) return true;
  if (!isValidTimeFormat(onHHmm) || !isValidTimeFormat(offHHmm)) return true;
  const onM = parseTimeToMinutes(onHHmm);
  const offM = parseTimeToMinutes(offHHmm);

  for (const [a, b] of segments) {
    if (!isValidTimeFormat(a) || !isValidTimeFormat(b)) continue;
    const A = parseTimeToMinutes(a);
    const B = parseTimeToMinutes(b);
    if (A >= B) return false;
    if (onM <= offM) {
      if (A < onM || B > offM) return false;
    } else {
      if (Math.max(A, offM) < Math.min(B, onM)) return false;
    }
  }
  return true;
}

export function scheduleDayBlackoutMapInsideOnlineWindow(
  map: ScheduleDayBlackoutMap,
  onHHmm: string,
  offHHmm: string
): boolean {
  for (const segs of Object.values(map)) {
    if (!scheduleBlackoutSegmentsInsideOnlineWindow(segs, onHHmm, offHHmm)) return false;
  }
  return true;
}

export function pruneBlackoutsOutsideOnlineWindow(
  map: ScheduleDayBlackoutMap,
  onHHmm: string,
  offHHmm: string
): ScheduleDayBlackoutMap {
  const n = normalizeScheduleDayBlackouts(map);
  if (!isValidTimeFormat(onHHmm) || !isValidTimeFormat(offHHmm)) return n;
  const out: ScheduleDayBlackoutMap = {};
  for (const [date, segs] of Object.entries(n)) {
    const kept = segs.filter((seg) =>
      scheduleBlackoutSegmentsInsideOnlineWindow([seg], onHHmm, offHHmm)
    );
    if (kept.length) out[date] = [...kept].sort((x, y) => x[0].localeCompare(y[0]));
  }
  return normalizeScheduleDayBlackouts(out);
}

/** Drops blackout rows that fall outside the current default-hours window when schedule is on. */
export function normalizeDayBlackoutsWithOnlineWindow(
  map: ScheduleDayBlackoutMap | undefined,
  enabledSchedule: boolean,
  onHHmm: string,
  offHHmm: string
): ScheduleDayBlackoutMap {
  const n = normalizeScheduleDayBlackouts(map ?? {});
  if (!enabledSchedule || !isValidTimeFormat(onHHmm) || !isValidTimeFormat(offHHmm)) return n;
  if (scheduleDayBlackoutMapInsideOnlineWindow(n, onHHmm, offHHmm)) return n;
  return pruneBlackoutsOutsideOnlineWindow(n, onHHmm, offHHmm);
}

/**
 * Get device timezone (IANA format)
 */
export function getDeviceTimezone(): string {
  try {
    // Try to get IANA timezone from Intl
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    // Fallback to UTC if not available
    return 'UTC';
  }
}
