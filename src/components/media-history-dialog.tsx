'use client';

import { Download, Music, Play, Video, FileText, Presentation, Trash2, RefreshCw } from 'lucide-react';
import { useEffect, useState, useMemo } from 'react';
import { useTranslation } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Calendar } from './ui/calendar';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from './ui/dialog';
import { Input } from './ui/input';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from './ui/resizable';
import { ScrollArea } from './ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Skeleton } from './ui/skeleton';
import type { MediaHistoryType } from '@/services/history-service';
import { format } from 'date-fns';
import type { DateRange } from 'react-day-picker';

interface MediaHistoryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entries: Array<{
    id: string;
    media_type: string;
    title: string;
    artist?: string | null;
    duration?: number | null;
    file_path?: string | null;
    original_url?: string | null;
    slide_index?: number | null;
    total_slides?: number | null;
    played_for: number;
    play_count: number;
    first_played_at: number;
    last_played_at: number;
  }>;
  loading: boolean;
  onLoad: () => void;
  onDelete: (id: string) => void;
  onClear: () => void;
  onRefresh: () => void;
}

const MEDIA_TYPES: Array<{ value: MediaHistoryType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { value: 'video', label: 'video', icon: Video },
  { value: 'audio', label: 'audio', icon: Music },
  { value: 'image', label: 'image', icon: FileText },
  { value: 'lyrics', label: 'lyrics', icon: FileText },
  { value: 'presentation', label: 'presentation', icon: Presentation },
  { value: 'text', label: 'text', icon: FileText },
  { value: 'files', label: 'files', icon: Download },
];

export function MediaHistoryDialog({
  open,
  onOpenChange,
  entries,
  loading,
  onLoad,
  onDelete,
  onClear,
  onRefresh,
}: MediaHistoryDialogProps) {
  const { t } = useTranslation();
  const [mediaTypeFilter, setMediaTypeFilter] = useState<MediaHistoryType | 'all'>('all');
  const [dateRange, setDateRange] = useState<DateRange | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (open) {
      onLoad();
    }
  }, [open, onLoad]);

  const filteredEntries = useMemo(() => {
    return entries.filter((entry) => {
      if (mediaTypeFilter !== 'all' && entry.media_type !== mediaTypeFilter) return false;
      if (searchQuery && !entry.title.toLowerCase().includes(searchQuery.toLowerCase())) return false;
      if (dateRange?.from && dateRange?.to) {
        const entryDate = new Date(entry.last_played_at);
        if (entryDate < dateRange.from || entryDate > dateRange.to) return false;
      }
      return true;
    });
  }, [entries, mediaTypeFilter, searchQuery, dateRange]);

  const formatDuration = (seconds: number | null) => {
    if (!seconds || seconds === 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const formatDate = (timestamp: number) => {
    return format(new Date(timestamp), 'dd/MM/yyyy HH:mm');
  };

  const handleClear = () => {
    if (confirm(t('mediaHistory.clearConfirm'))) {
      onClear();
    }
  };

  const MediaIcon = ({ type }: { type: string }) => {
    const iconType = MEDIA_TYPES.find((m) => m.value === type);
    const Icon = iconType?.icon ?? FileText;
    return <Icon className="h-4 w-4" />;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl p-0">
        <DialogHeader className="px-6 pt-6 pb-0">
          <DialogTitle className="flex items-center gap-2">
            <Play className="h-5 w-5 text-primary" />
            {t('mediaHistory.title')}
          </DialogTitle>
        </DialogHeader>

        <ResizablePanelGroup>
          <ResizablePanel defaultSize={30} minSize={20}>
            <ScrollArea className="h-full overflow-y-auto">
              <div className="space-y-4 px-6 py-4">
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-2 block">
                    {t('mediaHistory.mediaType')}
                  </label>
                  <Select value={mediaTypeFilter} onValueChange={(v) => setMediaTypeFilter(v as MediaHistoryType | 'all')}>
                    <SelectTrigger>
                      <SelectValue placeholder={t('mediaHistory.allTypes')} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{t('mediaHistory.allTypes')}</SelectItem>
                      {MEDIA_TYPES.map((type) => (
                        <SelectItem key={type.value} value={type.value}>
                          <div className="flex items-center gap-2">
                            <type.icon className="h-4 w-4" />
                            <span>{t(`mediaHistory.type.${type.value}`)}</span>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-2 block">
                    {t('mediaHistory.dateRange')}
                  </label>
                  <Popover>
                    <PopoverTrigger
                      render={
                        <Button
                          variant="outline"
                          className={cn(
                            'w-full justify-start text-left font-normal',
                            !dateRange && 'text-muted-foreground'
                          )}
                        >
                          {dateRange?.from && dateRange?.to ? (
                            <>
                              {format(dateRange.from!, 'dd/MM/yyyy')} -{' '}
                              {format(dateRange.to!, 'dd/MM/yyyy')}
                            </>
                          ) : (
                            <span>{t('mediaHistory.selectDateRange')}</span>
                          )}
                        </Button>
                      }
                    />
                    <PopoverContent align="start" className="w-auto p-0">
                      <Calendar mode="range" selected={dateRange} onSelect={setDateRange} numberOfMonths={1} />
                    </PopoverContent>
                  </Popover>
                </div>

                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-2 block">
                    {t('mediaHistory.search')}
                  </label>
                  <Input
                    type="text"
                    placeholder={t('mediaHistory.searchPlaceholder')}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>

                <div className="flex flex-col gap-2 pt-2 border-t">
                  <Button variant="outline" size="sm" onClick={onRefresh}>
                    <RefreshCw className="h-4 w-4 mr-2" />
                    {t('common.refresh')}
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleClear}>
                    <Trash2 className="h-4 w-4 mr-2" />
                    {t('mediaHistory.clear')}
                  </Button>
                </div>
              </div>
            </ScrollArea>
          </ResizablePanel>

          <ResizableHandle withHandle />

          <ResizablePanel defaultSize={70}>
            <ScrollArea className="h-full">
              <div className="px-6 py-4">
                {loading ? (
                  <div className="space-y-3">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Skeleton key={i} className="h-10 w-full rounded-md" />
                    ))}
                  </div>
                ) : filteredEntries.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <p>{t('mediaHistory.empty')}</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {filteredEntries.map((entry) => (
                      <div
                        key={entry.id}
                        className="border rounded-md p-3 hover:bg-muted/50 transition-colors"
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex items-start gap-3">
                            <div className="flex size-10 items-center justify-center rounded-md bg-muted">
                              {(entry.media_type === 'video' || entry.media_type === 'audio') && entry.file_path ? (
                                <img
                                  src={entry.file_path}
                                  alt={entry.title}
                                  className="h-full w-full object-cover rounded"
                                  onError={(e) => {
                                    (e.target as HTMLImageElement).style.display = 'none';
                                  }}
                                />
                              ) : (
                                <MediaIcon type={entry.media_type} />
                              )}
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                <h4 className="font-medium text-sm line-clamp-1">{entry.title}</h4>
                                {entry.artist && (
                                  <Badge variant="outline" className="text-xs">
                                    {entry.artist}
                                  </Badge>
                                )}
                              </div>

                              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                                <span className="flex items-center gap-1">
                                  <Badge variant="secondary" className="text-xs">
                                    {entry.media_type}
                                  </Badge>
                                </span>

                                <span>{t('mediaHistory.playedCount')}: {entry.play_count}</span>

                                <span>{t('mediaHistory.lastPlayed')}: {formatDate(entry.last_played_at)}</span>

                                {entry.duration && (
                                  <span>{formatDuration(entry.duration)}</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <Button variant="ghost" size="sm" onClick={() => onDelete(entry.id)}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </ScrollArea>
          </ResizablePanel>
        </ResizablePanelGroup>

        <div className="border-t p-4 flex justify-between items-center">
          <Button variant="ghost" size="sm" onClick={() => {}}>
            <Play className="h-4 w-4 mr-2" />
            {t('mediaHistory.replay')}
          </Button>

          <div className="text-xs text-muted-foreground">
            {t('mediaHistory.totalEntries')}: {filteredEntries.length} / {entries.length}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
