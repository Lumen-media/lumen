import { createRootRoute, Outlet } from '@tanstack/react-router';
import * as React from 'react';
import { GeneratorPresetsDialog } from '@/components/generator-presets-dialog';
import { GlobalAlert } from '@/components/global-alert';
import { LyricModal } from '@/components/lyric-modal';
import { NoticesDialog } from '@/components/notices-dialog';
import { OnboardingDialog } from '@/components/onboarding-dialog';
import { OptimizingIndicator } from '@/components/optimizing-indicator';
import { QuickShortcutsModal } from '@/components/quick-shortcuts-modal';
import { ReleaseNotesDialog } from '@/components/settings/release-notes-dialog';
import { ShortcutsSheet } from '@/components/shortcuts-sheet';
import { Toaster } from '@/components/ui/sonner';
import { AppUpdateDialog } from '@/components/updates/update-dialog';
import { useAppUpdateWatcher } from '@/hooks/use-app-update';
import { useAppZoom } from '@/hooks/use-app-zoom';
import { useModules } from '@/hooks/use-modules';
import { useOptimizingEvents } from '@/hooks/use-optimizing-events';
import { useProfiles } from '@/hooks/use-profiles';
import { useSingleInstance } from '@/hooks/use-single-instance';
import { useTheme } from '@/hooks/use-theme';
import { useScopedShortcuts } from '@/lib/shortcuts';
import { BackgroundPickerSlot } from '@/modules/components/BackgroundPickerSlot';
import { DialogSlot } from '@/modules/components/DialogSlot';
import { useModuleStore } from '@/modules/store';
import { usePlayerStore } from '@/stores/player-store';
import { usePresentationStore } from '@/stores/presentation-store';

export const Route = createRootRoute({
  component: RootComponent,
});

const AUXILIARY_WINDOW_PATHS = new Set([
  '/splash',
  '/media-window',
  '/module-overlay-window',
  '/module-surface-window',
]);
const SURFACE_WINDOW_PATH = '/module-surface-window';

function ShortcutRegistrar() {
  const presentationActive = usePresentationStore((s) => s.isActive);
  const lyricPath = usePlayerStore((s) => s.currentLyricPath);
  const imagePath = usePlayerStore((s) => s.currentImagePath);
  const presenterViewId = useModuleStore((s) => s.presenterViewId);

  const gates = {
    presenter: Boolean(lyricPath || imagePath || presenterViewId || presentationActive),
  };

  useScopedShortcuts('global', undefined, undefined, gates);
  return null;
}

function RootComponent() {
  const isAuxiliaryWindow = AUXILIARY_WINDOW_PATHS.has(window.location.pathname);
  const isSurfaceWindow = window.location.pathname === SURFACE_WINDOW_PATH;

  useAppZoom();
  useSingleInstance(!isAuxiliaryWindow);
  useTheme();
  useProfiles();
  useModules(!isAuxiliaryWindow);
  useOptimizingEvents();
  useAppUpdateWatcher(!isAuxiliaryWindow);

  return (
    <React.Fragment>
      <Outlet />
      {!isAuxiliaryWindow && (
        <React.Fragment>
          <ShortcutRegistrar />
          <Toaster />
          <GlobalAlert />
          <QuickShortcutsModal />
          <ShortcutsSheet />
          <LyricModal />
          <NoticesDialog />
          <GeneratorPresetsDialog />
          <OnboardingDialog />
          <AppUpdateDialog />
          <ReleaseNotesDialog />
          <DialogSlot />
          <BackgroundPickerSlot />
          <OptimizingIndicator />
        </React.Fragment>
      )}
      {isSurfaceWindow && <BackgroundPickerSlot />}
    </React.Fragment>
  );
}
