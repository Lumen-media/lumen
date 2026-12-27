import { formatForDisplay, detectPlatform } from '@tanstack/react-hotkeys';
import type { DisplayHotkey } from '@tanstack/hotkeys';
import { SHORTCUTS } from './default-shortcuts';

export function isMacPlatform(): boolean {
  return detectPlatform() === 'mac';
}

export function hotkeyDisplayTokens(hotkey: string): string[] {
  const formatted = formatForDisplay(hotkey as DisplayHotkey, { platform: isMacPlatform() ? 'mac' : 'windows' });
  return formatted.split(isMacPlatform() ? ' ' : '+');
}

export function formatShortcutForDisplay(hotkey: string): string {
  return formatForDisplay(hotkey as DisplayHotkey, { platform: isMacPlatform() ? 'mac' : 'windows' });
}

export function menuShortcut(id: string): string | undefined {
  const keys = SHORTCUTS.find((def) => def.id === id)?.keys[0];
  if (!keys) return undefined;
  return Array.isArray(keys) ? keys.join(' ') : (keys as string);
}

export function shortcutAction(id: string): (() => void) | undefined {
  return SHORTCUTS.find((def) => def.id === id)?.action;
}
