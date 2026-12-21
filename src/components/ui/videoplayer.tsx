'use client';
import { convertFileSrc } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { LucidePause, LucidePlay, LucideVolume2, LucideVolumeOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import ReactPlayer from 'react-player';
import { formatTime } from '@/lib/format';
import { createStreamSocket } from '@/lib/stream-socket';
import { cn } from '@/lib/utils';
import { getSetting, saveSetting } from '@/services/db';
import { lumenUrl } from '@/services/lumen-url';
import { urlMediaService } from '@/services/url-media-service';
import { getMediaTypeFromPath } from '@/stores/player-store';
import { Slider } from './slider';
import { Tooltip, TooltipContent, TooltipTrigger } from './tooltip';

type YouTubePlayerApi = {
  getAvailableQualityLevels?: () => string[];
  setPlaybackQuality?: (quality: string) => void;
  setPlaybackQualityRange?: (min: string, max: string) => void;
  setOption?: (module: string, option: string, value: unknown) => void;
  addEventListener?: (event: string, listener: (event?: { data?: number }) => void) => void;
};

type YouTubeVideoElement = HTMLVideoElement & { api?: YouTubePlayerApi };

const YOUTUBE_QUALITY_RANK = [
  'highres',
  'hd2880',
  'hd2160',
  'hd1440',
  'hd1080',
  'hd720',
  'large',
  'medium',
  'small',
  'tiny',
];

const YOUTUBE_CONFIG = {
  cc_load_policy: 0 as const,
  vq: 'highres',
};

// Map display names used in the dropdown (e.g. '1080p') to YouTube internal levels.
const DISPLAY_TO_INTERNAL: Record<string, string> = {
  '2160p': 'hd2160',
  '1440p': 'hd1440',
  '1080p': 'hd1080',
  '720p': 'hd720',
  '480p': 'large',
  '360p': 'medium',
};

function normalizeYouTubeQuality(quality: string): string | null {
  if (YOUTUBE_QUALITY_RANK.includes(quality)) return quality;
  const mapped = DISPLAY_TO_INTERNAL[quality];
  if (mapped !== undefined) return mapped;
  // Unknown format — fall back gracefully to the raw value.
  return quality;
}

const guardedYouTubeApis = new WeakSet<YouTubePlayerApi>();

function disableYouTubeCaptions(api: YouTubePlayerApi) {
  try {
    api.setOption?.('captions', 'track', {});
  } catch {}
}

function guardYouTubePlayer(api: YouTubePlayerApi) {
  if (guardedYouTubeApis.has(api)) return;
  guardedYouTubeApis.add(api);

  api.addEventListener?.('onApiChange', () => {
    disableYouTubeCaptions(api);
  });
  api.addEventListener?.('onStateChange', (event) => {
    if (event?.data === 1 || event?.data === 3) {
      disableYouTubeCaptions(api);
    }
  });
}

function bestYouTubeQuality(api: YouTubePlayerApi): string | null {
  const levels = api.getAvailableQualityLevels?.() ?? [];
  return (
    YOUTUBE_QUALITY_RANK.find((quality) => levels.includes(quality)) ??
    levels.find((quality) => quality !== 'auto') ??
    null
  );
}

export type VideoplayerProps = {
  className?: string;
  url?: string;
  autoplay?: boolean;
  muted?: boolean;
  interactive?: boolean;
  onPlayingChange?: (playing: boolean) => void;
};

const QUALITY_KEY = 'youtube_quality';

export const Videoplayer = ({
  className,
  url,
  autoplay = true,
  muted = false,
  interactive = true,
  onPlayingChange,
}: VideoplayerProps) => {
  async function fetchMetadata(
    videoUrl: string
  ): Promise<{ title: string; thumbnail?: string; artist?: string }> {
    if (urlMediaService.parseYouTubeUrl(videoUrl)) {
      try {
        const data = await urlMediaService.resolveYouTube(videoUrl);
        return {
          title: data.title,
          thumbnail: data.remoteThumbnailUrl,
          artist: data.artist,
        };
      } catch {
        return { title: 'YouTube Video' };
      }
    }

    const raw = videoUrl.split(/[\\/]/).pop() ?? videoUrl;
    const decoded = decodeURIComponent(raw);
    return { title: decoded.replace(/\.[^.]+$/, '') };
  }
  const playerRef = useRef<HTMLVideoElement>(null);
  const currentBlobUrl = useRef<string | null>(null);
  const currentFilePath = useRef<string | null>(null);
  const pendingThumbnail = useRef<string | null>(null);
  const pendingSeekTime = useRef<number | null>(null);
  const switchingUrlRef = useRef(false);
  const loadSeqRef = useRef(0);
  const [ws, setWs] = useState<WebSocket | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  wsRef.current = ws;
  const [playing, setPlaying] = useState(autoplay);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;
  const [volume, setVolume] = useState(1);
  const [mutedState, setMutedState] = useState(muted);
  const [played, setPlayed] = useState(0);
  const [isLooping, setIsLooping] = useState(false);
  const [activeUrl, setActiveUrl] = useState(url ?? '');

  const [qualityPreference, setQualityPreference] = useState<'Auto' | string>('Auto');

  useEffect(() => {
    setPlaying(autoplay);
  }, [autoplay]);

  useEffect(() => {
    setMutedState(muted);
  }, [muted]);

  useEffect(() => {
    onPlayingChangeRef.current?.(playing);
  }, [playing]);

  useEffect(() => {
    if (!activeUrl) return;

    let cancelled = false;
    let lastApi: YouTubePlayerApi | null = null;
    let qualityApplied = false;
    let qualityAttempts = 0;

    const tick = () => {
      if (cancelled) return;
      const api = (playerRef.current as YouTubeVideoElement | null)?.api;
      if (!api) return;

      if (api !== lastApi) {
        lastApi = api;
        qualityApplied = false;
        qualityAttempts = 0;
        guardYouTubePlayer(api);
      }

      disableYouTubeCaptions(api);

      if (qualityApplied || qualityAttempts >= 60) return;
      qualityAttempts++;

      // Auto → picks the best available level; fixed preference → keep the
      // user-chosen quality across videos instead of always forcing "best".
      const target =
        qualityPreference === 'Auto' ? bestYouTubeQuality(api) : normalizeYouTubeQuality(qualityPreference);
      if (!target) return;

      api.setPlaybackQualityRange?.(target, target);
      api.setPlaybackQuality?.(target);
      qualityApplied = true;
    };

    tick();
    const interval = window.setInterval(tick, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [activeUrl, qualityPreference]);

  useEffect(() => {
    let mounted = true;
    let lastApplied: string | null = null;

    const loadPreference = async () => {
      const saved = await getSetting(QUALITY_KEY).catch(() => null);
      const normalized = normalizeYouTubeQuality(saved ?? 'Auto');
      if (mounted && normalized) setQualityPreference(normalized === 'auto' ? 'Auto' : normalized);
    };
    loadPreference();

    const registered: Array<() => void> = [];
    Promise.all([
      listen<{ quality: string }>('set-quality', (event) => {
        if (!mounted) return;
        const next = normalizeYouTubeQuality(event.payload.quality);
        if (!next) return;
        setQualityPreference(next === 'auto' ? 'Auto' : next);
        saveSetting(QUALITY_KEY, next === 'auto' ? 'Auto' : next).catch(() => {});
        lastApplied = next === 'auto' ? 'Auto' : next;
      }),
    ]).then((fns) => {
      if (mounted) registered.push(...fns);
      else fns.forEach((f) => f());
    });

    // Re-apply preference when a fixed quality is set but the API is not ready yet
    const flushInterval = window.setInterval(() => {
      if (!mounted) return;
      if (qualityPreference !== 'Auto' && qualityPreference !== lastApplied) {
        const api = (playerRef.current as YouTubeVideoElement | null)?.api;
        if (!api) return;
        const target = normalizeYouTubeQuality(qualityPreference);
        if (!target) return;
        try {
          api.setPlaybackQualityRange?.(target, target);
          api.setPlaybackQuality?.(target);
        } catch {}
        lastApplied = qualityPreference;
      }
    }, 1000);

    return () => {
      mounted = false;
      registered.forEach((f) => f());
      window.clearInterval(flushInterval);
    };
  }, [qualityPreference]);

  const handlePlayPause = useCallback(() => {
    if (playingRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ event: 'manual_pause' }));
    }
    setPlaying((prev) => !prev);
  }, []);

  const handleVolumeChange = (e: number) => {
    setVolume(e);
  };

  const handleMute = useCallback(() => {
    setMutedState((prevMuted) => !prevMuted);
  }, []);

  const handleTimeUpdate = () => {
    if (!playerRef.current) return;
    const duration = playerRef.current.duration || 1;
    setPlayed(playerRef.current.currentTime / duration);
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(
        JSON.stringify({
          event: 'progress',
          value: playerRef.current.currentTime,
          duration,
        })
      );
    }
  };

  const handleSeekChange = (value: number) => {
    if (!playerRef.current) {
      return;
    }
    playerRef.current.currentTime = value * playerRef.current.duration;
    setPlayed(value);
  };

  useEffect(() => {
    const socket = createStreamSocket();

    socket.onopen = () => {
      setWs(socket);
    };

    socket.onclose = () => {
      setWs(null);
    };

    socket.onerror = () => {
      setWs(null);
    };

    return () => {
      if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
        socket.close();
      }
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    const registered: Array<() => void> = [];

    Promise.all([
      listen('set-volume', (event) => {
        if (!mounted) return;
        const v = event.payload as number;
        if (typeof v === 'number' && v >= 0 && v <= 100) setVolume(v / 100);
      }),
      listen('mute', () => {
        if (!mounted) return;
        handleMute();
      }),
      listen('play-pause', () => {
        if (!mounted) return;
        handlePlayPause();
      }),
      listen('seek', (event) => {
        if (!mounted) return;
        const seconds = event.payload as number;
        if (playerRef.current) {
          playerRef.current.currentTime = seconds;
          setPlayed(seconds / (playerRef.current.duration || 1));
        }
      }),
      listen('video-loop', (event) => {
        if (!mounted) return;
        setIsLooping(event.payload as boolean);
      }),
      listen('stop', () => {
        if (!mounted) return;
        setPlaying(false);
        if (playerRef.current) {
          playerRef.current.currentTime = 0;
          setPlayed(0);
        }
      }),
      listen('unload-video', () => {
        if (!mounted) return;
        setPlaying(false);
        setPlayed(0);
        currentFilePath.current = null;
        pendingThumbnail.current = null;
        pendingSeekTime.current = null;
        setActiveUrl('');
      }),
      listen<{ url: string; time: number }>('load-url', async (event) => {
        const seq = ++loadSeqRef.current;
        const { url: filePath, time: seekTime } = event.payload;
        // Audio is played by the main window; loading it here as well would
        // duplicate the sound and expose the file over the presented content.
        if (getMediaTypeFromPath(filePath) !== 'video') return;
        if (currentBlobUrl.current) {
          URL.revokeObjectURL(currentBlobUrl.current);
          currentBlobUrl.current = null;
        }
        const parsedUrl = urlMediaService.parseYouTubeUrl(filePath);
        if (parsedUrl) {
          if (loadSeqRef.current !== seq) return;
          currentFilePath.current = parsedUrl.canonicalUrl;
          pendingSeekTime.current = seekTime > 0 ? seekTime : null;
          pendingThumbnail.current = null;
          switchingUrlRef.current = true;
          setPlayed(0);
          setActiveUrl(parsedUrl.canonicalUrl);
          setPlaying(true);
          return;
        }

        const assetUrl = convertFileSrc(filePath);
        if (loadSeqRef.current !== seq) return;
        currentFilePath.current = filePath;
        pendingSeekTime.current = seekTime > 0 ? seekTime : null;
        pendingThumbnail.current = lumenUrl(filePath, { w: 480 });
        if (loadSeqRef.current !== seq) return;
        switchingUrlRef.current = true;
        setPlayed(0);
        setActiveUrl(assetUrl);
        setPlaying(true);
      }),
    ]).then((fns) => {
      if (mounted) {
        registered.push(...fns);
      } else {
        fns.forEach((f) => {
          f();
        });
      }
    });

    return () => {
      mounted = false;
      registered.forEach((f) => {
        f();
      });
    };
  }, [handleMute, handlePlayPause]);

  const youtubeConfig = urlMediaService.parseYouTubeUrl(activeUrl)
    ? { youtube: YOUTUBE_CONFIG }
    : undefined;

  return (
    <div
      className={cn(
        'relative mx-auto group overflow-y-hidden',
        {
          'pointer-events-none': !interactive,
        },
        className
      )}
    >
      <ReactPlayer
        key={activeUrl}
        ref={playerRef}
        src={activeUrl}
        playing={playing}
        volume={volume}
        muted={mutedState}
        config={youtubeConfig}
        onReady={async () => {
          switchingUrlRef.current = false;
          if (pendingSeekTime.current !== null && pendingSeekTime.current > 0) {
            if (playerRef.current) playerRef.current.currentTime = pendingSeekTime.current;
            pendingSeekTime.current = null;
          }
          if (ws?.readyState === WebSocket.OPEN) {
            const meta = await fetchMetadata(currentFilePath.current ?? activeUrl);
            const thumbnail = pendingThumbnail.current ?? meta.thumbnail ?? '';
            pendingThumbnail.current = null;
            ws.send(
              JSON.stringify({
                event: 'metadata',
                title: meta.title,
                url: thumbnail,
                artist: meta.artist ?? '',
              })
            );
          }
        }}
        onTimeUpdate={handleTimeUpdate}
        onEnded={() => {
          if (ws?.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ event: 'stop', reason: 'ended' }));
          }
          setPlaying(false);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          if (!switchingUrlRef.current) setPlaying(false);
        }}
        onError={() => {
          if (currentFilePath.current && urlMediaService.parseYouTubeUrl(currentFilePath.current)) {
            emit('video-playback-error').catch(() => {});
          }
        }}
        loop={isLooping}
        controls={false}
        width="100%"
        height="100%"
      />

      <div
        className={cn(
          'controls flex flex-col gap-1 absolute bottom-0 left-0 w-full bg-linear-to-t from-black/60 to-transparent p-4 translate-y-20 group-hover:translate-0 transition-transform duration-300',
          {
            'translate-y-0': !playing,
            hidden: !interactive,
          }
        )}
      >
        <Slider
          trackClassName="rounded-[0.125rem] bg-muted/60"
          rangeClassName="bg-red-500"
          thumbClassName="group-hover:opacity-100 opacity-0 transition-all duration-400 bg-red-500 border-none"
          value={[played]}
          onValueChange={(value) => handleSeekChange(value[0])}
          max={1}
          step={0.01}
        />
        <div className="flex">
          <Tooltip>
            <TooltipTrigger
              className="text-white/80 hover:text-white p-3"
              onClick={handlePlayPause}
            >
              {playing ? (
                <LucidePause fill="white" className="size-4" />
              ) : (
                <LucidePlay fill="white" className="size-4" />
              )}
            </TooltipTrigger>
            <TooltipContent className="pointer-events-none">
              {playing ? 'Pause' : 'Play'}
            </TooltipContent>
          </Tooltip>

          <div className="flex items-center group/controls">
            <Tooltip>
              <TooltipTrigger className="text-white/80 hover:text-white p-3" onClick={handleMute}>
                {mutedState ? (
                  <LucideVolumeOff fill="white" className="size-4" />
                ) : (
                  <LucideVolume2 fill="white" className="size-4" />
                )}
              </TooltipTrigger>
              <TooltipContent className="pointer-events-none">
                {muted ? 'Unmute' : 'Mute'}
              </TooltipContent>
            </Tooltip>

            <Slider
              className="w-0 opacity-0 group-hover/controls:w-[4.3dvw] group-hover/controls:opacity-100 transition-discrete duration-300"
              trackClassName="bg-gray-300/60 data-[orientation=horizontal]:h-1"
              rangeClassName="bg-white"
              thumbClassName="bg-white border-none size-3"
              value={[volume]}
              onValueChange={(value) => handleVolumeChange(value[0])}
              min={0}
              max={1}
              step={0.01}
            />
          </div>
          <p className="text-gray-200 flex items-center gap-2 ml-3 text-[0.75rem]">
            <span>{formatTime(playerRef.current?.currentTime || 0)}</span>/
            <span>{formatTime(playerRef.current?.duration || 0)}</span>
          </p>
        </div>
      </div>
    </div>
  );
};
