import { getSetting, saveSetting } from '@/services/db';
import { historyService } from '@/services/history-service';

/** Default retention: 60 days */
export const DEFAULT_RETENTION_DAYS = 60;

/** Supported retention options in days */
export const RETENTION_OPTIONS: Array<{ value: number | null; label: string }> = [
  { value: null, label: 'Off' },
  { value: 30, label: '30 days' },
  { value: 60, label: '60 days' },
  { value: 90, label: '90 days' },
  { value: 180, label: '180 days' },
];

/** Setting key for retention days */
const RETENTION_SETTING_KEY = 'history_retention_days';

/** Get the current retention setting (null = off) */
export async function getRetentionDays(): Promise<number | null> {
  const stored = await getSetting(RETENTION_SETTING_KEY);
  if (stored === 'null') return null;
  if (!stored) return DEFAULT_RETENTION_DAYS;
  const parsed = Number(stored);
  return Number.isNaN(parsed) ? DEFAULT_RETENTION_DAYS : parsed;
}

/** Set the retention days */
export async function setRetentionDays(days: number | null): Promise<void> {
  if (days === null) {
    await saveSetting(RETENTION_SETTING_KEY, 'null');
  } else {
    await saveSetting(RETENTION_SETTING_KEY, String(days));
  }
}

/** Get milliseconds threshold for the current retention setting */
export async function getRetentionThresholdMs(): Promise<number | null> {
  const days = await getRetentionDays();
  if (days === null) return null;
  return Date.now() - days * 24 * 60 * 60 * 1000;
}

/**
 * Runs the retention purge: deletes entries older than the configured
 * retention threshold. Returns the number of purged entries.
 */
export async function runRetentionPurge(): Promise<number> {
  const threshold = await getRetentionThresholdMs();
  if (threshold === null) return 0;
  return await historyService.purgeHistory(threshold);
}
