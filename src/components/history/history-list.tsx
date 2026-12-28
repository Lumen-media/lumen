'use client';

import { Clock } from 'lucide-react';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { useTranslation } from '@/lib/i18n';
import type { HistoryEntry } from '@/lib/ipc';
import { useMediaHistoryStore } from '@/stores/media-history-store';
import { HistoryItem } from './history-item';

interface HistoryListProps {
  onReplay: (entry: HistoryEntry) => void;
}

export function HistoryList({ onReplay }: HistoryListProps) {
  const { t } = useTranslation();
  const loading = useMediaHistoryStore((s) => s.loading);
  const entries = useMediaHistoryStore((s) => s.entries);

  if (loading) {
    return (
      <div className="space-y-2" role="status" aria-live="polite">
        <span className="sr-only">{t('mediaHistory.loading')}</span>
        {Array.from({ length: 5 }).map((_, index) => (
          <div
            key={index}
            aria-hidden="true"
            className="flex items-center gap-3 rounded-md border p-3"
          >
            <Skeleton className="h-10 aspect-video shrink-0 rounded-md" />
            <div className="min-w-0 flex-1 space-y-2">
              <Skeleton className="h-3.5 w-2/3" />
              <div className="flex items-center gap-2">
                <Skeleton className="h-4 w-12 rounded-full" />
                <Skeleton className="h-3 w-16" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Skeleton className="h-7 w-20" />
              <Skeleton className="size-7" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (entries.length === 0) {
    return (
      <Empty className="h-full border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Clock />
          </EmptyMedia>
          <EmptyTitle>{t('mediaHistory.empty')}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div className="space-y-2">
      {entries.map((entry) => (
        <HistoryItem key={entry.id} entry={entry} onReplay={onReplay} />
      ))}
    </div>
  );
}
