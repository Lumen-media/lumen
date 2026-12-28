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
    ? `${t('Media History')} (${formatShortcutForDisplay(shortcut)})`
    : t('Media History');

  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground"
      aria-label={t('Media History')}
      title={title}
      onClick={() => useMediaHistoryStore.getState().open()}
    >
      <Clock className="size-4" />
    </Button>
  );
}
