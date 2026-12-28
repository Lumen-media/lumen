# Media History API

## Commands

### `history_record(entry_json: String) -> Result<HistoryRecordResult, String>`

Upserts a media history entry.

**Dedupe logic:**
- Key is `file_path` when present, otherwise `original_url`
- UPDATE first: increments `play_count`, updates `last_played_at`, `slide_index`, title
- If no row updated, INSERT with `play_count = 1`, `first_played_at = last_played_at = now`

**Validation:**
- Only accepts media types: video, audio, image, lyrics, presentation, text, files
- Any other type (including `themes`) returns an error
- If neither `file_path` nor `original_url` is provided, returns an error

**Input:** `HistoryEntry` JSON with fields:
- `media_type` (required): video, audio, image, lyrics, presentation, text, files
- `title` (required): display title
- `artist`, `duration`, `file_path`, `original_url`, `slide_index`, `total_slides`, `played_for`: optional

**Returns:** `HistoryRecordResult`
```rust
struct HistoryRecordResult {
    id: String,        // UUID of the entry
    inserted: bool,    // true if INSERT, false if UPDATE
    play_count: i64,   // final play count after operation
}
```

---

### `history_search(filters_json: String) -> Result<Vec<HistoryEntryRow>, String>`

Queries history entries with optional filters. When `query` is non-empty, entries are filtered
through the `media_history_fts` FTS5 index over `title`, `artist`, `file_path`, and `original_url`
using quoted prefix terms (`"term"*`); whitespace-separated terms are ANDed and diacritics are
folded. Punctuation-only queries return no rows.

**Input:** `HistoryFilters` JSON:
```json
{
  "media_types": ["video", "audio", ...] | null,
  "date_from": 1234567890000 | null,
  "date_to": 1234567890000 | null,
  "query": "search term" | null,
  "sort": "newest" | "oldest" | "duration" | null
}
```

**Returns:** Array of `HistoryEntryRow` (same as `HistoryEntry` but includes `id`)

---

### `history_update(id: String, patch_json: String) -> Result<(), String>`

Partial update of an entry.

**Input:** Patch JSON with any subset of:
- `played_for`, `slide_index`, `total_slides`, `title`, `artist`, `duration`

**Returns:** `Ok(())` on success

---

### `history_delete(id: String) -> Result<(), String>`

Deletes a single entry by ID.

**Returns:** `Ok(())` on success

---

### `history_clear() -> Result<(), String>`

Deletes all entries from the history table.

**Returns:** `Ok(())` on success

---

### `history_purge(older_than_ms: i64) -> Result<usize, String>`

Deletes entries where `last_played_at < older_than_ms`.

**Returns:** Number of deleted rows

---

### `history_stats() -> Result<HistoryStats, String>`

Returns aggregate statistics.

**Returns:** `HistoryStats`
```rust
struct HistoryStats {
    total_entries: i64,
    by_type: [{ media_type: String, count: i64 }],  // per-type counts
    total_play_count: i64,
    total_played_for: i64,  // cumulative seconds
    oldest_entry: Option<i64>,  // MIN(last_played_at)
    newest_entry: Option<i64>,  // MAX(last_played_at)
}
```

---

### `history_bounds() -> Result<{ oldest: i64, newest: i64 }, String>`

Returns min/max `last_played_at` values.

**Returns:**
```rust
{ oldest: 1234567890000, newest: 1234567890000 }
```

Used to set calendar min/max dates in the UI.

---

## Types

### `HistoryEntry` (input to `history_record`)

```rust
struct HistoryEntry {
    media_type: String,  // required
    title: String,       // required
    artist: Option<String>,
    duration: Option<i64>,   // seconds
    file_path: Option<String>,
    original_url: Option<String>,
    slide_index: Option<i64>,
    total_slides: Option<i64>,
    played_for: Option<i64>,  // cumulative seconds
}
```

### `HistoryEntryRow` (output from `history_search`)

Same as `HistoryEntry` plus:
- `id: String` - primary key
- `play_count: i64` - number of presentations
- `first_played_at: i64` - first presentation timestamp
- `last_played_at: i64` - last presentation timestamp