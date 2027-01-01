# WebSocket List Media Events — Implementation Plan

## Scope

This document describes two WebSocket events that allow connected devices to browse media content:

- **`list_media`** — lists media **files** with type-specific filtering, search, and paginated results.
- **`list_media_folders`** — lists **direct subfolders** (one level) of a media type, returned in the same item shape for consistent client rendering.

See [websocket-access-api.md](./websocket-access-api.md) for general auth, permissions, and connection modes.

---

## Message Format

All client messages are JSON objects with at least:

```json
{
  "event": "list_media"
}
```

You send them as text frames over WebSocket.

Example:

```js
socket.send(JSON.stringify({
  event: "list_media",
  request_id: "1",
  type: "video",
  page: 1,
  pageSize: 50,
  search: "anonimo",
  folder: "Culto 2026/Louvor"
}));
```

---

## Request

```json
{
  "event": "list_media",
  "request_id": "<any>",
  "type": "video",
  "page": 1,
  "pageSize": 50,
  "search": "exato",
  "folder": "Culto 2026"
}
```

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `event` | Y | — | `"list_media"` |
| `request_id` | Y | — | Correlation ID echoed in response |
| `type` | Y | — | One of: `lyrics`, `video`, `image`, `text`, `audio`, `files`, `themes`, `presentation` |
| `page` | N | 1 | 1-based page number |
| `pageSize` | N | 50 | Items per page, max **100** |
| `search` | N | — | Case-insensitive LIKE filter; matches `name` or `folder` |
| `folder` | N | — | Exact subfolder filter (`"Culto 2026"` or `"Culto 2026/Louvor"`) |

---

## Response

### Success (`list_media_result`)

```json
{
  "event": "list_media_result",
  "request_id": "1",
  "type": "video",
  "page": 1,
  "pageSize": 50,
  "total": 347,
  "totalPages": 7,
  "hasMore": true,
  "items": [
    {
      "id": 123,
      "name": "video.mp4",
      "path": "C:/media/video.mp4",
      "size": 1048576,
      "modifiedAt": 1767200000000,
      "extension": "mp4",
      "mediaType": "video",
      "duration": 180.5,
      "artist": "Ministério",
      "folder": "Culto 2026",
      "thumbnailPath": "C:/thumbnails/video.jpg",
      "downloadStatus": "downloaded",
      "originalUrl": null,
      "content": null
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `event` | string | `"list_media_result"` |
| `request_id` | any | Echoed from request |
| `type` | string | Requested media type |
| `page` | number | Current page (1-based) |
| `pageSize` | number | Page size used |
| `total` | number | Total items matching filters |
| `totalPages` | number | Ceiling of `total / pageSize` |
| `hasMore` | boolean | `page < totalPages` |
| `items` | array | Paginated items |

#### Item Fields

All fields from the `media_files` table:

| Field | Type | Description |
|-------|------|-------------|
| `id` | number | Database row ID |
| `name` | string | Filename with extension |
| `path` | string | Absolute path |
| `size` | number | Bytes |
| `modifiedAt` | number | Unix milliseconds |
| `extension` | string | Without leading dot |
| `mediaType` | string | Same as requested type |
| `duration` | number? | Duration in seconds (video/audio) |
| `artist` | string? | Artist name |
| `folder` | string | Subfolder within media type |
| `thumbnailPath` | string? | Local thumbnail file path |
| `downloadStatus` | string? | `downloaded` or other |
| `originalUrl` | string? | Remote URL (for streaming) |
| `content` | string? | Lyric/text content |

### Error (`list_media_fail`)

```json
{
  "event": "list_media_fail",
  "request_id": "<any>",
  "reason": "no_permission"
}
```

Possible `reason` values:

- `no_permission` — device lacks permission for the requested `type`
- `invalid_type` — unknown `type` value
- `db_error` — SQLite/IO failure

---

## List Media Folders Event (`list_media_folders`)

Lists **direct subfolders** (one level only, no nesting) for a given media type. Returns items in the **same `MediaListItem` shape** as `list_media` so clients can render folders with the same component used for files.

### Message Format

```js
socket.send(JSON.stringify({
  event: "list_media_folders",
  request_id: "1",
  type: "video"
}));
```

### Request

```json
{
  "event": "list_media_folders",
  "request_id": "<any>",
  "type": "video"
}
```

| Field | Required | Default | Description |
|-------|----------|---------|-------------|
| `event` | Y | — | `"list_media_folders"` |
| `request_id` | Y | — | Correlation ID echoed in response |
| `type` | Y | — | One of: `lyrics`, `video`, `image`, `text`, `audio`, `files`, `themes`, `presentation` |

**No pagination parameters** — the folder list is returned unpaginated (all folders at once). Typical folder counts are small (< 100). If your library has thousands of folders, consider adding pagination in a future version.

### Success Response (`list_media_folders_result`)

```json
{
  "event": "list_media_folders_result",
  "request_id": "1",
  "type": "video",
  "total": 2,
  "items": [
    {
      "id": 0,
      "name": "Culto 2026",
      "path": "Culto 2026",
      "size": 0,
      "modifiedAt": 0,
      "extension": "",
      "mediaType": "video",
      "duration": null,
      "artist": null,
      "folder": "",
      "thumbnailPath": null,
      "downloadStatus": null,
      "originalUrl": null,
      "content": null
    },
    {
      "id": 0,
      "name": "Eventos 2025",
      "path": "Eventos 2025",
      "size": 0,
      "modifiedAt": 0,
      "extension": "",
      "mediaType": "video",
      "duration": null,
      "artist": null,
      "folder": "",
      "thumbnailPath": null,
      "downloadStatus": null,
      "originalUrl": null,
      "content": null
    }
  ]
}
```

| Field | Type | Description |
|-------|------|-------------|
| `event` | string | `"list_media_folders_result"` |
| `request_id` | any | Echoed from request |
| `type` | string | Requested media type |
| `total` | number | Total folder count |
| `items` | array | Folder entries (all folders, unpaginated) |

#### Folder Item Fields (sentinel: `folder === ""` + `path === name`)

Each item reuses the `MediaListItem` shape. **A folder is distinguished by `folder === ""` and `path === name`**. The client should treat this as a folder and open it by sending `list_media` with `folder: <item.name>`.

| Field | Value (folders) | Description |
|-------|-----------------|-------------|
| `id` | `0` | Sentinel — folders have no DB row ID |
| `name` | `"Culto 2026"` | Folder name (relative to media type root) |
| `path` | `"Culto 2026"` | Same as `name` (sentinel: `path === name`) |
| `size` | `0` | Folders have no size |
| `modifiedAt` | `0` | Not tracked for folders |
| `extension` | `""` | Empty — not a file |
| `mediaType` | `"video"` | Same as requested type |
| `duration` | `null` | N/A for folders |
| `artist` | `null` | N/A for folders |
| `folder` | `""` | **Sentinel: empty string = this IS a folder** |
| `thumbnailPath` | `null` | N/A for folders |
| `downloadStatus` | `null` | N/A for folders |
| `originalUrl` | `null` | N/A for folders |
| `content` | `null` | N/A for folders |

### Error Response (`list_media_fail`)

```json
{
  "event": "list_media_fail",
  "request_id": "<any>",
  "reason": "no_permission"
}
```

Possible `reason` values:
- `no_permission` — device lacks `media` permission for folders (see Permission Model below)
- `invalid_type` — unknown `type` value
- `db_error` — SQLite/IO failure

---

## Connection Modes

- Internal (`127.0.0.1`, `::1`, `localhost`): trusted, no auth required.
- External (mobile/remote IP): must authenticate first (`register` or `auth`).

For external connections, unauthenticated events other than `register` / `auth` are ignored.

---

## Permission Model (Granular by Type)

Per-device permissions are granular per media type:

| Device Permission | Allowed Types |
|-------------------|---------------|
| `media` | **All 8 types** (`lyrics`, `video`, `image`, `text`, `audio`, `files`, `themes`, `presentation`) — **includes folder listing for all types** |
| `lyrics` (without `media`) | **Only `lyrics` type** — **folder listing is DENIED** (lyrics folders are flat by design, no subfolders) |
| `player`, `bible`, `chat`, `streaming`, `presentation` | **Nenhum** (denied) |

**Implementation:**
- `list_media` — checks permission based on the requested `type`:
  - `lyrics` → allowed if `lyrics` OR `media` permission
  - any other type → allowed only if `media` permission
- `list_media_folders` — **always requires `media` permission** for external devices; internal loopback sessions are trusted. `lyrics` permission alone is insufficient (returns `no_permission`).

---

## Search Semantics

- **Case-insensitive**: SQL `COLLATE NOCASE` handles this.
- **Escape character**: `#` (matches existing pattern in media search).
- **Match fields**: searches in `name` OR `folder`.

---

## Pagination Rules

### `list_media` (paginated)

| Rule | Description |
|------|-------------|
| `page` | 1-based; `page = 1` starts at offset 0 |
| `offset` | `(page - 1) * pageSize` |
| `totalPages` | `ceil(total / pageSize)` |
| `hasMore` | `page < totalPages` |
| `pageSize` cap | 100 items max per request to keep WebSocket frames small |

### `list_media_folders` (unpaginated)

| Rule | Description |
|------|-------------|
| Pagination | **None** — all folders returned in a single response |
| `total` | Total folder count (matches `items.length`) |
| Rationale | Folder counts are typically small (< 100). If needed, pagination can be added in a future version. |

---

## Internal vs External Scope

- **Internal** (loopback) connections may send `list_media` / `list_media_folders` without authentication.
- **External** connections must authenticate first (`register` or `auth`).

---

## Browsing Flow (folders → files)

Typical client flow for browsing a media library:

1. **List folders**: `list_media_folders { type: "video" }` → returns `items[]` with `folder: ""` sentinel.
2. **User clicks a folder**: Client reads `item.name` (e.g., `"Culto 2026"`).
3. **List files in folder**: `list_media { type: "video", folder: "Culto 2026" }` → returns files in that exact folder.
4. **Nested folders**: Not supported directly. The `folder` filter is **exact-match, non-recursive**. To browse `Culto 2026/Louvor`, request `folder: "Culto 2026/Louvor"`.

---

## Database Query

### Items Query (paginated)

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

### Count Query (for pagination metadata)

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

### `list_media_folders` Query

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

Returns **distinct direct subfolders** (no nested folders, no root-level files), each exactly once even when many files share it. Uses the same `MediaListItem` shape with `folder: ""` sentinel.

### `list_media_folders` Count Query

```sql
SELECT COUNT(DISTINCT folder)
FROM media_files
WHERE media_type = ?1
  AND folder <> ''
  AND folder NOT LIKE '%/%';
```

Counts distinct folders with the same filter, so `total` always equals `items.len()` for the full (unpaginated) result.

---

## Files Modified

| File | Change |
|------|--------|
| `src-tauri/src/media_list.rs` | **NEW** — module with media type/request parsing, the granular permission rule, paginated query logic, **and `query_media_folders` + `ListMediaFoldersResultResponse`** |
| `src-tauri/src/websocket.rs` | Add handlers `handle_list_media_event()` and `handle_list_media_folders_event()`, both registered in internal & external dispatch chains |
| `src-tauri/src/media.rs` | Add `MediaStore::lock_conn` pub(crate) accessor and make `escape_like` `pub(crate)` (query_rows visibility unchanged) |
| `src-tauri/src/main.rs` | Register the module: `mod media_list;` |
| `src-tauri/src/devices.rs` | **Not modified** — `map_event_permission` is intentionally not extended; the granular check lives inside the WebSocket handler (see Permission Model above) |

---

## Implementation Checklist

- [ ] Create `src-tauri/src/media_list.rs` with structs and `list_media_paginated`
- [ ] Add imports and handler in `src-tauri/src/websocket.rs`
- [ ] Granular permission check inside handle_list_media_event (lyrics → lyrics||media; others → media; internal loopback trusted)
- [ ] Register the module in `src-tauri/src/main.rs` (`mod media_list;`) and add the `MediaStore::lock_conn` / `pub(crate) escape_like` visibility additions in `media.rs`
- [ ] `cargo build --release` succeeds (no warnings)
- [ ] `cargo clippy -- -D warnings` passes
- [ ] Manual tests — `list_media`:
  - [ ] Basic listing: `{ "type": "video", "page": 1 }` → `list_media_result`
  - [ ] Search: `{ "type": "video", "search": "exato" }` → filtered
  - [ ] Folder: `{ "type": "video", "folder": "Culto 2026/Louvor" }` → exact match
  - [ ] Permission denial: lyrics-only device requests `video` → `list_media_fail { "reason": "no_permission" }`
  - [ ] Internal loopback works without auth
- [ ] Manual tests — `list_media_folders`:
  - [ ] Basic folders: `{ "type": "video" }` → `list_media_folders_result` with items having `folder: ""`, `path === name`
  - [ ] Permission denial: lyrics-only device requests any type → `list_media_fail { "reason": "no_permission" }`
  - [ ] Invalid type → `list_media_fail { "reason": "invalid_type" }`
  - [ ] Internal loopback works without auth
- [ ] Atomic commit with conventional message

---

## Examples

### Basic video listing

```js
socket.send(JSON.stringify({
  event: "list_media",
  request_id: "videos_1",
  type: "video",
  page: 1,
  pageSize: 20
}));
// → list_media_result { items: [...], total: 157, totalPages: 8, hasMore: true }
```

### Search in lyrics

```js
socket.send(JSON.stringify({
  event: "list_media",
  request_id: "lyrics_search",
  type: "lyrics",
  page: 1,
  pageSize: 10,
  search: "jesus"
}));
// → matches files like "Jesus.mp3", folders "Sermão Jesus", etc.
```

### Device with only `lyrics` permission denied on video

```js
socket.send(JSON.stringify({
  event: "list_media",
  request_id: "attempt",
  type: "video",
  page: 1
}));
// → list_media_fail { reason: "no_permission" }
```

---

## Related Files

| File | Purpose |
|------|---------|
| `docs/websocket-access-api.md` | Connection modes, auth, general WebSocket protocol |
| `src-tauri/src/media.rs` | Existing `media_files` table schema, sync functions (`media_list`, `media_list_folder`, `media_search_files`) — reference patterns |
| `src-tauri/src/filescan.rs` | Existing scan logic (reference for folder walk) |
| `src-tauri/src/devices.rs` | Permission system (`DevicePermissions`, `WebSocketSession`, `map_event_permission`) |