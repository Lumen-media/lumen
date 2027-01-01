//! Paginated media listing served over the WebSocket `list_media` event.
//!
//! Remote devices (and the desktop's own windows) request pages of the
//! `media_files` catalog filtered by media type, an optional exact folder and
//! an optional case-insensitive `name`/`folder` search. The module is
//! read-only: it never mutates the media library.

use rusqlite::Row;
use serde::Serialize;
use serde_json::Value;

use crate::devices::DevicePermissions;
use crate::media::MediaStore;

/// The eight media types accepted by a `list_media` request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaListType {
    Lyrics,
    Video,
    Image,
    Text,
    Audio,
    Files,
    Themes,
    Presentation,
}

impl MediaListType {
    /// Wire name used in JSON frames and in the `media_files.media_type`
    /// column.
    pub fn as_str(self) -> &'static str {
        match self {
            MediaListType::Lyrics => "lyrics",
            MediaListType::Video => "video",
            MediaListType::Image => "image",
            MediaListType::Text => "text",
            MediaListType::Audio => "audio",
            MediaListType::Files => "files",
            MediaListType::Themes => "themes",
            MediaListType::Presentation => "presentation",
        }
    }

    /// Parses a wire name, rejecting unknown media types.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "lyrics" => Some(Self::Lyrics),
            "video" => Some(Self::Video),
            "image" => Some(Self::Image),
            "text" => Some(Self::Text),
            "audio" => Some(Self::Audio),
            "files" => Some(Self::Files),
            "themes" => Some(Self::Themes),
            "presentation" => Some(Self::Presentation),
            _ => None,
        }
    }

    /// Reports whether a device permission set may list this media type.
    ///
    /// The permission model is granular: `lyrics` requires the `lyrics` or
    /// `media` permission, every other type requires the `media` permission.
    /// Internal (loopback) sessions are trusted and skip this check.
    pub fn is_permitted(self, permissions: &DevicePermissions) -> bool {
        match self {
            MediaListType::Lyrics => permissions.lyrics || permissions.media,
            _ => permissions.media,
        }
    }
}

/// Number of items per page when the request omits `pageSize`.
const DEFAULT_PAGE_SIZE: i64 = 50;
/// Upper bound for `pageSize`, keeping WebSocket frames small.
const MAX_PAGE_SIZE: i64 = 100;

/// Parsed and validated body of a `list_media` request frame.
#[derive(Debug, Clone)]
pub struct ListMediaRequest {
    /// Requested media type.
    pub media_type: MediaListType,
    /// 1-based page number.
    pub page: i64,
    /// Items per page, clamped to `1..=MAX_PAGE_SIZE`.
    pub page_size: i64,
    /// Case-insensitive substring matched against `name` and `folder`.
    pub search: Option<String>,
    /// Exact folder path relative to the media type root.
    pub folder: Option<String>,
}

impl ListMediaRequest {
    /// Extracts a `list_media` request from an inbound frame, applying the
    /// documented defaults and clamps. Returns `None` when the `type` field is
    /// missing or unknown.
    pub fn from_value(value: &Value) -> Option<Self> {
        let media_type = MediaListType::parse(value.get("type").and_then(Value::as_str)?)?;
        let page = value
            .get("page")
            .and_then(Value::as_i64)
            .unwrap_or(1)
            .max(1);
        let page_size = value
            .get("pageSize")
            .and_then(Value::as_i64)
            .unwrap_or(DEFAULT_PAGE_SIZE)
            .clamp(1, MAX_PAGE_SIZE);
        let search = value
            .get("search")
            .and_then(Value::as_str)
            .filter(|search| !search.is_empty())
            .map(str::to_string);
        let folder = value
            .get("folder")
            .and_then(Value::as_str)
            .filter(|folder| !folder.is_empty())
            .map(str::to_string);

        Some(Self {
            media_type,
            page,
            page_size,
            search,
            folder,
        })
    }
}

/// One row of the paginated listing: every client-relevant column of the
/// `media_files` table.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaListItem {
    /// Unique database identifier.
    pub id: i64,
    /// Filename with extension.
    pub name: String,
    /// Absolute filesystem path.
    pub path: String,
    /// Size in bytes.
    pub size: i64,
    /// Last modification timestamp in milliseconds since the Unix epoch.
    pub modified_at: i64,
    /// File extension without the leading dot.
    pub extension: String,
    /// Media type category.
    pub media_type: String,
    /// Duration in seconds (video/audio).
    pub duration: Option<f64>,
    /// Artist name.
    pub artist: Option<String>,
    /// Subfolder within the media type.
    pub folder: String,
    /// Local thumbnail file path.
    pub thumbnail_path: Option<String>,
    /// Download status (`downloaded`, `not_downloaded`, ...).
    pub download_status: Option<String>,
    /// Remote URL (for streaming entries).
    pub original_url: Option<String>,
    /// Lyric/text content.
    pub content: Option<String>,
}

/// Result page returned by [`list_media_paginated`].
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListMediaPage {
    /// Current 1-based page.
    pub page: i64,
    /// Page size used.
    pub page_size: i64,
    /// Total items matching the filters.
    pub total: i64,
    /// Ceiling of `total / page_size`.
    pub total_pages: i64,
    /// Whether another page follows the current one.
    pub has_more: bool,
    /// Paginated items.
    pub items: Vec<MediaListItem>,
}

/// `list_media_result` frame sent back to the requesting client.
#[derive(Serialize)]
pub struct ListMediaResultResponse {
    /// Always `"list_media_result"`.
    pub event: &'static str,
    /// Correlation id echoed verbatim from the request (`null` when omitted).
    pub request_id: Value,
    /// Requested media type.
    #[serde(rename = "type")]
    pub media_type: &'static str,
    /// Echoed pagination metadata.
    #[serde(flatten)]
    pub page: ListMediaPage,
}

/// `list_media_fail` frame with a machine-readable reason.
#[derive(Serialize)]
pub struct ListMediaFailResponse {
    /// Always `"list_media_fail"`.
    pub event: &'static str,
    /// Correlation id echoed verbatim from the request.
    pub request_id: Value,
    /// One of `"invalid_type"`, `"no_permission"`, `"db_error"`.
    pub reason: &'static str,
}

/// `list_media_folders_result` frame carrying the direct subfolders of a media
/// type. Every item reuses [`MediaListItem`] with the `folder: ""` sentinel
/// (and `path == name`) so clients can render folders with the same component
/// they use for files.
#[derive(Serialize)]
pub struct ListMediaFoldersResultResponse {
    /// Always `"list_media_folders_result"`.
    pub event: &'static str,
    /// Correlation id echoed verbatim from the request (`null` when omitted).
    pub request_id: Value,
    /// Requested media type.
    #[serde(rename = "type")]
    pub media_type: &'static str,
    /// Number of distinct direct subfolders.
    pub total: i64,
    /// Folder entries (one per distinct direct subfolder).
    pub items: Vec<MediaListItem>,
}

/// Runs the paginated listing for a validated request.
///
/// Builds a `WHERE` clause from the media type (always), an optional exact
/// folder and an optional escaped `LIKE` search over `name` and `folder`, then
/// executes the paginated item query plus a matching `COUNT(*)`.
///
/// # Errors
///
/// Returns an error string when either SQLite query fails.
pub async fn list_media_paginated(
    store: &MediaStore,
    request: &ListMediaRequest,
) -> Result<ListMediaPage, String> {
    let conn = store.lock_conn().await;

    let mut conditions = vec!["media_type = ?1".to_string()];
    let mut params: Vec<rusqlite::types::Value> = vec![rusqlite::types::Value::Text(
        request.media_type.as_str().to_string(),
    )];

    if let Some(folder) = &request.folder {
        conditions.push(format!("folder = ?{}", params.len() + 1));
        params.push(rusqlite::types::Value::Text(folder.clone()));
    }

    if let Some(search) = &request.search {
        let index = params.len() + 1;
        conditions.push(format!(
            "(name LIKE ?{index} ESCAPE '#' OR folder LIKE ?{index} ESCAPE '#')"
        ));
        params.push(rusqlite::types::Value::Text(format!(
            "%{}%",
            crate::media::escape_like(search)
        )));
    }

    let where_clause = conditions.join(" AND ");

    let limit_index = params.len() + 1;
    let offset_index = params.len() + 2;
    params.push(rusqlite::types::Value::Integer(request.page_size));
    params.push(rusqlite::types::Value::Integer(
        (request.page - 1) * request.page_size,
    ));

    let items_sql = format!(
        "SELECT id, name, path, size, modified_at, extension, media_type, \
         duration, artist, folder, thumbnail_path, download_status, \
         original_url, content \
         FROM media_files WHERE {where_clause} \
         ORDER BY name COLLATE NOCASE LIMIT ?{limit_index} OFFSET ?{offset_index}"
    );
    let items = query_items(&conn, &items_sql, params.iter())?;

    let count_sql = format!("SELECT COUNT(*) FROM media_files WHERE {where_clause}");
    let total: i64 = conn
        .query_row(&count_sql, rusqlite::params_from_iter(params.iter()), |row| {
            row.get(0)
        })
        .map_err(|e| e.to_string())?;

    let total_pages = (total + request.page_size - 1) / request.page_size;

    Ok(ListMediaPage {
        page: request.page,
        page_size: request.page_size,
        total,
        total_pages,
        has_more: request.page < total_pages,
        items,
    })
}

fn query_items(
    conn: &rusqlite::Connection,
    sql: &str,
    params: std::slice::Iter<'_, rusqlite::types::Value>,
) -> Result<Vec<MediaListItem>, String> {
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter(params), item_from_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// Query all direct subfolders (one level only) for a given media type.
/// Each distinct folder is returned exactly once, even when many files share it.
/// The result uses the `MediaListItem` shape with `folder: ""` as a sentinel
/// so the client can distinguish folder items from file items (where `folder`
/// would contain a non-empty subpath).
///
/// SQL pattern (adapted from `media_list_folder` in `media.rs`):
///   SELECT DISTINCT folder AS name, folder AS path, 0 AS size, 0 AS modified_at,
///          '' AS extension, media_type, NULL AS duration, NULL AS artist,
///          '' AS folder, NULL AS thumbnail_path, NULL AS download_status,
///          NULL AS original_url, NULL AS content, 0 AS id
///   FROM media_files
///   WHERE media_type = ?1
///     AND folder <> ''       -- exclude root-level files (folder='')
///     AND folder NOT LIKE '%/%' -- only direct children (no '/' in path)
///   ORDER BY folder COLLATE NOCASE
pub async fn query_media_folders(
    store: &MediaStore,
    media_type: &str,
) -> Result<Vec<MediaListItem>, String> {
    let conn = store.lock_conn().await;
    let folder_sql = "SELECT DISTINCT folder AS name, folder AS path, 0 AS size, 0 AS modified_at,
         '' AS extension, media_type, NULL AS duration, NULL AS artist,
         '' AS folder, NULL AS thumbnail_path, NULL AS download_status,
         NULL AS original_url, NULL AS content, 0 AS id
         FROM media_files
         WHERE media_type = ?1
           AND folder <> ''
           AND folder NOT LIKE '%/%'
         ORDER BY folder COLLATE NOCASE";
    let mut stmt = conn.prepare(folder_sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(rusqlite::params_from_iter([rusqlite::types::Value::Text(
            media_type.to_string(),
        )]), item_from_row)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    Ok(rows)
}

/// Counts all distinct direct subfolders (one level only) for a given media type.
/// Uses the same filtering as `query_media_folders`, so `total` always equals
/// `items.len()` for a full (unpaginated) result.
pub async fn count_media_folders(
    store: &MediaStore,
    media_type: &str,
) -> Result<i64, String> {
    let conn = store.lock_conn().await;
    let count_sql = "SELECT COUNT(DISTINCT folder) FROM media_files
         WHERE media_type = ?1
           AND folder <> ''
           AND folder NOT LIKE '%/%'";
    let count = conn
        .query_row(count_sql, rusqlite::params_from_iter([rusqlite::types::Value::Text(
            media_type.to_string(),
        )]), |row| row.get(0))
        .map_err(|e| e.to_string())?;
    Ok(count)
}

fn item_from_row(row: &Row<'_>) -> rusqlite::Result<MediaListItem> {
    Ok(MediaListItem {
        id: row.get(0)?,
        name: row.get(1)?,
        path: row.get(2)?,
        size: row.get(3)?,
        modified_at: row.get(4)?,
        extension: row.get(5)?,
        media_type: row.get(6)?,
        duration: row.get(7)?,
        artist: row.get(8)?,
        folder: row.get(9)?,
        thumbnail_path: row.get(10)?,
        download_status: row.get(11)?,
        original_url: row.get(12)?,
        content: row.get(13)?,
    })
}
