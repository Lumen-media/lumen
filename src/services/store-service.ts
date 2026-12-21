import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { toast } from 'sonner';
import { ipc } from '@/lib/ipc';
import { loadModule, unloadModule } from '@/modules/injector';
import { useModuleStore } from '@/modules/store';
import type { ModuleManifest, ModuleRecord } from '@/modules/types';

export interface StoreAuthor {
  name: string;
  url: string;
}

export interface StoreCatalogModule {
  id: string;
  name: string;
  tagline?: string;
  description?: string;
  tags: string[];
  author: StoreAuthor;
  license?: string;
  repo: string;
  icon?: string;
  cover?: string;
  lumenVerified?: boolean;
  status: string;
  approvedAt?: string;
}

export interface StoreCatalog {
  schemaVersion: number;
  generatedAt?: string;
  modules: StoreCatalogModule[];
}

export interface StoreCatalogResponse {
  catalog: StoreCatalog;
  stale: boolean;
  cached: boolean;
}

export interface StoreReleaseAsset {
  name: string;
  browserDownloadUrl: string;
  size: number;
}

export interface StoreRelease {
  tagName: string;
  publishedAt?: string;
  assets: StoreReleaseAsset[];
}

export interface StoreReleaseResponse {
  release: StoreRelease | null;
  stale: boolean;
  cached: boolean;
  notFound: boolean;
}

export interface StoreReadmeResponse {
  content: string;
  resolvedLocale: string;
  stale: boolean;
  cached: boolean;
}

export interface StoreInstallResult {
  manifest: ModuleManifest;
  source: string;
  enabled: boolean;
}

/** A module the startup pass upgraded, as returned by `store_update_installed`. */
export interface StoreModuleUpdate {
  previousVersion: string;
  module: StoreInstallResult;
}

export type StoreProgressPhase = 'downloading' | 'installing' | 'done' | 'error';

export interface StoreDownloadProgressPayload {
  key: string;
  phase: string;
  progress: number;
}

class StoreService {
  async fetchCatalog(): Promise<StoreCatalogResponse> {
    return ipc('store_fetch_catalog');
  }

  async getRelease(repo: string, force = false): Promise<StoreReleaseResponse> {
    return ipc('store_get_release', { repo, force });
  }

  async getReadme(
    repo: string,
    locale?: string,
    branch?: string
  ): Promise<StoreReadmeResponse | null> {
    return ipc('store_get_readme', {
      repo,
      locale: locale ?? null,
      branch: branch ?? null,
    });
  }

  async getManifest(repo: string, branch?: string): Promise<ModuleManifest | null> {
    return ipc('store_get_manifest', {
      repo,
      branch: branch ?? null,
    });
  }

  async downloadModule(repo: string, tag: string): Promise<string> {
    return ipc('store_download_module', { repo, tag });
  }

  async installModule(repo: string, tag: string): Promise<StoreInstallResult> {
    return ipc('store_install', { repo, tag });
  }

  async updateInstalledModules(): Promise<StoreModuleUpdate[]> {
    return ipc('store_update_installed');
  }

  onDownloadProgress(callback: (payload: StoreDownloadProgressPayload) => void): UnlistenFn {
    const promise = listen<StoreDownloadProgressPayload>('store:download-progress', (event) =>
      callback(event.payload)
    );
    return () => {
      void promise.then((fn) => fn());
    };
  }
}

export const storeService = new StoreService();

const CATALOG_RAW_BASE = 'https://raw.githubusercontent.com/Lumen-media/community-modules/main';

const GITHUB_BLOB_RE = /^https:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/;

function toRawGitHubUrl(url: string): string {
  const match = GITHUB_BLOB_RE.exec(url);
  if (match) {
    return `https://raw.githubusercontent.com/${match[1]}/${match[2]}/${match[3]}/${match[4]}`;
  }
  return url;
}

export function catalogAssetUrl(path?: string): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return toRawGitHubUrl(path);
  return `${CATALOG_RAW_BASE}/${path.replace(/^\/+/, '')}`;
}

export function authorAvatarUrl(authorName: string, size = 64): string {
  return `https://github.com/${encodeURIComponent(authorName)}.png?size=${size}`;
}

/** Adds a `v` prefix unless the version already carries one. */
export function formatVersion(version: string): string {
  return /^v/i.test(version) ? version : `v${version}`;
}

function parseVersion(tag: string): number[] {
  const core = tag.replace(/^v/i, '').split('-')[0];
  return core.split('.').map((part) => Number.parseInt(part, 10) || 0);
}

export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x - y;
  }
  return 0;
}

let autoUpdateStarted = false;

/**
 * Updates store-installed modules that have a newer release, once per app run.
 *
 * Loaded modules are unloaded, re-registered with the new manifest and loaded
 * again so the new code takes effect right away; modules the user disabled are
 * only refreshed on disk. Best-effort: a failed check or reload is logged and
 * never blocks the app or the other modules.
 */
export async function autoUpdateInstalledModules(): Promise<void> {
  if (autoUpdateStarted) return;
  autoUpdateStarted = true;

  let updates: StoreModuleUpdate[];
  try {
    updates = await storeService.updateInstalledModules();
  } catch (error) {
    console.error('[modules] startup update check failed:', error);
    toast.error('Failed to check for module updates. Please check your network connection.', { duration: Infinity });
    return;
  }

  for (const update of updates) {
    const { manifest } = update.module;
    const store = useModuleStore.getState();
    const record = store.modules.get(manifest.id);
    if (!record) continue;

    if (!update.module.enabled) {
      store.registerModule({ ...record, manifest });
      continue;
    }

    try {
      await unloadModule(manifest.id);
      useModuleStore.getState().registerModule({
        manifest,
        status: 'loading',
        errorCount: 0,
        source: 'store',
      });
      await loadModule(manifest);
    } catch (error) {
      console.error(`[modules] failed to reload ${manifest.id} after updating:`, error);
      toast.error(`Failed to reload module ${manifest.id} after update. Please check logs for details.`, { duration: Infinity });
    }
  }
}

export async function installModuleFromStore(
  repo: string,
  tag: string,
  expectedId: string
): Promise<StoreInstallResult> {
  const store = useModuleStore.getState();
  const existed = store.modules.has(expectedId);
  const result = await storeService.installModule(repo, tag);

  if (existed) {
    await unloadModule(expectedId);
    store.registerModule({
      manifest: result.manifest,
      status: result.enabled ? 'loading' : 'disabled',
      errorCount: 0,
      source: result.source as ModuleRecord['source'],
    });
    if (result.enabled) await loadModule(result.manifest);
  }

  return result;
}
