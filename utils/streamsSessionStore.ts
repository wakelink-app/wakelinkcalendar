/**
 * Session-scoped shuffle + paginated stream items (50 per batch).
 * Preloaded on app start; reset on sign-out.
 */

import { supabase } from './supabase';
import {
  fetchActiveStreamIds,
  fetchStreamsByIds,
  STREAMS_PAGE_SIZE,
  type StreamFeedItem,
} from '../services/streamsService';
import { clearReelPlaybackCache } from '../services/streamReelPlayback';

declare const __DEV__: boolean;

/** Supabase should return unique `id`s; duplicates would break FlatList `keyExtractor`. */
function dedupeIdsPreserveOrder(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function dedupeFeedItemsPreserveOrder(list: StreamFeedItem[]): StreamFeedItem[] {
  const seen = new Set<string>();
  const out: StreamFeedItem[] = [];
  for (const it of list) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    out.push(it);
  }
  return out;
}

type Listener = () => void;
const listeners = new Set<Listener>();

function notify() {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignore */
    }
  });
}

let shuffledIds: string[] = [];
let idFetchOffset = 0;
let items: StreamFeedItem[] = [];
let initialized = false;
let loading = false;
let loadingMore = false;
/** In-place catalog refresh (e.g. after server deletes); does not flip global `loading`. */
let revalidating = false;
let initPromise: Promise<void> | null = null;
/** Bumped when a new preload starts so stale in-flight work cannot clobber state or clear `loading` early. */
let preloadRunId = 0;

/** Fisher–Yates. For very large catalogs, run two passes so repeated opens feel more varied. */
function shuffleInPlace<T>(arr: T[]): void {
  if (arr.length <= 1) return;
  const passes = arr.length > 150 ? 2 : 1;
  for (let p = 0; p < passes; p++) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]!;
      arr[i] = arr[j]!;
      arr[j] = t;
    }
  }
}

export function subscribeStreamsSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export type StreamsSessionSnapshot = {
  items: StreamFeedItem[];
  initialized: boolean;
  loading: boolean;
  loadingMore: boolean;
  /** Background refetch of id list + first page (keeps UI mounted). */
  revalidating: boolean;
  /** More batches remain in this session's shuffled id list */
  hasMoreBatches: boolean;
  /** No streams exist at all */
  emptyCatalog: boolean;
};

export function getStreamsSnapshot(): StreamsSessionSnapshot {
  return {
    items: [...items],
    initialized,
    loading,
    loadingMore,
    revalidating,
    hasMoreBatches: idFetchOffset < shuffledIds.length,
    emptyCatalog: initialized && shuffledIds.length === 0,
  };
}

export function resetStreamsSession(): void {
  shuffledIds = [];
  idFetchOffset = 0;
  items = [];
  initialized = false;
  loading = false;
  loadingMore = false;
  revalidating = false;
  initPromise = null;
  preloadRunId += 1;
  clearReelPlaybackCache();
  notify();
}

async function loadOneBatch(): Promise<void> {
  const batchIds = shuffledIds.slice(idFetchOffset, idFetchOffset + STREAMS_PAGE_SIZE);
  idFetchOffset += STREAMS_PAGE_SIZE;
  if (batchIds.length === 0) return;
  const rows = await fetchStreamsByIds(batchIds);
  const order = new Map(batchIds.map((id, i) => [id, i]));
  rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  items = dedupeFeedItemsPreserveOrder([...items, ...rows]);
}

/**
 * Fetch all active ids, shuffle once per session, load first page of details.
 * @param surfaceId When set (e.g. after publish), that id is moved to the front after shuffle so it appears in the first batch.
 */
export async function preloadStreamsSession(options?: { force?: boolean; surfaceId?: string }): Promise<void> {
  const surfaceId = options?.surfaceId;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.user) {
    resetStreamsSession();
    return;
  }

  if (initialized && !options?.force) return;

  if (initPromise && !options?.force) return initPromise;

  if (options?.force) {
    initPromise = null;
    shuffledIds = [];
    idFetchOffset = 0;
    items = [];
    initialized = false;
  }

  preloadRunId += 1;
  const myRun = preloadRunId;

  initPromise = (async () => {
    loading = true;
    notify();
    try {
      let ids = dedupeIdsPreserveOrder(await fetchActiveStreamIds());
      if (myRun !== preloadRunId) return;
      if (surfaceId && !ids.includes(surfaceId)) {
        await new Promise((r) => setTimeout(r, 280));
        if (myRun !== preloadRunId) return;
        ids = dedupeIdsPreserveOrder(await fetchActiveStreamIds());
        if (myRun !== preloadRunId) return;
      }
      shuffleInPlace(ids);
      if (surfaceId) {
        const ix = ids.indexOf(surfaceId);
        if (ix > 0) {
          ids.splice(ix, 1);
          ids.unshift(surfaceId);
        }
      }
      shuffledIds = ids;
      idFetchOffset = 0;
      items = [];
      await loadOneBatch();
      if (myRun !== preloadRunId) return;
      initialized = true;
    } catch (e) {
      if (__DEV__) console.error('[streamsSessionStore] preload', e);
      if (myRun !== preloadRunId) return;
      initialized = true;
    } finally {
      if (myRun === preloadRunId) {
        loading = false;
        initPromise = null;
        notify();
      }
    }
  })();

  return initPromise;
}

/**
 * Refetch active stream ids from Supabase and rebuild the first page.
 * Use when the catalog may have changed outside the app (dashboard deletes, TTL purge, etc.).
 *
 * **`keepExistingUntilLoaded`**: when we already have a first page, fetch the new first batch
 * *before* swapping — avoids an empty list / “Loading…” flash when opening the reels screen.
 *
 * **`silent`**: do not set `revalidating` (no pull-to-refresh spinner) — use for background
 * refresh when the feed is already on screen.
 */
export async function revalidateStreamsSession(options?: {
  keepExistingUntilLoaded?: boolean;
  silent?: boolean;
}): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) {
    resetStreamsSession();
    return;
  }

  if (initPromise) {
    try {
      await initPromise;
    } catch {
      /* ignore */
    }
  }

  const keep =
    !!options?.keepExistingUntilLoaded && initialized && items.length > 0;
  const silent = !!options?.silent;

  if (!silent) {
    revalidating = true;
    notify();
  }
  try {
    const ids = dedupeIdsPreserveOrder(await fetchActiveStreamIds());
    shuffleInPlace(ids);
    shuffledIds = ids;
    idFetchOffset = 0;

    if (keep) {
      const batchIds = shuffledIds.slice(0, STREAMS_PAGE_SIZE);
      idFetchOffset += STREAMS_PAGE_SIZE;
      if (batchIds.length === 0) {
        items = [];
        initialized = true;
      } else {
        const rows = await fetchStreamsByIds(batchIds);
        const order = new Map(batchIds.map((id, i) => [id, i]));
        rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        items = dedupeFeedItemsPreserveOrder(rows);
        initialized = true;
      }
    } else {
      items = [];
      await loadOneBatch();
      initialized = true;
    }
  } catch (e) {
    if (__DEV__) console.error('[streamsSessionStore] revalidate', e);
  } finally {
    if (!silent) {
      revalidating = false;
    }
    notify();
  }
}

export async function loadMoreStreams(): Promise<void> {
  if (!initialized || loadingMore || idFetchOffset >= shuffledIds.length) {
    notify();
    return;
  }
  loadingMore = true;
  notify();
  try {
    await loadOneBatch();
  } catch (e) {
    if (__DEV__) console.error('[streamsSessionStore] loadMore', e);
  } finally {
    loadingMore = false;
    notify();
  }
}

/**
 * New random order on each call: refetch id catalog, shuffle, rebuild **first page only**.
 * Reuses existing `StreamFeedItem` objects when those ids are already in memory so signed
 * `media_url`s stay stable (no re-download storm). Fetches any missing ids in the first page.
 * Resets pagination past the first batch — user scrolls again for deeper pages.
 */
export async function reshuffleStreamsSession(): Promise<void> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.user) {
    resetStreamsSession();
    return;
  }

  if (initPromise) {
    try {
      await initPromise;
    } catch {
      /* ignore */
    }
  }

  if (!initialized) {
    await revalidateStreamsSession({ keepExistingUntilLoaded: true, silent: true });
    return;
  }

  try {
    const ids = dedupeIdsPreserveOrder(await fetchActiveStreamIds());
    if (ids.length === 0) {
      shuffledIds = [];
      idFetchOffset = 0;
      items = [];
      notify();
      return;
    }

    shuffleInPlace(ids);
    shuffledIds = ids;
    idFetchOffset = 0;

    const batchIds = shuffledIds.slice(0, STREAMS_PAGE_SIZE);
    idFetchOffset += STREAMS_PAGE_SIZE;

    const byId = new Map(items.map((it) => [it.id, it]));
    const missing = batchIds.filter((id) => !byId.has(id));

    if (missing.length === 0) {
      const reused = batchIds.map((id) => byId.get(id)).filter((r): r is StreamFeedItem => r != null);
      if (reused.length === batchIds.length) {
        items = dedupeFeedItemsPreserveOrder(reused);
      } else {
        const rows = await fetchStreamsByIds(batchIds);
        const order = new Map(batchIds.map((id, i) => [id, i]));
        rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
        items = dedupeFeedItemsPreserveOrder(rows);
      }
    } else {
      const rows = await fetchStreamsByIds(batchIds);
      const order = new Map(batchIds.map((id, i) => [id, i]));
      rows.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      items = dedupeFeedItemsPreserveOrder(rows);
    }
    notify();
  } catch (e) {
    if (__DEV__) console.error('[streamsSessionStore] reshuffle', e);
  }
}
