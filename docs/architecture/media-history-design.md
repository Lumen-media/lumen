# Media History — Design Document

> **Status:** DONE — Planning Phase (no implementation yet)
> **Author:** Gabriel Santos
> **Date:** 2026-12-27

---

## 1. Objective

Track **everything that is presented** (video, audio, slides, images, lyrics, playlists)
in a persisted history with:

- Automatic capture of every presentation event
- Filtering by category/type (and a date calendar)
- Retention policy (60 days default, configurable in v2)
- Ability to replay or inspect past content

**Note on i18n:** all UI strings are defined in the **centralized `lumen-locales` repo**. Keys are
written in **English** (source-of-truth) and translated to 5 languages (PT-BR, ES, FR, DE, EN).
The history dialog components must use `t()` with English keys defined in `lumen-locales/src/en.json`
(and equivalents for other languages). No local translation files are added to `lumen`.

The translation keys needed (to be added by the localization team in `lumen-locales`):

```jsonc
// en.json (source)
"mediaHistory.title": "History",
"mediaHistory.filter.all": "All",
"mediaHistory.filter.video": "Video",
"mediaHistory.filter.audio": "Audio",
"mediaHistory.filter.image": "Image",
"mediaHistory.filter.lyrics": "Lyrics",
"mediaHistory.filter.presentation": "Presentation",
"mediaHistory.filter.text": "Text",
"mediaHistory.filter.files": "Files",
"mediaHistory.search.placeholder": "Search history...",
"mediaHistory.calendar.range": "Date range",
"mediaHistory.calendar.presets.last7": "Last 7 days",
"mediaHistory.calendar.presets.last30": "Last 30 days",
"mediaHistory.calendar.presets.last90": "Last 90 days",
"mediaHistory.item.lastPlayed": "last played", // suffix for "há 2h"
"mediaHistory.item.replay": "Replay",
"mediaHistory.item.remove": "Remove",
"mediaHistory.item.removeConfirm": "Remove this entry from history?",
"mediaHistory.item.clearHistory": "Clear all history",
"mediaHistory.item.clearConfirm": "Are you sure you want to clear all history?",
"mediaHistory.dialog.empty": "No history yet. Present some media to get started.",
"mediaHistory.dialog.clear": "Clear history",
"mediaHistory.dialog.purgeNotice": "Old entries older than __days__ days are automatically removed."
```

**Responsibility:** The `MediaHistoryDialog.tsx` component uses `t()` for all visible strings.
No translation work in Phase 1 — only English keys are added to the central repo, translations
follow in the localization pipeline.

---

## 2. Data Model

### 2.1 Entry schema

```ts
export interface MediaHistoryEntry {
  id: string;              // crypto.randomUUID()
  mediaType: MediaType;    // 'video' | 'audio' | 'image' | 'lyrics' | 'presentation' | ...
  title: string;           // localTitle / fileName / URL title
  artist?: string;         // localArtist or metadata
  duration?: number;       // seconds, when known
  filePath?: string;       // local path or "action://..."
  originalUrl?: string;    // YouTube / remote URL
  slideIndex?: number;     // for lyrics / presentation — current slide at record time
  totalSlides?: number;    // for lyrics / presentation
  playedFor?: number;      // cumulative playback seconds (updates while playing)
  playCount: number;       // how many times this media was presented (deduped aggregate)
  firstPlayedAt: number;   // Unix ms — first time it was presented
  lastPlayedAt: number;    // Unix ms — most recent time it was presented (timeline sorts by this)
}
```

Notes:

- **One entry per media, not per presentation.** Re-presenting the same file/URL **upserts** the
  existing entry: `playCount += 1`, `lastPlayedAt = now`. This keeps the timeline clean —
  the user sees *how many times* something was shown and *when it was last shown*, instead of
  one row per playback.
- `mediaType` reuses the existing `MediaType` union from `src/services/types.ts`, excluding `'themes'` (not presentable in history).
- For **presentations**, the primary record is the *file load*; `slideIndex`/`totalSlides` track the last state.
- For **lyrics**, one entry per lyric *file*; slide changes do **not** create new entries (to avoid explosion).
- `playedFor` is the **accumulated total across all plays** (e.g. 3 plays × 40s = 120s), updated
  periodically with a debounce while playing.
- Identity/dedupe key: `filePath` when present, otherwise `originalUrl`. See §5.3.

### 2.2 Filters

```ts
export interface MediaHistoryFilters {
  mediaTypes?: Exclude<MediaType, 'themes'>[]; // video, audio, image, lyrics, presentation, text, files
  dateRange?: { from: number; to: number }; // Calendar range, max = now, min = firstPlayedAt of oldest item (or 7 days ago default)
  query?: string;
  sort?: 'newest' | 'oldest' | 'duration';
}
```

**Calendar requirement:** use the existing shadcn `RangeDatePicker` component
(`src/components/ui/range-date-picker.tsx`).

- **Default:** last 7 days (`now - 7 days` to `now`).
- **Maximum:** `to` is capped at `now` (no future dates).
- **Minimum:** `from` is capped at the `firstPlayedAt` of the oldest entry in the current filtered list
  (or 0 if list is empty). This prevents selecting a range before any history exists.
- **Presets:** quick buttons for "Last 7 days", "Last 30 days", "Last 90 days".

### 2.3 Retention

- **Default:** 60 days (user-confirmed).
- **Configurable (v2):** allow users to set retention to `30d` / `60d` / `90d` / `180d` (max 6 months).
- **Off (history forever):** optional setting to disable auto-purge entirely (storage warning if > X MB).
- Implemented as a background purge: on startup and/or every N hours, delete entries where
  `lastPlayedAt < now - retentionDays`.
- User confirmation for purge (toast: "Old history entries have been cleaned").
- Optional: manual delete of single entries or "clear all" via button/context menu.

---

## 3. Capture Points (where to record)

**Principle (user-decided): capture through the player store, not per-module.** Modules that use
the player already apply their media through `player-store` / `presentation-store`, so hooking
**the store actions** captures everything those modules present — including videos applied by
modules — with **zero changes in the modules themselves**. No per-module instrumentation, no
dependency on `stage-backdrop-change` payloads.

We record when media is **actually presented**, not when it is added to the queue.

### 3.1 Player store (`src/stores/player-store.ts`) — primary capture point

| Action | Event / Hook | What to record |
|--------|--------------|----------------|
| `loadFile(path)` | store action | `video` / `audio` entry with title/artist/duration/path |
| `presentLyric(path, startIndex?)` | store action | `lyrics` entry with filePath, slideIndex |
| `presentImage(path)` | store action | `image` entry with filePath |
| `play/pause/seek/next/prev` | optional | update `playedFor` (accumulate) — debounced |

Key detail: `loadFile` already emits `broadcastPlayerSync(get, 'load_url')` and events like
`load-lyric` / `load-image` / `presentation:load`. We hook **inside the store action** —
the single choke point through which every consumer (media window, modules, queue, replay)
passes. Because the store has full metadata (path, title, artist, duration), no payload
extensions elsewhere are needed.

### 3.2 Presentation store (`src/stores/presentation-store.ts`)

| Action | Event | What to record |
|--------|-------|----------------|
| `loadPresentation(filePath, fileName)` | `presentation:load` | `presentation` entry (one per file) |
| `setSlide(index)` | `presentation:set-slide` | update `slideIndex` on the existing entry (upsert, no new row) |
| `clearPresentation()` | `presentation:clear` | optional final sync of slideIndex |

### 3.3 Why not `stage-backdrop-change` as primary

`stage-backdrop-change` (`src/app/media-window.tsx`) does **not** include the file path in some
payloads (`media-window.tsx:133`, `:237`, `:270`, `:308`, `:444`) and would require extending the
payload everywhere plus a parallel listener. Since all presented media already flows through the
player/presentation stores, the store hooks cover module-driven and drag-drop flows too. The
event listener is therefore **dropped from v1** (revisit only if a flow is found that bypasses
both stores).

### 3.4 Strategy

1. **Only capture point:** store actions (`loadFile`, `presentLyric`, `presentImage` in
   player-store; `loadPresentation`, `setSlide` in presentation-store). Fire-and-forget calls to
   `mediaHistoryService.record(...)` — never block the presentation flow.
2. **Dedupe/upsert in Rust:** the JS side sends raw data; Rust decides insert vs update
   (`playCount += 1`, `lastPlayedAt = now`). No JS-side "last recorded path" guard needed.
3. **Debounce only for `playedFor`:** avoid DB writes on every play/pause tick — accumulate in
   memory (store) and flush every ~30s or on pause/stop/unload.

**Important:** avoid writing to the DB on every play/pause tick. Debounce updates to `playedFor`
(e.g. every 30s or on pause/stop); `record` itself happens only on actual load/transition.

---

## 4. Architecture

### 4.1 Where does history live?

**Decision (user): max logic in Rust.** Persist in the **existing SQLite** via a new Rust command
set, and keep **all business logic in Rust** — the JS side is a thin fire-and-forget caller:

- **Rust owns:** upsert/dedupe key resolution (`file_path` else `original_url`), `playCount`
  increment, `first/lastPlayedAt` handling, date-range/type/text filtering, sorting, retention
  purge, stats aggregation, and validation (e.g. ignore unknown `mediaType` values such as
  `themes`).
- **JS owns:** gathering metadata at capture points and debouncing `playedFor` in memory — no
  dedupe guards, no filter logic, no date math on the JS side.

Why: single source of truth, testable without a renderer, atomic SQL, and the UI/store layers stay
replaceable.

New Rust commands (add to `src-tauri/src/` + register in `lib.rs`):

```
history_record(entry_json) -> Result<HistoryRecordResult, String>
    // upsert: Rust resolves dedupe key, increments play_count, updates last_played_at.
    // Returns { id, inserted: bool, playCount }.
history_search(filters_json) -> Result<Vec<HistoryEntryRow>, String>
    // filtering (types, date range, query), sorting — all in SQL in Rust
history_update(id, patch_json) -> Result<(), String>      // for playedFor / slideIndex
history_delete(id) -> Result<(), String>
history_clear() -> Result<(), String>
history_purge(older_than_ms: i64) -> Result<usize, String>  // returns deleted count
history_stats() -> Result<HistoryStats, String>            // counts by type, total time, etc.
history_bounds() -> Result<{ oldest: i64, newest: i64 }, String>
    // min/max of last_played_at — feeds the calendar's min-date rule
  ```

### 4.2 Frontend store

```ts
// src/stores/media-history-store.ts
interface MediaHistoryStore {
  entries: MediaHistoryEntry[];
  filters: MediaHistoryFilters;
  bounds: { oldest: number; newest: number }; // feeds calendar min/max (from history_bounds)
  loading: boolean;
  load: (filters?: MediaHistoryFilters) => Promise<void>;
  setFilters: (f: MediaHistoryFilters) => void;
  refresh: () => Promise<void>;
}
```

- Use a **separate Zustand store** (not in player-store) to keep player concerns isolated.
- The store is a **read model** fed by `mediaHistoryService.search`/`history_bounds` — it does
  **not** own recording. Capture hooks in `player-store`/`presentation-store` call
  `mediaHistoryService.record(...)` directly (fire-and-forget), keeping the write path decoupled
  from the UI.
- All filter/date/bounds rules come from Rust (`history_search`, `history_bounds`); the store just
  passes filters through and holds the results.

### 4.3 Frontend service wrapper (mirrors `media-db-service.ts` pattern):

```ts
// src/services/media-history-service.ts
export interface MediaHistoryService {
  /** Upsert by filePath/originalUrl: increments playCount + updates lastPlayedAt, or inserts. */
  record(entry: Omit<MediaHistoryEntry, 'id' | 'playCount' | 'firstPlayedAt' | 'lastPlayedAt'>): Promise<void>;
  search(filters: MediaHistoryFilters): Promise<MediaHistoryEntry[]>;
  update(id: string, patch: Partial<MediaHistoryEntry>): Promise<void>; // playedFor / slideIndex
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
  purgeOlderThan(days: number): Promise<number>;
  stats(): Promise<MediaHistoryStats>;
}
export const mediaHistoryService = new MediaHistoryService();
```

### 4.4 Triggering from the UI (v1 dialog)

- Add a button in the **header** or via shortcut (`Ctrl/Cmd+Shift+H`) that opens the `HistoryDialog`.
- Implement `<HistoryDialog />` as a full-width `Dialog` with two panels:
  - **Left panel:** filters (`MediaHistoryFilters`) — type chips, search, calendar popover.
  - **Right panel:** `MediaHistoryList` — scrollable history entries.
- This bypasses the narrow aside panel issue while keeping capture/replay logic in the same
  stores. Migration to a dedicated `/history` route remains trivial (same store/service layers).

### 4.5 Backend documentation (Rust-first architecture)

**Philosophy:** no inline comments or redundant explanations. Use rustdoc with **separate markdown files**
in `docs/rust/` and import as modules. Clean architecture:

```
docs/rust/media-history.md       ← design completo da funcionalidade (este doc)
docs/rust/history-schema.md      ← SQL schema + upsert logic
docs/rust/history-api.md         ← descrição de cada comando IPC
docs/rust/history-events.md      ← eventos e estados (playCount, bounds, etc.)

src-tauri/src/history/            ← módulo Rust que implementa
  ├─ mod.rs                       ← declara sub-módulos
  ├─ schema.rs                    ← struct HistoryEntry, migration
  ├─ upsert.rs                    ← find_or_create + playCount increment
  ├─ search.rs                    ← filtered query with indexes
  ├─ purge.rs                     ← retention based on last_played_at
  ├─ bounds.rs                    ← get oldest/newest last_played_at
  └─ stats.rs                     ← aggregate counts by type
```

**Regra de ouro:** o `history-schema.md` contém **a única fonte de verdade** para o schema SQL. O
`schema.rs` é gerado a partir dele (via macros ou manual sync). Cada ajuste no SQL passa por
`history-schema.md` primeiro, depois por revisão, só então o código Rust.

---

### 4.6 SQLite Schema (source of truth in `docs/rust/history-schema.md`)

New table (SQLite):

```sql
CREATE TABLE IF NOT EXISTS media_history (
  id TEXT PRIMARY KEY,
  media_type TEXT NOT NULL,
  title TEXT NOT NULL,
  artist TEXT,
  duration INTEGER,
  file_path TEXT,
  original_url TEXT,
  slide_index INTEGER,
  total_slides INTEGER,
  played_for INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 1,
  first_played_at INTEGER NOT NULL,
  last_played_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history_last_played ON media_history (last_played_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_type ON media_history (media_type);
CREATE INDEX IF NOT EXISTS idx_history_path ON media_history (file_path);
CREATE INDEX IF NOT EXISTS idx_history_url ON media_history (original_url);
```

**Upsert semantics** (the Rust command handles this, not the caller):

```sql
-- try update first (dedupe key: file_path when present, else original_url)
UPDATE media_history
SET play_count = play_count + 1,
    last_played_at = ?now,
    slide_index = ?slideIndex,
    title = COALESCE(?title, title)
WHERE (file_path IS NOT NULL AND file_path = ?key)
   OR (file_path IS NULL AND original_url = ?key);

-- if no row updated, INSERT with play_count = 1,
-- first_played_at = last_played_at = ?now
```

Retention: `DELETE FROM media_history WHERE last_played_at < ?` with `now - 60 days`.

---

5. UI/UX

### 5.1 Layout (Dialog with two panels, v1)

```
┌── History ───────────────────────────────────────────────┐
│  [All][Video][Audio][Lyrics][Presentation][Image]         │
│  [Text][Files]    🔍 search…   📅 [últimos 7 dias ▾]      │
├───────────────────────────────────────────────────────────┤
│ ┌─────────────┬─────────────────────────────────────────┐ │
│ │  Filters    │        History List                    │ │
│ │  ─────────  │  ─────────────────────────────────────  │ │
│ │  Type chips │  ┌───────────────────────────────────┐  │ │
│ │  Search     │  │[thumb] Título  Artista  ×3  há 2h │  │ │
│ │  Calendar   │  │  ▶ Replay  ❌  ⋮                 │  │ │
│ │             │  └───────────────────────────────────┘  │ │
│ │             │  (video, thumbnail esquerda)           │ │
│ │             │  (demais tipos: ícone esquerda)        │ │
│ └─────────────┴─────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────┘
```

New approach (v1): **Dialog-based UI with two panels** — left panel for filters, right panel for the
list. This gives the calendar + filters ample room while keeping the history within reach.

**Botão "Replay" (adiciona à fila e reproduz):** cada entry tem um botão `⏵` (play) que:
1. Chama a store subjacente para **abrir o player com o arquivo** (ou adiciona à queue e reproduz).
2. Não cria nova entrada no histórico (o upsert já foi feito ao apresentar originalmente).

UI details:

- **Type filter bar** above the dialog (chips for `video`, `audio`, `image`, `lyrics`, `presentation`,
  `text`, `files` — **no `themes`**).
- **Search:** debounced input (300ms), FTS5 prefix search over title/artist/path/originalUrl (diacritic-insensitive, ANDed tokens).
- **Calendar:** button opens a popover with the existing `RangeDatePicker`, defaults to last 7 days.
- **List panel** (right, 2/3 da largura): scrollable `ScrollArea`, sorted by `lastPlayedAt`.
  
  **Entry layout** (single row):
  - **Left:** thumbnail (para `video`/`audio`) ou ícone (para `image`/`lyrics`/`presentation`/`text`/`files`)
  - **Center:** título (clamped), artista, duração/slides
  - **Right:** badge `×3` se `playCount > 1`, tempo relativo (`há 2h`), botões `⏵ Replay`, `❌ Remove`, `⋮`
- **Empty state:** reuse `Empty` component.
- **Loading/error:** `Loader2` spin; error toast via sonner.

### 5.2 Replay behavior

- Clicking an entry should **present** it:
  - `video`/`audio` → `usePlayerStore.getState().loadFile(entry.filePath)`
  - `image` → `usePlayerStore.getState().presentImage(entry.filePath)`
  - `lyrics` → `presentLyric(entry.filePath, entry.slideIndex ?? 0)`
  - `presentation` → `usePresentationStore.getState().loadPresentation(...)`
  - `text`/`files` → respective existing present flows.
- If the file is missing (deleted externally), show a warning and skip.
- **Replay counts as a presentation:** the capture hooks run on the normal present flows, so a
  replay triggers the same **upsert** — `playCount += 1`, `lastPlayedAt = now`. No special
  dedupe window needed: the aggregate stays correct.

### 5.3 Calendar component (decided)

**Resolved:** reuse the existing shadcn `RangeDatePicker`
(`src/components/ui/range-date-picker.tsx`) inside a `Popover`, wrapped in a small
`HistoryDatePicker` component that adds:

- Default range = **last 7 days**.
- `disabled` days: **after today** (no future) and **before the `firstPlayedAt` of the oldest
  entry** in the filtered list (never before the first item's date — e.g. 23/09/25).
- Quick presets: **7d / 30d / 90d**.
- The component receives the `minDate`/`maxDate` bounds from `media-history-store` so the
  business rules stay in the store, not the UI.

---

## 6. Implementation Plan (phases)

### Phase 1 — Data + Rust backend (all business logic here)
1. Add `media_history` table + migration/runner (follow existing schema init pattern in `media-db-service`/Rust).
2. Implement Rust commands: `history_record` (upsert + dedupe + playCount), `history_search` (filter/sort in SQL), `history_update`, `history_delete`, `history_clear`, `history_purge`, `history_stats`, `history_bounds`.
3. Add IPC contract entries in `src/lib/ipc/contract.ts` (typed) if that pattern is used.
4. Wire `mediaHistoryService` in `src/services/media-history-service.ts` (thin wrapper over IPC).
5. Unit-ish validation: upsert dedupe by path/url, search with filters (types + date range + text), purge, bounds.

### Phase 2 — Capture (store hooks only)
1. Hook `loadFile` in `player-store.ts` → `history_record` `video`/`audio` (fire-and-forget).
2. Hook `presentLyric` → `lyrics` (with slideIndex).
3. Hook `presentImage` → `image`.
4. Hook `loadPresentation` in `presentation-store.ts` → `presentation`; `setSlide` → `history_update` of `slideIndex`.
5. Debounced `playedFor` updates on playback tick (optional for v1; v1.1).
6. No listener on `stage-backdrop-change` in v1 (see §3.3) — revisit only if a flow bypasses both stores.

### Phase 3 — UI (Dialog with two panels)
1. Add `HistoryDialog` trigger (button in header) and render `<HistoryDialog />` using shadcn `Dialog`.
2. Build components:
   - `MediaHistoryFilters` (left panel: type chips, search, calendar popover)
   - `MediaHistoryList` (right panel: virtualized `ScrollArea` if needed; simple `ScrollArea` for v1)
   - `MediaHistoryItem` (row with icon, title, meta, play count badge, `⏵ Replay` button, context menu)
   - `HistoryDatePicker` (wraps existing `RangeDatePicker` with min/max bounds + presets)
3. Wire `mediaHistoryService.search` on filter changes (debounced).
4. Add replay actions — the `⏵` button calls the respective store's `loadFile`/`presentImage` etc.
5. Empty/loading states.
6. Shortcut registration (`Ctrl/Cmd+Shift+H`).

### Phase 4 — Retention & polish
1. `history_purge(60 days)` on app startup and/or every N hours.
2. "Clear history" + per-item remove in context menu.
3. (v1.1) `playedFor` accumulation; stats (total time by type); export JSON/CSV.
4. (v1.1) thumbnails for videos/audios if cheap; otherwise type icon.

---

## 7. Files (proposed)

### New

```
src/services/media-history-service.ts
src/stores/media-history-store.ts
src/components/history/history-dialog.tsx
src/components/history/history-filters.tsx
src/components/history/history-list.tsx
src/components/history/history-item.tsx
src/components/history/history-date-picker.tsx
src-tauri/src/history.rs                          (or add to existing db module)
```

### Modified

```
src/lib/ipc/contract.ts          (typed IPC commands) if applicable
src-tauri/src/lib.rs             (register history commands)
src-tauri/src/db.rs (or existing DB module) (table + queries)
(Nota: aside-store.ts não precisa mais de 'history' na union de tabs)
```

---

## 8. Decisions & Trade-offs

### 5.1 Dedicated screen vs dialog vs aside tab

| Option | Pros | Cons | Verdict |
|--------|------|------|---------|
| **Dialog with two panels** (v1) | Full width; roomy filters/list; no new route; quick open/close | Slight context switch from aside interaction | **v1 default** |
| **Dedicated screen (route `/history`)** | Full page; roomy filters/calendar/list; shareable URL | New route + layout; more navigation code | **v2 upgrade path** |
| **Aside tab** | Reuses existing `AsidePanel` tabs; quick access | Very narrow; cramped for calendar+filters+list | **Not used** |

Rationale: the user prefers a dialog with split panels (filters + list) over a cramped aside tab.
The storage layer, service, and capture hooks remain identical — migration to a full page route
later is a one-line change in routing.

### 5.2 Persist in SQLite vs IndexedDB

- **SQLite (recommended):** existing pattern, atomic, server-side purge, typed IPC.
- **IndexedDB:** no IPC, but adds a second store and manual schema/migrations. Not needed now.

### 5.3 Record on load vs on playback start

- Record on **load/transition** (presenting), not on every tick. This captures "what was presented"
  even if the user pauses immediately.
- `playedFor` is a separate, debounced metric.

### 5.4 One entry per file vs one per presentation event

- One entry per **file/load** for video/audio/image/lyrics/presentation (avoid duplicates when slides
  change). Slide index is stored/updated on the same entry.
- If the user wants "every slide shown" as separate entries, that's a v2 option (would explode data).

---

## 9. Open Questions / To Confirm

1. ~~Should re-presenting the same file within the same day **update** the existing entry (new timestamp, reset `playedFor`) or **insert** a new entry?~~ (**Decided:** upsert — `playCount += 1`, `lastPlayedAt = now`; keeps timeline clean.)

2. ~~Should `text`/`files`/`themes` types be included in history?~~ (**Decided:** include `text` and `files`, but **exclude `themes`**.

3. ~~Calendar: single date vs range?~~ (**Decided:** **range** with `RangeDatePicker`. Default = last 7 days. Maximum to = now; minimum from = firstPlayedAt of oldest item in filtered list (or 0). Presets: "Last 7/30/90 days".

4. Retention: **60 days default**, configurable in settings (v2): `30d` / `60d` / `90d` / `180d` / `off` (forever).
5. Replay: **manual click only for v1** (auto-replay from history is a v2 option).

---

## 10. Acceptance Criteria (planning)

- [ ] All history business logic (upsert, dedupe key, filters, sort, purge, stats, bounds) lives in Rust; JS is a thin caller.
- [ ] Capture happens only in `player-store` / `presentation-store` hooks — modules that present media through the player are captured automatically, with **no changes inside the modules**.
- [ ] Presenting a video/audio/image/lyrics/presentation/text/files creates exactly one history entry (dedupe: upsert by `filePath` or `originalUrl`, resolved in Rust).
- [ ] Re-presenting the same file updates `playCount` (+=1) and `lastPlayedAt` (timeline shows "×3 · 2h ago").
- [ ] History tab shows entries newest-first with type, title, meta, and relative time (including play count badge).
- [ ] Filtering by type (excluding `themes`), text query, and date range (calendar) works and is responsive.
- [ ] Calendar defaults to last 7 days; `to` never in the future; `from` never before the oldest entry's date (e.g. 23/09/25).
- [ ] Replay loads the same media via the existing player/presentation flows.
- [ ] Entries older than the configured retention period (default 60 days) are purged, or retained forever when retention is disabled in settings.
- [ ] Slide index updates on slide change without creating new entries.
- [ ] Build/typecheck passes; no new runtime dependencies unless necessary.
