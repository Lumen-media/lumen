'use client';

import {
  Files,
  FileText,
  Image as ImageIcon,
  Music,
  Play,
  Presentation,
  Trash2,
  Video,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDuration } from '@/lib/format';
import { useTranslation } from '@/lib/i18n';
import type { HistoryEntry, MediaHistoryType } from '@/lib/ipc';
import { lumenThumbUrl, lumenUrl } from '@/services/lumen-url';
import { mediaDbService } from '@/services/media-db-service';
import { useMediaHistoryStore } from '@/stores/media-history-store';

const MEDIA_TYPE_ICONS: Record<MediaHistoryType, React.ComponentType<{ className?: string }>> = {
  video: Video,
  audio: Music,
  image: ImageIcon,
  lyrics: FileText,
  presentation: Presentation,
  text: FileText,
  files: Files,
};

const MEDIA_TYPE_LABELS: Record<MediaHistoryType, string> = {
  video: 'Video',
  audio: 'Audio',
  image: 'Image',
  lyrics: 'Lyrics',
  presentation: 'Presentation',
  text: 'Text',
  files: 'Files',
};

function formatRelativeTime(timestampMs: number, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const diffMs = timestampMs - Date.now();
  const abs = Math.abs(diffMs);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (abs < minute) return rtf.format(Math.round(diffMs / 1000), 'second');
  if (abs < hour) return rtf.format(Math.round(diffMs / minute), 'minute');
  if (abs < day) return rtf.format(Math.round(diffMs / hour), 'hour');
  if (abs < 30 * day) return rtf.format(Math.round(diffMs / day), 'day');
  if (abs < 365 * day) return rtf.format(Math.round(diffMs / (30 * day)), 'month');
  return rtf.format(Math.round(diffMs / (365 * day)), 'year');
}

function looksLikeUrl(source: string): boolean {
  return /^https?:\/\//i.test(source) || source.includes('://');
}

interface HistoryItemProps {
  entry: HistoryEntry;
  onReplay: (entry: HistoryEntry) => void;
}

export function HistoryItem({ entry, onReplay }: HistoryItemProps) {
  const { t, locale } = useTranslation();
  const [thumbSrc, setThumbSrc] = useState<string | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const Icon = MEDIA_TYPE_ICONS[entry.mediaType] ?? FileText;
  const mediaType = entry.mediaType;
  const canThumb = mediaType === 'video' || mediaType === 'image';
  const localPath = entry.filePath && !looksLikeUrl(entry.filePath) ? entry.filePath : null;
  const remoteUrl =
    entry.originalUrl ?? (entry.filePath && looksLikeUrl(entry.filePath) ? entry.filePath : null);

  useEffect(() => {
    if (!canThumb) return;
    let cancelled = false;
    setThumbFailed(false);
    setThumbSrc(null);

    if (localPath) {
      setThumbSrc(lumenUrl(localPath, { w: 200 }));
      return;
    }
    if (remoteUrl) {
      if (mediaType === 'image') {
        setThumbSrc(lumenThumbUrl(remoteUrl, { w: 200 }));
        return;
      }
      mediaDbService
        .getFileInfoByOriginalUrl(remoteUrl)
        .then((info) => {
          if (cancelled) return;
          const next = info?.thumbnailPath
            ? lumenUrl(info.thumbnailPath, { w: 200 })
            : (info?.remoteThumbnailUrl ?? null);
          if (next) setThumbSrc(next);
          else setThumbFailed(true);
        })
        .catch(() => {
          if (!cancelled) setThumbFailed(true);
        });
      return () => {
        cancelled = true;
      };
    }
    setThumbFailed(true);
  }, [canThumb, mediaType, localPath, remoteUrl]);

  const showThumb = canThumb && Boolean(thumbSrc) && !thumbFailed;

  const handleRemove = async () => {
    try {
      await useMediaHistoryStore.getState().removeEntry(entry.id);
    } catch (e) {
      console.error('Failed to remove history entry:', e);
      toast.error(t('Could not update history'));
    }
  };

  return (
    <div className="flex items-center gap-3 rounded-md border p-3 transition-colors hover:bg-muted/50">
      <div className="flex h-10 aspect-video shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
        {showThumb && thumbSrc ? (
          <img
            src={thumbSrc}
            alt=""
            className="size-full object-cover"
            onError={() => setThumbFailed(true)}
          />
        ) : (
          <Icon className="size-4 text-muted-foreground" />
        )}
      </div>

      <button
        type="button"
        onClick={() => onReplay(entry)}
        className="flex-1 min-w-0 text-left cursor-pointer"
      >
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm line-clamp-1">{entry.title}</span>
          {entry.artist && (
            <span className="text-xs text-muted-foreground truncate">{entry.artist}</span>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary" className="text-xs">
            {t(MEDIA_TYPE_LABELS[entry.mediaType])}
          </Badge>
          {entry.playCount > 1 && (
            <Badge variant="outline" className="text-xs">
              ×{entry.playCount}
            </Badge>
          )}
          {entry.duration ? <span>{formatDuration(entry.duration)}</span> : null}
          {entry.totalSlides ? (
            <span>
              {(entry.slideIndex ?? 0) + 1} / {entry.totalSlides}
            </span>
          ) : null}
          <span title={new Date(entry.lastPlayedAt).toLocaleString(locale)}>
            {formatRelativeTime(entry.lastPlayedAt, locale)}
          </span>
        </div>
      </button>

      <div className="flex shrink-0 items-center gap-1">
        <Button variant="ghost" size="sm" onClick={() => onReplay(entry)}>
          <Play className="size-4" />
          {t('Replay')}
        </Button>
        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('Remove')}
                title={t('Remove')}
              />
            }
          >
            <Trash2 className="size-4" />
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>{t('Remove')}</AlertDialogTitle>
            <AlertDialogDescription>{t('Remove this entry from history?')}</AlertDialogDescription>
            <div className="flex gap-3 justify-end">
              <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setConfirmOpen(false);
                  void handleRemove();
                }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {t('Remove')}
              </AlertDialogAction>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
