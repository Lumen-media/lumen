'use client';

import { create } from 'zustand';

interface ReleaseNote {
  tag_name: string;
  name: string | null;
  published_at: string | null;
  body: string | null;
  html_url: string;
  prerelease: boolean;
  draft: boolean;
}

type ReleaseNotesError = 'rateLimit' | 'tooLarge' | 'notFound' | 'offline' | 'generic' | null;

export type { ReleaseNotesError };

interface ReleaseNotesState {
  releaseNotes: ReleaseNote[];
  selectedVersion: string | null;
  loading: boolean;
  error: ReleaseNotesError;
  dialogOpen: boolean;
  fetchReleaseNotes: () => Promise<void>;
  selectVersion: (version: string) => void;
  closeDialog: () => void;
  openDialog: () => void;
}

export const useReleaseNotesStore = create<ReleaseNotesState>((set, get) => ({
  releaseNotes: [],
  selectedVersion: null,
  loading: false,
  error: null,
  dialogOpen: false,

  fetchReleaseNotes: async () => {
    if (get().loading) return;
    set({ loading: true, error: null });
    try {
      const response = await fetch(
        'https://api.github.com/repos/Lumen-media/lumen/releases?per_page=20',
        {
          headers: {
            Accept: 'application/vnd.github.v3+json',
          },
        }
      );
      if (!response.ok) {
        // Categorize error by HTTP status
        if (response.status === 403 || response.status === 429) {
          throw new Error('rateLimit');
        }
        if (response.status === 413) {
          throw new Error('tooLarge');
        }
        if (response.status === 404) {
          throw new Error('notFound');
        }
        throw new Error('generic');
      }
      const data: ReleaseNote[] = await response.json();
      // Filter out draft releases
      const filteredData = data.filter((note) => !note.draft);
      set((state) => ({
        releaseNotes: filteredData,
        loading: false,
        selectedVersion: state.selectedVersion ?? filteredData[0]?.tag_name ?? null,
      }));
    } catch (cause) {
      let error: ReleaseNotesError;
      if (cause instanceof Error) {
        // Check for network/offline errors (TypeError from fetch)
        if (cause.message === 'rateLimit') error = 'rateLimit';
        else if (cause.message === 'tooLarge') error = 'tooLarge';
        else if (cause.message === 'notFound') error = 'notFound';
        else if (cause.message === 'generic') error = 'generic';
        else if (cause.name === 'TypeError' || cause.message.includes('Failed to fetch')) {
          error = 'offline';
        } else {
          error = 'generic';
        }
      } else {
        error = 'generic';
      }
      set({
        error,
        loading: false,
      });
    }
  },

  selectVersion: (version: string) => set({ selectedVersion: version }),

  closeDialog: () => set({ dialogOpen: false }),

  openDialog: () => {
    set({ dialogOpen: true });
    if (get().releaseNotes.length === 0) {
      get().fetchReleaseNotes();
    } else if (get().selectedVersion === null) {
      set({ selectedVersion: get().releaseNotes[0]?.tag_name ?? null });
    }
  },
}));
