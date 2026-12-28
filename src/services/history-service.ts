import { ipc } from '@/lib/ipc';
import type {
  HistoryBounds,
  HistoryEntry,
  HistoryEntryInput,
  HistoryFilters,
  HistoryPatch,
  HistoryRecordResult,
  HistoryStats,
  MediaHistoryType,
} from '@/lib/ipc/contract';

/**
 * Records a media presentation event in history.
 * Uses upsert semantics: increments playCount on existing entries.
 *
 * Business rule: `themes` media type is excluded from tracking by the
 * MediaHistoryType union type — themes never reach this function.
 * See docs/architecture/media-history-design.md for details.
 */
export async function recordHistory(
  input: Omit<HistoryEntryInput, 'mediaType'> & { mediaType: MediaHistoryType }
): Promise<HistoryRecordResult> {
  return await ipc('history_record', {
    entry: {
      ...input,
      artist: input.artist ?? null,
      duration: input.duration ?? null,
      filePath: input.filePath ?? null,
      originalUrl: input.originalUrl ?? null,
      slideIndex: input.slideIndex ?? null,
      totalSlides: input.totalSlides ?? null,
      playedFor: input.playedFor ?? null,
    },
  });
}

/**
 * Searches history entries with optional filters.
 */
export async function searchHistory(filters: HistoryFilters): Promise<HistoryEntry[]> {
  return await ipc('history_search', { filters });
}

/**
 * Partially updates a history entry.
 */
export async function updateHistory(id: string, patch: HistoryPatch): Promise<void> {
  await ipc('history_update', { id, patch });
}

/**
 * Deletes a single history entry.
 */
export async function deleteHistory(id: string): Promise<void> {
  await ipc('history_delete', { id });
}

/**
 * Clears all history entries.
 */
export async function clearHistory(): Promise<void> {
  await ipc('history_clear', {});
}

/**
 * Purges entries older than the given timestamp (milliseconds).
 */
export async function purgeHistory(olderThanMs: number): Promise<number> {
  return await ipc('history_purge', { olderThanMs });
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

/** Re-export types needed by consumers */
export type {
  HistoryBounds,
  HistoryEntry,
  HistoryEntryInput,
  HistoryFilters,
  HistoryPatch,
  HistoryRecordResult,
  HistoryStats,
  MediaHistoryType,
};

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
};
