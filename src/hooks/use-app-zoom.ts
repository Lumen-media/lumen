import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useEffect } from 'react';
import { useAppSettingsStore } from '@/stores/app-settings-store';

export function useAppZoom() {
  const zoomLevel = useAppSettingsStore((s) => s.zoomLevel);

  useEffect(() => {
    void getCurrentWebview()
      .setZoom(zoomLevel / 100)
      .catch((error) => {
        console.error('[zoom] failed to apply zoom:', error);
      });
  }, [zoomLevel]);
}
