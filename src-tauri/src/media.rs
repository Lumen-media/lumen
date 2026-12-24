use rusqlite::{params, Connection, Row};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;

use crate::download::dependencies::{tools_dir, ytdlp_binary_name};
use crate::remote;
use crate::url_media::{canonicalize_youtube_url, resolve_youtube};

/// Media library: folder synchronization, CRUD, search, and theme management.
///
/// This module is the heart of Lumen's media catalog. It provides:
/// - Folder synchronization (`media_sync_type`, `media_sync_themes`) that walks
///   configured media directories and upserts file metadata into SQLite.
/// - CRUD operations for media files and themes (`media_insert`, `media_delete`,
///   `media_update_download_status`, `media_insert_theme`).
/// - Full-text search across media types (`media_search`, `media_search_multi`,
///   `media_search_files`).
/// - YouTube URL resolution via [`crate::url_media::resolve_youtube`] and
///   thumbnail caching.
/// - Theme catalog management for presentation theming.
///
/// # Thread safety
///
/// [`MediaStore`] wraps a `rusqlite::Connection` in a `Mutex`, making it safe
/// for concurrent access from Tauri commands. Each command locks briefly for
/// its transaction.
///
/// # Database schema
///
/// The `media_files` table stores one row per file with columns for path, size,
/// modification time, extension, media type, duration, artist, searchable
/// content, original URL (for URL-based entries), thumbnail paths, download
/// status, and folder. The `theme_files` table tracks theme assets separately.
///
/// # Frontend commands
///
/// All `pub` functions marked with `#[tauri::command]` are exposed to the
/// frontend via Tauri's IPC. They follow the naming pattern `media_*`.
const MEDIA_BOOTSTRAP: &str = "
DROP TRIGGER IF EXISTS mf_ai;
DROP TRIGGER IF EXISTS mf_au;
DROP TRIGGER IF EXISTS mf_ad;
DROP TABLE IF EXISTS media_search;
CREATE TABLE IF NOT EXISTS media_files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  path        TEXT    NOT NULL UNIQUE,
  size        INTEGER NOT NULL DEFAULT 0,
  modified_at INTEGER NOT NULL DEFAULT 0,
  extension   TEXT    NOT NULL DEFAULT '',
  media_type  TEXT    NOT NULL,
  duration    REAL,
  artist      TEXT,
  content     TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch()),
  folder      TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_mf_type ON media_files (media_type);
CREATE INDEX IF NOT EXISTS idx_mf_name ON media_files (name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS media_folders (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  path        TEXT    NOT NULL UNIQUE,
  media_type  TEXT    NOT NULL,
  parent_path TEXT    NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_mfolder_type ON media_folders (media_type);
CREATE INDEX IF NOT EXISTS idx_mfolder_parent ON media_folders (media_type, parent_path);
CREATE TABLE IF NOT EXISTS theme_files (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  path        TEXT    NOT NULL UNIQUE,
  size        INTEGER NOT NULL DEFAULT 0,
  modified_at INTEGER NOT NULL DEFAULT 0,
  extension   TEXT    NOT NULL DEFAULT '',
  content_hash TEXT,
  created_at  INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS idx_tf_name ON theme_files (name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_tf_content_hash ON theme_files (content_hash);
";

const MEDIA_ALREADY_CREATED_TABLES: &[(&str, &[(&str, &str)])] = &[
    (
        "media_files",
        &[
            ("content", "ALTER TABLE media_files ADD COLUMN content TEXT"),
            (
                "original_url",
                "ALTER TABLE media_files ADD COLUMN original_url TEXT",
            ),
            (
                "thumbnail_path",
                "ALTER TABLE media_files ADD COLUMN thumbnail_path TEXT",
            ),
            (
                "remote_thumbnail_url",
                "ALTER TABLE media_files ADD COLUMN remote_thumbnail_url TEXT",
            ),
            (
                "download_status",
                "ALTER TABLE media_files ADD COLUMN download_status TEXT NOT NULL DEFAULT 'downloaded'",
            ),
            (
                "folder",
                "ALTER TABLE media_files ADD COLUMN folder TEXT NOT NULL DEFAULT ''",
            ),
        ],
    ),
    (
        "theme_files",
        &[(
            "content_hash",
            "ALTER TABLE theme_files ADD COLUMN content_hash TEXT",
        )],
    ),
    (
        "media_folders",
        &[
            ("name", "ALTER TABLE media_folders ADD COLUMN name TEXT NOT NULL DEFAULT ''"),
            ("path", "ALTER TABLE media_folders ADD COLUMN path TEXT NOT NULL UNIQUE DEFAULT ''"),
            ("media_type", "ALTER TABLE media_folders ADD COLUMN media_type TEXT NOT NULL DEFAULT ''"),
            ("parent_path", "ALTER TABLE media_folders ADD COLUMN parent_path TEXT NOT NULL DEFAULT ''"),
            ("created_at", "ALTER TABLE media_folders ADD COLUMN created_at INTEGER NOT NULL DEFAULT (unixepoch())"),
        ],
    ),
];

const MEDIA_EXTRA_INDEXES: &str = "
CREATE INDEX IF NOT EXISTS idx_mf_original_url ON media_files (original_url);
CREATE INDEX IF NOT EXISTS idx_mf_content ON media_files (content);
CREATE INDEX IF NOT EXISTS idx_mf_type_content ON media_files (media_type, content);
";

/// Input structure for inserting or updating a media file record.
///
/// Used by [`media_insert`] and [`media_upload_files`]. All fields are required
/// except the optional metadata fields.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFileInput {
    /// Display name of the media file.
    pub name: String,
    /// Absolute filesystem path to the media file.
    pub path: String,
    /// File size in bytes.
    pub size: i64,
    /// Last modification timestamp in milliseconds since UNIX epoch.
    pub modified_at: i64,
    /// File extension (e.g., "mp4", "mp3", "jpg", "url").
    pub extension: String,
    /// Duration in seconds (for audio/video files), if available.
    pub duration: Option<f64>,
    /// Artist/creator metadata, if available.
    pub artist: Option<String>,
    /// Original remote URL (for URL-based media entries like YouTube).
    pub original_url: Option<String>,
    /// Local path to thumbnail image, if available.
    pub thumbnail_path: Option<String>,
    /// Remote URL to thumbnail image, if available.
    pub remote_thumbnail_url: Option<String>,
    /// Download status: `"downloaded"`, `"not_downloaded"`, or `"missing"`.
    pub download_status: Option<String>,
    /// Extracted text/content for search (e.g., presentation slide text).
    #[serde(default)]
    pub content: Option<String>,
    /// Folder path relative to the media type root directory.
    #[serde(default)]
    pub folder: Option<String>,
}

/// Public representation of a media file for frontend consumption.
///
/// Returned by list/search commands (`media_list`, `media_search`,
/// `media_get_by_id`, etc.). The `download_status` is always present
/// (defaults to `"downloaded"` for local files, `"not_downloaded"` for
/// URL-based entries).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFileInfo {
    /// Unique database identifier.
    pub id: i64,
    /// Display name of the media file.
    pub name: String,
    /// Absolute filesystem path to the media file.
    pub path: String,
    /// File size in bytes.
    pub size: i64,
    /// Last modification timestamp in milliseconds since UNIX epoch.
    pub modified_at: i64,
    /// File extension (e.g., "mp4", "mp3", "jpg", "url").
    pub extension: String,
    /// Folder path relative to the media type root directory.
    pub folder: String,
    /// Duration in seconds (for audio/video files), if available.
    pub duration: Option<f64>,
    /// Title for display (alias of `name`).
    pub title: String,
    /// Artist/creator metadata, if available.
    pub artist: Option<String>,
    /// Original remote URL (for URL-based media entries).
    pub original_url: Option<String>,
    /// Local path to thumbnail image, if available.
    pub thumbnail_path: Option<String>,
    /// Remote URL to thumbnail image, if available.
    pub remote_thumbnail_url: Option<String>,
    /// Download status: `"downloaded"`, `"not_downloaded"`, or `"missing"`.
    pub download_status: String,
}

/// Search result hit from media search operations.
///
/// Includes the media type so the frontend can filter/group results. The
/// `rank` field is currently always `0` (reserved for future relevance
/// scoring). `download_status` is `Option` because the search query may not
/// select it for all media types.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    /// Unique database identifier.
    pub id: i64,
    /// Display name of the media file.
    pub name: String,
    /// Absolute filesystem path to the media file.
    pub path: String,
    /// Media type category (e.g., "video", "audio", "image", "files", "presentation", "themes").
    pub media_type: String,
    /// Artist/creator metadata, if available.
    pub artist: Option<String>,
    /// Duration in seconds (for audio/video files), if available.
    pub duration: Option<f64>,
    /// Last modification timestamp in milliseconds since UNIX epoch.
    pub modified_at: i64,
    /// Search ranking score (currently always `0`).
    pub rank: i64,
    /// Title for display, if available.
    pub title: Option<String>,
    /// Original remote URL (for URL-based media entries).
    pub original_url: Option<String>,
    /// Local path to thumbnail image, if available.
    pub thumbnail_path: Option<String>,
    /// Remote URL to thumbnail image, if available.
    pub remote_thumbnail_url: Option<String>,
    /// Download status, if available.
    pub download_status: Option<String>,
}

/// Represents a theme file stored in the theme catalog.
///
/// Returned by [`media_list_themes`] and managed by [`media_insert_theme`]
/// / [`media_delete_theme`]. Themes are presentation assets (CSS, fonts,
/// backgrounds) that can be applied to slides/lyrics.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeFile {
    /// Unique database identifier.
    pub id: i64,
    /// Display name of the theme file.
    pub name: String,
    /// Absolute filesystem path to the theme file.
    pub path: String,
    /// File size in bytes.
    pub size: i64,
    /// Last modification timestamp in milliseconds since UNIX epoch.
    pub modified_at: i64,
    /// File extension.
    pub extension: String,
}

/// Media store managing SQLite connection for media catalog persistence.
///
/// Created once at app startup via [`initialize_media_store`] and registered
/// with Tauri's state manager. All `media_*` commands access it through
/// `State<MediaStore>`. The connection is wrapped in a `Mutex` to serialize
/// access; Tauri commands for media naturally queue up so contention is low.
pub struct MediaStore {
    conn: Mutex<Connection>,
}

/// Creates the media store, opens the SQLite database, runs bootstrap SQL,
/// and ensures schema columns/indexes exist.
///
/// # Errors
///
/// Returns an error string if the database path cannot be resolved, the
/// connection fails to open, or any bootstrap SQL statement fails.
///
/// # Panics
///
/// Panics if the mutex is poisoned (only possible if another thread
/// panicked while holding the lock).
pub fn initialize_media_store() -> Result<MediaStore, String> {
    let db_path = crate::paths::db_path()?;
    let conn = Connection::open(&db_path).map_err(|e| e.to_string())?;
    conn.execute_batch(MEDIA_BOOTSTRAP).map_err(|e| e.to_string())?;

    for &(table, columns) in MEDIA_ALREADY_CREATED_TABLES {
        ensure_columns(&conn, table, columns)?;
    }
    conn.execute_batch(MEDIA_EXTRA_INDEXES)
        .map_err(|e| e.to_string())?;

    Ok(MediaStore {
        conn: Mutex::new(conn),
    })
}

fn ensure_columns(conn: &Connection, table: &str, columns: &[(&str, &str)]) -> Result<(), String> {
    let mut stmt = conn
        .prepare(format!("PRAGMA table_info({table})").as_str())
        .map_err(|e| e.to_string())?;
    let names = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);

    let has = |name: &str| names.iter().any(|n| n == name);
    for &(name, sql) in columns {
        if !has(name) {
            conn.execute_batch(sql).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[allow(dead_code)]
struct MediaRow {
    id: i64,
    name: String,
    path: String,
    size: i64,
    modified_at: i64,
    extension: String,
    media_type: String,
    duration: Option<f64>,
    artist: Option<String>,
    content: Option<String>,
    original_url: Option<String>,
    thumbnail_path: Option<String>,
    remote_thumbnail_url: Option<String>,
    download_status: Option<String>,
    folder: String,
}

fn row_from_media(row: &Row<'_>) -> rusqlite::Result<MediaRow> {
    Ok(MediaRow {
        id: row.get(0)?,
        name: row.get(1)?,
        path: row.get(2)?,
        size: row.get(3)?,
        modified_at: row.get(4)?,
        extension: row.get(5)?,
        media_type: row.get(6)?,
        duration: row.get(7)?,
        artist: row.get(8)?,
        content: row.get(9)?,
        original_url: row.get(10)?,
        thumbnail_path: row.get(11)?,
        remote_thumbnail_url: row.get(12)?,
        download_status: row.get(13)?,
        folder: row.get(14)?,
    })
}

fn file_info_from_row(row: &MediaRow) -> MediaFileInfo {
    let default_status = if row.extension == "url" {
        "not_downloaded"
    } else {
        "downloaded"
    };
    let download_status = match row.download_status.as_deref() {
        Some("not_downloaded") | Some("downloaded") | Some("missing") => {
            row.download_status.clone().unwrap()
        }
        _ => default_status.to_string(),
    };
    MediaFileInfo {
        id: row.id,
        name: row.name.clone(),
        path: row.path.clone(),
        size: row.size,
        modified_at: row.modified_at,
        extension: row.extension.clone(),
        folder: row.folder.clone(),
        duration: row.duration,
        title: row.name.clone(),
        artist: row.artist.clone(),
        original_url: row.original_url.clone(),
        thumbnail_path: row.thumbnail_path.clone(),
        remote_thumbnail_url: row.remote_thumbnail_url.clone(),
        download_status,
    }
}

fn search_hit_from_row(row: &MediaRow) -> SearchHit {
    SearchHit {
        id: row.id,
        name: row.name.clone(),
        path: row.path.clone(),
        media_type: row.media_type.clone(),
        artist: row.artist.clone(),
        duration: row.duration,
        modified_at: row.modified_at,
        rank: 0,
        title: Some(row.name.clone()),
        original_url: row.original_url.clone(),
        thumbnail_path: row.thumbnail_path.clone(),
        remote_thumbnail_url: row.remote_thumbnail_url.clone(),
        download_status: row.download_status.clone(),
    }
}

fn query_rows(
    conn: &Connection,
    sql: &str,
    params: &[&dyn rusqlite::ToSql],
) -> Result<Vec<MediaRow>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params, row_from_media)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

fn query_folder_names(
    conn: &Connection,
    sql: &str,
    params: &[&dyn rusqlite::ToSql],
) -> Result<Vec<String>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let names = stmt
        .query_map(params, |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(names)
}

fn default_download_status(file: &MediaFileInput) -> String {
    file.download_status.clone().unwrap_or_else(|| {
        if file.extension == "url" {
            "not_downloaded".to_string()
        } else {
            "downloaded".to_string()
        }
    })
}

fn folder_of(file: &MediaFileInput) -> String {
    file.folder.clone().unwrap_or_default()
}

fn insert_media_file(conn: &Connection, file: &MediaFileInput, media_type: &str) -> Result<(), String> {
    let download_status = default_download_status(file);
    let folder = folder_of(file);
    conn.execute(
        "INSERT INTO media_files (name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
         ON CONFLICT(path) DO UPDATE SET
           name                 = excluded.name,
           size                 = excluded.size,
           modified_at          = excluded.modified_at,
           extension            = excluded.extension,
           duration             = excluded.duration,
           artist               = excluded.artist,
           content              = COALESCE(excluded.content, media_files.content),
           original_url         = excluded.original_url,
           thumbnail_path       = COALESCE(excluded.thumbnail_path, media_files.thumbnail_path),
           remote_thumbnail_url = COALESCE(excluded.remote_thumbnail_url, media_files.remote_thumbnail_url),
           download_status      = excluded.download_status,
           folder               = excluded.folder",
        params![
            file.name,
            file.path,
            file.size,
            file.modified_at,
            file.extension,
            media_type,
            file.duration,
            file.artist,
            file.content,
            file.original_url,
            file.thumbnail_path,
            file.remote_thumbnail_url,
            download_status,
            folder
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn escape_like(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '#' => out.push_str("##"),
            '%' => {
                out.push('#');
                out.push('%');
            }
            '_' => {
                out.push('#');
                out.push('_');
            }
            _ => out.push(ch),
        }
    }
    out
}

fn search_media_rows(
    conn: &Connection,
    trimmed: &str,
    full_content: bool,
    media_type: Option<&str>,
    limit: i64,
) -> Result<Vec<MediaRow>, String> {
    let mut conditions: Vec<String> = Vec::new();
    let mut params: Vec<rusqlite::types::Value> = Vec::new();

    for term in trimmed.split_whitespace() {
        let like = format!("%{}%", escape_like(term));
        let next = params.len();
        if full_content {
            conditions.push(format!(
                "(name LIKE ?{} ESCAPE '#' OR COALESCE(artist, '') LIKE ?{} ESCAPE '#' OR COALESCE(content, '') LIKE ?{} ESCAPE '#')",
                next + 1,
                next + 2,
                next + 3
            ));
            params.push(rusqlite::types::Value::Text(like.clone()));
            params.push(rusqlite::types::Value::Text(like.clone()));
            params.push(rusqlite::types::Value::Text(like));
        } else {
            conditions.push(format!(
                "(name LIKE ?{} ESCAPE '#' OR COALESCE(artist, '') LIKE ?{} ESCAPE '#')",
                next + 1,
                next + 2
            ));
            params.push(rusqlite::types::Value::Text(like.clone()));
            params.push(rusqlite::types::Value::Text(like));
        }
    }

    if let Some(media_type) = media_type {
        conditions.push(format!("media_type = ?{}", params.len() + 1));
        params.push(rusqlite::types::Value::Text(media_type.to_string()));
    }

    let sql = format!(
        "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE {} ORDER BY name COLLATE NOCASE LIMIT ?{}",
        conditions.join(" AND "),
        params.len() + 1
    );
    params.push(rusqlite::types::Value::Integer(limit));

    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    query_rows(conn, &sql, refs.as_slice())
}

/// Initializes the media store (no-op, ensures store is ready).
///
/// # Tauri command (frontend API)
///
/// `invoke('media_initialize')` resolves with `null` on success.
///
/// # Errors
///
/// Returns an error string if the database lock cannot be acquired (should
/// not happen under normal operation).
#[tauri::command]
pub async fn media_initialize(store: State<'_, MediaStore>) -> Result<(), String> {
    let _conn = store.conn.lock().await;
    Ok(())
}

pub async fn sync_media_type_internal(
    store: &MediaStore,
    media_type: &str,
    files: Vec<MediaFileInput>,
) -> Result<(), String> {
    let conn = store.conn.lock().await;

    let existing = query_rows(
        &conn,
        "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE media_type = ?1 AND extension != 'url'",
        &[&media_type],
    )?;
    let mut existing_paths: Vec<String> = existing.iter().map(|r| r.path.clone()).collect();
    existing_paths.sort_unstable();

    let mut fs_paths: Vec<String> = files.iter().map(|f| f.path.clone()).collect();
    fs_paths.sort_unstable();

    let mut fs_folders: std::collections::HashMap<String, (String, String)> = std::collections::HashMap::new(); // path -> (name, parent_path)
    for file in &files {
        if let Some(ref folder) = file.folder {
            if !folder.is_empty() {
                let parts: Vec<&str> = folder.split('/').collect();
                let mut current_path = String::new();
                for (i, part) in parts.iter().enumerate() {
                    if i == 0 {
                        current_path = part.to_string();
                    } else {
                        current_path = format!("{}/{}", current_path, part);
                    }
                    let parent_path = if i == 0 {
                        String::new()
                    } else {
                        parts[..i].join("/")
                    };
                    fs_folders.insert(current_path.clone(), (part.to_string(), parent_path));
                }
            }
        }
    }

    for file in &files {
        if existing_paths.binary_search(&file.path).is_err() {
            insert_media_file(&conn, file, &media_type)?;
        }
    }

    for path in &existing_paths {
        if fs_paths.binary_search(path).is_err() {
            conn.execute(
                "DELETE FROM media_files WHERE path = ?1 AND extension != 'url'",
                params![path],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    for (path, (name, parent_path)) in fs_folders {
        conn.execute(
            "INSERT OR IGNORE INTO media_folders (name, path, media_type, parent_path) VALUES (?1, ?2, ?3, ?4)",
            params![name, path, media_type, parent_path],
        ).map_err(|e| e.to_string())?;
    }

    Ok(())
}

/// Lists all media files of a given type.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_list', { mediaType })` resolves with `MediaFileInfo[]`.
/// For `mediaType === "files"`, includes both "files" and "presentation"
/// types combined.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_list(
    store: State<'_, MediaStore>,
    media_type: String,
) -> Result<Vec<MediaFileInfo>, String> {
    let conn = store.conn.lock().await;

    let (sql, rows) = if media_type == "files" {
        (
            "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE media_type IN ('files', 'presentation') ORDER BY name COLLATE NOCASE",
            None,
        )
    } else {
        (
            "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE media_type = ?1 ORDER BY name COLLATE NOCASE",
            Some(&media_type),
        )
    };
    let params: &[&dyn rusqlite::ToSql] = match rows {
        Some(rows) => &[rows],
        None => &[],
    };
    let rows = query_rows(&conn, sql, params)?;
    Ok(rows.iter().map(file_info_from_row).collect())
}

/// Represents a folder entry in the media pool browser.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFolderEntry {
    /// Folder display name (last path segment).
    pub name: String,
    /// Folder path relative to media type root.
    pub folder: String,
    /// Absolute filesystem path to the folder.
    pub absolute_path: String,
}

/// Combined listing of folders and files for the media pool UI.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaPoolListing {
    /// Child folders of the current folder.
    pub folders: Vec<MediaFolderEntry>,
    /// Media files in the current folder.
    pub files: Vec<MediaFileInfo>,
}

/// Lists folders and files for a media type, optionally scoped to a folder.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_list_folder', { mediaType, folder? })` resolves with
/// `MediaPoolListing`. `folder` is a relative path; omit or empty string for
/// root.
///
/// # Errors
///
/// Returns an error string if the database query fails or the folder path is
/// invalid.
#[tauri::command]
pub async fn media_list_folder(
    store: State<'_, MediaStore>,
    media_type: String,
    folder: Option<String>,
) -> Result<MediaPoolListing, String> {
    let folder = folder.unwrap_or_default();
    let conn = store.conn.lock().await;

    let file_rows = query_rows(
        &conn,
        &format!(
            "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE media_type = ?1 AND folder = ?2 ORDER BY name COLLATE NOCASE"
        ),
        &[&media_type, &folder],
    )?;
    let files = file_rows.iter().map(file_info_from_row).collect();

    let (sql_files, pattern) = if folder.is_empty() {
        (
            "SELECT DISTINCT folder FROM media_files WHERE media_type = ?1 AND folder <> '' AND folder NOT LIKE '%/%' ORDER BY folder COLLATE NOCASE",
            None,
        )
    } else {
        (
            "SELECT DISTINCT folder FROM media_files WHERE media_type = ?1 AND folder LIKE ?2 ESCAPE '#' ORDER BY folder COLLATE NOCASE",
            Some(format!("{}/%", escape_like(&folder))),
        )
    };

    let mut params: Vec<rusqlite::types::Value> =
        vec![rusqlite::types::Value::Text(media_type.clone())];
    if let Some(pattern) = &pattern {
        params.push(rusqlite::types::Value::Text(pattern.clone()));
    }
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    let folder_names_from_files = query_folder_names(&conn, sql_files, refs.as_slice())?;

    let (sql_folders, pattern_folders) = if folder.is_empty() {
        (
            "SELECT name, path FROM media_folders WHERE media_type = ?1 AND parent_path = '' ORDER BY name COLLATE NOCASE",
            None,
        )
    } else {
        (
            "SELECT name, path FROM media_folders WHERE media_type = ?1 AND parent_path = ?2 ORDER BY name COLLATE NOCASE",
            Some(folder.clone()),
        )
    };

    let mut params_folders: Vec<rusqlite::types::Value> =
        vec![rusqlite::types::Value::Text(media_type.clone())];
    if let Some(pattern) = &pattern_folders {
        params_folders.push(rusqlite::types::Value::Text(pattern.clone()));
    }
    let refs_folders: Vec<&dyn rusqlite::ToSql> = params_folders.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    
    let mut stmt = conn.prepare(sql_folders).map_err(|e| e.to_string())?;
    let folder_rows = stmt.query_map(refs_folders.as_slice(), |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    }).map_err(|e| e.to_string())?;

    let mut folders_from_db: Vec<(String, String)> = Vec::new();
    for row in folder_rows {
        folders_from_db.push(row.map_err(|e| e.to_string())?);
    }

    let mut folders: Vec<MediaFolderEntry> = Vec::new();
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();

    for name in folder_names_from_files {
        let rest = name.strip_prefix(&folder).unwrap_or(&name);
        let child = rest.trim_start_matches('/').split('/').next().unwrap_or("");
        if child.is_empty() {
            continue;
        }
        let child_folder = if folder.is_empty() {
            child.to_string()
        } else {
            format!("{folder}/{child}")
        };
        if seen.insert(child_folder.clone()) {
            let absolute_path = media_folder_dir(&media_type, &child_folder)
                .map(|p| {
                    if p.is_dir() {
                        p.to_string_lossy().to_string()
                    } else {
                        String::new()
                    }
                })
                .unwrap_or_default();
            folders.push(MediaFolderEntry {
                name: child.to_string(),
                folder: child_folder,
                absolute_path,
            });
        }
    }

    for (name, path) in folders_from_db {
        if seen.insert(path.clone()) {
            let absolute_path = media_folder_dir(&media_type, &path)
                .map(|p| {
                    if p.is_dir() {
                        p.to_string_lossy().to_string()
                    } else {
                        String::new()
                    }
                })
                .unwrap_or_default();
            folders.push(MediaFolderEntry {
                name,
                folder: path,
                absolute_path,
            });
        }
    }
    folders.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    Ok(MediaPoolListing { folders, files })
}

/// Searches media files by name within a single media type.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_search_files', { mediaType, query })` resolves with
/// `MediaFileInfo[]`. Searches case-insensitive name matches.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_search_files(
    store: State<'_, MediaStore>,
    media_type: String,
    query: String,
) -> Result<Vec<MediaFileInfo>, String> {
    let conn = store.conn.lock().await;
    let like = format!("%{}%", escape_like(&query));
    let sql = "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE media_type = ?1 AND name LIKE ?2 ESCAPE '#' ORDER BY name COLLATE NOCASE";
    let rows = query_rows(&conn, sql, &[&media_type, &like])?;
    Ok(rows.iter().map(file_info_from_row).collect())
}

/// Inserts or updates a media file record.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_insert', { file, mediaType, content? })` resolves with
/// `null` on success. Uses `ON CONFLICT(path)` to upsert. If `content` is
/// provided it overrides `file.content`.
///
/// # Errors
///
/// Returns an error string if the database insert fails.
#[tauri::command]
pub async fn media_insert(
    store: State<'_, MediaStore>,
    file: MediaFileInput,
    media_type: String,
    content: Option<String>,
) -> Result<(), String> {
    let conn = store.conn.lock().await;
    let mut file = file;
    if file.content.is_none() {
        file.content = content;
    }
    insert_media_file(&conn, &file, &media_type)
}

/// Inserts a YouTube URL as a media entry, fetching metadata via oEmbed.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_insert_url', { url, refreshMetadata, duration? })` resolves
/// with the created `MediaFileInfo`. If `refreshMetadata` is `false` and the
/// URL already exists, returns the existing entry. `duration` can override
/// the fetched duration.
///
/// # Errors
///
/// Returns an error string if the URL is not a valid YouTube URL, the oEmbed
/// request fails, or the database insert fails.
#[tauri::command]
pub async fn media_insert_url(
    store: State<'_, MediaStore>,
    url: String,
    refresh_metadata: bool,
    duration: Option<f64>,
) -> Result<MediaFileInfo, String> {
    let parsed = crate::url_media::parse_youtube_url(&url)
        .ok_or_else(|| "Only YouTube URLs are supported".to_string())?;

    if !refresh_metadata {
        let conn = store.conn.lock().await;
        let canonical = parsed.canonical_url.clone();
        let rows = query_rows(
            &conn,
            "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE original_url = ?1 OR original_url = ?2 OR path = ?2 LIMIT 1",
            &[&url, &canonical],
        )?;
        if let Some(row) = rows.first() {
            return Ok(file_info_from_row(row));
        }
    }

    let metadata = resolve_youtube(url.clone()).await?;
    let file = MediaFileInput {
        name: metadata.title.clone(),
        path: metadata.canonical_url.clone(),
        size: 0,
        modified_at: remote::now_ms(),
        extension: "url".into(),
        duration,
        artist: metadata.artist.clone(),
        original_url: Some(metadata.original_url.clone()),
        thumbnail_path: metadata.thumbnail_path.clone(),
        remote_thumbnail_url: metadata.remote_thumbnail_url.clone(),
        download_status: Some("not_downloaded".into()),
        content: None,
        folder: None,
    };

    let conn = store.conn.lock().await;
    insert_media_file(&conn, &file, "video")?;

    let rows = query_rows(
        &conn,
        "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE path = ?1 LIMIT 1",
        &[&file.path],
    )?;
    rows.first()
        .map(file_info_from_row)
        .ok_or_else(|| "media file not found after insert".to_string())
}

/// Inserts a YouTube playlist as a virtual folder in the media library.
///
/// Expands the playlist via yt-dlp, fetches metadata for each video, and
/// inserts them into the media library under a folder named after the playlist.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_insert_playlist', { playlistUrl, folderName? })` resolves
/// with `{ addedCount: number, folder: string }`. Emits progress events:
/// - `playlist-expansion-started` — `{ playlistTitle, totalItems, folder }`
/// - `playlist-expansion-progress` — `{ processed, total, currentTitle, folder }`
/// - `playlist-expansion-complete` — `{ addedCount, folder }`
/// - `playlist-expansion-error` — `{ error, folder }`
///
/// # Errors
///
/// Returns an error string if yt-dlp fails, the playlist is empty, or the
/// database insert fails.
#[tauri::command]
pub async fn media_insert_playlist(
    app: AppHandle,
    store: State<'_, MediaStore>,
    playlist_url: String,
    folder_name: Option<String>,
) -> Result<serde_json::Value, String> {
    let deps = tools_dir(&app)?;
    let yt_dlp_path = deps.join(ytdlp_binary_name());

    let output = tokio::process::Command::new(&yt_dlp_path)
        .args(["--flat-playlist", "-J", &playlist_url])
        .output()
        .await
        .map_err(|e| format!("Failed to run yt-dlp: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("yt-dlp error: {}", stderr));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let json: serde_json::Value = serde_json::from_str(&stdout)
        .map_err(|e| format!("Failed to parse yt-dlp JSON: {}", e))?;

    let entries = json["entries"]
        .as_array()
        .ok_or_else(|| "No entries in playlist".to_string())?;

    let playlist_title = json["title"]
        .as_str()
        .unwrap_or("YouTube Playlist")
        .to_string();

    let folder = folder_name.unwrap_or_else(|| {
        sanitize_folder_name(&playlist_title)
    });

    let total = entries.len();
    let mut added_count = 0;

    let _ = app.emit("playlist-expansion-started", serde_json::json!({
        "playlistTitle": playlist_title,
        "totalItems": total,
        "folder": folder
    }));

    let now = remote::now_ms();
    let mut files: Vec<MediaFileInput> = Vec::with_capacity(total);

    for entry in entries {
        let video_id = entry["id"].as_str().unwrap_or("");
        let title = entry["title"].as_str().unwrap_or("Unknown Title");
        let url = entry["url"].as_str().unwrap_or("");
        let duration = entry["duration"].as_f64();
        
        let remote_thumbnail_url = entry["thumbnails"]
            .as_array()
            .and_then(|thumbs| {
                thumbs.iter()
                    .filter_map(|t| {
                        let w = t["width"].as_u64().unwrap_or(0);
                        let u = t["url"].as_str()?;
                        Some((w, u))
                    })
                    .max_by_key(|(w, _)| *w)
                    .map(|(_, u)| u.to_string())
            });

        let canonical_url = if !video_id.is_empty() {
            format!("https://www.youtube.com/watch?v={}", video_id)
        } else if !url.is_empty() {
            url.to_string()
        } else {
            continue;
        };

        files.push(MediaFileInput {
            name: title.to_string(),
            path: canonical_url.clone(),
            size: 0,
            modified_at: now,
            extension: "url".into(),
            duration,
            artist: None,
            original_url: Some(canonical_url.clone()),
            thumbnail_path: None,
            remote_thumbnail_url,
            download_status: Some("not_downloaded".into()),
            content: None,
            folder: Some(folder.clone()),
        });
    }

    if !files.is_empty() {
        let mut conn = store.conn.lock().await;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        
        for (index, file) in files.iter().enumerate() {
            if insert_media_file(&tx, file, "video").is_ok() {
                added_count += 1;
            }

            if (index + 1) % 10 == 0 || index + 1 == total {
                let _ = app.emit("playlist-expansion-progress", serde_json::json!({
                    "processed": index + 1,
                    "total": total,
                    "currentTitle": file.name,
                    "folder": folder
                }));
            }
        }
        
        tx.commit().map_err(|e| e.to_string())?;
    }

    let _ = app.emit("playlist-expansion-complete", serde_json::json!({
        "addedCount": added_count,
        "folder": folder
    }));

    Ok(serde_json::json!({
        "addedCount": added_count,
        "folder": folder
    }))
}

/// Sanitize a string for use as a folder name.
fn sanitize_folder_name(name: &str) -> String {
    name.chars()
        .map(|c| {
            if c.is_alphanumeric() || c == ' ' || c == '-' || c == '_' || c == '.' {
                c
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim()
        .to_string()
}

/// Full-text search across media files.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_search', { query, fullContent?, mediaType?, limit? })`
/// resolves with `SearchHit[]`. `fullContent` includes `content` column in
/// search. `mediaType` filters to one type. `limit` defaults to 50.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_search(
    store: State<'_, MediaStore>,
    query: String,
    full_content: Option<bool>,
    media_type: Option<String>,
    limit: Option<i64>,
) -> Result<Vec<SearchHit>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let limit = limit.unwrap_or(50);
    let full_content = full_content.unwrap_or(false);

    let conn = store.conn.lock().await;
    let rows = search_media_rows(&conn, trimmed, full_content, media_type.as_deref(), limit)?;
    Ok(rows.iter().map(search_hit_from_row).collect())
}

/// Full-text search across multiple media types, grouped by type.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_search_multi', { query, fullContent?, mediaTypes, limitPerGroup? })`
/// resolves with `SearchHit[]`. Each media type gets up to `limitPerGroup`
/// results (default 50). Empty query returns latest files per type.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_search_multi(
    store: State<'_, MediaStore>,
    query: String,
    full_content: Option<bool>,
    media_types: Vec<String>,
    limit_per_group: Option<i64>,
) -> Result<Vec<SearchHit>, String> {
    let trimmed = query.trim();
    let full_content = full_content.unwrap_or(false);
    let limit_per_group = limit_per_group.unwrap_or(50);

    let conn = store.conn.lock().await;
    let mut hits: Vec<SearchHit> = Vec::new();
    for media_type in &media_types {
        let rows = if trimmed.is_empty() {
            let sql =
                "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE media_type = ?1 ORDER BY name COLLATE NOCASE LIMIT ?2";
            query_rows(&conn, sql, &[media_type, &limit_per_group])?
        } else {
            search_media_rows(&conn, trimmed, full_content, Some(media_type), limit_per_group)?
        };
        hits.extend(rows.iter().map(search_hit_from_row));
    }
    Ok(hits)
}

/// Result of a single file upload operation.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadOutput {
    /// Source path provided by the caller.
    pub path: String,
    /// Created media file info, if successful.
    pub file: Option<MediaFileInfo>,
    /// Error message, if failed.
    pub error: Option<String>,
}

fn media_type_root(media_type: &str) -> Result<std::path::PathBuf, String> {
    crate::paths::media_dir(media_type)
}

fn media_folder_dir(media_type: &str, folder: &str) -> Result<std::path::PathBuf, String> {
    let base = media_type_root(media_type)?;
    if folder.is_empty() {
        return Ok(base);
    }
    let mut dir = base;
    for segment in folder.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.contains('\\') {
            return Err("invalid folder path".to_string());
        }
        dir = dir.join(segment);
    }
    Ok(dir)
}

fn extension_allowed(media_type: &str, extension: &str) -> bool {
    if media_type == "files" {
        return true;
    }
    const EXTENSION_MAP: &[(&str, &[&str])] = &[
        ("video", &[".mp4", ".avi", ".mov", ".mkv", ".webm"]),
        ("audio", &[".mp3", ".wav", ".ogg", ".flac", ".m4a"]),
        ("image", &[".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg"]),
        ("text", &[".txt", ".md", ".doc", ".docx", ".pdf"]),
        ("lyrics", &[".txt", ".lrc", ".srt", ".md"]),
        (
            "themes",
            &[".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".mp4", ".webm"],
        ),
        ("presentation", &[".ppt", ".pptx"]),
        ("files", &[]),
    ];
    EXTENSION_MAP
        .iter()
        .find(|(t, _)| *t == media_type)
        .map(|(_, extensions)| extensions.contains(&extension))
        .unwrap_or(false)
}

/// Uploads multiple files to a media type folder and indexes them.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_upload_files', { mediaType, folder?, filePaths })` resolves
/// with `UploadOutput[]`. Validates extension against allowed list per media
/// type. Extracts duration via ffprobe and slide text for presentations.
/// Auto-renames on collision.
///
/// # Errors
///
/// Returns an error string if the destination directory cannot be created.
/// Individual file failures are reported in the `error` field of each
/// `UploadOutput`, not as a command error.
#[tauri::command]
pub async fn media_upload_files(
    store: State<'_, MediaStore>,
    media_type: String,
    folder: Option<String>,
    file_paths: Vec<String>,
) -> Result<Vec<UploadOutput>, String> {
    let folder = folder.unwrap_or_default();
    let dest_dir = media_folder_dir(&media_type, &folder)?;
    std::fs::create_dir_all(&dest_dir).map_err(|e| e.to_string())?;

    let mut pending: Vec<(String, MediaFileInput)> = Vec::new();
    let mut errors: Vec<UploadOutput> = Vec::new();

    for source in &file_paths {
        let source_path = std::path::Path::new(source);
        let file_name = source_path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| source.clone());

        let ext = source_path
            .extension()
            .map(|e| format!(".{}", e.to_string_lossy().to_lowercase()))
            .unwrap_or_default();

        if !extension_allowed(&media_type, &ext) {
            errors.push(UploadOutput {
                path: source.clone(),
                file: None,
                error: Some(format!(
                    "File \"{}\" has an invalid type for {} category",
                    file_name, media_type
                )),
            });
            continue;
        }

        let mut dest_name = file_name.clone();
        let mut counter = 1;
        let (base, named_ext) = match file_name.rsplit_once('.') {
            Some((b, e)) => (b.to_string(), format!(".{e}")),
            None => (file_name.clone(), String::new()),
        };
        while dest_dir.join(&dest_name).exists() {
            dest_name = format!("{} ({}){}", base, counter, named_ext);
            counter += 1;
        }
        let dest = dest_dir.join(&dest_name);

        if let Err(copy_err) = std::fs::copy(source, &dest) {
            errors.push(UploadOutput {
                path: source.clone(),
                file: None,
                error: Some(format!("Failed to copy \"{}\": {}", file_name, copy_err)),
            });
            continue;
        }

        let dest_metadata = match std::fs::metadata(&dest) {
            Ok(m) => m,
            Err(stat_err) => {
                errors.push(UploadOutput {
                    path: source.clone(),
                    file: None,
                    error: Some(format!("Failed to read file stat \"{}\": {}", file_name, stat_err)),
                });
                continue;
            }
        };

        let modified_at = dest_metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        let dest_str = dest.to_string_lossy().into_owned();

        let mut duration: Option<f64> = None;
        if let Ok(meta) = crate::metadata::extract_metadata(dest_str.clone()).await {
            duration = meta.duration;
        }

        let mut content: Option<String> = None;
        if media_type == "presentation" {
            if let Ok(meta) = crate::presentation::extract_presentation_metadata(dest_str.clone()) {
                let parts: Vec<String> = meta
                    .slides
                    .into_iter()
                    .filter(|s| !s.text.trim().is_empty())
                    .map(|s| s.text.trim().to_string())
                    .collect();
                content = if parts.is_empty() {
                    None
                } else {
                    Some(parts.join("\n\n"))
                };
            }
        }

        pending.push((
            source.clone(),
            MediaFileInput {
                name: dest_name,
                path: dest_str,
                size: dest_metadata.len() as i64,
                modified_at,
                extension: named_ext.trim_start_matches('.').to_string(),
                duration,
                artist: None,
                original_url: None,
                thumbnail_path: None,
                remote_thumbnail_url: None,
                download_status: Some("downloaded".to_string()),
                content,
                folder: Some(folder.clone()),
            },
        ));
    }

    let conn = store.conn.lock().await;
    let mut outputs: Vec<UploadOutput> = Vec::new();
    for (source, file) in pending {
        match insert_media_file(&conn, &file, &media_type) {
            Ok(()) => {
                let rows = query_rows(
                    &conn,
                    "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE path = ?1 LIMIT 1",
                    &[&file.path],
                )?;
                let info = rows.first().map(file_info_from_row);
                outputs.push(UploadOutput {
                    path: source,
                    file: info,
                    error: None,
                });
            }
            Err(insert_err) => {
                outputs.push(UploadOutput {
                    path: source,
                    file: None,
                    error: Some(format!("Failed to index \"{}\": {}", file.name, insert_err)),
                });
            }
        }
    }
    outputs.extend(errors);
    Ok(outputs)
}

/// Lists media files of a type as search hits (lighter than MediaFileInfo).
///
/// # Tauri command (frontend API)
///
/// `invoke('media_list_by_type', { mediaType, limit? })` resolves with
/// `SearchHit[]`. Default limit 50.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_list_by_type(
    store: State<'_, MediaStore>,
    media_type: String,
    limit: Option<i64>,
) -> Result<Vec<SearchHit>, String> {
    let conn = store.conn.lock().await;
    let limit = limit.unwrap_or(50);
    let sql = "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE media_type = ?1 ORDER BY name COLLATE NOCASE LIMIT ?2";
    let rows = query_rows(&conn, sql, &[&media_type, &limit])?;
    Ok(rows.iter().map(search_hit_from_row).collect())
}

/// Retrieves a media file by database ID.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_get_by_id', { id })` resolves with `SearchHit | null`.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_get_by_id(
    store: State<'_, MediaStore>,
    id: i64,
) -> Result<Option<SearchHit>, String> {
    let conn = store.conn.lock().await;
    let rows = query_rows(&conn, "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE id = ?1", &[&id])?;
    Ok(rows.first().map(search_hit_from_row))
}

/// Retrieves a media file by filesystem path.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_get_by_path', { path })` resolves with `SearchHit | null`.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_get_by_path(
    store: State<'_, MediaStore>,
    path: String,
) -> Result<Option<SearchHit>, String> {
    let conn = store.conn.lock().await;
    let rows = query_rows(&conn, "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE path = ?1", &[&path])?;
    Ok(rows.first().map(search_hit_from_row))
}

/// Retrieves full media file info by filesystem path.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_get_file_info_by_path', { path })` resolves with
/// `MediaFileInfo | null`. Includes download_status and folder.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_get_file_info_by_path(
    store: State<'_, MediaStore>,
    path: String,
) -> Result<Option<MediaFileInfo>, String> {
    let conn = store.conn.lock().await;
    let rows = query_rows(&conn, "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE path = ?1", &[&path])?;
    Ok(rows.first().map(file_info_from_row))
}

/// Retrieves full media file info by database id.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_get_file_info_by_id', { id })` resolves with
/// `MediaFileInfo | null`. Unlike [`media_get_by_id`] (which returns a
/// `SearchHit`), this returns the full record including size, folder and
/// download status.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_get_file_info_by_id(
    store: State<'_, MediaStore>,
    id: i64,
) -> Result<Option<MediaFileInfo>, String> {
    let conn = store.conn.lock().await;
    let rows = query_rows(&conn, "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE id = ?1", &[&id])?;
    Ok(rows.first().map(file_info_from_row))
}

/// Retrieves media file info by original URL (and optional canonical URL).
///
/// # Tauri command (frontend API)
///
/// `invoke('media_get_file_info_by_original_url', { originalUrl, canonicalUrl? })`
/// resolves with `MediaFileInfo | null`. If `canonicalUrl` omitted, it is
/// derived via [`canonicalize_youtube_url`].
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_get_file_info_by_original_url(
    store: State<'_, MediaStore>,
    original_url: String,
    canonical_url: Option<String>,
) -> Result<Option<MediaFileInfo>, String> {
    let conn = store.conn.lock().await;
    let canonical = canonical_url.unwrap_or_else(|| canonicalize_youtube_url(&original_url));
    let rows = query_rows(
        &conn,
        "SELECT id, name, path, size, modified_at, extension, media_type, duration, artist, content, original_url, thumbnail_path, remote_thumbnail_url, download_status, folder FROM media_files WHERE original_url = ?1 OR original_url = ?2 OR path = ?2 LIMIT 1",
        &[&original_url, &canonical],
    )?;
    Ok(rows.first().map(file_info_from_row))
}

/// Deletes a media file record by path.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_delete', { path })` resolves with `null` on success.
/// Does not delete the actual file from disk.
///
/// # Errors
///
/// Returns an error string if the database delete fails.
#[tauri::command]
pub async fn media_delete(store: State<'_, MediaStore>, path: String) -> Result<(), String> {
    let conn = store.conn.lock().await;
    conn.execute("DELETE FROM media_files WHERE path = ?1", params![path])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn media_input_from_scanned(scanned: &crate::filescan::ScannedFile) -> MediaFileInput {
    MediaFileInput {
        name: scanned.name.clone(),
        path: scanned.path.clone(),
        size: scanned.size,
        modified_at: scanned.modified_at,
        extension: scanned.extension.clone(),
        duration: None,
        artist: None,
        original_url: None,
        thumbnail_path: None,
        remote_thumbnail_url: None,
        download_status: Some("downloaded".into()),
        content: None,
        folder: Some(scanned.folder.clone()),
    }
}

/// Resyncs a media type by scanning the filesystem and syncing the database.
///
/// Scans the configured media directory for `media_type`, converts found files
/// to `MediaFileInput`, and calls [`sync_media_type_internal`] to upsert new
/// files and remove deleted ones. Called at startup for each media type.
///
/// # Errors
///
/// Returns an error string if the filesystem scan fails or the sync fails.
pub async fn resync_media_type(
    store: &MediaStore,
    media_type: &str,
) -> Result<(), String> {
    let scanned = crate::filescan::scan_media_files(media_type.to_string()).await?;
    let files: Vec<MediaFileInput> = scanned
        .iter()
        .map(media_input_from_scanned)
        .collect();
    sync_media_type_internal(store, media_type, files).await
}

/// Syncs a media type with a provided file list (used by frontend-driven sync).
///
/// # Tauri command (frontend API)
///
/// `invoke('media_sync_type', { mediaType, files })` resolves with `null`.
/// Delegates to [`sync_media_type_internal`].
///
/// # Errors
///
/// Returns an error string if the sync fails.
#[tauri::command]
pub async fn media_sync_type(
    store: State<'_, MediaStore>,
    media_type: String,
    files: Vec<MediaFileInput>,
) -> Result<(), String> {
    sync_media_type_internal(&store, &media_type, files).await
}

/// Deletes a folder and all its media file records.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_delete_folder', { mediaType, folder })` resolves with
/// `null`. Removes the directory from disk (if it exists) and deletes all
/// `media_files` rows where `folder` matches exactly or is a subfolder.
///
/// # Errors
///
/// Returns an error string if the folder path is invalid, the directory cannot
/// be removed, or the database delete fails.
#[tauri::command]
pub async fn media_delete_folder(
    store: State<'_, MediaStore>,
    media_type: String,
    folder: String,
) -> Result<(), String> {
    let dir = media_folder_dir(&media_type, &folder)?;
    if dir.is_dir() {
        std::fs::remove_dir_all(&dir).map_err(|e| e.to_string())?;
    }

    let pattern = format!("{}/%", escape_like(&folder));
    let mut conn = store.conn.lock().await;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM media_files WHERE media_type = ?1 AND (folder = ?2 OR folder LIKE ?3 ESCAPE '#')",
        params![media_type, folder, pattern],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "DELETE FROM media_folders WHERE media_type = ?1 AND (path = ?2 OR parent_path LIKE ?3 ESCAPE '#')",
        params![media_type, folder, format!("{}/%", escape_like(&folder))],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// Creates a new subfolder in a media type directory.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_create_folder', { mediaType, folderName, parentFolder? })` resolves
/// with the created folder's relative path. Creates the directory on disk.
///
/// # Errors
///
/// Returns an error string if the folder name is invalid, the parent folder doesn't
/// exist, or the directory cannot be created.
#[tauri::command]
pub async fn media_create_folder(
    store: State<'_, MediaStore>,
    media_type: String,
    folder_name: String,
    parent_folder: Option<String>,
) -> Result<String, String> {
    let parent = parent_folder.unwrap_or_default();

    if folder_name.is_empty()
        || folder_name.contains('/')
        || folder_name.contains('\\')
        || folder_name == "."
        || folder_name == ".."
    {
        return Err("invalid folder name".to_string());
    }

    let full_folder = if parent.is_empty() {
        folder_name.clone()
    } else {
        format!("{}/{}", parent, folder_name)
    };

    let dir = media_folder_dir(&media_type, &full_folder)?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let conn = store.conn.lock().await;
    conn.execute(
        "INSERT OR IGNORE INTO media_folders (name, path, media_type, parent_path) VALUES (?1, ?2, ?3, ?4)",
        params![folder_name, full_folder, media_type, parent],
    ).map_err(|e| e.to_string())?;

    Ok(full_folder)
}

/// Renames a folder in a media type directory.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_rename_folder', { mediaType, oldPath, newName })` resolves
/// with the new relative path. Renames the directory on disk.
///
/// # Errors
///
/// Returns an error string if the folder name is invalid, the source folder doesn't
/// exist, the target already exists, or the directory cannot be renamed.
#[tauri::command]
pub async fn media_rename_folder(
    store: State<'_, MediaStore>,
    media_type: String,
    old_path: String,
    new_name: String,
) -> Result<String, String> {
    if new_name.is_empty()
        || new_name.contains('/')
        || new_name.contains('\\')
        || new_name == "."
        || new_name == ".."
    {
        return Err("invalid folder name".to_string());
    }

    let src_dir = media_folder_dir(&media_type, &old_path)?;

    let new_path = if let Some(last_slash) = old_path.rfind('/') {
        let parent_path = &old_path[..last_slash];
        format!("{}/{}", parent_path, new_name)
    } else {
        new_name.clone()
    };
    let dst_dir = media_folder_dir(&media_type, &new_path)?;

    if !src_dir.exists() {
        return Err("source folder not found".to_string());
    }

    if dst_dir.exists() {
        return Err("folder already exists".to_string());
    }

    std::fs::rename(&src_dir, &dst_dir).map_err(|e| e.to_string())?;

    let mut conn = store.conn.lock().await;
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE media_folders SET name = ?1, path = ?2 WHERE media_type = ?3 AND path = ?4",
        params![new_name, new_path, media_type, old_path],
    ).map_err(|e| e.to_string())?;

    let old_parent_prefix = format!("{}/", old_path);
    let new_parent_prefix = format!("{}/", new_path);
    tx.execute(
        "UPDATE media_folders SET parent_path = REPLACE(parent_path, ?1, ?2) WHERE media_type = ?3 AND parent_path LIKE ?4",
        params![old_parent_prefix, new_parent_prefix, media_type, format!("{}%", old_parent_prefix)],
    ).map_err(|e| e.to_string())?;

    tx.execute(
        "UPDATE media_files SET folder = REPLACE(folder, ?1, ?2) WHERE media_type = ?3 AND (folder = ?4 OR folder LIKE ?5)",
        params![old_path, new_path, media_type, old_path, format!("{}%", old_parent_prefix)],
    ).map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| e.to_string())?;

    Ok(new_path)
}

/// Updates the download status and optionally other fields of a media entry.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_update_download_status', { originalUrl, status, newPath?, newSize?, newMediaType?, newExtension? })`
/// resolves with `null`. Matches rows by `original_url` or `path` (using the
/// canonical URL). Always updates `modified_at` to now.
///
/// # Errors
///
/// Returns an error string if the database update fails.
#[tauri::command]
pub async fn media_update_download_status(
    store: State<'_, MediaStore>,
    original_url: String,
    status: String,
    new_path: Option<String>,
    new_size: Option<i64>,
    new_media_type: Option<String>,
    new_extension: Option<String>,
) -> Result<(), String> {
    let mut sets: Vec<String> = Vec::new();
    let mut params: Vec<rusqlite::types::Value> = Vec::new();

    sets.push("download_status = ?1".to_string());
    params.push(rusqlite::types::Value::Text(status));

    if let Some(value) = &new_path {
        sets.push(format!("path = ?{}", params.len() + 1));
        params.push(rusqlite::types::Value::Text(value.clone()));
    }
    if let Some(value) = new_size {
        sets.push(format!("size = ?{}", params.len() + 1));
        params.push(rusqlite::types::Value::Integer(value));
    }
    if let Some(value) = &new_media_type {
        sets.push(format!("media_type = ?{}", params.len() + 1));
        params.push(rusqlite::types::Value::Text(value.clone()));
    }
    if let Some(value) = &new_extension {
        sets.push(format!("extension = ?{}", params.len() + 1));
        params.push(rusqlite::types::Value::Text(value.clone()));
    }

    sets.push(format!("modified_at = ?{}", params.len() + 1));
    params.push(rusqlite::types::Value::Integer(remote::now_ms()));
    params.push(rusqlite::types::Value::Text(original_url));

    let query = format!(
        "UPDATE media_files SET {} WHERE original_url = ?{} OR path = ?{}",
        sets.join(", "),
        params.len(),
        params.len()
    );

    let conn = store.conn.lock().await;
    let refs: Vec<&dyn rusqlite::ToSql> = params.iter().map(|v| v as &dyn rusqlite::ToSql).collect();
    conn.execute(&query, refs.as_slice())
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Syncs the theme catalog with a provided file list.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_sync_themes', { files })` resolves with `null`. Upserts
/// new theme files and removes entries for files no longer present.
///
/// # Errors
///
/// Returns an error string if the database operations fail.
#[tauri::command]
pub async fn media_sync_themes(
    store: State<'_, MediaStore>,
    files: Vec<MediaFileInput>,
) -> Result<(), String> {
    let conn = store.conn.lock().await;

    let mut stmt = conn
        .prepare("SELECT path FROM theme_files")
        .map_err(|e| e.to_string())?;
    let existing = stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);
    let mut existing_paths = existing;
    existing_paths.sort_unstable();

    let mut fs_paths: Vec<String> = files.iter().map(|f| f.path.clone()).collect();
    fs_paths.sort_unstable();

    for file in &files {
        if existing_paths.binary_search(&file.path).is_err() {
            conn.execute(
                "INSERT OR IGNORE INTO theme_files (name, path, size, modified_at, extension)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![file.name, file.path, file.size, file.modified_at, file.extension],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    for path in &existing_paths {
        if fs_paths.binary_search(path).is_err() {
            conn.execute("DELETE FROM theme_files WHERE path = ?1", params![path])
                .map_err(|e| e.to_string())?;
        }
    }

    Ok(())
}

/// Lists all theme files in the catalog.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_list_themes')` resolves with `ThemeFile[]` sorted by name.
///
/// # Errors
///
/// Returns an error string if the database query fails.
#[tauri::command]
pub async fn media_list_themes(
    store: State<'_, MediaStore>,
) -> Result<Vec<ThemeFile>, String> {
    let conn = store.conn.lock().await;
    let mut stmt = conn
        .prepare(
            "SELECT id, name, path, size, modified_at, extension FROM theme_files ORDER BY name COLLATE NOCASE",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(ThemeFile {
                id: row.get(0)?,
                name: row.get(1)?,
                path: row.get(2)?,
                size: row.get(3)?,
                modified_at: row.get(4)?,
                extension: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// Inserts a theme file into the catalog.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_insert_theme', { file, contentHash? })` resolves with
/// `null`. Uses `INSERT OR IGNORE` so duplicate paths are silently skipped.
/// `content_hash` can be used for deduplication.
///
/// # Errors
///
/// Returns an error string if the database insert fails.
#[tauri::command]
pub async fn media_insert_theme(
    store: State<'_, MediaStore>,
    file: MediaFileInput,
    content_hash: Option<String>,
) -> Result<(), String> {
    let conn = store.conn.lock().await;
    conn.execute(
        "INSERT OR IGNORE INTO theme_files (name, path, size, modified_at, extension, content_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![
            file.name,
            file.path,
            file.size,
            file.modified_at,
            file.extension,
            content_hash
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Deletes a theme file from the catalog.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_delete_theme', { path })` resolves with `null`. Does not
/// delete the actual file from disk.
///
/// # Errors
///
/// Returns an error string if the database delete fails.
#[tauri::command]
pub async fn media_delete_theme(
    store: State<'_, MediaStore>,
    path: String,
) -> Result<(), String> {
    let conn = store.conn.lock().await;
    conn.execute("DELETE FROM theme_files WHERE path = ?1", params![path])
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Moves a media file to a different folder.
///
/// # Tauri command (frontend API)
///
/// `invoke('media_move_file', { mediaType, filePath, targetFolder })` resolves
/// with the new relative path of the moved file. `filePath` is the current
/// relative path (e.g., `video.mp4` or `sub/video.mp4`). `targetFolder` is the
/// destination folder path (e.g., `sub` or `sub/sub2`, empty string for root).
///
/// On disk: uses `std::fs::rename(src, dst)` where
/// `src = media_root/mediaType/filePath`, `dst = media_root/mediaType/targetFolder/fileName`.
/// In DB: updates `media_files` set `folder = targetFolder`, `path = newRelativePath`
/// where `path = filePath`.
///
/// # Errors
///
/// Returns an error string if the source file doesn't exist, the target folder
/// is invalid, the destination already exists, or the database update fails.
#[tauri::command]
pub async fn media_move_file(
    store: State<'_, MediaStore>,
    media_type: String,
    file_path: String,
    target_folder: String,
) -> Result<String, String> {
    if !target_folder.is_empty() {
        for segment in target_folder.split('/') {
            if segment.is_empty() || segment == "." || segment == ".." || segment.contains('\\') {
                return Err("invalid target folder path".to_string());
            }
        }
    }

    let media_root = media_type_root(&media_type)?;
    let src_path = media_root.join(&file_path);

    if !src_path.exists() {
        return Err("source file not found".to_string());
    }

    let file_name = src_path
        .file_name()
        .ok_or_else(|| "invalid source file name".to_string())?
        .to_string_lossy()
        .to_string();

    let dst_dir = media_folder_dir(&media_type, &target_folder)?;
    std::fs::create_dir_all(&dst_dir).map_err(|e| e.to_string())?;
    let dst_path = dst_dir.join(&file_name);

    if dst_path.exists() {
        return Err("destination file already exists".to_string());
    }

    std::fs::rename(&src_path, &dst_path).map_err(|e| e.to_string())?;

    let new_relative_path = if target_folder.is_empty() {
        file_name
    } else {
        format!("{}/{}", target_folder, file_name)
    };

    let conn = store.conn.lock().await;
    conn.execute(
        "UPDATE media_files SET folder = ?1, path = ?2, modified_at = ?3 WHERE path = ?4 AND media_type = ?5",
        params![target_folder, new_relative_path, remote::now_ms(), file_path, media_type],
    )
    .map_err(|e| e.to_string())?;

    Ok(new_relative_path)
}

/// Updates the folder field of a media file in the database without moving the physical file.
///
/// This is used for online YouTube references that can be associated with virtual folders
/// (playlists) without needing a physical file move operation.
///
/// # Arguments
///
/// * `media_type` - The media type (video, audio, etc.)
/// * `file_path` - The current relative path of the file
/// * `target_folder` - The new relative folder path (can be a virtual folder like 'youtube-playlists/name')
///
/// # Returns
///
/// Returns the new relative path with the folder updated
#[tauri::command]
pub async fn media_update_file_folder(
    store: State<'_, MediaStore>,
    media_type: String,
    file_path: String,
    target_folder: String,
) -> Result<String, String> {
    let media_root = media_type_root(&media_type)?;
    let src_path = media_root.join(&file_path);

    // For online files (URLs), we only update the DB metadata, not the physical file
    // Check if this is an online file by looking at the path or extension
    let file_path_as_path = std::path::Path::new(&file_path);
    let is_online_file = src_path.exists() == false || file_path_as_path.extension() == Some(std::ffi::OsStr::new("url"));

    // For online files, we need to get the file name from the DB or use the filename from path
    let file_name = if is_online_file {
        // For online files, extract filename from the path string
        std::path::Path::new(&file_path)
            .file_name()
            .ok_or_else(|| "invalid source file name".to_string())?
            .to_string_lossy()
            .to_string()
    } else {
        src_path
            .file_name()
            .ok_or_else(|| "invalid source file name".to_string())?
            .to_string_lossy()
            .to_string()
    };

    let new_relative_path = if target_folder.is_empty() {
        file_name.clone()
    } else {
        format!("{}/{}", target_folder, file_name)
    };

    let conn = store.conn.lock().await;
    let result = conn.execute(
        "UPDATE media_files SET folder = ?1, path = ?2, modified_at = ?3 WHERE path = ?4 AND media_type = ?5",
        params![target_folder, new_relative_path, remote::now_ms(), file_path, media_type],
    )
    .map_err(|e| e.to_string())?;

    if result == 0 {
        return Err("file not found".to_string());
    }

    // Only for downloaded files, we need to move the physical file
    // Online files (URLs) and missing downloads are just metadata updates
    if !is_online_file {
        // For downloaded files, also create the target directory structure
        let dst_dir = media_folder_dir(&media_type, &target_folder)?;
        std::fs::create_dir_all(&dst_dir).map_err(|e| e.to_string())?;
        let dst_path = dst_dir.join(&file_name);

        if dst_path.exists() {
            return Err("destination file already exists".to_string());
        }

        // Move physical file
        std::fs::rename(&src_path, &dst_path).map_err(|e| e.to_string())?;
    }

    Ok(new_relative_path)
}