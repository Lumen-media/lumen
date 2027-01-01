# WebSocket List Media Events — Architecture

## Overview

Add two WebSocket events that allow connected devices to browse media content:

- **`list_media`** — lists media **files** with type-specific filtering, search, and paginated results.
- **`list_media_folders`** — lists **direct subfolders** (one level only) of a media type, returned in the same `MediaListItem` shape for consistent client rendering.

- **Purpose:** Enable remote devices to browse media content through the existing WebSocket protocol.
- **Constraints:** Permission-aware, lightweight for large libraries.
- **Source:** Queries the SQLite `media_files` table (synchronized with filesystem via existing `sync_media_type_internal`).

---

## Permission Model (Granular by Type)

Per-device permissions are granular per media type:

| Device Permission | Allowed Types |
|-------------------|---------------|
| `media` | **All 8 types** (`lyrics`, `video`, `image`, `text`, `audio`, `files`, `themes`, `presentation`) — **includes folder listing for all types** |
| `lyrics` (without `media`) | **Only `lyrics` type** — **folder listing is DENIED** (lyrics folders are flat by design, no subfolders) |
| `player`, `bible`, `chat`, `streaming`, `presentation` | **Nenhum** (denied) |

**Implementation Strategy:** Permission is checked **after** parsing but **before** querying the database, **inside the WebSocket handlers in `websocket.rs`**. `map_event_permission` in `devices.rs` is intentionally **not** extended with a `list_media` entry — the generic gate there would deny lyrics-only devices before the handler runs.

- `list_media` — uses `MediaListType::is_permitted` in `media_list.rs`:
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

- `list_media_folders` — **always requires `media` permission** for external devices; internal loopback sessions are trusted. The handler checks `session.permissions.media` directly (not `MediaListType::is_permitted`), so lyrics-only devices receive `no_permission` regardless of the requested type.

Internal (loopback) sessions are trusted and skip the permission check entirely; the handler receives `session: Option<&WebSocketSession>` — `Some` for authenticated external devices, `None` for internal ones. (`list_media` uses `MediaListType::is_permitted`; `list_media_folders` reads `permissions.media` directly.)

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
├── ListMediaFoldersResultResponse (struct, serialize)  // NEW
├── list_media_paginated(&MediaStore, &ListMediaRequest) -> Result<ListMediaPage, String>
├── query_media_folders(&Connection, &str) -> Result<Vec<MediaListItem>, String>  // NEW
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
            ◄──JSON── list_media_folders_result / list_media_fail ◄─  // NEW
```

### Database Query

#### `list_media` Items Query (paginated)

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

#### `list_media` Count Query (for pagination metadata)

```sql
SELECT COUNT(*)
FROM media_files
WHERE media_type = ?1
  [AND folder = ?2]
  [(name LIKE ?3 ESCAPE '#' OR folder LIKE ?3 ESCAPE '#')];
```

#### `list_media_folders` Query (unpaginated, distinct direct subfolders)

```sql
SELECT DISTINCT
    folder AS name,
    folder AS path,
    0 AS size,
    0 AS modified_at,
    '' AS extension,
    media_type,
    NULL AS duration,
    NULL AS artist,
    '' AS folder,
    NULL AS thumbnail_path,
    NULL AS download_status,
    NULL AS original_url,
    NULL AS content,
    0 AS id
FROM media_files
WHERE media_type = ?1
  AND folder <> ''
  AND folder NOT LIKE '%/%'
ORDER BY folder COLLATE NOCASE;
```

Returns **distinct direct subfolders** only (no nested folders, no root-level files), each exactly once even when many files share it. The `folder: ""` sentinel and `path === name` allow clients to distinguish folder entries from file entries — clients should open folders via `list_media { folder: <item.name> }`.

#### `list_media_folders` Count Query

```sql
SELECT COUNT(DISTINCT folder)
FROM media_files
WHERE media_type = ?1
  AND folder <> ''
  AND folder NOT LIKE '%/%';
```

Counts distinct folders with the same filter, so `total` always equals `items.len()` for the full (unpaginated) result.

### Indexes (already existent)

- `idx_mf_type` — media_type → fast type filtering
- `idx_mf_name` — name COLLATE NOCASE → search + ordering optimization
- `idx_mf_type_content` — supports content search (future use)

---

## File Integration Points

| File | Change |
|------|--------|
| `media_list.rs` | **NEW** — media type/request parsing, permission rule (`MediaListType::is_permitted`), paginated query logic, **and `query_media_folders` + `ListMediaFoldersResultResponse`** |
| `websocket.rs` | Add handlers `handle_list_media_event()` and `handle_list_media_folders_event()`, both registered in internal & external dispatch chains |
| `media.rs` | Add `MediaStore::lock_conn` pub(crate) accessor and make `escape_like` `pub(crate)` (query_rows visibility unchanged) |
| `main.rs` | Register the module: `mod media_list;` |
| `devices.rs` | **Not modified** — `map_event_permission` intentionally left untouched |

---

## Source Data Flow

### `list_media` (paginated files)

1. Device connects via WebSocket (internal loopback or external authenticated)
2. Device sends `{ event: "list_media", request_id, type, page?, pageSize?, search?, folder? }`
3. Handler parses message, checks permission based on `type`
4. Permission denied → `list_media_fail { reason: "no_permission" }`
5. Allowed → call `media_list::list_media_paginated()` with parameters
6. Function builds WHERE clause, executes items + count queries
7. Build `ListMediaResponse` with items, total, totalPages, hasMore
8. Send `list_media_result` back to device

### `list_media_folders` (unpaginated folders)

1. Device connects via WebSocket (internal loopback or external authenticated)
2. Device sends `{ event: "list_media_folders", request_id, type }`
3. Handler parses message, validates `type` (same 8 types), checks permission (**always requires `media`**)
4. Permission denied → `list_media_fail { reason: "no_permission" }`
5. Allowed → call `media_list::query_media_folders()` with media type
6. Function executes distinct folder query + count query
7. Build `ListMediaFoldersResultResponse` with items, total (no pagination fields)
8. Send `list_media_folders_result` back to device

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