# Media History — Implementation Plan

> **Status:** PLANNING
> **Author:** Gabriel Santos
> **Date:** 2026-12-27
> **Related:** `media-history-design.md`

---

## 1. Phases

### Phase 1 — Data + Rust backend (all business logic here)

**Goal:** Create the SQLite table, Rust commands, and frontend service wrapper.

**Target files:**
- `src-tauri/src/history/` (new module)
  - `mod.rs`, `schema.rs`, `upsert.rs`, `search.rs`, `purge.rs`, `bounds.rs`, `stats.rs`
- `src-tauri/src/lib.rs` (register commands)
- `src/lib/ipc/contract.ts` (typed IPC entries, if applicable)
- `src/services/media-history-service.ts` (new)
- `docs/rust/history-schema.md` (source of truth for SQL)

**Acceptance:**
- [ ] `history_record` upserts by `filePath`/`originalUrl` (Rust owns dedupe)
- [ ] `history_search` filters by types/date/query/sort (all in SQL)
- [ ] `history_purge(older_than_ms)` deletes based on `lastPlayedAt`
- [ ] `history_bounds()` returns min/max `lastPlayedAt`
- [ ] `history_stats()` aggregates counts by type
- [ ] All Rust commands registered in `lib.rs`

**Validate:** Run `cargo test` + `cargo clippy` + manual IPC calls via Tauri devtools.

---

### Phase 2 — Capture (store hooks only)

**Goal:** Hook player/presentation stores to record media on present.

**Target files:**
- `src/stores/player-store.ts` — hook `loadFile`, `presentLyric`, `presentImage`
- `src/stores/presentation-store.ts` — hook `loadPresentation`, `setSlide`

**Acceptance:**
- [ ] Presenting video/audio/image/lyrics/presentation/text/files creates one entry
- [ ] Re-presenting same file updates `playCount`/`lastPlayedAt` (no duplicate)
- [ ] Slide changes update `slideIndex` without new rows
- [ ] No `stage-backdrop-change` listener (dropped in v1)

**Validate:** Play media → check DB has single entry with incremented count.

---

### Phase 3 — UI (Dialog with two panels)

**Goal:** Build `HistoryDialog` with filters (left) and list (right).

**Target files:**
- `src/components/history/history-dialog.tsx`
- `src/components/history/history-filters.tsx`
- `src/components/history/history-list.tsx`
- `src/components/history/history-item.tsx`
- `src/components/history/history-date-picker.tsx`
- Header button / shortcut registration

**Acceptance:**
- [ ] Dialog opens via header button + `Ctrl/Cmd+Shift+H`
- [ ] Left panel: type chips, search, calendar (last 7 days default)
- [ ] Right panel: list with thumb/icon, title, artist, meta, badge `×N`, relative time, `⏵` Replay
- [ ] `⏵` button calls respective store to present
- [ ] Empty state + loading/error states

**Validate:** Open dialog, filter, search, replay → media plays.

---

### Phase 4 — Retention & polish

**Goal:** Auto-purge, manual delete, stats.

**Target files:**
- App startup hook (purge on launch)
- `history-clear` + per-item remove in context menu
- Settings for retention period (30d/60d/90d/180d/off)

**Acceptance:**
- [ ] Entries older than configured retention are purged on startup
- [ ] Manual remove works per entry
- [ ] "Clear all" works
- [ ] No duplicate entries on slide change

**Validate:** Purge test with 60-day old data.

---

## 2. Key Decisions

| Decision | Choice |
|----------|--------|
| Persistence | SQLite via Tauri IPC (Rust) |
| Dedupe | Upsert by `filePath` (else `originalUrl`) |
| Capture | Store hooks only (no module changes) |
| UI | Dialog with two panels (not aside tab) |
| Retention | 60 days default, configurable (30/60/90/180/off) |
| i18n | Keys in English, 5 langs, centralized `lumen-locales` |
| Rust doc | Separate `docs/rust/` files, imported as module |

---

## 3. Files (proposed)

### New
```
src/services/media-history-service.ts
src/stores/media-history-store.ts
src/components/history/history-dialog.tsx
src/components/history/history-filters.tsx
src/components/history/history-list.tsx
src/components/history/history-item.tsx
src/components/history/history-date-picker.tsx
src-tauri/src/history/ (mod.rs, schema.rs, upsert.rs, search.rs, purge.rs, bounds.rs, stats.rs)
docs/rust/history-schema.md
docs/rust/history-api.md
docs/rust/history-events.md
```

### Modified
```
src/lib/ipc/contract.ts
src-tauri/src/lib.rs
src/stores/player-store.ts
src/stores/presentation-store.ts
```

---

## 4. Acceptance Criteria (full)

- [ ] All history business logic in Rust; JS is thin caller
- [ ] Capture happens only in store hooks (no module changes)
- [ ] Presenting creates exactly one entry (upsert by filePath/originalUrl)
- [ ] Re-presenting increments `playCount` + updates `lastPlayedAt`
- [ ] History dialog shows entries with thumb/icon, title, meta, badge, relative time
- [ ] Filtering by type (excl. themes), text, date range works
- [ ] Calendar defaults to 7 days; bounds from `history_bounds`
- [ ] Replay button loads media via existing stores
- [ ] Entries older than retention purged on startup
- [ ] No duplicates on slide change
- [ ] Build/typecheck passes
- [ ] i18n keys in English (5 langs via lumen-locales)

---

## 5. Next Steps

1. **Phase 1:** Rust backend + service wrapper
2. **Phase 2:** Store hooks
3. **Phase 3:** UI dialog
4. **Phase 4:** Retention + polish

On approval, start Phase 1 with `coder` agent. No commits until review passes.
