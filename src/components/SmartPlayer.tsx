import { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Film,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  Repeat,
  RotateCcw,
  RotateCw,
  Settings,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  formatDuration,
  inferDirectStreamKind,
  isDummyMediaUrl,
  isExpiredSignedUrl,
  isValidHttpsUrl,
  requiresRelayByUrl,
} from '../../shared/logic.ts';
import type { Video } from '../../shared/types.ts';
import { api, buildApiUrl, isApiStreamUrl, resolveMediaUrl } from '../lib/api.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { PrerollAdOverlay } from './AdSlots.tsx';

type PlayerStage = 'facade' | 'preroll' | 'playing';
type StreamMode = 'direct' | 'relay' | 'embed';

interface HlsQualityLevel {
  index: number;
  label: string;
  height: number;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

const KNOWN_EMBED_HOST_PROVIDERS = new Set<Video['provider']>([
  'vimeo',
  'dailymotion',
  'archive',
  'instagram',
  'facebook',
]);

function needsLiveResolution(video: Video): boolean {
  if (isDummyMediaUrl(video.playable_url) || isExpiredSignedUrl(video.playable_url)) return true;
  const directKind = inferDirectStreamKind(video.playable_url);
  if (directKind) return false;
  if (!isValidHttpsUrl(video.playable_url)) return true;
  if (video.playable_url === video.original_url && !KNOWN_EMBED_HOST_PROVIDERS.has(video.provider)) {
    return true;
  }
  if (video.provider === 'hls' || video.provider === 'mp4' || video.provider === 'streamable') {
    return true;
  }
  return false;
}

export function SmartPlayer({
  video,
  onStartPlayback,
  theaterMode = false,
  onToggleTheater,
}: {
  video: Video;
  onStartPlayback?: () => void;
  theaterMode?: boolean;
  onToggleTheater?: () => void;
}) {
  const { adConfig } = useAdConfig();
  const [stage, setStage] = useState<PlayerStage>('facade');
  const [imgFailed, setImgFailed] = useState(false);
  const [resolving, setResolving] = useState(false);
  const [statusLabel, setStatusLabel] = useState('Loading live stream...');
  const [streamError, setStreamError] = useState<string | null>(null);

  const [resolvedUrl, setResolvedUrl] = useState(video.playable_url);
  const [resolvedProvider, setResolvedProvider] = useState<Video['provider']>(video.provider);
  const [resolvedDirectKind, setResolvedDirectKind] = useState<'mp4' | 'hls' | null>(
    inferDirectStreamKind(video.playable_url)
  );
  const [relayUrl, setRelayUrl] = useState<string | null>(
    inferDirectStreamKind(video.playable_url)
      ? buildApiUrl(`/api/videos/${encodeURIComponent(video.id)}/stream`)
      : null
  );
  const [mode, setMode] = useState<StreamMode>(() =>
    requiresRelayByUrl(video.playable_url) ? 'relay' : 'direct'
  );
  const [relayTried, setRelayTried] = useState(false);
  const [refreshTried, setRefreshTried] = useState(false);
  const [attemptSeq, setAttemptSeq] = useState(0);

  // Rich cinema player control states
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(video.duration_seconds || 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [fitMode, setFitMode] = useState<'contain' | 'cover'>('contain');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPip, setIsPip] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverPct, setHoverPct] = useState(0);
  const [seekFeedback, setSeekFeedback] = useState<'back' | 'forward' | 'play' | 'pause' | null>(null);

  const [hlsLevels, setHlsLevels] = useState<HlsQualityLevel[]>([]);
  const [selectedHlsLevel, setSelectedHlsLevel] = useState<number>(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoElRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const seekingRef = useRef(false);
  const resolveTimeoutRef = useRef<number | null>(null);
  const activeVideoIdRef = useRef<string>(video.id);
  activeVideoIdRef.current = video.id;

  useEffect(() => {
    return () => {
      if (resolveTimeoutRef.current !== null) {
        window.clearTimeout(resolveTimeoutRef.current);
        resolveTimeoutRef.current = null;
      }
    };
  }, []);

  // Reset state whenever navigating to a different video
  useEffect(() => {
    const initialKind = inferDirectStreamKind(video.playable_url);
    setStage('facade');
    setImgFailed(false);
    setResolving(false);
    setStatusLabel('Loading live stream...');
    setStreamError(null);
    setResolvedUrl(video.playable_url);
    setResolvedProvider(video.provider);
    setResolvedDirectKind(initialKind);
    setRelayUrl(
      initialKind ? buildApiUrl(`/api/videos/${encodeURIComponent(video.id)}/stream`) : null
    );
    setMode(requiresRelayByUrl(video.playable_url) ? 'relay' : 'direct');
    setRelayTried(false);
    setRefreshTried(false);
    if (resolveTimeoutRef.current !== null) {
      window.clearTimeout(resolveTimeoutRef.current);
      resolveTimeoutRef.current = null;
    }
    setAttemptSeq(0);
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentTime(0);
    setDuration(video.duration_seconds || 0);
    setBufferedEnd(0);
    setPlaybackRate(1);
    setSettingsOpen(false);
    setControlsVisible(true);
    setHlsLevels([]);
    setSelectedHlsLevel(-1);
  }, [video.id, video.playable_url, video.provider, video.duration_seconds]);

  const effectiveKind: 'mp4' | 'hls' | null =
    mode === 'embed'
      ? null
      : resolvedDirectKind ||
        (resolvedProvider === 'mp4' || resolvedProvider === 'hls'
          ? inferDirectStreamKind(resolvedUrl) || resolvedProvider
          : null);

  const activeMediaSrc =
    mode === 'relay' && relayUrl
      ? `${relayUrl}${relayUrl.includes('?') ? '&' : '?'}r=${attemptSeq}`
      : mode === 'embed'
        ? resolvedUrl && resolvedUrl !== video.original_url && !inferDirectStreamKind(resolvedUrl)
          ? resolvedUrl
          : video.original_url
        : resolvedUrl;

  const flashAction = useCallback((kind: 'back' | 'forward' | 'play' | 'pause') => {
    setSeekFeedback(kind);
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => setSeekFeedback(null), 550);
  }, []);

  const bumpControls = useCallback(() => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    if (isPlaying && !settingsOpen) {
      hideTimerRef.current = window.setTimeout(() => setControlsVisible(false), 2600);
    }
  }, [isPlaying, settingsOpen]);

  useEffect(() => {
    if (!isPlaying || settingsOpen) {
      setControlsVisible(true);
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    } else {
      bumpControls();
    }
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, settingsOpen, bumpControls]);

  const getPreferredFullscreenOrientation = useCallback((): 'portrait' | 'landscape' => {
    const el = videoElRef.current;
    if (el && el.videoWidth > 0 && el.videoHeight > 0) {
      return el.videoHeight > el.videoWidth ? 'portrait' : 'landscape';
    }
    return video.type === 'short' ? 'portrait' : 'landscape';
  }, [video.type]);

  const applyFullscreenOrientation = useCallback(() => {
    try {
      const orientation = screen?.orientation as
        | (ScreenOrientation & { lock?: (mode: 'portrait' | 'landscape') => Promise<void> })
        | undefined;
      if (orientation && typeof orientation.lock === 'function') {
        const target = getPreferredFullscreenOrientation();
        void orientation.lock(target).catch(() => {
          // Desktop / unsupported browsers silently reject orientation lock
        });
      }
    } catch {
      // ignore unsupported orientation API
    }
  }, [getPreferredFullscreenOrientation]);

  const releaseFullscreenOrientation = useCallback(() => {
    try {
      const orientation = screen?.orientation as
        | (ScreenOrientation & { unlock?: () => void })
        | undefined;
      if (orientation && typeof orientation.unlock === 'function') {
        orientation.unlock();
      }
    } catch {
      // ignore unsupported orientation API
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      const fsEl =
        document.fullscreenElement ||
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ||
        null;
      const active = Boolean(fsEl);
      setIsFullscreen(active);
      if (active) {
        applyFullscreenOrientation();
      } else {
        releaseFullscreenOrientation();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
      releaseFullscreenOrientation();
    };
  }, [applyFullscreenOrientation, releaseFullscreenOrientation]);

  const attemptAutoPlay = useCallback((el: HTMLVideoElement | null) => {
    if (!el) return;
    const p = el.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err: unknown) => {
        const name = (err as { name?: string } | null)?.name;
        if (name === 'NotAllowedError' && !el.muted) {
          el.muted = true;
          setMuted(true);
          void el.play().catch(() => {});
        }
      });
    }
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoElRef.current;
    if (!el) return;
    if (el.paused) {
      attemptAutoPlay(el);
      flashAction('play');
    } else {
      el.pause();
      flashAction('pause');
    }
  }, [attemptAutoPlay, flashAction]);

  const seekBy = useCallback(
    (delta: number) => {
      const el = videoElRef.current;
      if (!el) return;
      const max = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration || 0;
      const next = Math.max(0, max > 0 ? Math.min(max, el.currentTime + delta) : el.currentTime + delta);
      el.currentTime = next;
      setCurrentTime(next);
      flashAction(delta < 0 ? 'back' : 'forward');
      bumpControls();
    },
    [duration, flashAction, bumpControls]
  );

  const toggleMute = useCallback(() => {
    const el = videoElRef.current;
    if (!el) return;
    if (el.muted || el.volume === 0) {
      el.muted = false;
      setMuted(false);
      if (el.volume === 0) {
        el.volume = 0.8;
        setVolume(0.8);
      }
    } else {
      el.muted = true;
      setMuted(true);
    }
    bumpControls();
  }, [bumpControls]);

  const changeVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    setMuted(clamped === 0);
    if (videoElRef.current) {
      videoElRef.current.volume = clamped;
      videoElRef.current.muted = clamped === 0;
    }
  }, []);

  const changeSpeed = useCallback((rate: number) => {
    setPlaybackRate(rate);
    if (videoElRef.current) {
      videoElRef.current.playbackRate = rate;
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const wrap = containerRef.current as
      | (HTMLDivElement & { webkitRequestFullscreen?: () => Promise<void> | void })
      | null;
    const vid = videoElRef.current as
      | (HTMLVideoElement & { webkitEnterFullscreen?: () => void; webkitExitFullscreen?: () => void })
      | null;
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (!wrap) return;
    try {
      const fsEl = document.fullscreenElement || doc.webkitFullscreenElement;
      if (fsEl) {
        if (typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen();
        } else if (typeof doc.webkitExitFullscreen === 'function') {
          await doc.webkitExitFullscreen();
        }
        releaseFullscreenOrientation();
      } else if (typeof wrap.requestFullscreen === 'function') {
        await wrap.requestFullscreen();
        applyFullscreenOrientation();
      } else if (typeof wrap.webkitRequestFullscreen === 'function') {
        await wrap.webkitRequestFullscreen();
        applyFullscreenOrientation();
      } else if (vid && typeof vid.webkitEnterFullscreen === 'function') {
        // iOS Safari native fullscreen player automatically matches video aspect ratio
        vid.webkitEnterFullscreen();
      }
    } catch {
      // Fallback to native iOS video fullscreen if container requestFullscreen is rejected
      try {
        if (vid && typeof vid.webkitEnterFullscreen === 'function') {
          vid.webkitEnterFullscreen();
        }
      } catch {
        // ignore unsupported fullscreen errors
      }
    }
  }, [applyFullscreenOrientation, releaseFullscreenOrientation]);

  const togglePip = useCallback(async () => {
    const el = videoElRef.current;
    if (!el || !('pictureInPictureEnabled' in document)) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setIsPip(false);
      } else {
        await el.requestPictureInPicture();
        setIsPip(true);
      }
    } catch {
      // ignore PiP errors
    }
  }, []);

  // Keyboard shortcuts while watching direct/HLS video
  useEffect(() => {
    if (stage !== 'playing' || !effectiveKind || streamError || resolving) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        seekBy(-10);
      } else if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        seekBy(10);
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleFullscreen();
      } else if ((e.key === 't' || e.key === 'T') && onToggleTheater) {
        e.preventDefault();
        onToggleTheater();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        changeVolume(volume + 0.1);
        bumpControls();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        changeVolume(volume - 0.1);
        bumpControls();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    stage,
    effectiveKind,
    streamError,
    resolving,
    togglePlay,
    seekBy,
    toggleMute,
    toggleFullscreen,
    onToggleTheater,
    changeVolume,
    volume,
    bumpControls,
  ]);

  const triggerAutoFallback = useCallback(async () => {
    if (mode === 'embed') return;

    if (!relayTried) {
      setRelayTried(true);
      setResolving(true);
      setStreamError(null);
      setStatusLabel('Connecting via live stream relay...');
      try {
        const fresh = await api.resolveStream(video.id, true);
        setResolvedUrl(fresh.playable_url);
        setResolvedProvider(fresh.provider);
        setResolvedDirectKind(fresh.direct_kind);
        if (fresh.duration_seconds > 0) setDuration(fresh.duration_seconds);
        if (fresh.direct_kind && fresh.stream_url) {
          setRelayUrl(buildApiUrl(fresh.stream_url));
          setMode('relay');
          setAttemptSeq((s) => s + 1);
          setResolving(false);
          return;
        }
        if (fresh.embed_status === 'playable_embed' && isValidHttpsUrl(fresh.playable_url)) {
          setMode('embed');
          setResolving(false);
          return;
        }
        setResolving(false);
        setStreamError(
          fresh.stream_note ||
            'Origin website blocked live stream access. Try Retry or open the official site.'
        );
        return;
      } catch {
        setResolving(false);
        if (relayUrl) {
          setMode('relay');
          setAttemptSeq((s) => s + 1);
          return;
        }
      }
    }

    setResolving(false);
    setStreamError(
      'Unable to stream this video inline right now. The source site may be protected by anti-bot verification or an expired link.'
    );
  }, [mode, relayTried, relayUrl, video.id]);

  // Auto-resolve stale/expired stream URLs the moment the user clicks Play.
  // Depend only on primitive stream fields (never the whole `video` object) so background updates
  // like `views` incrementing from `trackView` can NEVER cancel the in-flight resolve and hang the spinner.
  const needsInitialResolve = needsLiveResolution(video);
  useEffect(() => {
    if (stage !== 'playing') return;
    if (refreshTried || !needsInitialResolve) return;

    const targetVideoId = video.id;
    setRefreshTried(true);
    setResolving(true);
    setStreamError(null);
    setStatusLabel('Resolving live video stream...');

    if (resolveTimeoutRef.current !== null) {
      window.clearTimeout(resolveTimeoutRef.current);
    }
    let settled = false;
    resolveTimeoutRef.current = window.setTimeout(() => {
      if (settled || activeVideoIdRef.current !== targetVideoId) return;
      settled = true;
      resolveTimeoutRef.current = null;
      setResolving(false);
      setStreamError('Live stream took too long to respond. Please tap Retry.');
    }, 12_000);

    api
      .resolveStream(targetVideoId, true)
      .then((fresh) => {
        if (settled || activeVideoIdRef.current !== targetVideoId) return;
        settled = true;
        if (resolveTimeoutRef.current !== null) {
          window.clearTimeout(resolveTimeoutRef.current);
          resolveTimeoutRef.current = null;
        }
        setResolvedUrl(fresh.playable_url);
        setResolvedProvider(fresh.provider);
        setResolvedDirectKind(fresh.direct_kind);
        if (fresh.duration_seconds > 0) setDuration(fresh.duration_seconds);
        if (fresh.direct_kind && fresh.stream_url) {
          setRelayUrl(buildApiUrl(fresh.stream_url));
          const preferRelay = requiresRelayByUrl(fresh.playable_url);
          setMode(preferRelay ? 'relay' : 'direct');
          if (preferRelay) setRelayTried(true);
          setAttemptSeq((s) => s + 1);
          setResolving(false);
        } else if (fresh.embed_status === 'playable_embed' && isValidHttpsUrl(fresh.playable_url)) {
          setMode('embed');
          setResolving(false);
        } else {
          setResolving(false);
          setStreamError(
            fresh.stream_note ||
              'No direct live stream was exposed publicly by this page. You can still try opening the official site.'
          );
        }
      })
      .catch(() => {
        if (settled || activeVideoIdRef.current !== targetVideoId) return;
        settled = true;
        if (resolveTimeoutRef.current !== null) {
          window.clearTimeout(resolveTimeoutRef.current);
          resolveTimeoutRef.current = null;
        }
        setResolving(false);
        setStreamError('Could not connect to resolve this live stream.');
      });
  }, [stage, refreshTried, needsInitialResolve, video.id]);

  // Mount HLS.js when effective stream kind is HLS and stage === 'playing'
  useEffect(() => {
    if (stage !== 'playing' || resolving || streamError) return;
    if (effectiveKind !== 'hls') return;
    const el = videoElRef.current;
    if (!el) return;

    const src = activeMediaSrc;
    const allowedSrc =
      isValidHttpsUrl(src) || (mode === 'relay' && isApiStreamUrl(src));
    if (!allowedSrc) return;

    let hls: Hls | null = null;
    let networkRetries = 0;
    let mediaRetries = 0;
    let cancelled = false;

    setHlsLevels([]);
    setSelectedHlsLevel(-1);

    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        capLevelToPlayerSize: false,
        maxBufferLength: 15,
        maxMaxBufferLength: 30,
        maxBufferSize: 20 * 1000 * 1000,
        backBufferLength: 15,
        maxBufferHole: 0.5,
        highBufferWatchdogPeriod: 3,
        nudgeMaxRetry: 8,
        abrBandWidthFactor: 0.85,
        abrEwmaDefaultEstimate: 1_200_000,
        fragLoadingMaxRetry: 5,
        fragLoadingRetryDelay: 500,
        manifestLoadingMaxRetry: 3,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        if (cancelled) return;
        const deduped = new Map<number, HlsQualityLevel>();
        data.levels.forEach((lvl, idx) => {
          const h = lvl.height || 0;
          const label = h > 0 ? `${h}p` : `${Math.round((lvl.bitrate || 0) / 1000)} kbps`;
          const key = h || idx;
          if (!deduped.has(key)) {
            deduped.set(key, { index: idx, label, height: h });
          }
        });
        setHlsLevels(Array.from(deduped.values()).sort((a, b) => a.height - b.height));
        el.playbackRate = playbackRate;
        attemptAutoPlay(el);
      });
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 2) {
          networkRetries += 1;
          hls?.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          hls?.recoverMediaError();
        } else {
          void triggerAutoFallback();
        }
      });
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = src;
      attemptAutoPlay(el);
    } else {
      void triggerAutoFallback();
    }

    return () => {
      cancelled = true;
      if (hls) hls.destroy();
      hlsRef.current = null;
    };
  }, [stage, resolving, streamError, effectiveKind, activeMediaSrc, mode, attemptSeq, triggerAutoFallback, attemptAutoPlay]);

  const handleFacadePlay = () => {
    onStartPlayback?.();
    if (adConfig.preroll_enabled) {
      setStage('preroll');
    } else {
      setStage('playing');
    }
  };

  const handleManualRetry = () => {
    setRelayTried(false);
    setRefreshTried(false);
    setStreamError(null);
    setMode('direct');
    setAttemptSeq((s) => s + 1);
  };

  const handleSwitchStreamMode = (nextMode: 'direct' | 'relay') => {
    const targetRelay =
      relayUrl || buildApiUrl(`/api/videos/${encodeURIComponent(video.id)}/stream`);
    if (nextMode === 'relay') {
      setRelayUrl(targetRelay);
      setRelayTried(true);
    }
    setStreamError(null);
    setMode(nextMode);
    setAttemptSeq((s) => s + 1);
    setSettingsOpen(false);
  };

  const handleScrubPointer = (clientX: number, rect: DOMRect, commit: boolean) => {
    if (!duration || duration <= 0) return;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const targetSec = pct * duration;
    setHoverPct(pct * 100);
    setHoverTime(targetSec);
    if (commit && videoElRef.current) {
      videoElRef.current.currentTime = targetSec;
      setCurrentTime(targetSec);
    }
  };

  if (stage === 'preroll') {
    return <PrerollAdOverlay config={adConfig} onComplete={() => setStage('playing')} />;
  }

  if (stage === 'facade') {
    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-none bg-[#12121A]">
        {!imgFailed ? (
          <img
            src={resolveMediaUrl(video.thumbnail_url)}
            alt={video.title}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#12121A] to-[#1D1216] text-[#94A3B8]">
            <Film className="h-12 w-12 opacity-60" />
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-[#09090D]/80 via-[#09090D]/20 to-[#09090D]/25" />

        <button
          type="button"
          onClick={handleFacadePlay}
          aria-label={`Play ${video.title}`}
          className="group absolute inset-0 flex items-center justify-center cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] rounded-none"
        >
          <span className="flex h-16 w-16 md:h-20 md:w-20 items-center justify-center rounded-full bg-[#E50914] text-white shadow-2xl transition-transform duration-200 group-hover:scale-105 group-active:scale-95">
            <Play className="h-7 w-7 md:h-8 md:w-8 fill-current ml-1" />
          </span>
        </button>

        {video.duration_seconds > 0 && (
          <span className="pointer-events-none absolute bottom-3 right-3 rounded bg-[#09090D]/85 px-2 py-0.5 font-mono text-xs font-medium text-[#F8FAFC] tabular-nums">
            {formatDuration(video.duration_seconds)}
          </span>
        )}
      </div>
    );
  }

  if (resolving) {
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-none bg-[#0B0B10] px-6 text-center">
        <Loader2 className="h-8 w-8 animate-spin text-[#E50914]" />
        <p className="text-sm font-medium text-[#F8FAFC]">{statusLabel}</p>
      </div>
    );
  }

  if (streamError) {
    const canTryOfficial = isValidHttpsUrl(video.original_url);
    return (
      <div className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-none bg-[#09090D] px-6 text-center">
        <p className="max-w-md text-sm text-[#F8FAFC]">{streamError}</p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleManualRetry}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E50914] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F40612] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Retry Live Stream
          </button>
          {canTryOfficial && (
            <button
              type="button"
              onClick={() => {
                setStreamError(null);
                setMode('embed');
              }}
              className="rounded-lg border border-[#1F1F2E] bg-[#12121A] px-4 py-2 text-xs font-semibold text-[#F8FAFC] hover:border-[#E50914] cursor-pointer"
            >
              Try Embed Player
            </button>
          )}
          {canTryOfficial && (
            <a
              href={video.original_url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-[#1F1F2E] bg-[#12121A] px-4 py-2 text-xs font-semibold text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#E50914]"
            >
              Open Official Site
            </a>
          )}
        </div>
      </div>
    );
  }

  const isSafeUrl =
    isValidHttpsUrl(activeMediaSrc) || (mode === 'relay' && isApiStreamUrl(activeMediaSrc));
  if (!isSafeUrl) {
    return (
      <div className="flex aspect-video w-full items-center justify-center rounded-none bg-[#12121A] px-6 text-center text-sm text-[#94A3B8]">
        Invalid or unsupported stream URL. Use the official site link below.
      </div>
    );
  }

  if (effectiveKind === 'mp4' || effectiveKind === 'hls') {
    const progressPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
    const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
    const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;

    return (
      <div
        ref={containerRef}
        onMouseMove={bumpControls}
        onMouseLeave={() => {
          if (isPlaying && !settingsOpen) setControlsVisible(false);
        }}
        className={`group relative overflow-hidden rounded-none bg-black select-none ${
          isFullscreen ? 'h-screen w-screen' : 'aspect-video w-full'
        }`}
      >
        <video
          key={`${mode}-${attemptSeq}`}
          ref={(el) => {
            videoElRef.current = el;
            el?.setAttribute('referrerpolicy', 'no-referrer');
            if (el) {
              el.playbackRate = playbackRate;
              el.loop = loopEnabled;
            }
          }}
          src={effectiveKind === 'mp4' ? activeMediaSrc : undefined}
          autoPlay
          playsInline
          loop={loopEnabled}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onWaiting={() => setIsBuffering(true)}
          onCanPlay={(e) => {
            setIsBuffering(false);
            if (e.currentTarget.paused && e.currentTarget.currentTime === 0) {
              attemptAutoPlay(e.currentTarget);
            }
          }}
          onPlaying={() => setIsBuffering(false)}
          onLoadedMetadata={(e) => {
            const el = e.currentTarget;
            if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
            el.volume = volume;
            el.muted = muted;
            el.playbackRate = playbackRate;
            if (document.fullscreenElement) {
              applyFullscreenOrientation();
            }
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (!seekingRef.current) setCurrentTime(el.currentTime);
            if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
            if (el.buffered.length > 0) {
              setBufferedEnd(el.buffered.end(el.buffered.length - 1));
            }
          }}
          onProgress={(e) => {
            const el = e.currentTarget;
            if (el.buffered.length > 0) {
              setBufferedEnd(el.buffered.end(el.buffered.length - 1));
            }
          }}
          onError={() => {
            void triggerAutoFallback();
          }}
          className={`h-full w-full ${fitMode === 'cover' ? 'object-cover' : 'object-contain'}`}
        />

        {/* Tap empty video area to show/hide controls (or close Settings); double-click left/right seeks ±10s */}
        <div
          onClick={() => {
            if (settingsOpen) {
              setSettingsOpen(false);
              return;
            }
            if (controlsVisible && isPlaying) {
              setControlsVisible(false);
              if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
            } else {
              bumpControls();
            }
          }}
          onDoubleClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = (e.clientX - rect.left) / rect.width;
            if (relX < 0.35) seekBy(-10);
            else if (relX > 0.65) seekBy(10);
            else void toggleFullscreen();
          }}
          className="absolute inset-0 cursor-pointer"
        />

        {/* Center Play / Pause Button (ONLY this middle button or bottom bar toggles playback by click) */}
        {!isBuffering && (!isPlaying || controlsVisible) && !settingsOpen && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
                bumpControls();
              }}
              aria-label={isPlaying ? 'Pause video' : 'Play video'}
              className="pointer-events-auto flex h-14 w-14 md:h-16 md:w-16 items-center justify-center rounded-full border border-white/25 bg-[#09090D]/70 text-white shadow-2xl backdrop-blur-md transition-all duration-150 hover:scale-105 hover:bg-[#E50914] hover:border-[#E50914] active:scale-95 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="h-6 w-6 md:h-7 md:w-7 fill-current" />
              ) : (
                <Play className="h-6 w-6 md:h-7 md:w-7 fill-current ml-0.5" />
              )}
            </button>
          </div>
        )}

        {/* Buffering Spinner */}
        {isBuffering && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Loader2 className="h-11 w-11 animate-spin text-[#E50914] drop-shadow-lg" />
          </div>
        )}

        {/* Brief Action Flash Indicator (seek feedback) */}
        {seekFeedback && (seekFeedback === 'back' || seekFeedback === 'forward') && (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
            <div className="flex items-center gap-2 rounded-full bg-[#09090D]/80 px-5 py-3 text-sm font-semibold text-white backdrop-blur-md shadow-xl">
              {seekFeedback === 'back' ? (
                <>
                  <RotateCcw className="h-5 w-5" />
                  <span>-10s</span>
                </>
              ) : (
                <>
                  <RotateCw className="h-5 w-5" />
                  <span>+10s</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Top-Left Status Badge */}
        <div
          className={`pointer-events-none absolute top-3 left-3 flex items-center gap-2 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {mode === 'relay' && (
            <span className="rounded bg-[#09090D]/80 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400 backdrop-blur-sm border border-[#1F1F2E]">
              Live Relay
            </span>
          )}
          {playbackRate !== 1 && (
            <span className="rounded bg-[#09090D]/80 px-2 py-0.5 text-[10px] font-semibold text-[#F8FAFC] backdrop-blur-sm border border-[#1F1F2E]">
              {playbackRate}x
            </span>
          )}
        </div>

        {/* Settings Panel — anchored unclipped popover on desktop (sm:), full bottom sheet on mobile (< sm) */}
        {settingsOpen && (
          <>
            <div
              onClick={(e) => {
                e.stopPropagation();
                setSettingsOpen(false);
              }}
              className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] sm:hidden"
            />
            <div
              onClick={(e) => e.stopPropagation()}
              className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t border-[#2C2C40] bg-[#0E0E15] px-4 pb-6 pt-3.5 shadow-2xl space-y-3 text-xs text-[#F8FAFC] sm:absolute sm:inset-x-auto sm:bottom-[64px] sm:right-3 sm:z-30 sm:w-[258px] sm:max-h-[calc(100%-74px)] sm:overflow-y-auto sm:rounded-xl sm:border sm:bg-[#0E0E15]/96 sm:p-3 sm:backdrop-blur-xl sm:space-y-2.5"
            >
              {/* Mobile drag handle */}
              <div aria-hidden="true" className="mx-auto mb-1 h-1 w-10 rounded-full bg-white/20 sm:hidden" />

              {/* Header */}
              <div className="flex items-center justify-between border-b border-[#1F1F2E] pb-2 sm:pb-1.5">
                <span className="text-sm sm:text-xs font-semibold tracking-tight text-[#F8FAFC]">
                  Player Settings
                </span>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label="Close settings"
                  className="inline-flex h-7 w-7 sm:h-6 sm:w-6 items-center justify-center rounded-md text-[#94A3B8] hover:bg-[#1F1F2E] hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                </button>
              </div>

              {/* Playback Speed */}
              <div className="space-y-1.5 sm:space-y-1">
                <p className="text-[11px] sm:text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                  Playback Speed
                </p>
                <div className="grid grid-cols-6 gap-1.5 sm:gap-1">
                  {SPEED_OPTIONS.map((rate) => (
                    <button
                      key={rate}
                      type="button"
                      onClick={() => changeSpeed(rate)}
                      className={`rounded-md sm:rounded py-2 sm:py-1 font-medium cursor-pointer transition-colors ${
                        playbackRate === rate
                          ? 'bg-[#E50914] text-white'
                          : 'bg-[#1A1A26] text-[#CBD5E1] hover:bg-[#252536]'
                      }`}
                    >
                      {rate === 1 ? '1x' : `${rate}`}
                    </button>
                  ))}
                </div>
              </div>

              {/* HLS Quality */}
              {effectiveKind === 'hls' && hlsLevels.length > 1 && (
                <div className="space-y-1.5 sm:space-y-1 border-t border-[#1F1F2E] pt-2.5 sm:pt-1.5">
                  <p className="text-[11px] sm:text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Quality
                  </p>
                  <div className="flex flex-wrap gap-1.5 sm:gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedHlsLevel(-1);
                        if (hlsRef.current) hlsRef.current.nextLevel = -1;
                      }}
                      className={`rounded-md sm:rounded px-3 py-1.5 sm:px-2 sm:py-1 font-medium cursor-pointer ${
                        selectedHlsLevel === -1
                          ? 'bg-[#E50914] text-white'
                          : 'bg-[#1A1A26] text-[#CBD5E1] hover:bg-[#252536]'
                      }`}
                    >
                      Auto
                    </button>
                    {hlsLevels.map((lvl) => (
                      <button
                        key={lvl.index}
                        type="button"
                        onClick={() => {
                          setSelectedHlsLevel(lvl.index);
                          if (hlsRef.current) hlsRef.current.nextLevel = lvl.index;
                        }}
                        className={`rounded-md sm:rounded px-3 py-1.5 sm:px-2 sm:py-1 font-medium cursor-pointer ${
                          selectedHlsLevel === lvl.index
                            ? 'bg-[#E50914] text-white'
                            : 'bg-[#1A1A26] text-[#CBD5E1] hover:bg-[#252536]'
                        }`}
                      >
                        {lvl.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Loop & Fit Mode */}
              <div className="flex items-center justify-between pt-2.5 sm:pt-1.5 border-t border-[#1F1F2E]">
                <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                  <Repeat className="h-3.5 w-3.5" />
                  Loop Video
                </span>
                <button
                  type="button"
                  onClick={() => setLoopEnabled((v) => !v)}
                  className={`rounded-md sm:rounded px-3 py-1 sm:px-2.5 sm:py-0.5 font-semibold cursor-pointer ${
                    loopEnabled ? 'bg-[#E50914] text-white' : 'bg-[#1A1A26] text-[#94A3B8]'
                  }`}
                >
                  {loopEnabled ? 'On' : 'Off'}
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-[#CBD5E1]">Screen Fit</span>
                <button
                  type="button"
                  onClick={() => setFitMode((f) => (f === 'contain' ? 'cover' : 'contain'))}
                  className="rounded-md sm:rounded bg-[#1A1A26] px-3 py-1 sm:px-2.5 sm:py-0.5 font-semibold text-[#F8FAFC] hover:bg-[#252536] cursor-pointer"
                >
                  {fitMode === 'contain' ? 'Fit' : 'Zoom Fill'}
                </button>
              </div>

              {/* Stream Routing Mode */}
              <div className="flex items-center justify-between pt-2.5 sm:pt-1.5 border-t border-[#1F1F2E]">
                <span className="text-[#CBD5E1]">Stream Mode</span>
                <div className="flex gap-1.5 sm:gap-1">
                  <button
                    type="button"
                    onClick={() => handleSwitchStreamMode('direct')}
                    className={`rounded-md sm:rounded px-3 py-1 sm:px-2 sm:py-0.5 font-semibold cursor-pointer ${
                      mode === 'direct' ? 'bg-[#E50914] text-white' : 'bg-[#1A1A26] text-[#94A3B8]'
                    }`}
                  >
                    Direct
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchStreamMode('relay')}
                    className={`rounded-md sm:rounded px-3 py-1 sm:px-2 sm:py-0.5 font-semibold cursor-pointer ${
                      mode === 'relay' ? 'bg-[#E50914] text-white' : 'bg-[#1A1A26] text-[#94A3B8]'
                    }`}
                  >
                    Relay
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Bottom Glassmorphic Control Bar */}
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/95 via-black/70 to-transparent px-3 pb-2.5 pt-8 transition-opacity duration-200 ${
            controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        >
          {/* Interactive Seek Bar with Buffer + Hover Tooltip */}
          <div
            role="slider"
            aria-label="Seek timeline"
            aria-valuemin={0}
            aria-valuemax={Math.floor(duration)}
            aria-valuenow={Math.floor(currentTime)}
            tabIndex={0}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              handleScrubPointer(e.clientX, rect, seekingRef.current);
            }}
            onPointerDown={(e) => {
              seekingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              handleScrubPointer(e.clientX, e.currentTarget.getBoundingClientRect(), true);
            }}
            onPointerUp={(e) => {
              seekingRef.current = false;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerLeave={() => {
              if (!seekingRef.current) setHoverTime(null);
            }}
            className="group/bar relative mb-2.5 flex h-4 w-full cursor-pointer items-center"
          >
            {hoverTime !== null && (
              <span
                className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded bg-[#09090D]/90 px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#F8FAFC] tabular-nums border border-[#1F1F2E]"
                style={{ left: `${Math.max(4, Math.min(96, hoverPct))}%` }}
              >
                {formatDuration(hoverTime)}
              </span>
            )}
            <div className="relative h-1 w-full rounded-full bg-white/25 transition-all group-hover/bar:h-1.5">
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-white/40"
                style={{ width: `${bufferedPct}%` }}
              />
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-[#E50914]"
                style={{ width: `${progressPct}%` }}
              />
              <span
                className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E50914] shadow-md transition-transform group-hover/bar:scale-110"
                style={{ left: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* Control Buttons Row */}
          <div className="flex items-center justify-between gap-2 text-[#F8FAFC]">
            <div className="flex items-center gap-1 sm:gap-2 min-w-0">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
              >
                {isPlaying ? <Pause className="h-4 w-4 fill-current" /> : <Play className="h-4 w-4 fill-current ml-0.5" />}
              </button>

              <button
                type="button"
                onClick={() => seekBy(-10)}
                aria-label="Rewind 10 seconds"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => seekBy(10)}
                aria-label="Forward 10 seconds"
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <RotateCw className="h-4 w-4" />
              </button>

              <div className="flex items-center gap-1 group/vol">
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
                >
                  <VolumeIcon className="h-4 w-4" />
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => changeVolume(Number(e.target.value))}
                  aria-label="Volume"
                  className="hidden sm:block w-16 accent-[#E50914] cursor-pointer h-1"
                />
              </div>

              <span className="ml-1 font-mono text-[11px] sm:text-xs text-[#E2E8F0] tabular-nums whitespace-nowrap">
                {formatDuration(currentTime)} / {formatDuration(duration)}
              </span>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {effectiveKind === 'hls' && hlsLevels.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen((o) => !o)}
                  className="hidden sm:inline-flex items-center rounded-lg bg-white/10 px-2 py-1 text-[11px] font-semibold hover:bg-white/20 cursor-pointer"
                >
                  {selectedHlsLevel === -1
                    ? 'Auto'
                    : hlsLevels.find((l) => l.index === selectedHlsLevel)?.label || 'Auto'}
                </button>
              )}

              <button
                type="button"
                onClick={() => setSettingsOpen((o) => !o)}
                aria-label="Player settings"
                aria-expanded={settingsOpen}
                className={`flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer transition-colors ${
                  settingsOpen ? 'bg-[#E50914] text-white' : 'hover:bg-white/15'
                }`}
              >
                <Settings className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => void togglePip()}
                aria-label={isPip ? 'Exit Picture in Picture' : 'Picture in Picture'}
                className="hidden sm:flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
              >
                <PictureInPicture2 className="h-4 w-4" />
              </button>

              {onToggleTheater && (
                <button
                  type="button"
                  onClick={onToggleTheater}
                  aria-label={theaterMode ? 'Exit theater mode' : 'Theater mode'}
                  className={`hidden xl:flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer ${
                    theaterMode ? 'bg-white/20' : 'hover:bg-white/15'
                  }`}
                >
                  <RectangleHorizontal className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 cursor-pointer"
              >
                {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Validated https:// third-party iframe embed
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-none bg-black">
      <iframe
        title={video.title}
        src={activeMediaSrc}
        allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox allow-forms"
        className="h-full w-full border-0"
      />
    </div>
  );
}
