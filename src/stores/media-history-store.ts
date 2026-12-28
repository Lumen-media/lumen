import { create } from 'zustand';

export interface MediaHistoryDialogState {
  isOpen: boolean;
  open: () => void;
  close: () => void;
}

export const useMediaHistoryStore = create<MediaHistoryDialogState>((set) => ({
  isOpen: false,
  open: () => set({ isOpen: true }),
  close: () => set({ isOpen: false }),
}));