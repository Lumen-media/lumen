# YouTube Playlist Support

## Overview

Lumen now supports adding YouTube playlists to both the playback queue and the media library as **virtual folders**. This feature uses `yt-dlp` with `--flat-playlist -J` for fast, single-request playlist expansion without requiring a YouTube API key.

## Features

### Playback Queue
- Add a playlist URL → all videos are expanded and inserted into the queue
- Supports `position: 'end'` (append in order) and `position: 'next'` (insert at top, preserving order)
- Progress toast with `toast.promise` during expansion
- Auto-refreshes queue UI after insertion

### Media Library (Virtual Folders)
- Playlist becomes a virtual folder at root level with sanitized playlist title as folder name (or custom `folderName` if provided)
- Videos appear inside the folder as individual media items
- **Optimized**: Single `yt-dlp` call + batch insert in one transaction (no per-video oEmbed calls)
- Progress events: `playlist-expansion-started`, `playlist-expansion-progress`, `playlist-expansion-complete`, `playlist-expansion-error`
- Virtual folders have no physical filesystem directory, so "Open folder" and "Delete" context menu items are **hidden**

## Architecture

### Rust Commands (src-tauri/src/)

| Command | File | Description |
|---------|------|-------------|
| `queue_add_playlist_url_to_queue` | `queue.rs` | Expands playlist via yt-dlp, inserts to queue DB |
| `media_insert_playlist` | `media.rs` | Expands playlist via yt-dlp, batch inserts to media DB |

### TypeScript Services (src/)

| Service | Method | Description |
|---------|--------|-------------|
| `queueStore` | `addPlaylistToQueue(url, position)` | Frontend queue insertion with toast.promise + auto-refresh |
| `mediaDbService` | `insertPlaylist(url)` | Frontend library insertion with progress events |

### Module SDK (@lumen-media/module-sdk)

```typescript
interface QueueHostAPI {
  addUrl?: (options: {
    url?: string;
    playlistUrl?: string;    // NEW
    playlistId?: string;     // NEW (reserved for future use)
    position?: 'end' | 'next';
  }) => Promise<void>;
}
```

## Usage

### From a Module (e.g., youtube-module)

```typescript
// Add playlist to queue
await host.queue.addUrl({ 
  playlistUrl: 'https://www.youtube.com/watch?v=GD9BeVw_1WA&list=PLiPWKYfyuSUyO_MB5sKNSaBfFXJkcelJ7',
  position: 'end'  // or 'next'
});

// Add playlist to media library (via library host API when available)
await host.library.addPlaylist({ playlistUrl: '...' });
```

### Playlist URL Formats Supported

All standard YouTube playlist URL formats are detected via regex:
- `youtube.com/watch?v=...&list=PLAYLIST_ID`
- `youtube.com/playlist?list=PLAYLIST_ID`
- `youtu.be/...?list=PLAYLIST_ID`

Playlist ID pattern: `[a-zA-Z0-9_-]{34}`

## Technical Details

### yt-dlp Optimization

**Before**: Multiple HTTP calls (oEmbed per video) → minutes for 500+ videos
**After**: Single `yt-dlp --flat-playlist -J` call → seconds

```bash
yt-dlp --flat-playlist -J "https://www.youtube.com/playlist?list=PLiPWKYfyuSUyO_MB5sKNSaBfFXJkcelJ7"
```

Output JSON structure:
```json
{
  "id": "PLiPWKYfyuSUyO_MB5sKNSaBfFXJkcelJ7",
  "title": "Playlist Title",
  "entries": [
    {
      "id": "VIDEO_ID",
      "url": "https://www.youtube.com/watch?v=VIDEO_ID",
      "title": "Video Title",
      "duration": 123,
      "thumbnails": [{"url": "https://i.ytimg.com/vi/VIDEO_ID/..."}]
    }
  ]
}
```

The flat playlist provides all needed metadata directly:
- `id` → video ID
- `url` → watch URL
- `title` → video title
- `duration` → seconds
- `thumbnails[]` → thumbnail URLs (no separate oEmbed call needed)

### Virtual Folder Convention

- Path: sanitized playlist title at root level (e.g., "My Playlist") unless explicit `folderName` provided
- No real filesystem directory exists (virtual folders are database-only)
- Folder icon shows playlist badge
- Context menu "Open folder" is **hidden** for virtual folders (no real filesystem path)
- Context menu "Delete" is **hidden** for virtual folders

### Progress Events (Frontend)

```typescript
// Listen in media-panel.tsx or similar
app.on("playlist-expansion-started", (payload) => { /* show loading */ });
app.on("playlist-expansion-progress", (payload) => { 
  // payload: { current: number, total: number, playlistId: string }
});
app.on("playlist-expansion-complete", (payload) => { 
  // payload: { addedCount: number, folder: string, playlistId: string }
});
app.on("playlist-expansion-error", (payload) => { 
  // payload: { error: string, playlistId: string }
});
```

## Testing

Test playlist (563 videos):
```
https://www.youtube.com/watch?v=GD9BeVw_1WA&list=PLiPWKYfyuSUyO_MB5sKNSaBfFXJkcelJ7
```

Expected behavior:
- Queue: All 563 videos inserted in ~10-15 seconds
- Library: Virtual folder created, 563 videos inside, progress events fire

## Future Improvements

- [ ] Module-facing `host.library.addPlaylist()` API
- [ ] Playlist metadata sync (update if playlist changes on YouTube)
- [ ] Selective video addition (choose subset via UI)
- [ ] Cached playlist expansion for faster re-adds