import { DndContext, DragOverlay, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { createFileRoute, Outlet } from '@tanstack/react-router';
import { Presentation } from 'lucide-react';
import * as React from 'react';
import { toast } from 'sonner';
import { registerStoreCommand } from '@/app/store/store-app';
import { AppHeader } from '@/components/app-header';
import { AsidePanel } from '@/components/aside-panel';
import { DownloadsCookiesDialog } from '@/components/downloads-cookies-dialog';
import { ErrorBoundary } from '@/components/error-boundary';
import { MediaPanel } from '@/components/media-panel';
import { MiniPlayer } from '@/components/miniplayer';
import { PresenterControls } from '@/components/presenter-controls';
import { TitleBar } from '@/components/title-bar';
import { Card } from '@/components/ui/card';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { formatDuration } from '@/lib/format';
import { initI18n, useTranslation, } from '@/lib/i18n';
import type { FileInfo, MediaType } from '@/services';
import { fileManagementService } from '@/services';
import { COOKIE_VALIDATION_CACHE_KEY, useDownloadStore } from '@/stores/download-store';
import { useQueueEntriesStore } from '@/stores/queue-entries-store';
import { useQueueStore } from '@/stores/queue-store';

export const Route = createFileRoute('/_layout')({
  component: LayoutComponent,
});

function LayoutComponent() {
  const { t } = useTranslation();
  const [savedLayout, setSavedLayout] = React.useState<Record<string, number> | undefined>(() => {
    try {
      const saved = localStorage.getItem('main-layout-panels');
      return saved ? JSON.parse(saved) : undefined;
    } catch {
      return undefined;
    }
  });

  const [dragFile, setDragFile] = React.useState<FileInfo | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );
  const finalCursorY = React.useRef(0);
  const finalCursorX = React.useRef(0);
  const dragCleanup = React.useRef<(() => void) | null>(null);

  function getDropIndex(overX: number, overY: number): number | null {
    const container = document.querySelector<HTMLElement>('[data-queue-container]');
    if (!container) return null;
    const cr = container.getBoundingClientRect();

    if (overX < cr.left || overX > cr.right || overY < cr.top || overY > cr.bottom) return null;
    const items = container.querySelectorAll<HTMLElement>('[data-queue-item]');
    if (items.length === 0) return 0;
    for (let i = 0; i < items.length; i++) {
      const rect = items[i].getBoundingClientRect();
      if (overY <= rect.top + rect.height / 2) return i;
    }
    return items.length;
  }

  React.useEffect(() => {
    void initI18n();
    registerStoreCommand();

    try {
      const cached = localStorage.getItem(COOKIE_VALIDATION_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached) as {
          result: { status: string; detail: string };
        };
        if (parsed?.result) {
          useDownloadStore.getState().setCookieValidation(parsed.result as never);
        }
      }
    } catch {
      /* ignore corrupt cache */
    }

    useDownloadStore
      .getState()
      .refreshCookieValidation()
      .then(() => {
        const status = useDownloadStore.getState().cookieValidation?.status;
        if (status === 'rotated' || status === 'blocked') {
          toast.warning(
            'Seus cookies do YouTube foram revogados. Re-exporte os cookies logado para continuar baixando vídeos.',
            { duration: 8000 }
          );
        }
      })
      .catch(() => { });
  }, []);

  return (
    <DndContext
      sensors={sensors}
      onDragStart={(event) => {
        const file = event.active.data.current?.file ?? null;
        setDragFile(file);
        useQueueEntriesStore.getState().setDragFileInfo(file);
        finalCursorY.current = 0;
        const onMove = (e: PointerEvent) => {
          const idx = getDropIndex(e.clientX, e.clientY);
          const cur = useQueueEntriesStore.getState().dropTargetIndex;
          if (cur !== idx) useQueueEntriesStore.getState().setDropTargetIndex(idx);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener(
          'pointerup',
          (e) => {
            finalCursorY.current = e.clientY;
            finalCursorX.current = e.clientX;
          },
          { capture: true, once: true }
        );
        dragCleanup.current = () => window.removeEventListener('pointermove', onMove);
      }}
      onDragEnd={(event) => {
        dragCleanup.current?.();
        dragCleanup.current = null;
        setDragFile(null);
        useQueueEntriesStore.getState().setDragFileInfo(null);
        useQueueEntriesStore.getState().setDropTargetIndex(null);
        const { active, over } = event;
        if (!over || active.id === over.id) return;

        const activeData = active.data.current;
        const overData = over.data.current;

        // Check if we're dropping on a folder (overData.folderPath is defined) or on the root area
        const isDroppingOnFolder = overData?.folderPath !== undefined;
        const isDroppingOnRoot = overData?.type === 'droppable' && !isDroppingOnFolder;

        // Handle dropping on a folder or root
        if (activeData?.type === 'media-file' && (isDroppingOnFolder || isDroppingOnRoot)) {
          const filePath = activeData.filePath;
          const targetFolder = isDroppingOnFolder ? overData.folderPath : '';
          const mediaType = overData?.mediaType as MediaType | undefined;
          const file = activeData?.file as FileInfo | undefined;

          // Check if the target folder is a virtual playlist folder (YouTube playlists)
          const isTargetVirtualFolder = (overData?.isVirtualFolder ?? false);

          // Check if the source file is an online YouTube reference (not downloaded)
          // An online file has an originalUrl and is not in 'downloaded' status
          // OR has extension 'url' (URL file reference)
          // OR has downloadStatus 'missing' (failed download) or 'downloading' (in progress)
          // OR has no physical file (checked via src_path.exists() in backend)
          const isOnlineFile = file?.originalUrl || file?.extension === 'url' || file?.downloadStatus === 'missing' || file?.downloadStatus === 'downloading';

          // Check if the source file is a downloaded file
          const isDownloadedFile = file?.downloadStatus === 'downloaded';

          if (isOnlineFile) {
            // Online files can be associated with ANY folder (virtual or physical) - just update DB metadata
            // This allows YouTube references to be organized into playlists or physical folders
            if (mediaType && filePath) {
              fileManagementService
                .updateFileFolder(mediaType, filePath, targetFolder || '')
                .then(() => {
                  const folderLabel = targetFolder || t('Root');
                  if (isTargetVirtualFolder) {
                    toast.success(t('Video added to playlist "{{folder}}"', { folder: folderLabel }));
                  } else {
                    toast.success(t('Video folder updated to "{{folder}}"', { folder: folderLabel }));
                  }
                })
                .catch((error) => {
                  console.error('Failed to update video folder:', error);
                  toast.error(t('Failed to update video folder'));
                });
            }
            return;
          }

          // Downloaded files cannot be moved to virtual folders
          if (isDownloadedFile && isTargetVirtualFolder) {
            toast.warning(t('Cannot move files to a YouTube playlist folder'));
            return;
          }

          // Only move downloaded files to physical folders
          if (mediaType && filePath && isDownloadedFile) {
            const currentFileFolder = activeData.folder || '';
            if (currentFileFolder !== targetFolder) {
              fileManagementService
                .moveFile(mediaType, filePath, targetFolder || '')
                .then(() => {
                  toast.success(t('File moved to {{folder}}', { folder: targetFolder || t('Root') }));
                })
                .catch((error) => {
                  console.error('Failed to move file:', error);
                  toast.error(t('Failed to move file'));
                });
            }
          }
          return;
        }

        if (activeData?.type !== 'media-file') return;
        const file = activeData?.file as FileInfo | undefined;
        if (!file) return;
        const rawIdx = getDropIndex(finalCursorX.current, finalCursorY.current);
        if (rawIdx !== null && rawIdx >= 0) {
          useQueueEntriesStore.getState().insertFileAtItemIndex(file, rawIdx);
        } else {
          useQueueStore.getState().addToQueue(file);
        }
      }}
      onDragCancel={() => {
        dragCleanup.current?.();
        dragCleanup.current = null;
        setDragFile(null);
        useQueueEntriesStore.getState().setDragFileInfo(null);
        useQueueEntriesStore.getState().setDropTargetIndex(null);
      }}
    >
      <main className="h-dvh flex flex-col">
        <TitleBar />
        <div className="flex flex-col flex-1 gap-3 p-2.5 overflow-hidden">
          <AppHeader />

          <ResizablePanelGroup
            orientation="horizontal"
            defaultLayout={savedLayout}
            onLayoutChanged={(layout) => {
              localStorage.setItem('main-layout-panels', JSON.stringify(layout));
              setSavedLayout(layout);
            }}
            className="flex-1 overflow-hidden"
          >
            <ResizablePanel id="media" minSize="18%" defaultSize="25%">
              <ErrorBoundary>
                <MediaPanel />
              </ErrorBoundary>
            </ResizablePanel>

            <ResizableHandle className="bg-transparent mx-1.5 w-0" />

            <ResizablePanel id="content" minSize="50%">
              <Card className="w-full h-full gap-3">
                <Outlet />
                <MiniPlayer />
              </Card>
            </ResizablePanel>

            <ResizableHandle className="bg-transparent mx-1.5 w-0" />

            <ResizablePanel id="aside" minSize="18%" defaultSize="25%">
              <AsidePanel />
            </ResizablePanel>
          </ResizablePanelGroup>
          <PresenterControls />
        </div>
      </main>

      <DragOverlay>
        {dragFile && (
          <div className="flex items-center gap-3 px-3 py-2 rounded-lg bg-card border border-border shadow-lg min-w-50">
            <Presentation className="size-5 text-muted-foreground shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm leading-tight line-clamp-1">
                {dragFile.title || dragFile.name}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="truncate">
                  {dragFile.artist || dragFile.name.split('.').pop()?.toUpperCase()}
                </span>
              </div>
            </div>
            {dragFile.duration ? (
              <div className="text-xs text-muted-foreground font-medium shrink-0">
                {formatDuration(dragFile.duration)}
              </div>
            ) : null}
          </div>
        )}
      </DragOverlay>

      <DownloadsCookiesDialog />
    </DndContext>
  );
}
