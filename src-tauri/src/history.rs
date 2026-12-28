//! Media history tracking for Lumen.
//!
//! This module provides persistent history tracking for all presented media.
//! It records when media is played, aggregates play counts, and provides
//! filtering and search capabilities for the history UI.
//!
//! ## Database Schema
//!
//! The `media_history` table stores one entry per unique media item, identified
//! by `file_path` or `original_url`. Re-presentations upsert the existing entry,
//! incrementing `play_count` and updating `last_played_at`. The
//! `media_history_fts` FTS5 table mirrors searchable text and is kept in sync
//! whenever history rows are inserted, updated or removed.
//!
//! ## Commands
//!
//! - `history_record(entry)` — upsert a history entry
//! - `history_search(filters)` — query history with filters
//! - `history_update(id, patch)` — partial update of an entry
//! - `history_delete(id)` — remove a single entry
//! - `history_clear()` — delete all entries
//! - `history_purge(older_than_ms)` — delete entries older than threshold
//! - `history_stats()` — aggregate statistics by type
//! - `history_bounds()` — min/max `last_played_at` values

use rusqlite::types::Value;
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::State;
use uuid::Uuid;

use crate::paths;
use crate::remote;

/// The SQL schema for the media_history table (source of truth).
/// Sync with `docs/rust/history-schema.md` on any change.
const HISTORY_TABLE: &str = "CREATE TABLE IF NOT EXISTS media_history (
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
CREATE VIRTUAL TABLE IF NOT EXISTS media_history_fts USING fts5(
  title,
  artist,
  file_path,
  original_url,
  tokenize='unicode61 remove_diacritics 2'
);";

/// Creates the media_history table and FTS5 index if they don't exist.
pub fn ensure_history_table(conn: &Connection) -> Result<(), String> {
    let fts_existed = conn
        .query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'media_history_fts'",
            rusqlite::params![],
            |row| row.get::<_, i64>(0),
        )
        .map_err(|e| e.to_string())?
        > 0;

    conn.execute_batch(HISTORY_TABLE)
        .map_err(|e| e.to_string())?;

    if !fts_existed {
        conn.execute(
            "INSERT INTO media_history_fts(rowid, title, artist, file_path, original_url)
             SELECT rowid, title, artist, file_path, original_url FROM media_history",
            rusqlite::params![],
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}

fn refresh_history_fts(conn: &Connection, rowid: i64) -> Result<(), String> {
    conn.execute(
        "DELETE FROM media_history_fts WHERE rowid = ?",
        rusqlite::params![rowid],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO media_history_fts(rowid, title, artist, file_path, original_url)
         SELECT rowid, title, artist, file_path, original_url
         FROM media_history WHERE rowid = ?",
        rusqlite::params![rowid],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn fts_match_query(query: &str) -> Option<String> {
    let terms: Vec<String> = query
        .split_whitespace()
        .filter(|term| term.chars().any(char::is_alphanumeric))
        .map(|term| format!("\"{}\"*", term.replace('"', "\"\"")))
        .collect();
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" "))
    }
}

/// Opens the database and initializes the history table.
pub fn initialize_history_store() -> Result<HistoryStore, String> {
    let db_path = paths::db_path()?;
    let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;
    ensure_history_table(&conn)?;
    Ok(HistoryStore {
        conn: tokio::sync::Mutex::new(conn),
    })
}

/// Wraps a SQLite connection for shared access across Tauri commands.
pub struct HistoryStore {
    pub conn: tokio::sync::Mutex<Connection>,
}

/// Input payload for [`history_record`].
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntryInput {
    pub media_type: String,
    pub title: String,
    pub artist: Option<String>,
    pub duration: Option<i64>,
    pub file_path: Option<String>,
    pub original_url: Option<String>,
    pub slide_index: Option<i64>,
    pub total_slides: Option<i64>,
    pub played_for: Option<i64>,
}

/// Result of [`history_record`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryRecordResult {
    pub id: String,
    pub inserted: bool,
    pub play_count: i64,
}

/// A single row from the media_history table.
#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub media_type: String,
    pub title: String,
    pub artist: Option<String>,
    pub duration: Option<i64>,
    pub file_path: Option<String>,
    pub original_url: Option<String>,
    pub slide_index: Option<i64>,
    pub total_slides: Option<i64>,
    pub played_for: i64,
    pub play_count: i64,
    pub first_played_at: i64,
    pub last_played_at: i64,
}

impl HistoryEntry {
    fn from_row(row: &rusqlite::Row<'_>) -> Result<Self, rusqlite::Error> {
        Ok(Self {
            id: row.get(0)?,
            media_type: row.get(1)?,
            title: row.get(2)?,
            artist: row.get(3)?,
            duration: row.get(4)?,
            file_path: row.get(5)?,
            original_url: row.get(6)?,
            slide_index: row.get(7)?,
            total_slides: row.get(8)?,
            played_for: row.get(9)?,
            play_count: row.get(10)?,
            first_played_at: row.get(11)?,
            last_played_at: row.get(12)?,
        })
    }
}

/// Patch payload for [`history_update`].
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPatch {
    pub played_for: Option<i64>,
    pub slide_index: Option<i64>,
    pub total_slides: Option<i64>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub duration: Option<i64>,
}

/// Filters payload for [`history_search`].
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryFilters {
    pub media_types: Option<Vec<String>>,
    pub date_from: Option<i64>,
    pub date_to: Option<i64>,
    pub query: Option<String>,
    pub sort: Option<String>,
}

/// Stats payload for [`history_stats`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryStats {
    pub total_entries: i64,
    pub by_type: Vec<TypeStats>,
    pub total_play_count: i64,
    pub total_played_for: i64,
    pub oldest_entry: Option<i64>,
    pub newest_entry: Option<i64>,
}

/// Per-type count for [`HistoryStats`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TypeStats {
    pub media_type: String,
    pub count: i64,
}

/// Bounds payload for [`history_bounds`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryBounds {
    pub oldest: i64,
    pub newest: i64,
}

const ALLOWED_MEDIA_TYPES: [&str; 7] = [
    "video", "audio", "image", "lyrics", "presentation", "text", "files",
];

#[tauri::command]
pub async fn history_record(
    store: State<'_, HistoryStore>,
    entry: HistoryEntryInput,
) -> Result<HistoryRecordResult, String> {
    if !ALLOWED_MEDIA_TYPES.contains(&entry.media_type.as_str()) {
        return Err(format!(
            "Invalid media_type '{}'. Allowed: video, audio, image, lyrics, presentation, text, files",
            entry.media_type
        ));
    }

    let dedupe_key = entry
        .file_path
        .as_ref()
        .or(entry.original_url.as_ref())
        .cloned()
        .ok_or("either file_path or original_url is required for dedupe")?;

    let now = remote::now_ms();
    let conn = store.conn.lock().await;
    let key = dedupe_key.as_str();

    let changes = conn
        .execute(
            "UPDATE media_history
             SET play_count = play_count + 1,
                 last_played_at = ?,
                 slide_index = COALESCE(?, slide_index),
                 title = COALESCE(NULLIF(?, ''), title)
             WHERE file_path = ? OR original_url = ?",
            rusqlite::params![now, entry.slide_index, entry.title.clone(), key, key],
        )
        .map_err(|e| e.to_string())?;

    if changes > 0 {
        let row = conn
            .query_row(
                "SELECT rowid, id, play_count FROM media_history WHERE file_path = ? OR original_url = ? LIMIT 1",
                rusqlite::params![key, key],
                |row: &rusqlite::Row<'_>| -> Result<(i64, String, i64), rusqlite::Error> {
                    Ok((row.get(0)?, row.get(1)?, row.get(2)?))
                },
            )
            .map_err(|e| e.to_string())?;

        refresh_history_fts(&conn, row.0)?;

        return Ok(HistoryRecordResult {
            id: row.1,
            inserted: false,
            play_count: row.2,
        });
    }

    let id = Uuid::new_v4().to_string();

    conn.execute(
        "INSERT INTO media_history
         (id, media_type, title, artist, duration, file_path, original_url,
          slide_index, total_slides, played_for, play_count,
          first_played_at, last_played_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
        rusqlite::params![
            id,
            entry.media_type,
            entry.title.clone(),
            entry.artist,
            entry.duration,
            entry.file_path,
            entry.original_url,
            entry.slide_index,
            entry.total_slides,
            entry.played_for.unwrap_or(0),
            now,
            now
        ],
    )
    .map_err(|e| e.to_string())?;

    refresh_history_fts(&conn, conn.last_insert_rowid())?;

    Ok(HistoryRecordResult {
        id,
        inserted: true,
        play_count: 1,
    })
}

#[tauri::command]
pub async fn history_search(
    store: State<'_, HistoryStore>,
    filters: HistoryFilters,
) -> Result<Vec<HistoryEntry>, String> {
    let mut sql = "SELECT id, media_type, title, artist, duration, file_path, original_url, slide_index, total_slides, played_for, play_count, first_played_at, last_played_at FROM media_history".to_string();

    let mut where_clauses: Vec<String> = Vec::new();
    let mut params: Vec<Value> = Vec::new();

    if let Some(ref media_types) = filters.media_types {
        if !media_types.is_empty() {
            let placeholders: Vec<String> = media_types.iter().map(|_| "?".to_string()).collect();
            where_clauses.push(format!("media_type IN ({})", placeholders.join(", ")));
            for mt in media_types {
                params.push(Value::Text(mt.clone()));
            }
        }
    }

    if let Some(date_from) = filters.date_from {
        where_clauses.push("last_played_at >= ?".to_string());
        params.push(Value::Integer(date_from));
    }

    if let Some(date_to) = filters.date_to {
        where_clauses.push("last_played_at <= ?".to_string());
        params.push(Value::Integer(date_to));
    }

    if let Some(ref query) = filters.query {
        if !query.trim().is_empty() {
            match fts_match_query(query) {
                Some(match_query) => {
                    where_clauses.push(
                        "media_history.rowid IN (SELECT rowid FROM media_history_fts WHERE media_history_fts MATCH ?)"
                            .to_string(),
                    );
                    params.push(Value::Text(match_query));
                }
                None => where_clauses.push("0".to_string()),
            }
        }
    }

    if !where_clauses.is_empty() {
        sql.push_str(&format!(" WHERE {}", where_clauses.join(" AND ")));
    }

    let sort = filters.sort.as_deref().unwrap_or("newest");
    let order = match sort {
        "oldest" => "last_played_at ASC",
        "duration" => "duration DESC",
        _ => "last_played_at DESC",
    };
    sql.push_str(&format!(" ORDER BY {}", order));

    let rows = {
        let conn = store.conn.lock().await;
        let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
        conn.prepare(&sql)
            .map_err(|e| e.to_string())?
            .query_map(refs.as_slice(), |row| HistoryEntry::from_row(row))
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    Ok(rows)
}

#[tauri::command]
pub async fn history_update(
    store: State<'_, HistoryStore>,
    id: String,
    patch: HistoryPatch,
) -> Result<(), String> {
    let mut set_clauses: Vec<String> = Vec::new();
    let mut params: Vec<Value> = Vec::new();
    let touches_fts = patch.title.is_some() || patch.artist.is_some();

    if let Some(played_for) = patch.played_for {
        set_clauses.push(format!("played_for = ?{}", params.len() + 1));
        params.push(Value::Integer(played_for as i64));
    }

    if let Some(slide_index) = patch.slide_index {
        set_clauses.push(format!("slide_index = ?{}", params.len() + 1));
        params.push(Value::Integer(slide_index as i64));
    }

    if let Some(total_slides) = patch.total_slides {
        set_clauses.push(format!("total_slides = ?{}", params.len() + 1));
        params.push(Value::Integer(total_slides as i64));
    }

    if let Some(title) = patch.title {
        set_clauses.push(format!("title = ?{}", params.len() + 1));
        params.push(Value::Text(title));
    }

    if let Some(artist) = patch.artist {
        set_clauses.push(format!("artist = ?{}", params.len() + 1));
        params.push(Value::Text(artist));
    }

    if let Some(duration) = patch.duration {
        set_clauses.push(format!("duration = ?{}", params.len() + 1));
        params.push(Value::Integer(duration));
    }

    if set_clauses.is_empty() {
        return Ok(());
    }

    params.push(Value::Text(id.clone()));

    let sql = format!(
        "UPDATE media_history SET {} WHERE id = ?",
        set_clauses.join(", ")
    );

    let conn = store.conn.lock().await;
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    let changes = conn
        .execute(&sql, refs.as_slice())
        .map_err(|e| e.to_string())?;

    if touches_fts && changes > 0 {
        let rowid: i64 = conn
            .query_row(
                "SELECT rowid FROM media_history WHERE id = ?",
                rusqlite::params![id],
                |row| row.get(0),
            )
            .map_err(|e| e.to_string())?;
        refresh_history_fts(&conn, rowid)?;
    }

    Ok(())
}

#[tauri::command]
pub async fn history_delete(store: State<'_, HistoryStore>, id: String) -> Result<(), String> {
    let mut conn = store.conn.lock().await;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM media_history_fts WHERE rowid = (SELECT rowid FROM media_history WHERE id = ?)",
        rusqlite::params![id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM media_history WHERE id = ?", rusqlite::params![id])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn history_clear(store: State<'_, HistoryStore>) -> Result<(), String> {
    let mut conn = store.conn.lock().await;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM media_history_fts", rusqlite::params![])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM media_history", rusqlite::params![])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn history_purge(store: State<'_, HistoryStore>, older_than_ms: i64) -> Result<usize, String> {
    let mut conn = store.conn.lock().await;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM media_history_fts WHERE rowid IN (SELECT rowid FROM media_history WHERE last_played_at < ?)",
        rusqlite::params![older_than_ms],
    )
    .map_err(|e| e.to_string())?;
    let deleted = tx
        .execute(
            "DELETE FROM media_history WHERE last_played_at < ?",
            rusqlite::params![older_than_ms],
        )
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(deleted)
}

#[tauri::command]
pub async fn history_stats(store: State<'_, HistoryStore>) -> Result<HistoryStats, String> {
    let conn = store.conn.lock().await;

    let total_entries: i64 = conn
        .query_row("SELECT COUNT(*) FROM media_history", rusqlite::params![], |row| row.get(0))
        .map_err(|e| e.to_string())?;

    let total_play_count: i64 = conn
        .query_row(
            "SELECT COALESCE(SUM(play_count), 0) FROM media_history",
            rusqlite::params![],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;

    let total_played_for: i64 = conn
        .query_row(
            "SELECT COALESCE(SUM(played_for), 0) FROM media_history",
            rusqlite::params![],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;

    let oldest_entry: Option<i64> = conn
        .query_row("SELECT MIN(last_played_at) FROM media_history", rusqlite::params![], |row| row.get(0))
        .map_err(|e| e.to_string())?;

    let newest_entry: Option<i64> = conn
        .query_row("SELECT MAX(last_played_at) FROM media_history", rusqlite::params![], |row| row.get(0))
        .map_err(|e| e.to_string())?;

    let by_type_rows: Vec<TypeStats> = conn
        .prepare("SELECT media_type, COUNT(*) FROM media_history GROUP BY media_type ORDER BY COUNT(*) DESC")
        .map_err(|e| e.to_string())?
        .query_map(rusqlite::params![], |row| {
            Ok(TypeStats {
                media_type: row.get(0)?,
                count: row.get(1)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;

    Ok(HistoryStats {
        total_entries,
        by_type: by_type_rows,
        total_play_count,
        total_played_for,
        oldest_entry,
        newest_entry,
    })
}

#[tauri::command]
pub async fn history_bounds(store: State<'_, HistoryStore>) -> Result<HistoryBounds, String> {
    let conn = store.conn.lock().await;

    let oldest: Option<i64> = conn
        .query_row("SELECT MIN(last_played_at) FROM media_history", rusqlite::params![], |row| row.get(0))
        .map_err(|e| e.to_string())?;

    let newest: Option<i64> = conn
        .query_row("SELECT MAX(last_played_at) FROM media_history", rusqlite::params![], |row| row.get(0))
        .map_err(|e| e.to_string())?;

    Ok(HistoryBounds {
        oldest: oldest.unwrap_or(0),
        newest: newest.unwrap_or(0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn match_count(conn: &Connection, term: &str) -> i64 {
        conn.query_row(
            "SELECT COUNT(*) FROM media_history_fts WHERE media_history_fts MATCH ?",
            rusqlite::params![format!("\"{}\"*", term)],
            |row| row.get(0),
        )
        .unwrap()
    }

    #[test]
    fn fts_match_query_formats_terms() {
        assert_eq!(
            fts_match_query("star wars"),
            Some("\"star\"* \"wars\"*".to_string())
        );
        assert_eq!(fts_match_query("  !!! "), None);
        assert_eq!(
            fts_match_query("verdadeiro!"),
            Some("\"verdadeiro!\"*".to_string())
        );
    }

    #[test]
    fn fts_round_trip_tracks_updates_and_deletes() {
        let conn = Connection::open_in_memory().unwrap();
        ensure_history_table(&conn).unwrap();

        conn.execute(
            "INSERT INTO media_history
             (id, media_type, title, artist, duration, file_path, original_url,
              played_for, play_count, first_played_at, last_played_at)
             VALUES ('1', 'video', 'Original Title', NULL, NULL,
                     'C:/videos/a.mp4', NULL, 0, 1, 1000, 1000)",
            rusqlite::params![],
        )
        .unwrap();
        let rowid = conn.last_insert_rowid();
        refresh_history_fts(&conn, rowid).unwrap();
        assert_eq!(match_count(&conn, "original"), 1);

        conn.execute(
            "UPDATE media_history SET title = 'Updated Title' WHERE rowid = ?",
            rusqlite::params![rowid],
        )
        .unwrap();
        refresh_history_fts(&conn, rowid).unwrap();
        assert_eq!(match_count(&conn, "original"), 0);
        assert_eq!(match_count(&conn, "updated"), 1);

        conn.execute(
            "DELETE FROM media_history_fts WHERE rowid = ?",
            rusqlite::params![rowid],
        )
        .unwrap();
        conn.execute(
            "DELETE FROM media_history WHERE rowid = ?",
            rusqlite::params![rowid],
        )
        .unwrap();
        assert_eq!(match_count(&conn, "updated"), 0);
    }

    #[test]
    fn ensure_history_table_backfills_existing_rows() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE media_history (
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
             INSERT INTO media_history
             (id, media_type, title, artist, duration, file_path, original_url,
              played_for, play_count, first_played_at, last_played_at)
             VALUES ('1', 'video', 'Backfilled Entry', NULL, NULL,
                     'C:/videos/b.mp4', NULL, 0, 1, 1000, 1000);",
        )
        .unwrap();

        ensure_history_table(&conn).unwrap();
        assert_eq!(match_count(&conn, "backfilled"), 1);
    }
}