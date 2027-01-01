# WebSocket List Media Event — Architecture

## Overview

Add a single WebSocket event `list_media` that allows connected devices to list media content (video, lyrics, images, etc.) with **type-specific filtering**, **search**, and **paginated results**.

- **Purpose:** Enable remote devices to browse media content through the existing WebSocket protocol.
- **Constraints:** Permission-aware, paginated, lightweight for large libraries.
- **Source:** Queries the SQLite `media_files` table (synchronized with filesystem via existing `sync_media_type_internal`).

---

## Permission Model (Granular by Type)

Per-device permissions are granular per media type:

| Device Permission | Allowed Types |
|-------------------|---------------|
| `media` | **All 8 types** (`lyrics`, `video`, `image`, `text`, `audio`, `files`, `themes`, `presentation`) |
| `lyrics` (without `media`) | **Only `lyrics`** |
| `player`, `bible`, `chat`, `streaming`, `presentation` | **Nenhum** (denied) |

**Implementation Strategy:** Permission is checked **after** parsing but **before** querying the database, **inside `handle_list_media_event` in `websocket.rs`**. `map_event_permission` in `devices.rs` is intentionally **not** extended with a `list_media` entry — the generic gate there would deny lyrics-only devices before the handler runs. The granular check uses `MediaListType::is_permitted` in `media_list.rs`:

```rust
impl MediaListType {
    pub fn is_permitted(self, permissions: &DevicePermissions) -> bool {
        match self {
            MediaListType::Lyrics => permissions.lyrics || permissions.media,
            _ => permissions.media,
        }
    }
}
```

Internal (loopback) sessions are trusted and skip the permission check entirely; the handler receives `session: Option<&WebSocketSession>` — `Some` for authenticated external devices (checked via `is_permitted`), `None` for internal ones.

---

## Architecture

### File: `src-tauri/src/media_list.rs` (NEW)

Standalone query logic — mutations to existing files are limited to the module registration and small visibility additions in `media.rs` (see File Integration Points).

```
media_list.rs
├── MediaListType (enum: 8 types; parse / as_str / is_permitted)
├── ListMediaRequest (parsed from the inbound frame; defaults + clamps)
├── MediaListItem (struct, serialize)
├── ListMediaPage, ListMediaResultResponse, ListMediaFailResponse (struct, serialize)
├── list_media_paginated(&MediaStore, &ListMediaRequest) -> Result<ListMediaPage, String>
└── helpers: query_items(), item_from_row()
```

### Data Flow

```
Device ──JSON──> websocket.rs handler ──Permission Check──► media_list.rs
                                                                 │
                                                                 ▼
                                                      SQLite media_files (indexed)
                                                                 │
                                                                 ▼
                                                 ListMediaResponse (items + total/meta)
                                                                 │
                                                                 ▼
Device ◄──JSON── list_media_result / list_media_fail ◄─
```

### Database Query

#### Items Query (paginated)

```sql
SELECT
    id, name, path, size, modified_at, extension, media_type,
    duration, artist, folder, thumbnail_path, download_status,
    original_url, content
FROM media_files
WHERE media_type = ?1
  [AND folder = ?2]              -- optional exact folder
  [(name LIKE ?3 ESCAPE '#' OR folder LIKE ?3 ESCAPE '#')]
ORDER BY name COLLATE NOCASE
LIMIT ?4 OFFSET ?5;
```

#### Count Query (for pagination metadata)

```sql
SELECT COUNT(*)
FROM media_files
WHERE media_type = ?1
  [AND folder = ?2]
  [(name LIKE ?3 ESCAPE '#' OR folder LIKE ?3 ESCAPE '#')];
```

### Indexes (already existent)

- `idx_mf_type` — media_type → fast type filtering
- `idx_mf_name` — name COLLATE NOCASE → search + ordering optimization
- `idx_mf_type_content` — supports content search (future use)

---

## File Integration Points

| File | Change |
|------|--------|
| `media_list.rs` | **NEW** — media type/request parsing, permission rule (`MediaListType::is_permitted`) and paginated query logic |
| `websocket.rs` | Add handler `handle_list_media_event()` registered in internal & external dispatch chains |
| `media.rs` | Add `MediaStore::lock_conn` pub(crate) accessor and make `escape_like` `pub(crate)` (query_rows visibility unchanged) |
| `main.rs` | Register the module: `mod media_list;` |
| `devices.rs` | **Not modified** — `map_event_permission` intentionally left untouched |

---

## Source Data Flow

1. Device connects via WebSocket (internal loopback or external authenticated)
2. Device sends `{ event: "list_media", request_id, type, page?, pageSize?, search?, folder? }`
3. Handler parses message, checks permission based on `type`
4. Permission denied → `list_media_fail { reason: "no_permission" }`
5. Allowed → call `media_list::list_media_paginated()` with parameters
6. Function builds WHERE clause, executes items + count queries
7. Build `ListMediaResponse` with items, total, totalPages, hasMore
8. Send `list_media_result` back to device

---

## No Breaking Changes

- **Zero API changes** to existing `filescan.rs::scan_media_files` — that Tauri command remains unchanged (frontend use).
- **Zero schema changes** — uses existing `media_files` table and indexes.
- **Only additions:** new module, new handler, small visibility additions in `media.rs` (`MediaStore::lock_conn` accessor, `pub(crate) escape_like`); `devices.rs` is untouched.

---

## Related Files

| File | Purpose |
|------|---------|
| `docs/websocket-access-api.md` | Connection modes, auth, general WebSocket protocol |
| `src-tauri/src/media.rs` | Existing `media_files` table schema, sync functions (`media_list`, `media_list_folder`, `media_search_files`) — reference patterns |
| `src-tauri/src/filescan.rs` | Existing scan logic (reference for folder walk) |
| `src-tauri/src/devices.rs` | Permission system (`DevicePermissions`, `WebSocketSession`, `map_event_permission`) |