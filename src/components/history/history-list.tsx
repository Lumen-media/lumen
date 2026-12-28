'use client';

import { Clock, Loader2 } from 'lucide-react';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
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
      <div className="flex h-full min-h-40 items-center justify-center">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
        <span className="sr-only">{t('mediaHistory.loading')}</span>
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
