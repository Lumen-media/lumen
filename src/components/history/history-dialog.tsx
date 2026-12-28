'use client';

import { exists } from '@tauri-apps/plugin-fs';
import { Clock } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useTranslation } from '@/lib/i18n';
import type { HistoryEntry } from '@/lib/ipc';
import { openPresentation } from '@/lib/present-window';
import { getRetentionDays } from '@/services/history-retention-service';
import { useMediaHistoryStore } from '@/stores/media-history-store';
import { usePlayerStore } from '@/stores/player-store';
import { HistoryFilters } from './history-filters';
import { HistoryList } from './history-list';

function looksLikeUrl(source: string): boolean {
  return /^https?:\/\//i.test(source) || source.includes('://');
}

export function HistoryDialog() {
  const { t } = useTranslation();
  const isOpen = useMediaHistoryStore((s) => s.isOpen);
  const error = useMediaHistoryStore((s) => s.error);
  const entriesCount = useMediaHistoryStore((s) => s.entries.length);
  const [retentionDays, setRetentionDays] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    void useMediaHistoryStore.getState().initialize();
    getRetentionDays()
      .then(setRetentionDays)
      .catch(() => setRetentionDays(null));
  }, [isOpen]);

  useEffect(() => {
    if (error) toast.error(t('Could not load history'));
  }, [error, t]);

  const handleReplay = async (entry: HistoryEntry) => {
    const source = entry.filePath || entry.originalUrl;
    if (!source) {
      toast.warning(t('The file is no longer available.'));
      return;
    }

    try {
      if (!looksLikeUrl(source) && !(await exists(source))) {
        toast.warning(t('The file is no longer available.'));
        return;
      }

      switch (entry.mediaType) {
        case 'video':
        case 'audio':
          await usePlayerStore.getState().loadFile(source);
          break;
        case 'image':
          await usePlayerStore.getState().presentImage(source);
          break;
        case 'lyrics':
          await usePlayerStore.getState().presentLyric(source, entry.slideIndex ?? 0);
          break;
        case 'presentation':
          await openPresentation(source, entry.slideIndex ?? 0);
          break;
        case 'files': {
          const lower = source.toLowerCase();
          if (lower.endsWith('.ppt') || lower.endsWith('.pptx')) {
            await openPresentation(source, entry.slideIndex ?? 0);
          } else {
            toast.warning(t('Replay is not available for this media type.'));
          }
          break;
        }
        default:
          toast.warning(t('Replay is not available for this media type.'));
      }
    } catch (e) {
      console.error('Failed to replay media:', e);
      toast.error(t('Could not replay this media'));
    }
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(v) =>
        v ? useMediaHistoryStore.getState().open() : useMediaHistoryStore.getState().close()
      }
    >
      <DialogContent className="flex h-[80vh] max-h-225 w-[calc(100%-2rem)] max-w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden p-0 sm:w-[70vw] sm:max-w-[70vw]">
        <DialogHeader className="shrink-0 px-6 pt-4 pb-4 bg-card">
          <DialogTitle className="flex items-center gap-2">
            <Clock className="size-5 text-primary" />
            {t('Media History')}
          </DialogTitle>
        </DialogHeader>

        <ResizablePanelGroup orientation="horizontal" className="h-auto min-h-0 flex-1 border-t">
          <ResizablePanel id="history-filters" defaultSize="25%" minSize={260}>
            <ScrollArea className="h-full bg-card">
              <div className="p-4">
                <HistoryFilters />
              </div>
            </ScrollArea>
          </ResizablePanel>

          <ResizableHandle withHandle />

          <ResizablePanel id="history-list" defaultSize="75%">
            <ScrollArea className="h-full">
              <div className="p-4">
                <HistoryList onReplay={handleReplay} />
              </div>
            </ScrollArea>
          </ResizablePanel>
        </ResizablePanelGroup>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t px-6 py-3 text-xs text-muted-foreground bg-card">
          <span>
            {t('Total entries')}: {entriesCount}
          </span>
          {retentionDays !== null && (
            <span>
              {t('Old entries older than {{days}} days are automatically removed.', {
                days: retentionDays,
              })}
            </span>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
