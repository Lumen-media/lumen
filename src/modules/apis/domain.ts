import { emit, listen } from '@tauri-apps/api/event';
import { WebviewWindow } from '@tauri-apps/api/webviewWindow';
import type React from 'react';
import type { Background } from '@/backgrounds/types';
import { encodeBackgroundUri, mediaSrcOf } from '@/backgrounds/uri';
import { ipc } from '@/lib/ipc';
import { lumenUrl } from '@/services/lumen-url';
import { lyricService } from '@/services/lyric-service';
import { mediaDbService } from '@/services/media-db-service';
import type { Profile } from '@/services/profile-service';
import { usePlayerStore } from '@/stores/player-store';
import { useProfileStore } from '@/stores/profile-store';
import { useQueueEntriesStore } from '@/stores/queue-entries-store';
import { useQueueStore } from '@/stores/queue-store';
import { ACCENT_PRESETS } from '@/stores/theme-store';
import { useModuleStore } from '../store';
import type {
  LibraryHostAPI,
  LyricsHostAPI,
  MediaItem,
  MediaRef,
  OverlayHostAPI,
  PlayerHostAPI,
  PresentationHostAPI,
  MediaType as PublicMediaType,
  QueueHostAPI,
  StageBackdropChangeDetail,
  SurfaceHostAPI,
  SurfaceWindowOptions,
  ThemeAddInput,
  ThemeAddResult,
  ThemeRef,
  ThemesHostAPI,
} from '../types';
import { globalBus } from './bus';

function stripExt(name: string) {
  return name.replace(/\.[^/.]+$/, '');
}

function toThemeRef(profile?: Profile): ThemeRef {
  const preset = ACCENT_PRESETS.find((a) => a.id === profile?.accentId);
  return {
    id: profile?.id ?? 'default',
    name: profile?.name ?? 'Default',
    colorMode: profile?.colorMode ?? 'dark',
    accentId: profile?.accentId ?? 'cyan',
    accentHex: preset?.hex,
    language: profile?.language,
  };
}

/** Lyrics library reads and transport control. Backed by the media database. */
export function createLyricsHostAPI(): LyricsHostAPI {
  return {
    async list(query) {
      const term = query?.search?.trim();
      const hits = term
        ? await mediaDbService.search(term, { mediaType: 'lyrics', fullContent: true, limit: 100 })
        : await mediaDbService.listByType('lyrics', 200);
      return hits.map((h) => ({
        id: String(h.id),
        title: stripExt(h.name),
        artist: h.artist ?? undefined,
      }));
    },
    async get(id) {
      const numId = Number(id);
      if (!Number.isFinite(numId)) return null;
      const hit = await mediaDbService.getById(numId);
      if (hit?.mediaType !== 'lyrics') return null;
      const data = await lyricService.load(hit.path);
      return {
        id,
        title: data.metadata.name || stripExt(hit.name),
        artist: data.metadata.author || hit.artist || undefined,
        slides: data.slides.map((slide, index) => ({
          index,
          text: slide.lines.join('\n'),
        })),
      };
    },
    currentSlide() {
      const store = usePlayerStore.getState();
      if (!store.currentLyricPath || store.currentLyricTotalSlides <= 0) return null;

      return {
        index: store.currentLyricSlideIndex,
        text: '',
      };
    },
    advance() {
      globalBus.emit('lyrics:advance');
    },
    back() {
      globalBus.emit('lyrics:back');
    },
  };
}

/**
 * Live queue: writes, transport and trigger registration.
 *
 * Read methods are not wired yet — `items()` returns `[]` and
 * `currentIndex()` returns `-1`. Use `state()` and `onChange` instead.
 */
export function createQueueHostAPI(): QueueHostAPI {
  return {
    items() {
      return [];
    },
    currentIndex() {
      return -1;
    },
    add(item, position) {
      globalBus.emit('queue:add', { item, position });
    },
    remove(id) {
      globalBus.emit('queue:remove', { id });
    },
    reorder(fromIndex, toIndex) {
      globalBus.emit('queue:reorder', { fromIndex, toIndex });
    },
    shuffle() {
      globalBus.emit('queue:shuffle');
    },
    markPlayed(id) {
      globalBus.emit('queue:markPlayed', { id });
    },
    state() {
      return { items: [], currentIndex: null };
    },
    onChange(handler) {
      return globalBus.on('queue:changed', handler);
    },
    next() {
      const result = useQueueEntriesStore
        .getState()
        .advanceQueue(usePlayerStore.getState().currentFilePath);
      if (result.type === 'play') {
        void usePlayerStore.getState().loadFile(result.path);
      }
    },
    previous() {
      globalBus.emit('queue:previous');
    },
    goTo(index) {
      globalBus.emit('queue:goTo', { index });
    },
    registerTrigger(spec) {
      const dispose = useModuleStore.getState().registerQueueTrigger(spec);
      return { dispose };
    },
    registerAction(spec) {
      const dispose = useModuleStore.getState().registerQueueAction(spec);
      return { dispose };
    },
    addTrigger(triggerId, config) {
      const id = crypto.randomUUID();
      const entry = {
        kind: 'trigger' as const,
        id,
        inst: { id, triggerId, config, showLabel: true, played: false },
      };
      const store = useQueueEntriesStore.getState();
      store.setEntries([...store.entries, entry]);
    },
    async addUrl(input) {
      // Playlists: the module sends only the playlist URL/ID — the host
      // expands it (yt-dlp) and enqueues the videos one by one.
      const playlistUrl = input.playlistUrl ?? (input.playlistId ? `https://www.youtube.com/playlist?list=${input.playlistId}` : undefined);
      if (playlistUrl) {
        await useQueueStore.getState().addPlaylistToQueue(playlistUrl);
        return;
      }
      if (!input.url) return;
      if (input.position === 'next') {
        await useQueueStore.getState().playUrlNext(input.url, input.duration);
        return;
      }
      await useQueueStore.getState().addUrlToQueue(input.url, input.duration);
    },
  };
}

/** Indexed media library: search, metadata and thumbnails. */
export function createLibraryHostAPI(): LibraryHostAPI {
  return {
    async list(type, query) {
      const mediaType = type as 'audio' | 'video' | 'image' | undefined;
      const hits = query?.trim()
        ? await mediaDbService.search(query.trim(), { mediaType, limit: 200 })
        : mediaType
          ? await mediaDbService.listByType(mediaType, 500)
          : await mediaDbService.searchMulti('', {
              mediaTypes: ['audio', 'video', 'image'],
              limitPerGroup: 200,
            });
      return hits.map<MediaRef>((h) => ({
        id: String(h.id),
        path: h.path,
        name: h.name,
        type: h.mediaType as PublicMediaType,
      }));
    },
    async get(id) {
      const numId = Number(id);
      if (!Number.isFinite(numId)) return null;
      const hit = await mediaDbService.getById(numId);
      if (!hit) return null;
      return {
        id: String(hit.id),
        path: hit.path,
        name: hit.name,
        type: hit.mediaType as PublicMediaType,
        duration: hit.duration ?? undefined,
        size: 0,
        modifiedAt: new Date(hit.modifiedAt).toISOString(),
      } satisfies MediaItem;
    },
    async metadata(_path) {
      return {};
    },
    async thumbnail(path, size) {
      if (!path) return '';
      return lumenUrl(path, { w: size ?? 200 });
    },
    async addUrl(input) {
      // Playlists: the host expands the playlist into a virtual library folder
      // (sanitized playlist title at root level, no physical directory) containing all videos.
      if (input.playlistUrl) {
        await mediaDbService.insertPlaylist(input.playlistUrl);
        return {
          id: input.playlistUrl,
          path: input.playlistUrl,
          name: input.playlistUrl,
          type: input.type,
        };
      }
      const file = await mediaDbService.insertUrlMedia(input.url, { duration: input.duration });
      if (input.playNext) {
        await useQueueStore.getState().playNext(file);
      } else if (input.addToQueue) {
        await useQueueStore.getState().addToQueue(file);
      }
      return {
        id: file.path,
        path: file.path,
        name: file.name,
        type: input.type,
      };
    },
  };
}

/** Audio transport for the active track. */
export function createPlayerHostAPI(): PlayerHostAPI {
  return {
    current() {
      const store = usePlayerStore.getState();
      const path = store.currentFilePath ?? store.currentImagePath;
      if (!path) return null;

      return {
        id: path,
        path,
        title: store.localTitle || stripExt(path.split(/[\\/]/).pop() ?? path),
        artist: store.localArtist || undefined,
      };
    },
    state() {
      const store = usePlayerStore.getState();
      if (store.currentImagePath) return 'paused';
      if (store.currentFilePath) return store.isPlaying ? 'playing' : 'paused';
      return 'idle';
    },
    play(track) {
      if (!track) return;
      const path = typeof track === 'string' ? track : track.path;
      if (path) void usePlayerStore.getState().loadFile(path);
    },
    pause() {
      globalBus.emit('player:pause');
    },
    seek(seconds) {
      globalBus.emit('player:seek', { seconds });
    },
    volume(value) {
      if (value !== undefined) {
        globalBus.emit('player:volume', { value });
      }
      return 1;
    },
    next() {
      globalBus.emit('player:next');
    },
    prev() {
      globalBus.emit('player:prev');
    },
  };
}

listen('module:presenter-window-closed', () => {
  useModuleStore.getState().clearPresenter();
  globalBus.emit('presentation:clear');
}).catch(() => {});

listen<StageBackdropChangeDetail>('stage-backdrop-change', (event) => {
  globalBus.emit('stage:backdrop-change', event.payload);
}).catch(() => {});

listen('module:overlay-window-closed', () => {
  overlayViewId = null;
  overlayProps = undefined;
  restoreMainAfterOverlay().catch(() => {});
  globalBus.emit('overlay:clear');
}).catch(() => {});

listen<{ moduleId: string; panelId?: string }>('module:surface-window-closed', (event) => {
  const state = useModuleStore.getState().getSurfaceWindow(event.payload.moduleId);
  useModuleStore.getState().clearSurfaceWindow(event.payload.moduleId);
  globalBus.emit('surface:window-closed', {
    moduleId: event.payload.moduleId,
    panelId: event.payload.panelId ?? state?.panelId,
  });
}).catch(() => {});

listen<{ viewId: string; props: unknown }>('module:surface-presenter-project', (event) => {
  useModuleStore.getState().projectPanel(event.payload.viewId, event.payload.props);
  globalBus.emit('presentation:project', event.payload);
  ensureMediaWindow()
    .then(() => {
      return emit('module:presenter-project', event.payload);
    })
    .catch(() => {});
}).catch(() => {});

listen('module:surface-presenter-clear', () => {
  useModuleStore.getState().clearPresenter();
  globalBus.emit('presentation:clear');
  emit('module:presenter-clear').catch(() => {});
}).catch(() => {});

let overlayViewId: string | null = null;
let overlayProps: unknown;

function syncOverlayProjection() {
  if (!overlayViewId) return;
  emit('module:overlay-project', { viewId: overlayViewId, props: overlayProps }).catch(() => {});
}

listen('module:overlay-ready', () => {
  syncOverlayProjection();
  setTimeout(syncOverlayProjection, 100);
  setTimeout(syncOverlayProjection, 400);
}).catch(() => {});

listen('module:presenter-ready', () => {
  const { presenterViewId, presenterProps } = useModuleStore.getState();
  if (!presenterViewId) return;

  emit('module:presenter-project', { viewId: presenterViewId, props: presenterProps }).catch(
    () => {}
  );
  setTimeout(() => {
    emit('module:presenter-project', { viewId: presenterViewId, props: presenterProps }).catch(
      () => {}
    );
  }, 100);
  setTimeout(() => {
    emit('module:presenter-project', { viewId: presenterViewId, props: presenterProps }).catch(
      () => {}
    );
  }, 400);
}).catch(() => {});

let mainHiddenForOverlay = false;

async function hideMainForOverlay() {
  if (mainHiddenForOverlay) return;
  const main = await WebviewWindow.getByLabel('main').catch(() => null);
  if (!main) return;
  const ok = await main
    .hide()
    .then(() => true)
    .catch(() => false);
  if (ok) mainHiddenForOverlay = true;
}

async function restoreMainAfterOverlay() {
  if (!mainHiddenForOverlay) return;
  mainHiddenForOverlay = false;
  const main = await WebviewWindow.getByLabel('main').catch(() => null);
  if (!main) return;
  await main.unminimize().catch(() => {});
  await main.show().catch(() => {});
  await main.setFocus().catch(() => {});
}

async function ensureOverlayWindow() {
  let win = await WebviewWindow.getByLabel('module-overlay-window').catch(() => null);
  if (!win) {
    await ipc('create_overlay_window', {
      label: 'module-overlay-window',
      title: 'Module Overlay',
      route: '/module-overlay-window',
    }).catch(() => {});

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      listen('module:overlay-ready', () => {
        finish();
      })
        .then((unlisten) => {
          setTimeout(() => {
            unlisten();
            finish();
          }, 8000);
        })
        .catch(() => finish());
    });

    win = await WebviewWindow.getByLabel('module-overlay-window').catch(() => null);
    if (win) {
      await win.show().catch(() => {});
      await hideMainForOverlay();
      applyOverlayWindowOptions(win, overlayProps);
      syncOverlayProjection();
      return { created: true };
    }
    return { created: true };
  }

  const visible = await win.isVisible().catch(() => false);
  if (!visible) await win.show().catch(() => {});
  if (!visible) await hideMainForOverlay();
  applyOverlayWindowOptions(win, overlayProps);
  syncOverlayProjection();
  return { created: false };
}

function applyOverlayWindowOptions(win: WebviewWindow, props: unknown) {
  const cfg = (
    props as { windowConfig?: { maximized?: boolean; fullscreen?: boolean } } | undefined
  )?.windowConfig;
  if (!cfg) return;
  if (cfg.maximized || cfg.fullscreen) {
    win.maximize().catch(() => {});
  }
}
function surfaceWindowLabel(moduleId: string) {
  return `surface-${moduleId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
}

function syncSurfaceProjection(moduleId: string): Promise<void> {
  const state = useModuleStore.getState().getSurfaceWindow(moduleId);
  if (!state) return Promise.resolve();
  const label = surfaceWindowLabel(moduleId);
  return ipc('set_surface_state', {
    label,
    stateJson: JSON.stringify(state),
  }).catch(() => {});
}

const surfaceWindowInflight = new Map<string, Promise<{ created: boolean }>>();

/**
 * Mirrors the default applied by `create_surface_window`: a module only picks
 * the size when it provides both dimensions, otherwise the window opens
 * maximized so the OS keeps it inside the work area.
 */
function wantsMaximized(options?: SurfaceWindowOptions): boolean {
  if (options?.fullscreen === true) return true;
  if (options?.maximized !== undefined) return options.maximized;
  return true;
}

async function applySurfaceWindowOptions(win: WebviewWindow, options?: SurfaceWindowOptions) {
  if (options?.title) await win.setTitle(options.title).catch(() => {});
  if (options?.decorations !== undefined)
    await win.setDecorations(options.decorations).catch(() => {});
  if (options?.resizable !== undefined) await win.setResizable(options.resizable).catch(() => {});
  if (wantsMaximized(options)) await win.maximize().catch(() => {});
}

async function ensureSurfaceWindow(moduleId: string, options?: SurfaceWindowOptions) {
  const label = surfaceWindowLabel(moduleId);
  const existing = surfaceWindowInflight.get(label);
  if (existing) return existing;

  const task = (async () => {
    let win = await WebviewWindow.getByLabel(label).catch(() => null);

    if (!win) {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let finish = () => {};

      const readyPromise = new Promise<void>((resolve) => {
        finish = () => {
          if (settled) return;
          settled = true;
          if (timer) clearTimeout(timer);
          resolve();
        };
      });

      const unlisten = await listen<{ label: string }>('module:surface-ready', (event) => {
        if (event.payload.label === label) finish();
      }).catch(() => () => {});

      timer = setTimeout(finish, 8000);

      await ipc('create_surface_window', {
        label,
        title: options?.title ?? 'Module Window',
        route: '/module-surface-window',
        options,
      }).catch(() => {});

      await readyPromise;
      unlisten();

      win = await WebviewWindow.getByLabel(label).catch(() => null);
      if (win) {
        await win.show().catch(() => {});
        // Maximize after showing: the flag set on a hidden window does not
        // always stick on Windows/WebView2.
        if (wantsMaximized(options)) await win.maximize().catch(() => {});
        await win.setFocus().catch(() => {});
      }
      return { created: true };
    }

    await applySurfaceWindowOptions(win, options);
    const visible = await win.isVisible().catch(() => false);
    if (!visible) await win.show().catch(() => {});
    await win.setFocus().catch(() => {});
    await syncSurfaceProjection(moduleId);
    return { created: false };
  })().finally(() => {
    surfaceWindowInflight.delete(label);
  });

  surfaceWindowInflight.set(label, task);
  return task;
}

/** Projects a module view into the presenter window. */
export function createPresentationHostAPI(): PresentationHostAPI {
  let openedByModule = false;

  return {
    state() {
      return useModuleStore.getState().presenterViewId ? 'live' : 'idle';
    },
    onStateChange(handler) {
      const onProject = globalBus.on('presentation:project', () => handler('live'));
      const onClear = globalBus.on('presentation:clear', () => handler('idle'));
      return {
        dispose() {
          onProject.dispose();
          onClear.dispose();
        },
      };
    },
    project(viewId, props) {
      const isFirstProject = useModuleStore.getState().presenterViewId === null;
      useModuleStore.getState().projectPanel(viewId, props);
      globalBus.emit('presentation:project', { viewId, props });
      ensureMediaWindow()
        .then(({ created }) => {
          if (isFirstProject && created) openedByModule = true;
          return emit('module:presenter-project', { viewId, props });
        })
        .catch(() => {});
    },
    requestPresenterControls() {
      useModuleStore.getState().requestPresenterControls();
    },
    controls: {
      slides(components: React.ComponentType[]) {
        useModuleStore.getState().setPresenterControlSlides(components);
      },
    },
    clear() {
      useModuleStore.getState().clearPresenter();
      globalBus.emit('presentation:clear');
      emit('module:presenter-clear').catch(() => {});
      if (openedByModule) {
        openedByModule = false;
        const { currentFilePath, currentLyricPath, currentImagePath } = usePlayerStore.getState();
        if (currentFilePath || currentLyricPath || currentImagePath) return;
        WebviewWindow.getByLabel('media-window')
          .then((w) => w?.close())
          .catch(() => {});
      }
    },
    isWindowOpen() {
      return useModuleStore.getState().presenterViewId !== null;
    },
  };
}

/**
 * Opens a dedicated window for one `surface.window` panel.
 *
 * `moduleId` scopes the panel lookup, so only this module's panels can be
 * promoted to a window.
 */
export function createSurfaceHostAPI(moduleId: string): SurfaceHostAPI {
  return {
    state() {
      return useModuleStore.getState().getSurfaceWindow(moduleId) ? 'live' : 'idle';
    },
    onStateChange(handler) {
      const onOpen = globalBus.on<{ moduleId: string }>('surface:window-opened', (payload) => {
        if (payload.moduleId === moduleId) handler('live');
      });
      const onClose = globalBus.on<{ moduleId: string }>('surface:window-closed', (payload) => {
        if (payload.moduleId === moduleId) handler('idle');
      });
      return {
        dispose() {
          onOpen.dispose();
          onClose.dispose();
        },
      };
    },
    async openWindow(panelId, props, options) {
      useModuleStore.getState().openSurfaceWindow(moduleId, panelId, props, options);
      globalBus.emit('surface:window-opened', { moduleId, panelId });
      await syncSurfaceProjection(moduleId);
      await ensureSurfaceWindow(moduleId, options);
      const label = surfaceWindowLabel(moduleId);
      try {
        const w = await WebviewWindow.getByLabel(label);
        if (w) {
          await w.setFocus().catch(() => {});
        }
      } catch {
        /* ignore */
      }
    },
    clear() {
      const state = useModuleStore.getState().getSurfaceWindow(moduleId);
      useModuleStore.getState().clearSurfaceWindow(moduleId);
      globalBus.emit('surface:window-closed', { moduleId, panelId: state?.panelId });
      emit('module:surface-clear', { moduleId }).catch(() => {});
      WebviewWindow.getByLabel(surfaceWindowLabel(moduleId))
        .then((w) => w?.close())
        .catch(() => {});
    },
    isWindowOpen() {
      return useModuleStore.getState().getSurfaceWindow(moduleId) !== null;
    },
  };
}

/** Projects a module view into the always-on-top overlay window. */
export function createOverlayHostAPI(): OverlayHostAPI {
  return {
    state() {
      return overlayViewId ? 'live' : 'idle';
    },
    onStateChange(handler) {
      const onProject = globalBus.on('overlay:project', () => handler('live'));
      const onClear = globalBus.on('overlay:clear', () => handler('idle'));
      return {
        dispose() {
          onProject.dispose();
          onClear.dispose();
        },
      };
    },
    project(viewId, props) {
      overlayViewId = viewId;
      overlayProps = props;
      globalBus.emit('overlay:project', { viewId, props });
      ensureOverlayWindow().catch(() => {});
    },
    clear() {
      overlayViewId = null;
      overlayProps = undefined;
      globalBus.emit('overlay:clear');
      emit('module:overlay-clear').catch(() => {});
      restoreMainAfterOverlay().catch(() => {});
      WebviewWindow.getByLabel('module-overlay-window')
        .then((w) => w?.close())
        .catch(() => {});
    },
    isWindowOpen() {
      return overlayViewId !== null;
    },
  };
}

async function ensureMediaWindow() {
  let win = await WebviewWindow.getByLabel('media-window').catch(() => null);
  if (!win) {
    await ipc('create_window', { label: 'media-window', title: 'Media Player' }).catch(() => {});

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      listen('module:presenter-ready', () => {
        finish();
      })
        .then((unlisten) => {
          setTimeout(() => {
            unlisten();
            finish();
          }, 500);
        })
        .catch(() => finish());
    });

    win = await WebviewWindow.getByLabel('media-window').catch(() => null);
    if (win) {
      await win.show().catch(() => {});
      await win.setFullscreen(true).catch(() => {});
    }
    return { created: true };
  }

  const visible = await win.isVisible().catch(() => false);
  if (!visible) await win.show().catch(() => {});
  await win.setFullscreen(true).catch(() => {});
  return { created: false };
}

/**
 * Theme switching and background management.
 *
 * `moduleId` is the owner recorded for backgrounds this module imports, so
 * they can be traced back if a user needs to remove one.
 */
export function createThemesHostAPI(moduleId: string): ThemesHostAPI {
  const pendingBackgrounds = new Map<string, Promise<ThemeAddResult>>();

  return {
    current() {
      const { profiles, activeProfileId } = useProfileStore.getState();
      const profile = profiles.find((item) => item.id === activeProfileId);

      return toThemeRef(profile);
    },
    list() {
      return useProfileStore.getState().profiles.map(toThemeRef);
    },
    apply(id) {
      useProfileStore.getState().setActiveProfile(id);
    },
    onChange(handler) {
      let lastKey: string | null = null;

      const keyOf = (profile?: Profile) =>
        profile
          ? `${profile.id}:${profile.colorMode}:${profile.accentId}:${profile.language ?? ''}`
          : '';

      const fire = () => {
        const { profiles, activeProfileId } = useProfileStore.getState();
        const profile = profiles.find((p) => p.id === activeProfileId);
        const key = keyOf(profile);
        if (key === lastKey) return;
        lastKey = key;
        handler(toThemeRef(profile));
      };

      const unsub = useProfileStore.subscribe(fire);
      fire();

      return {
        dispose() {
          unsub();
        },
      };
    },
    addBackground(input: ThemeAddInput): Promise<ThemeAddResult> {
      const key = JSON.stringify(input);
      const pending = pendingBackgrounds.get(key);
      if (pending) return pending;

      const promise = ipc('module_theme_add', { moduleId, input }).finally(() => {
        pendingBackgrounds.delete(key);
      });
      pendingBackgrounds.set(key, promise);
      return promise;
    },
    async defaultBackground() {
      const { profiles, activeProfileId } = useProfileStore.getState();
      const profileBg = profiles.find((p) => p.id === activeProfileId)?.defaultBackground;
      if (!profileBg) return null;

      // Generators travel as a `lumen-bg://` URI: modules need a `src` they can
      // keep and echo back, and the host renders it from that string.
      if (profileBg.type === 'generator') {
        return {
          src: encodeBackgroundUri(profileBg),
          type: 'generator' as const,
          name: profileBg.name,
        };
      }

      const src = mediaSrcOf(profileBg);
      if (!src || src.startsWith('blob:') || src.startsWith('http') || src.startsWith('data:')) {
        return { src: src ?? '', type: profileBg.type, name: profileBg.name };
      }

      return { src: lumenUrl(src), type: profileBg.type, name: profileBg.name };
    },
    onDefaultBackgroundChange(handler) {
      let lastSrc: string | null = null;

      const toRef = (bg: Background | null) => {
        if (!bg) return null;
        if (bg.type === 'generator') {
          return { src: encodeBackgroundUri(bg), type: 'generator' as const, name: bg.name };
        }
        const src = bg.src;
        return { src, type: bg.type, name: bg.name };
      };

      const fire = (bg: Background | null) => {
        const ref = toRef(bg);
        if (!ref) {
          handler(null);
          return;
        }
        if (ref.type === 'generator') {
          handler(ref);
          return;
        }
        const src = ref.src;
        if (!src || src.startsWith('blob:') || src.startsWith('http') || src.startsWith('data:')) {
          handler(ref);
          return;
        }
        handler({ ...ref, src: lumenUrl(src), thumb: lumenUrl(src, { w: 200 }) });
      };

      const unsub = useProfileStore.subscribe((state) => {
        const profile = state.profiles.find((p) => p.id === state.activeProfileId);
        const bg = profile?.defaultBackground ?? null;
        // The URI changes with the generator parameters, so a preset edit also
        // reaches modules as a background change.
        const key = toRef(bg)?.src ?? null;
        if (key === lastSrc) return;
        lastSrc = key;
        fire(bg);
      });

      const { profiles, activeProfileId } = useProfileStore.getState();
      const profile = profiles.find((p) => p.id === activeProfileId);
      const current = profile?.defaultBackground ?? null;
      const currentKey = toRef(current)?.src ?? null;
      if (currentKey) {
        lastSrc = currentKey;
        fire(current);
      }

      return {
        dispose() {
          unsub();
        },
      };
    },
  };
}
