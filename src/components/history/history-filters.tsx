'use client';

import { RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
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
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useTranslation } from '@/lib/i18n';
import type { MediaHistoryType } from '@/lib/ipc';
import { useMediaHistoryStore } from '@/stores/media-history-store';
import { HistoryDatePicker } from './history-date-picker';

const MEDIA_TYPES: Array<{ value: MediaHistoryType; label: string }> = [
  { value: 'video', label: 'Video' },
  { value: 'audio', label: 'Audio' },
  { value: 'image', label: 'Image' },
  { value: 'lyrics', label: 'Lyrics' },
  { value: 'presentation', label: 'Presentation' },
  { value: 'text', label: 'Text' },
  { value: 'files', label: 'Files' },
];

export function HistoryFilters() {
  const { t } = useTranslation();
  const [clearOpen, setClearOpen] = useState(false);
  const mediaTypeFilter = useMediaHistoryStore((s) => s.mediaTypeFilter);
  const searchQuery = useMediaHistoryStore((s) => s.searchQuery);
  const setMediaTypeFilter = useMediaHistoryStore((s) => s.setMediaTypeFilter);
  const setSearchQuery = useMediaHistoryStore((s) => s.setSearchQuery);

  const handleClear = async () => {
    try {
      await useMediaHistoryStore.getState().clearAll();
    } catch (e) {
      console.error('Failed to clear history:', e);
      toast.error(t('Could not update history'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label className="text-xs font-medium text-muted-foreground">
          {t('Type')}
        </Label>
        <ToggleGroup
          value={[mediaTypeFilter]}
          onValueChange={(val) => setMediaTypeFilter((val[0] as MediaHistoryType | 'all') ?? 'all')}
          multiple={false}
          variant="default"
          size="sm"
          spacing={1}
          className="w-full flex-wrap p-1"
        >
          <ToggleGroupItem
            variant='primary'
            value="all"
            className="h-7 rounded-md bg-background px-2.5 text-xs"
          >
            {t('All types')}
          </ToggleGroupItem>
          {MEDIA_TYPES.map((type) => (
            <ToggleGroupItem
              key={type.value}
              value={type.value}
              className="h-7 rounded-md bg-background px-2.5 text-xs"
            >
              {t(type.label)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      <div className="space-y-2">
        <Label className="text-xs font-medium">
          {t('Search')}
        </Label>
        <Input
          className='bg-background/55 dark:bg-background/55'
          type="text"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder={t('Search by title or artist')}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
        />
      </div>

      <HistoryDatePicker />

      <div className="flex flex-col gap-2 border-t pt-3">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void useMediaHistoryStore.getState().refresh()}
        >
          <RefreshCw className="size-4" />
          {t('Refresh')}
        </Button>
        <AlertDialog open={clearOpen} onOpenChange={setClearOpen}>
          <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
            <Trash2 className="size-4" />
            {t('Clear history')}
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>{t('Clear history')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('Are you sure you want to clear all history?')}
            </AlertDialogDescription>
            <div className="flex gap-3 justify-end">
              <AlertDialogCancel>{t('Cancel')}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  setClearOpen(false);
                  void handleClear();
                }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {t('Clear history')}
              </AlertDialogAction>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
