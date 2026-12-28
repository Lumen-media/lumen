'use client';

import { Clock, RefreshCw, Trash2, Play } from 'lucide-react';
import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { HistoryEntry, MediaHistoryType } from '@/lib/ipc/contract';
import { Video, Music, Image as ImageIcon, Presentation, FileText, Files } from 'lucide-react';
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
import { historyService } from '@/services/history-service';
import { usePlayerStore } from '@/stores/player-store';
import { usePresentationStore } from '@/stores/presentation-store';
import { useMediaHistoryStore } from '@/stores/media-history-store';
import type { DateRange } from 'react-day-picker';
import { format, subDays, startOfDay, endOfDay } from 'date-fns';
import { convertFileSrc } from '@tauri-apps/api/core';

// Media types for filter dropdown
const MEDIA_TYPES: Array<{ value: MediaHistoryType; label: string }> = [
  { value: 'video', label: 'video' },
  { value: 'audio', label: 'audio' },
  { value: 'image', label: 'image' },
  { value: 'lyrics', label: 'lyrics' },
  { value: 'presentation', label: 'presentation' },
  { value: 'text', label: 'text' },
  { value: 'files', label: 'files' },
];

// Media type icons
const MEDIA_TYPE_ICONS: Record<MediaHistoryType, React.ComponentType<{ className?: string }>> = {
  video: Video,
  audio: Music,
  image: ImageIcon,
  lyrics: FileText,
  presentation: Presentation,
  text: FileText,
  files: Files,
};

/**
 * Returns today at 00:00:00 local time (start of day).
 */
function startOfToday(): Date {
  const now = new Date();
  return startOfDay(now);
}

/**
 * Clamps a date to be within [min, max].
 */
function clampDate(date: Date, min: Date, max: Date): Date {
  if (date < min) return min;
  if (date > max) return max;
  return date;
}

export function MediaHistoryTrigger() {
  const { t } = useTranslation();
  const { isOpen, open, close } = useMediaHistoryStore();
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [bounds, setBounds] = useState<{ oldest: number; newest: number } | null>(null);
  const [mediaTypeFilter, setMediaTypeFilter] = useState<MediaHistoryType | 'all'>('all');
  const [dateRange, setDateRange] = useState<DateRange | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');

  // Initialize on dialog open
  useEffect(() => {
    if (!isOpen) return;

    const loadAll = async () => {
      setLoading(true);
      try {
        // Load bounds first for calendar min/max
        const boundsData = await historyService.getHistoryBounds();
        setBounds(boundsData);
        
        // Calculate default date range based on history bounds
        const oldestTime = boundsData.oldest;
        const newestTime = boundsData.newest;
        let defaultFrom: Date, defaultTo: Date;
        
        if (oldestTime > 0) {
          const oldestDate = new Date(oldestTime * 1000);
          const newestDate = newestTime > 0 ? new Date(newestTime * 1000) : new Date();
          // Default: last 7 days, clamped to available range
          const computedFrom = subDays(startOfDay(newestDate), 6);
          defaultFrom = clampDate(startOfDay(computedFrom), startOfDay(oldestDate), startOfDay(newestDate));
          defaultTo = clampDate(startOfDay(newestDate), startOfDay(oldestDate), startOfDay(newestDate));
        } else {
          defaultTo = startOfToday();
          defaultFrom = subDays(defaultTo, 6);
        }
        
        setDateRange({ from: defaultFrom, to: defaultTo });
        
        // Load entries with default filters
        const filters = buildFilters(mediaTypeFilter, { from: defaultFrom, to: defaultTo }, '');
        const result = await historyService.searchHistory(filters);
        setEntries(result);
      } catch (e) {
        console.error('Failed to load history:', e);
        setEntries([]);
      } finally {
        setLoading(false);
      }
    };

    loadAll();
  }, [isOpen]);

  // Helper to build filter object
  const buildFilters = useCallback(
    (mediaType: MediaHistoryType | 'all', range: DateRange | undefined, query: string) => ({
      mediaTypes: mediaType === 'all' ? null : [mediaType],
      dateFrom: range?.from ? Math.floor(startOfDay(range.from).getTime() / 1000) : null,
      dateTo: range?.to ? Math.floor(endOfDay(range.to).getTime() / 1000) : null,
      query: query || null,
    }),
    []
  );

  // Reload when filters change
  useEffect(() => {
    if (!isOpen) return;

    const fetchFiltered = async () => {
      setLoading(true);
      try {
        const filters = buildFilters(mediaTypeFilter, dateRange, searchQuery);
        const result = await historyService.searchHistory(filters);
        setEntries(result);
      } catch (e) {
        console.error('Failed to fetch filtered history:', e);
      } finally {
        setLoading(false);
      }
    };

    // Only fetch when we have a date range (filters are set)
    if (dateRange?.from && dateRange?.to) {
      fetchFiltered();
    }
  }, [mediaTypeFilter, dateRange, searchQuery, isOpen, buildFilters]);

  const handleDelete = async (id: string) => {
    await historyService.deleteHistory(id);
    setEntries(prev => prev.filter(e => e.id !== id));
  };

  const handleClear = async () => {
    if (window.confirm(t('mediaHistory.clearConfirm'))) {
      await historyService.clearHistory();
      setEntries([]);
    }
  };

  const handleRefresh = async () => {
    setLoading(true);
    try {
      const filters = buildFilters(mediaTypeFilter, dateRange, searchQuery);
      const result = await historyService.searchHistory(filters);
      setEntries(result);
    } catch (e) {
      console.error('Failed to refresh history:', e);
    } finally {
      setLoading(false);
    }
  };

  const formatDuration = (seconds: number | null) => {
    if (!seconds || seconds === 0) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const formatDate = (timestamp: number) => {
    return format(new Date(timestamp * 1000), 'dd/MM/yyyy HH:mm');
  };

  // Get icon/thumbnail for media type
  const getMediaIcon = (type: string, filePath: string | null | undefined): React.ReactElement => {
    const Icon = MEDIA_TYPE_ICONS[type as MediaHistoryType] ?? FileText;
    
    if ((type === 'video' || type === 'audio') && filePath) {
      // Use convertFileSrc for thumbnails in Tauri environment
      const thumbnailUrl = convertFileSrc(filePath);
      return (
        <img
          src={thumbnailUrl}
          alt=""
          className="h-full w-full object-cover rounded"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = 'none';
          }}
        />
      );
    }
    
    return <Icon className="h-4 w-4 text-muted-foreground" />;
  };

  // Replay a media entry by loading it in the appropriate player/presentation
  const handleReplay = async (entry: HistoryEntry) => {
    const { file_path, original_url, media_type, slide_index } = entry;
    const source = file_path || original_url;
    if (!source) return;

    try {
      if (media_type === 'video' || media_type === 'audio') {
        // Load video/audio in player store
        await usePlayerStore.getState().loadFile(source);
      } else if (media_type === 'lyrics') {
        // Load lyrics in player store
        await usePlayerStore.getState().presentLyric(source, slide_index ?? 0);
      } else if (media_type === 'image') {
        // Load image in player store
        await usePlayerStore.getState().presentImage(source);
      } else if (media_type === 'presentation') {
        // Load presentation in presentation store
        await usePresentationStore.getState().loadPresentation(source, { 
          initialSlide: slide_index ?? 0 
        });
      }
    } catch (e) {
      console.error('Failed to replay media:', e);
    }
  };

  // Calendar constraints
  const calendarMin = bounds?.oldest ? bounds.oldest * 1000 : undefined;
  const calendarMax = Date.now(); // "now"

  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        onClick={open}
        className="h-8 w-8 p-0"
      >
        <Clock className="h-4 w-4" />
        <span className="sr-only">{t('mediaHistory.title')}</span>
      </Button>

      <Dialog open={isOpen} onOpenChange={(v) => v ? open() : close()}>
        <DialogContent className="max-w-4xl p-0">
        <DialogHeader className="px-6 pt-6 pb-0">
          <DialogTitle className="flex items-center gap-2">
            <Clock className="h-5 w-5 text-primary" />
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
                      {MEDIA_TYPES.map(type => (
                        <SelectItem key={type.value} value={type.value}>
                          <span>{t(`mediaHistory.type.${type.value}`)}</span>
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
                              {format(dateRange.from, 'dd/MM/yyyy')} - {' '}
                              {format(dateRange.to, 'dd/MM/yyyy')}
                            </>
                          ) : (
                            <span>{t('mediaHistory.selectDateRange')}</span>
                          )}
                        </Button>
                      }
                    />
                    <PopoverContent align="start" className="w-auto p-0">
                      <Calendar
                        mode="range"
                        selected={dateRange}
                        onSelect={setDateRange}
                        numberOfMonths={1}
                        min={calendarMin}
                        max={calendarMax}
                      />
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
                  <Button variant="outline" size="sm" onClick={handleRefresh}>
                    <RefreshCw className="h-4 w-4 mr-2" />
                    {t('mediaHistory.refresh')}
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
                ) : entries.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <p>{t('mediaHistory.empty')}</p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {entries.map(entry => (
                      <div
                        key={entry.id}
                        className="border rounded-md p-3 hover:bg-muted/50 transition-colors"
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex items-start gap-3">
                            <div className="flex size-10 items-center justify-center rounded-md bg-muted">
                              {getMediaIcon(entry.media_type as MediaHistoryType, entry.file_path)}
                            </div>

                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                <h4 className="font-medium text-sm line-clamp-1">{entry.title}</h4>
                                {entry.artist && (
                                  <Badge variant="outline" className="text-xs">
                                    {entry.artist}
                                  </Badge>
                                )}
                                {entry.play_count > 1 && (
                                  <Badge variant="secondary" className="text-xs">
                                    ×{entry.play_count}
                                  </Badge>
                                )}
                              </div>

                              <div className="flex items-center gap-4 text-xs text-muted-foreground">
                                <Badge variant="secondary" className="text-xs">
                                  {t(`mediaHistory.type.${entry.media_type}`)}
                                </Badge>

                                <span>{formatDate(entry.last_played_at)}</span>

                                {entry.duration && (
                                  <span>{formatDuration(entry.duration)}</span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex gap-2">
                            <Button 
                              variant="ghost" 
                              size="sm" 
                              onClick={() => handleReplay(entry)}
                              title={t('mediaHistory.replay')}
                            >
                              <Play className="h-4 w-4" />
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => handleDelete(entry.id)}>
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>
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
          {entries.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => handleReplay(entries[0]!)}>
              <Play className="h-4 w-4 mr-2" />
              {t('mediaHistory.replay')}
            </Button>
          )}

          <div className="text-xs text-muted-foreground">
            {t('mediaHistory.totalEntries')}: {entries.length}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </>
)}
