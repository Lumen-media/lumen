# WebSocket List Media Event — Implementation Plan

## Scope

This document describes the `list_media` WebSocket event that allows connected devices to list media content (video, lyrics, images, etc.) with **type-specific filtering**, **search**, and **paginated results**.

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

## Connection Modes

- Internal (`127.0.0.1`, `::1`, `localhost`): trusted, no auth required.
- External (mobile/remote IP): must authenticate first (`register` or `auth`).

For external connections, unauthenticated events other than `register` / `auth` are ignored.

---

## Permission Model (Granular by Type)

Per-device permissions are granular per media type:

| Device Permission | Allowed Types |
|-------------------|---------------|
| `media` | **All 8 types** (`lyrics`, `video`, `image`, `text`, `audio`, `files`, `themes`, `presentation`) |
| `lyrics` (without `media`) | **Only `lyrics`** |
| `player`, `bible`, `chat`, `streaming`, `presentation` | **Nenhum** (denied) |

**Implementation:** The handler checks permission based on the requested `type`:
- `lyrics` → allowed if `lyrics` OR `media` permission
- any other type → allowed only if `media` permission

---

## Search Semantics

- **Case-insensitive**: SQL `COLLATE NOCASE` handles this.
- **Escape character**: `#` (matches existing pattern in media search).
- **Match fields**: searches in `name` OR `folder`.

---

## Pagination Rules

| Rule | Description |
|------|-------------|
| `page` | 1-based; `page = 1` starts at offset 0 |
| `offset` | `(page - 1) * pageSize` |
| `totalPages` | `ceil(total / pageSize)` |
| `hasMore` | `page < totalPages` |
| `pageSize` cap | 100 items max per request to keep WebSocket frames small |

---

## Internal vs External Scope

- **Internal** (loopback) connections may send `list_media` without authentication.
- **External** connections must authenticate first (`register` or `auth`).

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

---

## Files Modified

| File | Change |
|------|--------|
| `src-tauri/src/media_list.rs` | **NEW** — module with media type/request parsing, the granular permission rule and paginated query logic |
| `src-tauri/src/websocket.rs` | Add handler `handle_list_media_event()`, registered in internal & external dispatch chains |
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
- [ ] Manual tests:
  - [ ] Basic listing: `{ "type": "video", "page": 1 }` → `list_media_result`
  - [ ] Search: `{ "type": "video", "search": "exato" }` → filtered
  - [ ] Folder: `{ "type": "video", "folder": "Culto 2026/Louvor" }` → exact match
  - [ ] Permission denial: lyrics-only device requests `video` → `list_media_fail { "reason": "no_permission" }`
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