import { supabase } from '../utils/supabase';
import {
  intervalsTooCloseForRental,
  RENTAL_TURNAROUND_BUFFER_MS,
  BLOCKING_BOOKING_REQUEST_STATUSES,
} from '../utils/availabilityCore';

/**
 * Returns listing IDs that have a blocking instant-book row or legacy request
 * overlapping [startISO, endISO).
 */
export async function fetchConflictingListingIds(
  listingIds: string[],
  startISO: string,
  endISO: string
): Promise<Set<string>> {
  const out = new Set<string>();
  if (!listingIds.length) return out;

  const startMs = Date.parse(startISO);
  const endMs = Date.parse(endISO);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return out;
  }

  const nowMs = Date.now();
  const startLooseISO = new Date(startMs - RENTAL_TURNAROUND_BUFFER_MS).toISOString();
  const endLooseISO = new Date(endMs + RENTAL_TURNAROUND_BUFFER_MS).toISOString();

  const { data: confirmedRows } = await supabase
    .from('bookings')
    .select('listing_id,start_time,end_time')
    .in('listing_id', listingIds)
    .in('status', ['confirmed', 'in_progress'])
    .lt('start_time', endLooseISO)
    .gt('end_time', startLooseISO);

  if (confirmedRows) {
    for (const row of confirmedRows as any[]) {
      const st = Date.parse(row.start_time);
      const en = Date.parse(row.end_time);
      if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
      if (intervalsTooCloseForRental(startMs, endMs, st, en) && row.listing_id) {
        out.add(String(row.listing_id));
      }
    }
  }

  const nowIso = new Date().toISOString();
  const { data: holdRows } = await supabase
    .from('bookings')
    .select('listing_id,start_time,end_time,expires_at')
    .in('listing_id', listingIds)
    .eq('status', 'hold')
    .gt('expires_at', nowIso)
    .lt('start_time', endLooseISO)
    .gt('end_time', startLooseISO);

  if (holdRows) {
    for (const row of holdRows as any[]) {
      const st = Date.parse(row.start_time);
      const en = Date.parse(row.end_time);
      const ex = row.expires_at ? Date.parse(row.expires_at) : NaN;
      if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
      if (!Number.isFinite(ex) || ex <= nowMs) continue;
      if (intervalsTooCloseForRental(startMs, endMs, st, en) && row.listing_id) {
        out.add(String(row.listing_id));
      }
    }
  }

  const { data: rowsBr } = await supabase
    .from('booking_requests')
    .select('id,listing_id,start_time,end_time,status')
    .in('listing_id', listingIds)
    .in('status', [...BLOCKING_BOOKING_REQUEST_STATUSES] as unknown as string[])
    .not('start_time', 'is', null)
    .not('end_time', 'is', null)
    .lt('start_time', endLooseISO)
    .gt('end_time', startLooseISO);

  if (rowsBr) {
    for (const row of rowsBr as any[]) {
      const st = Date.parse(row.start_time);
      const en = Date.parse(row.end_time);
      if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
      if (intervalsTooCloseForRental(startMs, endMs, st, en) && row.listing_id) {
        out.add(String(row.listing_id));
      }
    }
  }

  const { data: items } = await supabase
    .from('booking_items')
    .select('listing_id, booking_request_id')
    .in('listing_id', listingIds);

  const requestIds = items
    ? Array.from(new Set(items.map((i: any) => i.booking_request_id).filter(Boolean)))
    : [];

  if (requestIds.length) {
    const { data: rowsMulti } = await supabase
      .from('booking_requests')
      .select('id,start_time,end_time,status')
      .in('id', requestIds)
      .in('status', [...BLOCKING_BOOKING_REQUEST_STATUSES] as unknown as string[])
      .not('start_time', 'is', null)
      .not('end_time', 'is', null)
      .lt('start_time', endLooseISO)
      .gt('end_time', startLooseISO);

    const conflictingReq = new Set<string>();
    if (rowsMulti) {
      for (const row of rowsMulti as any[]) {
        const st = Date.parse(row.start_time);
        const en = Date.parse(row.end_time);
        if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
        if (intervalsTooCloseForRental(startMs, endMs, st, en)) {
          conflictingReq.add(String(row.id));
        }
      }
    }
    if (items) {
      for (const it of items as any[]) {
        if (it.listing_id && conflictingReq.has(String(it.booking_request_id))) {
          out.add(String(it.listing_id));
        }
      }
    }
  }

  const { data: calRows } = await supabase
    .from('owner_listings')
    .select('id,google_calendar_busy_ranges')
    .in('id', listingIds);

  for (const row of calRows ?? []) {
    const lid = (row as { id?: string }).id;
    const ranges = (row as { google_calendar_busy_ranges?: unknown }).google_calendar_busy_ranges;
    if (!lid || !Array.isArray(ranges)) continue;
    for (const r of ranges) {
      const st = Date.parse(String((r as { start?: string }).start ?? ''));
      const en = Date.parse(String((r as { end?: string }).end ?? ''));
      if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
      if (intervalsTooCloseForRental(startMs, endMs, st, en)) {
        out.add(String(lid));
        break;
      }
    }
  }

  return out;
}

/** Legacy request rows where the renter already has a trip — only block Quick Picks if times overlap the window. */
const RENTER_TRIP_STATUSES_BLOCKING_QUICK_PICKS = [
  'RENTER_ACCEPTED',
  'DETAILS_SENT',
  'DOC_SIGNED',
  'COMPLETED',
] as const;

/**
 * Listing IDs the renter should not see in Quick Picks for [windowStartISO, windowEndISO):
 * only when they already have a confirmed / in-progress / active hold / legacy trip that
 * overlaps that window (including 30m turnaround), not merely any future booking on the unit.
 */
export async function fetchRenterListingIdsBlockedForWindow(
  renterId: string,
  windowStartISO: string,
  windowEndISO: string
): Promise<Set<string>> {
  const out = new Set<string>();
  const startMs = Date.parse(windowStartISO);
  const endMs = Date.parse(windowEndISO);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return out;
  }

  const startLooseISO = new Date(startMs - RENTAL_TURNAROUND_BUFFER_MS).toISOString();
  const endLooseISO = new Date(endMs + RENTAL_TURNAROUND_BUFFER_MS).toISOString();
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  const markIfBlocks = (listingId: unknown, st: number, en: number) => {
    if (!listingId) return;
    if (intervalsTooCloseForRental(startMs, endMs, st, en)) {
      out.add(String(listingId));
    }
  };

  const { data: instantRows } = await supabase
    .from('bookings')
    .select('listing_id,start_time,end_time')
    .eq('renter_id', renterId)
    .in('status', ['confirmed', 'in_progress'])
    .lt('start_time', endLooseISO)
    .gt('end_time', startLooseISO);

  for (const row of instantRows ?? []) {
    const st = Date.parse((row as any).start_time);
    const en = Date.parse((row as any).end_time);
    if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
    markIfBlocks((row as any).listing_id, st, en);
  }

  const { data: holdRows } = await supabase
    .from('bookings')
    .select('listing_id,start_time,end_time,expires_at')
    .eq('renter_id', renterId)
    .eq('status', 'hold')
    .gt('expires_at', nowIso)
    .lt('start_time', endLooseISO)
    .gt('end_time', startLooseISO);

  for (const row of holdRows ?? []) {
    const ex = Date.parse(String((row as any).expires_at ?? ''));
    if (!Number.isFinite(ex) || ex <= nowMs) continue;
    const st = Date.parse((row as any).start_time);
    const en = Date.parse((row as any).end_time);
    if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
    markIfBlocks((row as any).listing_id, st, en);
  }

  const { data: legacyRows } = await supabase
    .from('booking_requests')
    .select('listing_id,start_time,end_time')
    .eq('renter_id', renterId)
    .in('status', [...RENTER_TRIP_STATUSES_BLOCKING_QUICK_PICKS] as unknown as string[])
    .not('start_time', 'is', null)
    .not('end_time', 'is', null)
    .lt('start_time', endLooseISO)
    .gt('end_time', startLooseISO);

  for (const row of legacyRows ?? []) {
    const st = Date.parse((row as any).start_time);
    const en = Date.parse((row as any).end_time);
    if (!Number.isFinite(st) || !Number.isFinite(en)) continue;
    markIfBlocks((row as any).listing_id, st, en);
  }

  return out;
}

/**
 * Owner UUIDs that are manually online and whose schedule (if enabled) allows the rental window.
 */
export async function fetchOwnerIdsPassingDiscoveryRules(
  ownerIds: string[],
  startISO: string,
  endISO: string
): Promise<Set<string>> {
  const allowed = new Set<string>();
  if (!ownerIds.length) return allowed;

  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const uuids = ownerIds.filter((id) => uuidRegex.test(id));
  if (!uuids.length) return allowed;

  const { data, error } = await supabase.rpc('filter_owners_for_discovery', {
    p_owner_ids: uuids,
    p_desired_start: startISO,
    p_desired_end: endISO,
  });

  if (error) {
    console.warn('[listingTimeConflicts] filter_owners_for_discovery RPC failed:', error.message);
    return allowed;
  }

  if (Array.isArray(data)) {
    for (const row of data as any[]) {
      const id = row?.owner_id ?? row;
      if (id) allowed.add(String(id));
    }
  }
  return allowed;
}
