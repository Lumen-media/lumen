import type { Hotkey, HotkeySequence } from '@tanstack/hotkeys';

declare module '@tanstack/hotkeys' {
  interface HotkeyMeta {
    group?: string;
  }
}

export type ShortcutScope =
  | 'global'
  | 'editor'
  | 'media-window'
  | 'overlay-window'
  | 'markdown-presentation';

export interface ShortcutGate {
  presenter: boolean;
}

export interface ShortcutDefinition {
  id: string;
  keys: Hotkey[];
  name: string;
  description?: string;
  group: string;
  scope: ShortcutScope;
  enabled?: boolean | ((gates: ShortcutGate) => boolean);
  action?: () => void;
}

/** Converts a Hotkey to a display string */
export function hotkeyToString(hotkey: Hotkey): string {
  if (isHotkeySequence(hotkey)) {
    // It's a sequence, join with space
    return hotkey.join(' ');
  }
  return hotkey as string;
}

function isHotkeySequence(hotkey: Hotkey): hotkey is HotkeySequence {
  return Array.isArray(hotkey);
}
