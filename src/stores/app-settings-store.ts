import { create } from 'zustand';

export const MIN_ZOOM_LEVEL = 80;
export const MAX_ZOOM_LEVEL = 120;
export const DEFAULT_ZOOM_LEVEL = 100;

function clampZoomLevel(value: number) {
  return Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, Math.round(value)));
}

function readStoredZoomLevel() {
  const raw = localStorage.getItem('lumen-zoom-level');
  if (!raw) return DEFAULT_ZOOM_LEVEL;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampZoomLevel(parsed) : DEFAULT_ZOOM_LEVEL;
}

interface AppSettingsState {
  developerMode: boolean;
  setDeveloperMode: (value: boolean) => void;
  zoomLevel: number;
  setZoomLevel: (value: number) => void;
}

export const useAppSettingsStore = create<AppSettingsState>((set) => ({
  developerMode: localStorage.getItem('lumen-developer-mode') === 'true',
  setDeveloperMode: (value) => {
    localStorage.setItem('lumen-developer-mode', String(value));
    set({ developerMode: value });
  },
  zoomLevel: readStoredZoomLevel(),
  setZoomLevel: (value) => {
    const zoomLevel = clampZoomLevel(value);
    localStorage.setItem('lumen-zoom-level', String(zoomLevel));
    set({ zoomLevel });
  },
}));
