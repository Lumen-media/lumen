import { createFileRoute } from '@tanstack/react-router';
import { useVirtualizer } from '@tanstack/react-virtual';
import { Pencil } from 'lucide-react';
import { forwardRef, memo, useCallback, useEffect, useRef, useState } from 'react';
import { useIsomorphicLayoutEffect } from 'usehooks-ts';
import { useShallow } from 'zustand/react/shallow';
import { GeneratorPoster, generatorOf } from '@/backgrounds/components/GeneratorSurface';
import { encodeBackgroundUri } from '@/backgrounds/uri';
import { Button } from '@/components/ui/button';
import { CardContent } from '@/components/ui/card';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { useTranslation } from '@/lib/i18n';
import { useScopedShortcuts } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { lumenThumbUrl, lumenUrl } from '@/services/lumen-url';
import type { LyricData, LyricSlide } from '@/services/lyric-service';
import { useLyricEditStore } from '@/stores/lyric-edit-store';
import { useLyricModalStore } from '@/stores/lyric-modal-store';
import { usePlayerStore } from '@/stores/player-store';
import { usePresentationStore } from '@/stores/presentation-store';
import { useProfileStore } from '@/stores/profile-store';

export const Route = createFileRoute('/_layout/edit')({
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const openLyricModal = useLyricModalStore((s) => s.open);
  const { filePath, lyricData, slideIds, selectedSlideIndex, selectSlide, isLoading, restore } =
    useLyricEditStore(
      useShallow((s) => ({
        filePath: s.filePath,
        lyricData: s.lyricData,
        slideIds: s.slideIds,
        selectedSlideIndex: s.selectedSlideIndex,
        selectSlide: s.selectSlide,
        isLoading: s.isLoading,
        restore: s.restore,
      }))
    );
  const presentLyric = usePlayerStore((s) => s.presentLyric);
  const presentationActive = usePresentationStore((s) => s.isActive);
  const { profiles, activeProfileId } = useProfileStore(
    useShallow((s) => ({ profiles: s.profiles, activeProfileId: s.activeProfileId }))
  );
  const activeDefaultBackground = profiles.find((p) => p.id === activeProfileId)?.defaultBackground;
  const profileBackground =
    activeDefaultBackground?.type === 'generator'
      ? encodeBackgroundUri(activeDefaultBackground)
      : activeDefaultBackground?.src;

  const thumbRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const slideRowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const rowViewportRef = useRef<HTMLDivElement>(null);
  const thumbViewportRef = useRef<HTMLDivElement>(null);

  const slideCount = lyricData?.slides.length ?? 0;
  const rowVirtualizer = useVirtualizer({
    count: slideCount,
    getScrollElement: () => rowViewportRef.current,
    estimateSize: () => 72,
    overscan: 3,
    measureElement: (el) => el.getBoundingClientRect().height,
  });

  const thumbVirtualizer = useVirtualizer({
    count: slideCount,
    horizontal: true,
    getScrollElement: () => thumbViewportRef.current,
    estimateSize: () => THUMB_WIDTH + THUMB_GAP,
    overscan: 3,
  });

  const presentRef = useRef(presentLyric);
  presentRef.current = presentLyric;
  const filePathRef = useRef(filePath);
  filePathRef.current = filePath;

  const lastAutoScrollRef = useRef<number | null>(null);

  const handleSelectSlide = useCallback(
    (index: number) => {
      const next = selectedSlideIndex === index ? null : index;
      selectSlide(next);
    },
    [selectedSlideIndex, selectSlide]
  );

  const handleRowClick = useCallback(
    (index: number, e: React.MouseEvent<HTMLButtonElement>) => {
      const file = filePathRef.current;
      if (e.detail === 2 && file) presentRef.current(file, index);
      else handleSelectSlide(index);
    },
    [handleSelectSlide]
  );

  const handleThumbClick = useCallback(
    (index: number, e: React.MouseEvent<HTMLButtonElement>) => {
      const file = filePathRef.current;
      if (e.detail === 2 && file) presentRef.current(file, index);
      else handleSelectSlide(index);
    },
    [handleSelectSlide]
  );

  useEffect(() => {
    if (!filePath) restore();
  }, [filePath, restore]);

  useEffect(() => {
    if (selectedSlideIndex === null) {
      lastAutoScrollRef.current = null;
      return;
    }
    if (lastAutoScrollRef.current === selectedSlideIndex) return;
    lastAutoScrollRef.current = selectedSlideIndex;
    // Keep the selected row within view for keyboard navigation (slice may not be mounted yet)
    const el = slideRowRefs.current.get(selectedSlideIndex);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
      rowVirtualizer.scrollToIndex(selectedSlideIndex, { align: 'auto' });
    }
    const thumb = thumbRefs.current.get(selectedSlideIndex);
    if (thumb) {
      thumb.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    } else {
      thumbVirtualizer.scrollToIndex(selectedSlideIndex, { align: 'center' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSlideIndex, rowVirtualizer, thumbVirtualizer]);

  useScopedShortcuts(
    'editor',
    {
      'editor.next-slide': () =>
        handleSelectSlide(
          selectedSlideIndex === null
            ? 0
            : Math.min(selectedSlideIndex + 1, (lyricData?.slides.length ?? 0) - 1)
        ),
      'editor.prev-slide': () =>
        handleSelectSlide(selectedSlideIndex === null ? 0 : Math.max(selectedSlideIndex - 1, 0)),
    },
    {
      'editor.next-slide': { enabled: Boolean(lyricData) && !presentationActive, requireReset: false },
      'editor.prev-slide': { enabled: Boolean(lyricData) && !presentationActive, requireReset: false },
    }
  );

  if (!lyricData || !filePath) {
    return (
      <CardContent className="flex-1 rounded-lg bg-background/80 flex items-center justify-center min-h-0">
        <p className="text-muted-foreground text-sm font-medium">
          {isLoading ? t('Loading...') : t('Select a lyric to preview')}
        </p>
      </CardContent>
    );
  }

  const songName =
    lyricData.metadata.name || filePath.split(/[\\/]/).pop()?.replace(/\.md$/, '') || '';

  return (
    <CardContent className="flex-1 flex flex-col min-h-0 p-0">
      <div className="flex items-center justify-between px-6 py-4">
        <h2 className="text-lg font-semibold">
          {t('Current Song')}: {songName}
        </h2>
        <Button size="sm" onClick={() => openLyricModal(filePath)}>
          <Pencil className="size-4" />
          {t('Edit Lyrics')}
        </Button>
      </div>

      <ScrollArea
        className="flex-1 min-h-0"
        viewportClassName="focus-visible:ring-0 focus-visible:outline-none"
        viewportProps={{ ref: rowViewportRef }}
      >
        <div
          className="relative w-full px-6 pb-4 py-1"
          style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
        >
          {rowVirtualizer.getVirtualItems().map((virtualItem) => {
            const index = virtualItem.index;
            const slide = lyricData.slides[index];
            if (!slide) return null;
            return (
              <div
                key={slideIds[index]}
                data-index={index}
                ref={rowVirtualizer.measureElement}
                className="absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${virtualItem.start}px)` }}
              >
                {index > 0 && <Separator className="my-1" />}
                <SlideRow
                  ref={(el: HTMLButtonElement | null) => {
                    if (el) slideRowRefs.current.set(index, el);
                    else slideRowRefs.current.delete(index);
                  }}
                  slide={slide}
                  index={index}
                  isSelected={selectedSlideIndex === index}
                  onClick={handleRowClick}
                  font={lyricData.metadata.font}
                />
              </div>
            );
          })}
        </div>
      </ScrollArea>

      <div className="border-t border-border pt-2 mx-6">
        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-widest mb-3">
          {t('Sequence Preview')}
        </h3>
        <ScrollArea className="w-full" viewportProps={{ ref: thumbViewportRef }}>
          <div
            className="relative w-full py-1 pb-3"
            style={{ height: THUMB_HEIGHT_PX, width: `${thumbVirtualizer.getTotalSize()}px` }}
          >
            {thumbVirtualizer.getVirtualItems().map((virtualItem) => {
              const index = virtualItem.index;
              const slide = lyricData.slides[index];
              if (!slide) return null;
              return (
                <div
                  key={slideIds[index]}
                  data-index={index}
                  className="absolute top-0 ml-0.5 mt-0.5"
                  style={{
                    width: THUMB_WIDTH,
                    transform: `translateX(${virtualItem.start}px)`,
                    paddingRight: THUMB_GAP,
                  }}
                >
                  <SequenceThumbnail
                    ref={(el: HTMLButtonElement | null) => {
                      if (el) thumbRefs.current.set(index, el);
                      else thumbRefs.current.delete(index);
                    }}
                    slide={slide}
                    isSelected={selectedSlideIndex === index}
                    lyricData={lyricData}
                    profileBackground={profileBackground}
                    index={index}
                    onClick={handleThumbClick}
                  />
                </div>
              );
            })}
          </div>
          <ScrollBar orientation="horizontal" />
        </ScrollArea>
      </div>
    </CardContent>
  );
}

const SlideRow = memo(
  forwardRef<
    HTMLButtonElement,
    {
      slide: LyricSlide;
      index: number;
      isSelected: boolean;
      onClick: (index: number, e: React.MouseEvent<HTMLButtonElement>) => void;
      font?: string;
    }
  >(({ slide, index, isSelected, onClick, font }, ref) => {
    return (
      <Button
        ref={ref}
        variant="ghost"
        onClick={(e) => onClick(index, e)}
        className={cn(
          'flex items-start justify-start w-full gap-4 text-left h-auto px-4 py-3 whitespace-normal',
          isSelected && 'bg-primary/10'
        )}
      >
        <span className="text-xs font-bold uppercase tracking-wider text-primary shrink-0 pt-1 min-w-16">
          {getSlideLabel(index)}
        </span>
        <div
          className="flex-1"
          style={{
            fontFamily: font || undefined,
          }}
        >
          {slide.lines.map((line, li) => (
            <p key={li} className="text-sm font-semibold leading-relaxed">
              {line}
            </p>
          ))}
        </div>
      </Button>
    );
  }),
  (a, b) =>
    a.slide === b.slide &&
    a.index === b.index &&
    a.isSelected === b.isSelected &&
    a.onClick === b.onClick &&
    a.font === b.font
);

function getSlideLabel(index: number): string {
  return `Slide ${index + 1}`;
}

const THUMB_VIRTUAL_W = 1920;
const THUMB_VIRTUAL_H = 1080;
const THUMB_AVAILABLE_H = THUMB_VIRTUAL_H - THUMB_VIRTUAL_W * 0.1;
const THUMB_WIDTH = 160;
const THUMB_GAP = 12;
const THUMB_HEIGHT_PX = 118;

const THUMB_SCALE = THUMB_WIDTH / THUMB_VIRTUAL_W;

const thumbnailFontSizeCache = new WeakMap<readonly string[], number>();

function useBackgroundSrc(path?: string) {
  const [src, setSrc] = useState<string | undefined>();

  useEffect(() => {
    if (!path) {
      setSrc(undefined);
      return;
    }
    if (path.startsWith('#')) {
      setSrc(path);
      return;
    }
    setSrc(path.startsWith('http') ? lumenThumbUrl(path, { w: 480 }) : lumenUrl(path, { w: 200 }));
  }, [path]);

  return src;
}

const SequenceThumbnail = memo(
  forwardRef<
    HTMLButtonElement,
    {
      slide: LyricSlide;
      isSelected: boolean;
      lyricData: LyricData;
      profileBackground?: string;
      index: number;
      onClick: (index: number, e: React.MouseEvent<HTMLButtonElement>) => void;
    }
  >(({ slide, isSelected, lyricData, profileBackground, index, onClick }, ref) => {
    const textRef = useRef<HTMLDivElement>(null);
    const fontSizeNum = Number.parseFloat(lyricData.metadata.fontSize) || 48;

    const effectiveBg =
      slide.background || lyricData.metadata.globalBackground || profileBackground;
    const bgSrc = useBackgroundSrc(generatorOf(effectiveBg) ? undefined : effectiveBg);

    useIsomorphicLayoutEffect(() => {
      const text = textRef.current;
      if (!text) return;

      const size = thumbnailFontSizeCache.get(slide.lines);
      if (!size) {
        const id = requestAnimationFrame(() => {
          const cached = thumbnailFontSizeCache.get(slide.lines);
          if (cached) {
            text.style.fontSize = `${cached}px`;
            return;
          }
          let lo = 1;
          let hi = fontSizeNum;

          while (hi - lo > 1) {
            const mid = Math.floor((lo + hi) / 2);
            text.style.fontSize = `${mid}px`;
            if (text.scrollHeight <= THUMB_AVAILABLE_H) {
              lo = mid;
            } else {
              hi = mid;
            }
          }

          let fitted = lo;
          if (text.scrollHeight > THUMB_AVAILABLE_H) {
            fitted = Math.max(lo - 1, 1);
          }
          text.style.fontSize = `${fitted}px`;
          thumbnailFontSizeCache.set(slide.lines, fitted);
        });
        return () => cancelAnimationFrame(id);
      }

      text.style.fontSize = `${size}px`;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [slide.lines, fontSizeNum]);

    const textAlign = (lyricData.metadata.alignment ||
      'center') as React.CSSProperties['textAlign'];

    return (
      <button
        ref={ref}
        type="button"
        onClick={(e) => onClick(index, e)}
        className={cn(
          'shrink-0 w-40 rounded-lg overflow-hidden transition-all outline-none',
          isSelected ? 'ring-2 ring-primary' : 'ring-1 ring-border/30 hover:ring-border/60'
        )}
      >
        <div className="relative aspect-video bg-black">
          <GeneratorPoster value={effectiveBg} />
          {bgSrc && (
            <img
              src={bgSrc}
              alt=""
              decoding="async"
              className="absolute inset-0 w-full h-full object-cover"
              aria-hidden
            />
          )}
          <div
            className="absolute top-1/2 left-1/2 flex items-center justify-center overflow-hidden pointer-events-none"
            style={{
              width: `${THUMB_VIRTUAL_W}px`,
              height: `${THUMB_VIRTUAL_H}px`,
              padding: '5%',
              transform: `translate(-50%, -50%) scale(${THUMB_SCALE})`,
            }}
          >
            <div
              ref={textRef}
              className="text-white uppercase leading-relaxed w-full font-semibold"
              style={{
                textAlign,
                fontFamily: lyricData.metadata.font || undefined,
              }}
            >
              {slide.lines.map((line, li) => (
                <div key={li}>{line}</div>
              ))}
            </div>
          </div>
        </div>
      </button>
    );
  }),
  (a, b) =>
    a.slide === b.slide &&
    a.isSelected === b.isSelected &&
    a.lyricData === b.lyricData &&
    a.profileBackground === b.profileBackground &&
    a.onClick === b.onClick
);
