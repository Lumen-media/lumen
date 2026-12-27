import { ipc } from '@/lib/ipc';
import type {
  HistoryBounds,
  HistoryEntry,
  HistoryEntryInput,
  HistoryFilters,
  HistoryPatch,
  HistoryStats,
} from '@/lib/ipc/contract';

/** Media types supported by history tracking */
export type MediaHistoryType = 'video' | 'audio' | 'image' | 'lyrics' | 'presentation' | 'text' | 'files';

/** Cache for history entries */
let historyCache: HistoryEntry[] | null = null;
let cacheVersion = 0;

/**
 * Records a media presentation event in history.
 * Uses upsert semantics: increments playCount on existing entries.
 *
 * Business rule: `themes` media type is excluded from tracking by the
 * MediaHistoryType union type — themes never reach this function.
 * See docs/architecture/media-history-design.md for details.
 */
export async function recordHistory(input: Omit<HistoryEntryInput, 'mediaType'> & { mediaType: MediaHistoryType }): Promise<unknown> {
  return await ipc('history_record', {
    ...input,
    artist: input.artist ?? null,
    duration: input.duration ?? null,
    filePath: input.filePath ?? null,
    originalUrl: input.originalUrl ?? null,
    slideIndex: input.slideIndex ?? null,
    totalSlides: input.totalSlides ?? null,
    playedFor: input.playedFor ?? null,
  });
}

/**
 * Searches history entries with optional filters.
 */
export async function searchHistory(filters: HistoryFilters): Promise<HistoryEntry[]> {
  if (historyCache && !filters.mediaTypes?.length && !filters.query && !filters.dateFrom && !filters.dateTo) {
    return historyCache;
  }

  const result = await ipc('history_search', filters);

  if (!filters.mediaTypes?.length && !filters.query && !filters.dateFrom && !filters.dateTo) {
    historyCache = result;
    cacheVersion++;
  }

  return result;
}

/**
 * Partially updates a history entry.
 */
export async function updateHistory(id: string, patch: HistoryPatch): Promise<void> {
  await ipc('history_update', { id, patch });

  cacheVersion++;
  historyCache = null;
}

/**
 * Deletes a single history entry.
 */
export async function deleteHistory(id: string): Promise<void> {
  await ipc('history_delete', { id });
  cacheVersion++;
  historyCache = null;
}

/**
 * Clears all history entries.
 */
export async function clearHistory(): Promise<void> {
  await ipc('history_clear', {});
  cacheVersion++;
  historyCache = null;
}

/**
 * Purges entries older than the given timestamp (milliseconds).
 */
export async function purgeHistory(olderThanMs: number): Promise<number> {
  const result = await ipc('history_purge', { olderThanMs });
  cacheVersion++;
  historyCache = null;
  return result;
}

/**
 * Gets aggregate statistics by media type.
 */
export async function getHistoryStats(): Promise<HistoryStats> {
  return await ipc('history_stats', {});
}

/**
 * Gets the min/max bounds of last_played_at in the history.
 */
export async function getHistoryBounds(): Promise<HistoryBounds> {
  return await ipc('history_bounds', {});
}

/**
 * Clears the history cache (useful for testing or manual refresh).
 */
export function clearHistoryCache(): void {
  historyCache = null;
  cacheVersion++;
}

/** Re-export types needed by consumers */
export type { HistoryEntry, HistoryEntryInput, HistoryFilters, HistoryPatch, HistoryStats, HistoryBounds };

/** Singleton service object for store/hook usage */
export const historyService = {
  recordHistory,
  searchHistory,
  updateHistory,
  deleteHistory,
  clearHistory,
  purgeHistory,
  getHistoryStats,
  getHistoryBounds,
  clearHistoryCache,
};
