# Media History Schema

## SQL Schema (Source of Truth)

Sync with `src-tauri/src/history.rs` (constant `HISTORY_TABLE`).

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
  last_played_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_history_last_played ON media_history (last_played_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_type ON media_history (media_type);
CREATE INDEX IF NOT EXISTS idx_history_path ON media_history (file_path);
CREATE INDEX IF NOT EXISTS idx_history_url ON media_history (original_url);
```

## Upsert Logic

The `history_record` command handles upserts based on a dedupe key:

- **Key**: `file_path` when present, otherwise `original_url`
- If both are null → error ("either file_path or original_url is required for dedupe")
- **Media type validation**: only `video`, `audio`, `image`, `lyrics`, `presentation`, `text`, `files` are accepted; anything else (including `themes`) returns an error
- **Retention**: purge is based solely on `last_played_at`; there is no `created_at` column

### UPDATE Path

```sql
UPDATE media_history
SET play_count = play_count + 1,
    last_played_at = ?now,
    slide_index = COALESCE(?slideIndex, slide_index),
    title = COALESCE(NULLIF(?title, ''), title)
WHERE file_path = ?key OR original_url = ?key;
```

The command checks `changes()` after UPDATE:
- If rows were updated (`changes > 0`), return `inserted = false`, `play_count` incremented, `last_played_at` updated
- If no rows updated → INSERT path

### INSERT Path

If no row was updated, INSERT a new entry:

```sql
INSERT INTO media_history (
  id, media_type, title, artist, duration, file_path, original_url,
  slide_index, total_slides, played_for, play_count,
  first_played_at, last_played_at
) VALUES (
  ?uuid, ?mediaType, ?title, ?artist, ?duration, ?filePath, ?originalUrl,
  ?slideIndex, ?totalSlides, ?playedFor, 1,
  ?now, ?now
);
```

## Column Descriptions

| Column | Type | Description |
|--------|------|-------------|
| `id` | TEXT | UUID primary key |
| `media_type` | TEXT | 'video', 'audio', 'image', 'lyrics', 'presentation', 'text', 'files' |
| `title` | TEXT | Display title (file name, metadata, or URL title) |
| `artist` | TEXT (nullable) | Artist/creator metadata |
| `duration` | INTEGER (nullable) | Duration in seconds |
| `file_path` | TEXT (nullable) | Local filesystem path |
| `original_url` | TEXT (nullable) | Remote URL (YouTube, etc.) |
| `slide_index` | INTEGER (nullable) | Current slide for lyrics/presentation |
| `total_slides` | INTEGER (nullable) | Total slides in presentation |
| `played_for` | INTEGER | Cumulative playback seconds |
| `play_count` | INTEGER | Number of times media was presented |
| `first_played_at` | INTEGER | First presentation timestamp (ms) |
| `last_played_at` | INTEGER | Last presentation timestamp (ms) |

## Indexes

- `idx_history_last_played`: Timeline sorting by most recent
- `idx_history_type`: Filtering by media type
- `idx_history_path`: Dedupe lookups by file path
- `idx_history_url`: Dedupe lookups by original URL

## JSON Serialization

All input/output structs use `#[serde(rename_all = "camelCase")]`:
- `HistoryEntryInput`: `mediaType`, `filePath`, `originalUrl`, `slideIndex`, `totalSlides`, `playedFor`
- `HistoryRecordResult`: `inserted`, `playCount`
- `HistoryEntry`: `mediaType`, `filePath`, `originalUrl`, `slideIndex`, `totalSlides`, `playedFor`, `playCount`, `firstPlayedAt`, `lastPlayedAt`
- `HistoryPatch`: `playedFor`, `slideIndex`, `totalSlides`
- `HistoryFilters`: `mediaTypes`, `dateFrom`, `dateTo`
- `HistoryStats`: `totalEntries`, `byType`, `totalPlayCount`, `totalPlayedFor`, `oldestEntry`, `newestEntry`
- `TypeStats`: `mediaType`
- `HistoryBounds`: `oldest`, `newest`