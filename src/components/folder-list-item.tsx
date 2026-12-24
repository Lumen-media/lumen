import { useDroppable } from '@dnd-kit/core';
import { ExternalLink, FolderOpen, FolderPlus, ListPlus, Plus, Trash2 } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Input } from '@/components/ui/input';
import { useTranslation } from '@/lib/i18n';
import { ipc } from '@/lib/ipc';
import type { MediaFolder } from '@/services';
import { fileManagementService, isVirtualFolder } from '@/services';
import { useDeleteFolderStore } from '@/stores/delete-folder-store';

interface FolderListItemProps {
  folder: MediaFolder;
  isFocused?: boolean;
  onClick: (folder: MediaFolder) => void;
  onAddToQueue?: (folder: MediaFolder) => void;
}

export function FolderListItem({
  folder,
  isFocused,
  onClick,
  onAddToQueue,
  mediaType,
}: FolderListItemProps & { mediaType?: string }) {
  const { t } = useTranslation();
  const openDeleteDialog = useDeleteFolderStore((s) => s.openDeleteDialog);
  const [isRenaming, setIsRenaming] = useState(false);
  const [editName, setEditName] = useState(folder.name);
  const inputRef = useRef<HTMLInputElement>(null);

  const isVirtualPlaylistFolder = isVirtualFolder(folder);

  const { setNodeRef, isOver: isDropOver } = useDroppable({
    id: `folder-${folder.folder || 'root'}`,
    data: {
      folderPath: folder.folder || '',
      mediaType: mediaType || '',
      isVirtualFolder: isVirtualFolder(folder),
    },
  });

  const handleDeleteClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    openDeleteDialog(folder);
  };

  const handleOpenFolder = async () => {
    if (!folder.absolutePath || isVirtualPlaylistFolder) {
      return;
    }
    try {
      await ipc('open_folder', { path: folder.absolutePath });
    } catch (error) {
      console.error('Failed to open folder:', error);
    }
  };

  const handleRename = async () => {
    const newName = editName.trim();
    if (!newName || newName === folder.name || !mediaType) {
      setIsRenaming(false);
      setEditName(folder.name);
      return;
    }
    try {
      await fileManagementService.renameFolder(mediaType as any, folder.folder, newName);
      toast.success(t('Folder renamed: {{name}}', { name: newName }));
    } catch (error) {
      console.error('Failed to rename folder:', error);
      toast.error(t('Failed to rename folder'));
      setEditName(folder.name);
    } finally {
      setIsRenaming(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleRename();
    } else if (e.key === 'Escape') {
      setEditName(folder.name);
      setIsRenaming(false);
    }
  };

  const handleBlur = () => {
    handleRename();
  };

  const startRename = useCallback(() => {
    if (!isVirtualPlaylistFolder && mediaType) {
      setEditName(folder.name);
      setIsRenaming(true);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [folder.name, isVirtualPlaylistFolder, mediaType]);

  const handleCreateSubFolder = async () => {
    if (!mediaType) return;

    const defaultName = t('New folder');
    try {
      const createdPath = await fileManagementService.createFolder(
        mediaType as any,
        defaultName,
        folder.folder || undefined
      );
      toast.success(t('Folder created: {{name}}', { name: createdPath }));
    } catch (error) {
      console.error('Failed to create folder:', error);
      toast.error(t('Failed to create folder'));
    }
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger>
        <div className="flex items-center gap-1 w-full min-w-0">
          <Button
            ref={setNodeRef}
            variant="ghost"
            className={`w-full justify-start text-left p-3 h-auto transition-colors ${isFocused ? 'ring-2 ring-ring' : ''
              } ${isDropOver ? 'bg-accent/50 border border-accent' : ''}`}
            onClick={() => onClick(folder)}
            aria-label={t('Open folder {{name}}', { name: folder.name })}
          >
            <div className="flex items-center gap-3 w-full min-w-0">
              <FolderOpen className="size-5 text-muted-foreground shrink-0" aria-hidden="true" />
              {isRenaming ? (
                <Input
                  ref={inputRef}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  onKeyDown={handleKeyDown}
                  onBlur={handleBlur}
                  className="flex-1 min-w-0 py-1 px-2 text-sm bg-transparent border-none focus:ring-0 focus:border-none"
                  autoFocus
                />
              ) : (
                <span
                  className="font-medium truncate cursor-pointer"
                  role="button"
                  tabIndex={0}
                  onClick={startRename}
                  onDoubleClick={startRename}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      startRename();
                    }
                  }}
                >
                  {folder.name}
                </span>
              )}
            </div>
          </Button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent side="bottom">
        <ContextMenuItem onClick={() => onClick(folder)}>
          <FolderPlus className="h-4 w-4" aria-hidden="true" />
          {t('Open')}
        </ContextMenuItem>
        {!isVirtualPlaylistFolder && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={handleOpenFolder}>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              {t('Open folder')}
            </ContextMenuItem>
          </>
        )}
        {onAddToQueue && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => onAddToQueue(folder)}>
              <ListPlus className="h-4 w-4" aria-hidden="true" />
              {t('Add to queue')}
            </ContextMenuItem>
          </>
        )}
        {!isVirtualPlaylistFolder && mediaType && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={handleCreateSubFolder}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              {t('New folder')}
            </ContextMenuItem>
          </>
        )}
        {!isVirtualPlaylistFolder && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={startRename}>
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
              {t('Rename')}
            </ContextMenuItem>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={handleDeleteClick} variant="destructive">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {t('Delete')}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
