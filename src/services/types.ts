// Copyright 2026 Gabriel Santos
// SPDX-License-Identifier: Apache-2.0
//
// Licensed under the Apache License, Version 2.0 — see LICENSE for the full text.
// If you modify this file, you must carry a prominent notice stating that you
// changed it (LICENSE section 4(b)).

export type MediaType =
  | 'lyrics'
  | 'video'
  | 'image'
  | 'text'
  | 'audio'
  | 'files'
  | 'themes'
  | 'presentation';
export type DownloadStatus = 'not_downloaded' | 'downloading' | 'downloaded' | 'missing';
export type DownloadProvider = 'youtube';
export type DownloadQuality = 'best' | 'high' | 'medium' | 'low' | 'audio_only';

export interface FileInfo {
  id?: number;
  name: string;
  path: string;
  size: number;
  modifiedAt: Date;
  extension: string;
  folder?: string;
  duration?: number;
  title?: string;
  artist?: string;
  originalUrl?: string;
  thumbnailPath?: string;
  remoteThumbnailUrl?: string;
  downloadStatus?: DownloadStatus;
}

export interface MediaFolder {
  name: string;
  folder: string;
  absolutePath: string;
}

/**
 * Returns true if the folder is a virtual folder (no physical filesystem directory).
 * Virtual folders include YouTube playlist folders that are stored in the database
 * but don't exist on disk.
 */
export function isVirtualFolder(folder: MediaFolder): boolean {
  return folder.folder.startsWith('youtube-playlists/') || !folder.absolutePath;
}

export interface MediaPoolListing {
  folders: MediaFolder[];
  files: FileInfo[];
}

export interface FileUploadResult {
  success: FileInfo[];
  failed: Array<{
    path: string;
    error: string;
  }>;
}

export interface MediaFolderConfig {
  basePath: string;
  folders: Record<MediaType, string>;
}

export interface DownloadProgress {
  downloadId: string;
  progress: number;
  speed: string;
  eta: string;
  status: string;
}

export interface DownloadResult {
  downloadId: string;
  filePath: string;
  fileSize: number;
  mediaType: string;
  fileExtension: string;
}

export interface DownloadError {
  downloadId: string;
  message: string;
  code: string;
}

export interface DependencyStatus {
  ytdlpInstalled: boolean;
  ytdlpVersion: string | null;
  ytdlpOutdated: boolean;
  ffmpegInstalled: boolean;
  ffmpegVersion: string | null;
  cookiesInstalled: boolean;
  nodeInstalled: boolean;
  nodeDir: string | null;
  toolsDir: string;
}

export type CookieValidationStatus =
  | 'valid'
  | 'rotated'
  | 'blocked'
  | 'no_account'
  | 'missing'
  | 'error';

export interface CookieValidation {
  status: CookieValidationStatus;
  detail: string;
}

export interface DependencyInfo {
  name: string;
  installed: boolean;
  version: string | null;
  path: string | null;
  platform: string;
}
