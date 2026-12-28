'use client';

import { Clock, SearchX } from 'lucide-react';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { useTranslation } from '@/lib/i18n';
import type { HistoryEntry } from '@/lib/ipc';
import { useMediaHistoryStore } from '@/stores/media-history-store';
import { HistoryItem } from './history-item';

const SKELETON_ROWS = [
  { title: 'w-1/2', artist: true },
  { title: 'w-2/5', artist: false },
  { title: 'w-3/5', artist: true },
  { title: 'w-1/3', artist: false },
  { title: 'w-1/2', artist: true },
];

interface HistoryListProps {
  onReplay: (entry: HistoryEntry) => void;
}

export function HistoryList({ onReplay }: HistoryListProps) {
  const { t } = useTranslation();
  const loading = useMediaHistoryStore((s) => s.loading);
  const entries = useMediaHistoryStore((s) => s.entries);
  const bounds = useMediaHistoryStore((s) => s.bounds);

  if (loading) {
    return (
      <div className="space-y-2" role="status" aria-live="polite">
        <span className="sr-only">{t('Loading...')}</span>
        {SKELETON_ROWS.map((row, index) => (
          <div
            key={index}
            aria-hidden="true"
            className="flex items-center gap-3 rounded-md border p-3"
          >
            <Skeleton className="h-10 aspect-video shrink-0 rounded-md" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <Skeleton className={`h-5 ${row.title}`} />
                {row.artist && <Skeleton className="h-4 w-16" />}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <Skeleton className="h-5 w-14 rounded-full" />
                {index % 2 === 0 && <Skeleton className="h-5 w-8 rounded-full" />}
                <Skeleton className="h-4 w-10" />
                <Skeleton className="h-4 w-24" />
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Skeleton className="h-7 w-[68px]" />
              <Skeleton className="size-7" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (entries.length === 0) {
    const hasHistory = Boolean(bounds && bounds.oldest > 0);
    const EmptyIcon = hasHistory ? SearchX : Clock;

    return (
      <Empty className="h-full border-0">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <EmptyIcon />
          </EmptyMedia>
          <EmptyTitle>
            {t(hasHistory ? 'No matching entries' : 'No history yet')}
          </EmptyTitle>
          <EmptyDescription>
            {t(
              hasHistory
                ? 'Try adjusting your search, media type or date range.'
                : 'Present some media to get started.'
            )}
          </EmptyDescription>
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
