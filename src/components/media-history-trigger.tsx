'use client';

import { Clock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useTranslation } from '@/lib/i18n';
import { formatShortcutForDisplay, menuShortcut } from '@/lib/shortcuts';
import { useMediaHistoryStore } from '@/stores/media-history-store';

export function MediaHistoryTrigger() {
  const { t } = useTranslation();
  const shortcut = menuShortcut('app.open-media-history');
  const title = shortcut
    ? `${t('mediaHistory.title')} (${formatShortcutForDisplay(shortcut)})`
    : t('mediaHistory.title');

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground"
      aria-label={t('mediaHistory.title')}
      title={title}
      onClick={() => useMediaHistoryStore.getState().open()}
    >
      <Clock className="size-4" />
    </Button>
  );
}
