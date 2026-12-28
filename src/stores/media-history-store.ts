import { endOfDay, startOfDay, subDays } from 'date-fns';
import type { DateRange } from 'react-day-picker';
import { create } from 'zustand';
import type { HistoryBounds, HistoryEntry, HistoryFilters, MediaHistoryType } from '@/lib/ipc';
import {
  clearHistory,
  deleteHistory,
  getHistoryBounds,
  searchHistory,
} from '@/services/history-service';

interface MediaHistoryStore {
  isOpen: boolean;
  entries: HistoryEntry[];
  bounds: HistoryBounds | null;
  loading: boolean;
  error: string | null;
  mediaTypeFilter: MediaHistoryType | 'all';
  dateRange: DateRange | undefined;
  searchQuery: string;
  open: () => void;
  close: () => void;
  initialize: () => Promise<void>;
  load: () => Promise<void>;
  refresh: () => Promise<void>;
  setMediaTypeFilter: (value: MediaHistoryType | 'all') => void;
  setDateRange: (range: DateRange | undefined) => void;
  setSearchQuery: (query: string) => void;
  removeEntry: (id: string) => Promise<void>;
  clearAll: () => Promise<void>;
}

let loadRequestId = 0;
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

function buildFilters(state: MediaHistoryStore): HistoryFilters {
  const { mediaTypeFilter, dateRange, searchQuery } = state;
  const rangeEnd = dateRange?.to ?? dateRange?.from;
  const query = searchQuery.trim();
  return {
    mediaTypes: mediaTypeFilter === 'all' ? null : [mediaTypeFilter],
    dateFrom: dateRange?.from ? startOfDay(dateRange.from).getTime() : null,
    dateTo: rangeEnd ? endOfDay(rangeEnd).getTime() : null,
    query: query || null,
    sort: 'newest',
  };
}

function defaultDateRange(bounds: HistoryBounds | null): DateRange {
  const now = new Date();
  let from = startOfDay(subDays(now, 6));
  if (bounds && bounds.oldest > 0) {
    const oldestDay = startOfDay(new Date(bounds.oldest));
    if (from < oldestDay) from = oldestDay;
  }
  return { from, to: now };
}

export const useMediaHistoryStore = create<MediaHistoryStore>((set, get) => ({
  isOpen: false,
  entries: [],
  bounds: null,
  loading: false,
  error: null,
  mediaTypeFilter: 'all',
  dateRange: undefined,
  searchQuery: '',

  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),

  initialize: async () => {
    set({ mediaTypeFilter: 'all', searchQuery: '', error: null, loading: true });
    let bounds: HistoryBounds | null = null;
    try {
      bounds = await getHistoryBounds();
    } catch (e) {
      console.error('Failed to load history bounds:', e);
    }
    set({ bounds, dateRange: defaultDateRange(bounds) });
    await get().load();
  },

  load: async () => {
    const requestId = ++loadRequestId;
    set({ loading: true, error: null });
    try {
      const entries = await searchHistory(buildFilters(get()));
      if (requestId !== loadRequestId) return;
      set({ entries, loading: false });
    } catch (e) {
      if (requestId !== loadRequestId) return;
      console.error('Failed to load history:', e);
      set({
        entries: [],
        loading: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  },

  refresh: async () => {
    try {
      const bounds = await getHistoryBounds();
      set({ bounds });
    } catch (e) {
      console.error('Failed to load history bounds:', e);
    }
    await get().load();
  },

  setMediaTypeFilter: (value) => {
    set({ mediaTypeFilter: value });
    void get().load();
  },

  setDateRange: (range) => {
    set({ dateRange: range });
    void get().load();
  },

  setSearchQuery: (query) => {
    set({ searchQuery: query });
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      void get().load();
    }, 300);
  },

  removeEntry: async (id) => {
    await deleteHistory(id);
    set((state) => ({ entries: state.entries.filter((entry) => entry.id !== id) }));
  },

  clearAll: async () => {
    await clearHistory();
    set({ entries: [], bounds: null });
  },
}));
