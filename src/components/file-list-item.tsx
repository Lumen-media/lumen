import { useDraggable } from '@dnd-kit/core';
import {
  ArrowUp,
  Download,
  File,
  FileText,
  FolderOpen,
  Headphones,
  Image as ImageIcon,
  ListPlus,
  ListVideo,
  Music,
  Pencil,
  Presentation,
  Trash2,
  Video,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { getFileIcon } from '@/lib/file-icons';
import { formatDate, formatFileSize } from '@/lib/format';
import { useTranslation } from '@/lib/i18n';
import { ipc } from '@/lib/ipc';
import type { FileInfo, MediaType } from '@/services';
import { fileManagementService } from '@/services';
import { lumenUrl } from '@/services/lumen-url';
import { useDeleteFileStore } from '@/stores/delete-file-store';
import { useDownloadStore } from '@/stores/download-store';

interface FileListItemProps {
  file: FileInfo;
  mediaType: MediaType;
  onClick?: (file: FileInfo) => void;
  onDoubleClick?: (file: FileInfo) => void;
  onEdit?: (file: FileInfo) => void;
  onPlayNext?: (file: FileInfo) => void;
  onAddToQueue?: (file: FileInfo) => void;
  isFocused?: boolean;
}

const THUMBNAIL_TYPES = new Set<MediaType>(['video', 'image']);

function isUnsupportedPresentation(ext: string): boolean {
  const e = ext.startsWith('.') ? ext : `.${ext}`;
  return ['.odp', '.pptm', '.ppsx', '.potx', '.key'].includes(e);
}

function isUrlMedia(file: FileInfo): boolean {
  return file.extension === 'url' || Boolean(file.originalUrl);
}

function downloadStatusLabel(file: FileInfo, t: (key: string) => string): string | null {
  if (!isUrlMedia(file)) return null;
  switch (file.downloadStatus) {
    case 'downloaded':
      return '';
    case 'downloading':
      return t('Downloading');
    case 'missing':
      return t('Missing download');
    default:
      return t('Not downloaded');
  }
}

function iconForMedia(mediaType: MediaType, extension?: string): typeof File {
  if (mediaType === 'files' && extension) return getFileIcon(extension);
  if (mediaType === 'lyrics') return Music;
  if (mediaType === 'video') return Video;
  if (mediaType === 'audio') return Headphones;
  if (mediaType === 'image') return ImageIcon;
  if (mediaType === 'presentation') return Presentation;
  if (mediaType === 'text') return FileText;

  return File;
}

function FileThumbnail({ file, mediaType }: { file: FileInfo; mediaType: MediaType }) {
  const [thumbSrc, setThumbSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!THUMBNAIL_TYPES.has(mediaType)) return;
    if (file.extension !== 'url' && !file.originalUrl) {
      setFailed(false);
      setThumbSrc(lumenUrl(file.path, { w: 200 }));
      return;
    }
    if (file.thumbnailPath) {
      setFailed(false);
      setThumbSrc(lumenUrl(file.thumbnailPath, { w: 200 }));
      return;
    }
    if (file.remoteThumbnailUrl) {
      setFailed(false);
      setThumbSrc(file.remoteThumbnailUrl);
      return;
    }
    setFailed(true);
  }, [file, mediaType]);

  const Icon = iconForMedia(mediaType, file.extension);

  if (!THUMBNAIL_TYPES.has(mediaType) || failed) {
    return <Icon className="size-5 text-muted-foreground mt-0.5 shrink-0" aria-hidden="true" />;
  }

  return (
    <div className="h-10 aspect-video rounded overflow-hidden bg-muted shrink-0">
      {thumbSrc ? (
        <img
          src={thumbSrc}
          alt=""
          className="w-full h-full object-cover"
          aria-hidden="true"
          onError={() => setFailed(true)}
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center">
          <Icon className="size-3 text-muted-foreground" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}

export function FileListItem({
  file,
  mediaType,
  onClick,
  onDoubleClick,
  onEdit,
  onPlayNext,
  onAddToQueue,
  isFocused,
}: FileListItemProps) {
  const { t } = useTranslation();
  const { openDeleteDialog } = useDeleteFileStore();
  const { startDownload, checkDeps, installDeps, dependencyStatus, openCookiesDialog } =
    useDownloadStore();
  const urlMedia = isUrlMedia(file);
  const statusLabel = downloadStatusLabel(file, t);
  const fileSizeLabel = formatFileSize(file.size);

  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `media-file:${file.path}`,
    data: {
      type: 'media-file',
      file: file,
      filePath: file.path,
      folder: file.folder || '',
      title: file.title,
      name: file.name,
      extension: file.extension,
      originalUrl: file.originalUrl,
      mediaType: mediaType,
    },
  });

  const handleClick = () => {
    if (onClick) {
      onClick(file);
    }
  };

  const handleDoubleClick = () => {
    if (onDoubleClick) {
      onDoubleClick(file);
    }
  };

  const handleOpenFolder = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (urlMedia && file.downloadStatus !== 'downloaded') return;
    try {
      const folderPath = file.path.substring(0, file.path.lastIndexOf('\\'));
      await ipc('open_folder', { path: folderPath });
    } catch (error) {
      console.error('Failed to open folder:', error);
      toast.error(t('Failed to open folder'));
    }
  };

  const handleMoveToParent = async () => {
    if (!mediaType) return;
    
    const parentFolder = file.folder
      ? file.folder.includes('/')
        ? file.folder.substring(0, file.folder.lastIndexOf('/'))
        : ''
      : '';

    // Check if this is an online file (URL/YouTube reference)
    const isOnlineFile = file.originalUrl || file.extension === 'url' || file.downloadStatus === 'missing' || file.downloadStatus === 'downloading';

    try {
      if (isOnlineFile) {
        // Online files: just update the folder metadata in DB
        await fileManagementService.updateFileFolder(mediaType, file.path, parentFolder);
        toast.success(t('Video folder updated to {{folder}}', { folder: parentFolder || t('Root') }));
      } else {
        // Downloaded files: move the physical file
        await fileManagementService.moveFile(mediaType, file.path, parentFolder);
        toast.success(t('File moved to {{folder}}', { folder: parentFolder || t('Root') }));
      }
    } catch (error) {
      console.error('Failed to move file:', error);
      toast.error(t('Failed to move file'));
    }
  };

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    openDeleteDialog(file);
  };

  const handleDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();

    try {
      let deps = dependencyStatus;
      if (!deps) {
        deps = await checkDeps();
      }

      if (
        !deps.ytdlpInstalled ||
        !deps.ffmpegInstalled ||
        deps.ytdlpOutdated ||
        !deps.nodeInstalled
      ) {
        await toast.promise(installDeps(), {
          loading: t('Installing/updating download tools (includes Node.js)...'),
          success: t('Download tools ready'),
          error: t('Failed to install download tools'),
        });
      }

      const downloadToast = toast.loading(t('Starting download...'));

      await startDownload(file, 'best', {
        onComplete: () => {
          toast.dismiss(downloadToast);
          toast.success(t('Downloaded: {{name}}', { name: file.title || file.name }));
        },
        onError: (error) => {
          toast.dismiss(downloadToast);
          if (error.code === 'auth_required') {
            openCookiesDialog();
          } else {
            toast.error(t('Download failed: {{error}}', { error: error.message }));
          }
        },
      });

      toast.loading(t('Downloading...'), { id: downloadToast });
    } catch (error) {
      toast.error(
        t('Download failed: {{error}}', {
          error: error instanceof Error ? error.message : String(error),
        })
      );
    }
  };

  const fileDescription = t('{{name}}, {{size}}, modified {{date}}', {
    name: file.name,
    size: fileSizeLabel,
    date: formatDate(file.modifiedAt),
  });

  return (
    <ContextMenu>
      <ContextMenuTrigger>
        <div
          ref={setNodeRef}
          {...attributes}
          {...listeners}
          style={{ opacity: isDragging ? 0.5 : undefined }}
        >
          <Button
            variant="ghost"
            className={`w-full justify-start text-left p-3 h-auto ${isFocused ? 'ring-2 ring-ring' : ''}`}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            aria-label={fileDescription}
          >
            <div className="flex items-start gap-3 w-full min-w-0">
              <FileThumbnail file={file} mediaType={mediaType} />
              <div className="flex-1 min-w-0">
                <p className="font-medium truncate">{file.title || file.name}</p>
                <div
                  className="flex items-center gap-2 mt-1 text-sm text-muted-foreground"
                  aria-hidden="true"
                >
                  {file.originalUrl && (
                    <Badge variant="secondary" className="h-4 rounded px-1.5 text-[10px]">
                      {t('YouTube')}
                    </Badge>
                  )}
                  {statusLabel && (
                    <Badge variant="outline" className="h-4 rounded px-1.5 text-[10px]">
                      {statusLabel}
                    </Badge>
                  )}
                  {!statusLabel && <span>{fileSizeLabel}</span>}
                  <span>-</span>
                  <span className="truncate">{formatDate(file.modifiedAt)}</span>
                </div>
              </div>
            </div>
          </Button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent side="bottom">
        {onDoubleClick && (
          <>
            <ContextMenuItem onClick={() => onDoubleClick(file)}>
              {(() => {
                const Icon = iconForMedia(mediaType, file.extension);
                return <Icon className="h-4 w-4" aria-hidden="true" />;
              })()}
              {t('Open')}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {!isUnsupportedPresentation(file.extension) && (onPlayNext || onAddToQueue) && (
          <>
            {onPlayNext && (
              <ContextMenuItem onClick={() => onPlayNext(file)}>
                <ListVideo className="h-4 w-4" aria-hidden="true" />
                {t('Play next')}
              </ContextMenuItem>
            )}
            {onAddToQueue && (
              <ContextMenuItem onClick={() => onAddToQueue(file)}>
                <ListPlus className="h-4 w-4" aria-hidden="true" />
                {t('Add to queue')}
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
          </>
        )}
        {onEdit && (
          <>
            <ContextMenuItem onClick={() => onEdit(file)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              {t('Edit')}
            </ContextMenuItem>
            <ContextMenuSeparator />
          </>
        )}
        {(!urlMedia || file.downloadStatus === 'downloaded') && (
          <ContextMenuItem onClick={handleOpenFolder}>
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            {t('Open folder')}
          </ContextMenuItem>
        )}
        {file.folder && mediaType && (
          <ContextMenuItem onClick={handleMoveToParent}>
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
            {t('Move to parent folder')}
          </ContextMenuItem>
        )}
        {urlMedia &&
          file.downloadStatus !== 'downloaded' &&
          file.downloadStatus !== 'downloading' && (
            <ContextMenuItem onClick={handleDownload}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {t('Download')}
            </ContextMenuItem>
          )}
        <ContextMenuItem onClick={handleDeleteClick} variant="destructive">
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          {t('Delete')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
