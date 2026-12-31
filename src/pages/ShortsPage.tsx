import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Heart,
  Home,
  Pause,
  Play,
  Share2,
  Tv,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  formatCount,
  formatDuration,
  inferDirectStreamKind,
  isDummyMediaUrl,
  isExpiredSignedUrl,
  isValidHttpsUrl,
  requiresRelayByUrl,
} from '../../shared/logic.ts';
import {
  buildSmartShortsFeed,
  rerankUpcomingShorts,
  type ShortsSignal,
} from '../../shared/shortsAlgo.ts';
import type { Video } from '../../shared/types.ts';
import { api, buildApiUrl, isApiStreamUrl, resolveMediaUrl } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { useAdConfig, useLikeState } from '../lib/adConfig.tsx';
import { loadShortsTasteProfile, recordShortsInteraction } from '../lib/shortsProfile.ts';
import { InPagePushSlot } from '../components/InPagePushSlot.tsx';
import { ShortsVastAdSlide } from '../components/ShortsVastAdSlide.tsx';

type ShortsFeedItem =
  | { kind: 'short'; short: Video; shortIndex: number; key: string }
  | { kind: 'vast_ad'; adIndex: number; key: string };

function isUnresolvedFikfapUrl(url?: string | null): boolean {
  return /https?:\/\/(?:www\.)?fikfap\.com\/(?:embed|post)\//i.test(url || '');
}

function ShortSlide({
  short,
  active,
  shouldMount,
  muted,
  onToggleMute,
  onLikeUpdate,
  onSignal,
  onBeforeNavigateProfile,
  inpagePushDismissed,
  onDismissInpagePush,
}: {
  short: Video;
  active: boolean;
  shouldMount: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onLikeUpdate: (id: string, likes: number) => void;
  onSignal: (short: Video, signal: ShortsSignal, watchSeconds?: number) => void;
  onBeforeNavigateProfile?: () => void;
  inpagePushDismissed: boolean;
  onDismissInpagePush: () => void;
}) {
  const { navigate } = useRouter();
  const { adConfig, showInterstitialThen } = useAdConfig();
  const { liked, persistLiked } = useLikeState(short.id);
  const [copied, setCopied] = useState(false);
  const [pausedByUser, setPausedByUser] = useState(false);
  const [flashIcon, setFlashIcon] = useState<'play' | 'pause' | null>(null);
  const [likeBurst, setLikeBurst] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(short.duration_seconds || 0);
  const [currentTime, setCurrentTime] = useState(0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState<number | null>(null);
  const [uiVisible, setUiVisible] = useState(true);
  const [titleExpanded, setTitleExpanded] = useState(false);
  const [titleOverflows, setTitleOverflows] = useState(false);
  const [avatarStep, setAvatarStep] = useState(0);

  const [streamUrl, setStreamUrl] = useState(short.playable_url);
  const [directKind, setDirectKind] = useState<'mp4' | 'hls' | null>(
    isDummyMediaUrl(short.playable_url) ? null : inferDirectStreamKind(short.playable_url)
  );
  const [useRelay, setUseRelay] = useState(() => requiresRelayByUrl(short.playable_url));
  const [relayAttempted, setRelayAttempted] = useState(() => requiresRelayByUrl(short.playable_url));
  const [resolveAttempted, setResolveAttempted] = useState(false);
  const [resolvingStream, setResolvingStream] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const pausedByUserRef = useRef(false);
  pausedByUserRef.current = pausedByUser;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const flashTimerRef = useRef<number | null>(null);
  const likeBurstTimerRef = useRef<number | null>(null);
  const tapTimerRef = useRef<number | null>(null);
  const lastTapMsRef = useRef<number>(0);
  const activatedAtRef = useRef<number>(0);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const touchMovedRef = useRef<boolean>(false);
  const uiHideTimerRef = useRef<number | null>(null);
  const scrubbingRef = useRef(false);
  const watchStartMsRef = useRef<number | null>(null);
  const maxTimeRef = useRef<number>(0);
  const completeSentRef = useRef<boolean>(false);
  const replaySentRef = useRef<boolean>(false);
  const lastTimeRef = useRef<number>(0);
  const impressionSentRef = useRef<boolean>(false);

  const attemptAutoPlay = useCallback((el: HTMLVideoElement | null) => {
    if (!el || !activeRef.current || pausedByUserRef.current) return;
    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch((err: unknown) => {
        if (!activeRef.current || pausedByUserRef.current) return;
        const name = (err as { name?: string } | null)?.name;
        // If unmuted autoplay is blocked on slide transition, fall back to muted autoplay so the Short never stalls paused.
        if (name === 'NotAllowedError' && !el.muted) {
          el.muted = true;
          void el.play().catch(() => {});
        }
      });
    }
  }, []);

  const clearUiTimer = useCallback(() => {
    if (uiHideTimerRef.current) {
      window.clearTimeout(uiHideTimerRef.current);
      uiHideTimerRef.current = null;
    }
  }, []);

  const scheduleUiHide = useCallback(() => {
    clearUiTimer();
    uiHideTimerRef.current = window.setTimeout(() => {
      setUiVisible(false);
      setTitleExpanded(false);
    }, 3000);
  }, [clearUiTimer]);

  // Reset expansion when switching Shorts and detect real 1-line title overflow
  useEffect(() => {
    setTitleExpanded(false);
  }, [short.id, active]);

  useEffect(() => {
    const checkOverflow = () => {
      const el = titleRef.current;
      if (!el) {
        setTitleOverflows(false);
        return;
      }
      if (titleExpanded) return;
      const overflows = el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1;
      setTitleOverflows(overflows);
    };
    const raf = window.requestAnimationFrame(checkOverflow);
    window.addEventListener('resize', checkOverflow);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', checkOverflow);
    };
  }, [short.title, active, titleExpanded]);

  useEffect(() => {
    const dummy = isDummyMediaUrl(short.playable_url);
    const needRelay = requiresRelayByUrl(short.playable_url);
    setStreamUrl(short.playable_url);
    setDirectKind(dummy ? null : inferDirectStreamKind(short.playable_url));
    setUseRelay(needRelay);
    setRelayAttempted(needRelay);
    setResolveAttempted(false);
    setResolvingStream(false);
    setPausedByUser(false);
    setFlashIcon(null);
    if (flashTimerRef.current) {
      window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setProgress(0);
    setCurrentTime(0);
    setDuration(short.duration_seconds || 0);
    setIsScrubbing(false);
    setScrubTime(null);
    scrubbingRef.current = false;
    setUiVisible(true);
    setTitleExpanded(false);
    setAvatarStep(0);
    watchStartMsRef.current = null;
    maxTimeRef.current = 0;
    lastTimeRef.current = 0;
    completeSentRef.current = false;
    replaySentRef.current = false;
    impressionSentRef.current = false;
  }, [short.id, short.playable_url, short.duration_seconds]);

  // Stamp slide activation time and clear transient pause/flash state on every slide switch
  useEffect(() => {
    if (active) {
      activatedAtRef.current = Date.now();
      touchMovedRef.current = false;
      setPausedByUser(false);
      setFlashIcon(null);
      if (flashTimerRef.current) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapMsRef.current = 0;
    } else {
      setPausedByUser(false);
      setFlashIcon(null);
      if (flashTimerRef.current) {
        window.clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapMsRef.current = 0;
    }
  }, [active]);

  useEffect(() => {
    if (!active) {
      // Emit leave signal (fast skip vs partial watch) before clearing state
      if (watchStartMsRef.current !== null) {
        const elapsedSec = (Date.now() - watchStartMsRef.current) / 1000;
        const watchedSec = Math.max(maxTimeRef.current, elapsedSec);
        if (!completeSentRef.current) {
          if (elapsedSec > 0.25 && elapsedSec < 2.5 && maxTimeRef.current < 2.5) {
            onSignal(short, 'skip_fast', elapsedSec);
          } else if (watchedSec >= 4.5) {
            onSignal(short, 'watch_partial', watchedSec);
          }
        }
        watchStartMsRef.current = null;
      }
      setPausedByUser(false);
      setFlashIcon(null);
      setTitleExpanded(false);
      setIsScrubbing(false);
      setScrubTime(null);
      scrubbingRef.current = false;
      setUiVisible(true);
      setLikeBurst(false);
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapMsRef.current = 0;
      clearUiTimer();
      return;
    }
    if (watchStartMsRef.current === null) {
      watchStartMsRef.current = Date.now();
    }
    if (!impressionSentRef.current) {
      impressionSentRef.current = true;
      onSignal(short, 'impression', 0);
    }
    if (pausedByUser || titleExpanded || isScrubbing) {
      setUiVisible(true);
      clearUiTimer();
      return;
    }
    if (uiVisible) {
      scheduleUiHide();
    } else {
      clearUiTimer();
    }
    return clearUiTimer;
  }, [active, pausedByUser, titleExpanded, isScrubbing, uiVisible, scheduleUiHide, clearUiTimer, onSignal, short]);

  // Auto-resolve raw HTML/embed page URLs (including fikfap /embed/) or dummy assets into direct HLS/MP4
  const needsClientResolve =
    isDummyMediaUrl(short.playable_url) ||
    isUnresolvedFikfapUrl(short.playable_url) ||
    (!inferDirectStreamKind(short.playable_url) &&
      (short.playable_url === short.original_url ||
        short.provider === 'hls' ||
        short.provider === 'mp4' ||
        short.provider === 'streamable'));

  useEffect(() => {
    if (!active || resolveAttempted || !needsClientResolve) return;
    let cancelled = false;
    setResolveAttempted(true);
    setResolvingStream(true);
    api
      .resolveStream(short.id, true)
      .then((fresh) => {
        if (cancelled) return;
        setStreamUrl(fresh.playable_url);
        setDirectKind(fresh.direct_kind);
        if (fresh.duration_seconds > 0) setDuration(fresh.duration_seconds);
        if (requiresRelayByUrl(fresh.playable_url)) {
          setUseRelay(true);
          setRelayAttempted(true);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setResolvingStream(false);
      });
    return () => {
      cancelled = true;
    };
  }, [active, resolveAttempted, needsClientResolve, short.id]);

  const effectiveKind: 'mp4' | 'hls' | null =
    directKind ||
    (short.provider === 'mp4' || short.provider === 'hls'
      ? inferDirectStreamKind(streamUrl)
      : null);
  const activeSrc = useRelay
    ? buildApiUrl(`/api/videos/${encodeURIComponent(short.id)}/stream`)
    : streamUrl;
  const safeDirect =
    effectiveKind !== null &&
    (isValidHttpsUrl(activeSrc) || (useRelay && isApiStreamUrl(activeSrc)));

  const switchToRelay = useCallback(() => {
    if (relayAttempted) return;
    setRelayAttempted(true);
    setUseRelay(true);
  }, [relayAttempted]);

  // Skip background preloading expired signed URLs until user actually swipes onto them
  const deferInactiveExpired = !active && isExpiredSignedUrl(short.playable_url);

  // Mount HLS for active Short + lightweight 4s preload for next 1 Short (instant swipe, low load)
  useEffect(() => {
    if (!shouldMount || deferInactiveExpired) return;
    if (resolvingStream || (needsClientResolve && !resolveAttempted)) return;
    const el = videoRef.current;
    if (!el || !safeDirect || effectiveKind !== 'hls') return;
    let hls: Hls | null = null;
    let retries = 0;
    const isActiveNow = activeRef.current;
    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        capLevelToPlayerSize: true,
        maxBufferLength: isActiveNow ? 12 : 4,
        maxMaxBufferLength: isActiveNow ? 24 : 6,
        maxBufferSize: isActiveNow ? 14 * 1000 * 1000 : 4 * 1000 * 1000,
        backBufferLength: isActiveNow ? 10 : 0,
        maxBufferHole: 0.5,
        abrBandWidthFactor: 0.85,
        abrEwmaDefaultEstimate: 1_200_000,
        fragLoadingMaxRetry: 4,
        manifestLoadingMaxRetry: 3,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      hlsRef.current = hls;
      hls.loadSource(activeSrc);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        attemptAutoPlay(el);
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal) return;
        if (retries < 1) {
          retries += 1;
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls?.startLoad();
          else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls?.recoverMediaError();
        } else if (!relayAttempted) {
          switchToRelay();
        }
      });
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = activeSrc;
    }
    return () => {
      if (hls) {
        hls.destroy();
        if (hlsRef.current === hls) hlsRef.current = null;
      }
    };
  }, [
    shouldMount,
    deferInactiveExpired,
    resolvingStream,
    needsClientResolve,
    resolveAttempted,
    effectiveKind,
    safeDirect,
    activeSrc,
    relayAttempted,
    switchToRelay,
    attemptAutoPlay,
  ]);

  // Smoothly expand buffer when a preloaded next Short becomes active (no HLS reload)
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls) return;
    if (active) {
      hls.config.maxBufferLength = 12;
      hls.config.maxMaxBufferLength = 24;
      hls.config.maxBufferSize = 14 * 1000 * 1000;
      hls.config.backBufferLength = 10;
    } else {
      hls.config.maxBufferLength = 4;
      hls.config.maxMaxBufferLength = 6;
      hls.config.maxBufferSize = 4 * 1000 * 1000;
      hls.config.backBufferLength = 0;
    }
  }, [active]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (active && !pausedByUser) {
      attemptAutoPlay(el);
      const key = `kv_viewed_${short.id}`;
      try {
        if (window.sessionStorage.getItem(key) !== '1') {
          window.sessionStorage.setItem(key, '1');
          void api.trackView(short.id).catch(() => {});
        }
      } catch {
        // ignore storage error
      }
    } else {
      el.pause();
    }
  }, [active, pausedByUser, short.id, activeSrc, attemptAutoPlay]);

  const handleTogglePlay = () => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      setPausedByUser(false);
      void el.play().catch(() => {});
      setFlashIcon('play');
      setUiVisible(true);
      scheduleUiHide();
    } else {
      setPausedByUser(true);
      el.pause();
      setFlashIcon('pause');
      setUiVisible(true);
      clearUiTimer();
    }
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setFlashIcon(null), 550);
  };

  const triggerLikeBurst = () => {
    setLikeBurst(true);
    if (likeBurstTimerRef.current) window.clearTimeout(likeBurstTimerRef.current);
    likeBurstTimerRef.current = window.setTimeout(() => setLikeBurst(false), 720);
  };

  const handleLikeOnly = async () => {
    triggerLikeBurst();
    setUiVisible(true);
    if (!pausedByUser) scheduleUiHide();
    if (liked) return;
    try {
      const res = await api.toggleLike(short.id, 'like');
      persistLiked(res.liked);
      onLikeUpdate(short.id, res.likes);
      onSignal(short, 'like', maxTimeRef.current);
    } catch {
      // ignore error
    }
  };

  const handleTapScreen = () => {
    // Ignore stray clicks generated during mobile swipe scrolling or immediately after snapping to a slide
    if (!activeRef.current || touchMovedRef.current || Date.now() - activatedAtRef.current < 350) {
      touchMovedRef.current = false;
      return;
    }
    const now = Date.now();
    if (now - lastTapMsRef.current < 260) {
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapMsRef.current = 0;
      void handleLikeOnly();
      return;
    }
    lastTapMsRef.current = now;
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      lastTapMsRef.current = 0;
      if (!activeRef.current || touchMovedRef.current) return;
      handleTogglePlay();
    }, 240);
  };

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (likeBurstTimerRef.current) window.clearTimeout(likeBurstTimerRef.current);
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      clearUiTimer();
    };
  }, [clearUiTimer]);

  const handleLike = async () => {
    scheduleUiHide();
    try {
      const nextSignal: ShortsSignal = liked ? 'unlike' : 'like';
      const res = await api.toggleLike(short.id, liked ? 'unlike' : 'like');
      persistLiked(res.liked);
      onLikeUpdate(short.id, res.likes);
      onSignal(short, nextSignal, maxTimeRef.current);
    } catch {
      // ignore error
    }
  };

  const handleShare = async () => {
    scheduleUiHide();
    const url = `${window.location.origin}/shorts?id=${encodeURIComponent(short.id)}`;
    onSignal(short, 'share', maxTimeRef.current);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const primaryModel = short.models && short.models.length > 0 ? short.models[0] : null;
  const primaryChannel = short.channel || null;
  const avatarCandidates = [
    primaryModel?.avatar_url,
    primaryModel?.fallback_thumbnail_url,
    primaryChannel?.avatar_url,
    primaryChannel?.fallback_thumbnail_url,
    short.thumbnail_url,
  ]
    .map((u) => resolveMediaUrl(u))
    .filter((u): u is string => Boolean(u));
  const activeAvatarSrc = avatarCandidates[avatarStep] || '';
  const hasCreator = Boolean(primaryModel || primaryChannel);
  const showOverlay = uiVisible || pausedByUser;

  return (
    <div className="relative h-full w-full max-w-[480px] mx-auto overflow-hidden sm:rounded-2xl sm:border sm:border-[#242436] bg-black shadow-2xl select-none">
      {!shouldMount ? (
        <img
          src={resolveMediaUrl(short.thumbnail_url)}
          alt={short.title}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain bg-black"
        />
      ) : safeDirect ? (
        <>
          <video
            key={useRelay ? 'relay' : 'direct'}
            ref={(el) => {
              videoRef.current = el;
              el?.setAttribute('referrerpolicy', 'no-referrer');
            }}
            src={effectiveKind === 'mp4' ? activeSrc : undefined}
            poster={short.thumbnail_url}
            autoPlay={active && !pausedByUser}
            loop
            muted={muted}
            playsInline
            preload={active ? 'auto' : 'metadata'}
            onError={switchToRelay}
            onLoadedData={(e) => {
              attemptAutoPlay(e.currentTarget);
            }}
            onCanPlay={(e) => {
              if (e.currentTarget.paused) {
                attemptAutoPlay(e.currentTarget);
              }
            }}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              if (Number.isFinite(el.duration) && el.duration > 0) setDuration(el.duration);
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              if (Number.isFinite(el.duration) && el.duration > 0) {
                setDuration(el.duration);
                const nowSec = el.currentTime;
                if (!scrubbingRef.current) {
                  setCurrentTime(nowSec);
                  setProgress((nowSec / el.duration) * 100);
                  // Track real completion & loop/replay signals for Shorts personalization
                  if (nowSec > maxTimeRef.current) maxTimeRef.current = nowSec;
                  if (
                    active &&
                    !completeSentRef.current &&
                    (nowSec / el.duration >= 0.7 || (el.duration >= 22 && nowSec >= 15))
                  ) {
                    completeSentRef.current = true;
                    onSignal(short, 'watch_complete', nowSec);
                  }
                  if (
                    active &&
                    !replaySentRef.current &&
                    lastTimeRef.current >= el.duration * 0.75 &&
                    nowSec <= 1.2
                  ) {
                    replaySentRef.current = true;
                    onSignal(short, 'replay', el.duration);
                  }
                  lastTimeRef.current = nowSec;
                }
              }
            }}
            className="h-full w-full object-contain bg-black"
          />

          {/* Single tap = Pause/Play, Double tap = Like */}
          <div
            onClick={handleTapScreen}
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) {
                touchStartPosRef.current = { x: t.clientX, y: t.clientY };
                touchMovedRef.current = false;
              }
            }}
            onTouchMove={(e) => {
              const start = touchStartPosRef.current;
              const t = e.touches[0];
              if (start && t) {
                if (Math.abs(t.clientY - start.y) > 8 || Math.abs(t.clientX - start.x) > 8) {
                  touchMovedRef.current = true;
                  if (tapTimerRef.current) {
                    window.clearTimeout(tapTimerRef.current);
                    tapTimerRef.current = null;
                  }
                }
              }
            }}
            role="button"
            tabIndex={0}
            aria-label={pausedByUser ? 'Play short' : 'Pause short'}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleTogglePlay();
              }
            }}
            className="absolute inset-0 cursor-pointer"
          />

          {/* Double-tap / Double-click Heart Like Burst */}
          {likeBurst && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center">
              <Heart className="h-24 w-24 fill-[#E50914] text-[#E50914] drop-shadow-[0_0_24px_rgba(229,9,20,0.75)] animate-ping" />
            </div>
          )}

          {/* Center Play/Pause Button (visible only on active slide when paused or briefly flashing) */}
          <div
            className={`pointer-events-none absolute inset-0 z-10 flex items-center justify-center transition-opacity duration-200 ${
              active && (pausedByUser || flashIcon) ? 'opacity-100' : 'opacity-0'
            }`}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleTogglePlay();
              }}
              aria-label={pausedByUser ? 'Resume short' : 'Pause short'}
              className={`flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-[#09090D]/70 text-white backdrop-blur-md shadow-xl transition-all hover:bg-[#E50914] cursor-pointer ${
                active && (pausedByUser || flashIcon) ? 'pointer-events-auto' : 'pointer-events-none'
              }`}
            >
              {pausedByUser || flashIcon === 'pause' ? (
                <Play className="h-6 w-6 fill-current ml-0.5" />
              ) : (
                <Pause className="h-6 w-6 fill-current" />
              )}
            </button>
          </div>
        </>
      ) : resolvingStream || (isUnresolvedFikfapUrl(streamUrl) && !resolveAttempted) ? (
        <div className="relative h-full w-full bg-black">
          <img
            src={resolveMediaUrl(short.thumbnail_url)}
            alt={short.title}
            referrerPolicy="no-referrer"
            className="h-full w-full object-contain bg-black"
          />
          <div className="absolute inset-0 flex items-center justify-center bg-[#09090D]/30">
            <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/25 border-t-[#E50914]" />
          </div>
        </div>
      ) : isValidHttpsUrl(streamUrl) ? (
        <iframe
          title={short.title}
          src={streamUrl}
          allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox allow-forms"
          className="h-full w-full border-0"
        />
      ) : (
        <img
          src={short.thumbnail_url}
          alt={short.title}
          referrerPolicy="no-referrer"
          className="h-full w-full object-contain bg-black"
        />
      )}

      {/* Auto-hiding Gradient Scrims */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-[#09090D]/70 to-transparent transition-opacity duration-300 ${
          showOverlay ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        className={`pointer-events-none absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#09090D]/95 via-[#09090D]/50 to-transparent transition-opacity duration-300 ${
          showOverlay ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Bottom Auto-Hiding Creator Row (Model + Channel, no dark background bar) & 1-Line Title */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute bottom-5 left-3.5 right-16 z-20 space-y-1.5 transition-opacity duration-300 ${
          showOverlay ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {hasCreator && (
          <div className="inline-flex max-w-full flex-wrap items-center gap-2 py-0.5">
            {activeAvatarSrc ? (
              <img
                src={activeAvatarSrc}
                alt={primaryModel?.name || primaryChannel?.name || 'Creator'}
                referrerPolicy="no-referrer"
                onError={() => setAvatarStep((s) => s + 1)}
                className="h-8 w-8 rounded-full object-cover object-top ring-2 ring-[#E50914]/85 shrink-0 bg-[#1A1A26] shadow-md"
              />
            ) : (
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1A1A26] text-[#F8FAFC] ring-2 ring-[#E50914]/85 shadow-md">
                {primaryModel ? (
                  <User className="h-4 w-4 text-[#F8FAFC]" />
                ) : (
                  <Tv className="h-4 w-4 text-emerald-400" />
                )}
              </span>
            )}
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs leading-tight drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
              {primaryModel && (
                <a
                  href={`/models/${encodeURIComponent(primaryModel.slug)}`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    videoRef.current?.pause();
                    onSignal(short, 'profile_click', maxTimeRef.current);
                    onBeforeNavigateProfile?.();
                    const dest = `/models/${encodeURIComponent(primaryModel.slug)}`;
                    showInterstitialThen(() => navigate(dest));
                  }}
                  className="inline-flex items-center gap-1 font-semibold text-white hover:text-[#E50914] transition-colors truncate max-w-[140px]"
                >
                  <span className="truncate">{primaryModel.name}</span>
                </a>
              )}
              {primaryModel && primaryChannel && (
                <span className="text-white/75" aria-hidden="true">
                  ·
                </span>
              )}
              {primaryChannel && (
                <a
                  href={`/channels/${encodeURIComponent(primaryChannel.slug)}`}
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    videoRef.current?.pause();
                    onSignal(short, 'profile_click', maxTimeRef.current);
                    onBeforeNavigateProfile?.();
                    const dest = `/channels/${encodeURIComponent(primaryChannel.slug)}`;
                    showInterstitialThen(() => navigate(dest));
                  }}
                  className="inline-flex items-center gap-1 font-medium text-emerald-300 hover:text-emerald-200 transition-colors truncate max-w-[140px]"
                >
                  <Tv className="h-3 w-3 shrink-0" />
                  <span className="truncate">{primaryChannel.name}</span>
                </a>
              )}
              <ChevronRight className="h-3.5 w-3.5 text-white/80 shrink-0" />
            </div>
          </div>
        )}

        <div className="space-y-0.5">
          <h2
            ref={titleRef}
            className={`text-sm sm:text-[15px] font-semibold text-white leading-snug drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)] ${
              titleExpanded ? '' : 'line-clamp-1'
            }`}
          >
            {short.title}
          </h2>
          {titleOverflows && (
            <button
              type="button"
              onClick={() => {
                const next = !titleExpanded;
                setTitleExpanded(next);
                if (next) clearUiTimer();
                else scheduleUiHide();
              }}
              className="text-xs font-semibold text-white/90 hover:text-[#E50914] drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] cursor-pointer transition-colors"
            >
              {titleExpanded ? 'less' : 'more'}
            </button>
          )}
        </div>
      </div>

      {/* Persistent In-Page Push / Social Bar anchored directly above Mute/Unmute & Likes (active slide only) */}
      {active && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-[198px] right-2.5 z-20"
        >
          <InPagePushSlot
            enabled={adConfig.inpage_push_enabled}
            code={adConfig.inpage_push_code}
            variant="shorts"
            dismissed={inpagePushDismissed}
            onDismiss={onDismissInpagePush}
          />
        </div>
      )}

      {/* Vertical Right Action Rail (Mute, Like, Share) */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute bottom-5 right-2.5 z-20 flex flex-col items-center gap-3.5 transition-opacity duration-300 ${
          showOverlay ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            scheduleUiHide();
            onToggleMute();
          }}
          aria-label={muted ? 'Unmute short' : 'Mute short'}
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[#09090D]/75 border border-white/15 text-[#F8FAFC] backdrop-blur-md cursor-pointer hover:border-[#E50914] transition-colors"
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>

        <button
          type="button"
          onClick={handleLike}
          aria-label={liked ? 'Unlike short' : 'Like short'}
          className="flex flex-col items-center gap-1 cursor-pointer"
        >
          <span
            className={`flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
              liked
                ? 'bg-[#E50914] border-[#E50914] text-white'
                : 'bg-[#09090D]/75 border-white/15 text-[#F8FAFC] hover:border-[#E50914]'
            }`}
          >
            <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
          </span>
          <span className="text-[11px] font-medium text-[#F8FAFC] tabular-nums drop-shadow">
            {formatCount(short.likes)}
          </span>
        </button>

        <button
          type="button"
          onClick={handleShare}
          aria-label="Share short"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-[#09090D]/75 border border-white/15 text-[#F8FAFC] backdrop-blur-md cursor-pointer hover:border-[#E50914] transition-colors"
        >
          {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Share2 className="h-4 w-4" />}
        </button>
      </div>

      {/* Interactive Scrubbable Red Timeline (drag or tap to seek forward/backward) */}
      {safeDirect && (
        <div
          role="slider"
          aria-label="Seek short timeline"
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.floor(duration))}
          aria-valuenow={Math.floor(scrubTime ?? currentTime)}
          tabIndex={0}
          onClick={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          onPointerDown={(e) => {
            e.stopPropagation();
            const el = videoRef.current;
            const total = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
            if (!total || total <= 0) return;
            scrubbingRef.current = true;
            setIsScrubbing(true);
            setUiVisible(true);
            clearUiTimer();
            e.currentTarget.setPointerCapture(e.pointerId);
            const rect = e.currentTarget.getBoundingClientRect();
            const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const target = pct * total;
            setProgress(pct * 100);
            setScrubTime(target);
            if (el) el.currentTime = target;
            setCurrentTime(target);
          }}
          onPointerMove={(e) => {
            if (!scrubbingRef.current) return;
            e.stopPropagation();
            const el = videoRef.current;
            const total = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
            if (!total || total <= 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const target = pct * total;
            setProgress(pct * 100);
            setScrubTime(target);
            if (el) el.currentTime = target;
            setCurrentTime(target);
          }}
          onPointerUp={(e) => {
            if (!scrubbingRef.current) return;
            e.stopPropagation();
            scrubbingRef.current = false;
            setIsScrubbing(false);
            setScrubTime(null);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
            if (!pausedByUser && !titleExpanded) scheduleUiHide();
          }}
          onPointerCancel={(e) => {
            scrubbingRef.current = false;
            setIsScrubbing(false);
            setScrubTime(null);
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onKeyDown={(e) => {
            const el = videoRef.current;
            const total = el && Number.isFinite(el.duration) && el.duration > 0 ? el.duration : duration;
            if (!el || !total) return;
            if (e.key === 'ArrowRight') {
              e.preventDefault();
              el.currentTime = Math.min(total, el.currentTime + 2);
              setCurrentTime(el.currentTime);
              setProgress((el.currentTime / total) * 100);
            } else if (e.key === 'ArrowLeft') {
              e.preventDefault();
              el.currentTime = Math.max(0, el.currentTime - 2);
              setCurrentTime(el.currentTime);
              setProgress((el.currentTime / total) * 100);
            }
          }}
          className={`group/seek absolute inset-x-0 bottom-0 z-30 flex h-7 cursor-pointer items-end touch-none transition-opacity duration-300 ${
            showOverlay || isScrubbing ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          {isScrubbing && duration > 0 && (
            <span
              className="pointer-events-none absolute -top-6 -translate-x-1/2 rounded-md border border-white/15 bg-[#09090D]/90 px-2 py-0.5 font-mono text-[10px] font-semibold text-white tabular-nums shadow-lg whitespace-nowrap"
              style={{ left: `${Math.max(12, Math.min(88, progress))}%` }}
            >
              {formatDuration(scrubTime ?? currentTime)} / {formatDuration(duration)}
            </span>
          )}
          <div className={`relative w-full bg-white/25 transition-all ${isScrubbing ? 'h-2' : 'h-1.5 group-hover/seek:h-2'}`}>
            <div
              className="h-full bg-[#E50914] transition-none"
              style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
            />
            <span
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#E50914] shadow-md ring-2 ring-white/80 transition-transform ${
                isScrubbing ? 'h-4 w-4 scale-110' : 'h-3 w-3 group-hover/seek:scale-110'
              }`}
              style={{ left: `${Math.min(100, Math.max(0, progress))}%` }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function ShortsPage() {
  const { search, navigate } = useRouter();
  const { adConfig, showBackInterstitialOnceThen } = useAdConfig();
  const handleGoBack = useCallback(() => {
    showBackInterstitialOnceThen(() => {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        navigate('/');
      }
    });
  }, [navigate, showBackInterstitialOnceThen]);
  const params = new URLSearchParams(search);
  const targetId = params.get('id');
  const modelFilter = params.get('model') || '';
  const channelFilter = params.get('channel') || '';
  const isFilteredFeed = Boolean(modelFilter || channelFilter);
  const [shorts, setShorts] = useState<Video[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [loading, setLoading] = useState(true);
  const [inpagePushDismissed, setInpagePushDismissed] = useState(false);

  const shortsVastActive =
    adConfig.shorts_vast_enabled && adConfig.shorts_vast_code.trim().length > 0;
  const shortsVastEveryN = Math.min(20, Math.max(1, Number(adConfig.shorts_vast_every_n || 4)));

  const feedItems = useMemo<ShortsFeedItem[]>(() => {
    const items: ShortsFeedItem[] = [];
    let adCount = 0;
    shorts.forEach((short, i) => {
      items.push({ kind: 'short', short, shortIndex: i, key: short.id });
      if (shortsVastActive && (i + 1) % shortsVastEveryN === 0 && i + 1 < shorts.length) {
        adCount += 1;
        items.push({ kind: 'vast_ad', adIndex: adCount, key: `vast-ad-${adCount}` });
      }
    });
    return items;
  }, [shorts, shortsVastActive, shortsVastEveryN]);

  const activeShortIndex = useMemo(() => {
    const current = feedItems[activeIndex];
    if (current?.kind === 'short') return current.shortIndex;
    for (let i = activeIndex - 1; i >= 0; i -= 1) {
      const prev = feedItems[i];
      if (prev?.kind === 'short') return prev.shortIndex;
    }
    return 0;
  }, [feedItems, activeIndex]);

  const scopeKey = modelFilter
    ? `m_${modelFilter}`
    : channelFilter
      ? `c_${channelFilter}`
      : 'global';

  const feedRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<Array<HTMLDivElement | null>>([]);
  const initialScrolledRef = useRef(false);
  const activeIndexRef = useRef(0);
  const activeShortIndexRef = useRef(0);
  const shortsRef = useRef<Video[]>([]);
  const pendingRestoreIndexRef = useRef<number | null>(null);
  const warmedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    activeIndexRef.current = activeIndex;
  }, [activeIndex]);

  useEffect(() => {
    activeShortIndexRef.current = activeShortIndex;
  }, [activeShortIndex]);

  useEffect(() => {
    shortsRef.current = shorts;
  }, [shorts]);

  // Silently pre-refresh expired tokens for the next 2 Shorts (uses fast ~300ms API on server)
  useEffect(() => {
    if (shorts.length === 0) return;
    let cancelled = false;
    const candidates = [shorts[activeShortIndex + 1], shorts[activeShortIndex + 2]].filter(
      (s): s is Video =>
        Boolean(s) &&
        !warmedIdsRef.current.has(s.id) &&
        (isExpiredSignedUrl(s.playable_url) ||
          isDummyMediaUrl(s.playable_url) ||
          isUnresolvedFikfapUrl(s.playable_url))
    );
    if (candidates.length === 0) return;

    const timer = window.setTimeout(() => {
      void (async () => {
        for (const item of candidates) {
          if (cancelled) return;
          warmedIdsRef.current.add(item.id);
          try {
            const fresh = await api.resolveStream(item.id, true);
            if (cancelled || !isValidHttpsUrl(fresh.playable_url)) continue;
            setShorts((prev) =>
              prev.map((s) =>
                s.id === item.id
                  ? {
                      ...s,
                      playable_url: fresh.playable_url,
                      provider: fresh.provider,
                      duration_seconds:
                        fresh.duration_seconds > 0 ? fresh.duration_seconds : s.duration_seconds,
                    }
                  : s
              )
            );
          } catch {
            // allow retry later on actual swipe
            warmedIdsRef.current.delete(item.id);
          }
        }
      })();
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [activeShortIndex, shorts]);

  const saveReturnSnapshot = useCallback(() => {
    try {
      const list = shortsRef.current;
      const idx = Math.max(0, Math.min(list.length - 1, activeShortIndexRef.current));
      const payload = {
        ids: list.map((s) => s.id),
        activeIndex: idx,
        activeId: list[idx]?.id || null,
        scrollTop: feedRef.current?.scrollTop || 0,
        savedAt: Date.now(),
      };
      window.sessionStorage.setItem(`kv_shorts_snap_${scopeKey}`, JSON.stringify(payload));
      window.sessionStorage.setItem('kv_shorts_restore_scope', scopeKey);
    } catch {
      // ignore storage errors
    }
  }, [scopeKey]);

  useEffect(() => {
    initialScrolledRef.current = false;
    pendingRestoreIndexRef.current = null;
    setLoading(true);
    api
      .getVideos({
        type: 'short',
        model: modelFilter || undefined,
        channel: channelFilter || undefined,
        sort: 'trending',
        limit: 100,
      })
      .then((res) => {
        let restoredFeed: Video[] | null = null;
        let restoredIndex = 0;

        try {
          const restoreScope = window.sessionStorage.getItem('kv_shorts_restore_scope');
          if (restoreScope === scopeKey) {
            window.sessionStorage.removeItem('kv_shorts_restore_scope');
            const rawSnap = window.sessionStorage.getItem(`kv_shorts_snap_${scopeKey}`);
            if (rawSnap) {
              const snap = JSON.parse(rawSnap) as {
                ids?: string[];
                activeIndex?: number;
                activeId?: string | null;
                savedAt?: number;
              };
              const isFresh =
                typeof snap.savedAt === 'number' && Date.now() - snap.savedAt < 30 * 60 * 1000;
              if (isFresh && Array.isArray(snap.ids) && snap.ids.length > 0) {
                const byId = new Map(res.items.map((item) => [item.id, item]));
                const ordered: Video[] = [];
                const placed = new Set<string>();
                for (const id of snap.ids) {
                  const found = byId.get(id);
                  if (found) {
                    ordered.push(found);
                    placed.add(id);
                  }
                }
                for (const item of res.items) {
                  if (!placed.has(item.id)) {
                    ordered.push(item);
                  }
                }
                if (ordered.length > 0) {
                  restoredFeed = ordered;
                  const idIdx = snap.activeId
                    ? ordered.findIndex((s) => s.id === snap.activeId)
                    : -1;
                  restoredIndex =
                    idIdx >= 0
                      ? idIdx
                      : Math.max(0, Math.min(ordered.length - 1, snap.activeIndex || 0));
                }
              }
            }
          }
        } catch {
          // ignore restore error and fall back to fresh ranking
        }

        if (restoredFeed) {
          pendingRestoreIndexRef.current = restoredIndex;
          setShorts(restoredFeed);
          setActiveIndex(restoredIndex);
          activeIndexRef.current = restoredIndex;
          return;
        }

        const profile = loadShortsTasteProfile();
        const rankedFeed = buildSmartShortsFeed(res.items, profile, {
          targetId,
          explorationRate: isFilteredFeed ? 0.35 : 0.28,
          maxConsecutiveCreator: isFilteredFeed ? 999 : 2,
          jitterStrength: 3.4,
        });
        setShorts(rankedFeed);
        setActiveIndex(0);
        activeIndexRef.current = 0;
      })
      .finally(() => setLoading(false));
  }, [targetId, modelFilter, channelFilter, isFilteredFeed, scopeKey]);

  const handleShortSignal = useCallback(
    (short: Video, signal: ShortsSignal, watchSeconds: number = 0) => {
      const updatedProfile = recordShortsInteraction(short, signal, watchSeconds);
      // Dynamically adapt upcoming unseen Shorts in real time on meaningful signals
      if (
        !isFilteredFeed &&
        (signal === 'like' ||
          signal === 'unlike' ||
          signal === 'watch_complete' ||
          signal === 'replay' ||
          signal === 'skip_fast' ||
          signal === 'share' ||
          signal === 'profile_click')
      ) {
        setShorts((prev) =>
          rerankUpcomingShorts(prev, activeShortIndexRef.current, updatedProfile, {
            maxConsecutiveCreator: 2,
          })
        );
      }
    },
    [isFilteredFeed]
  );

  const scrollToSlide = useCallback(
    (index: number, behavior: ScrollBehavior = 'smooth') => {
      const clamped = Math.max(0, Math.min(feedItems.length - 1, index));
      setActiveIndex(clamped);
      const target = slideRefs.current[clamped];
      if (target) {
        target.scrollIntoView({ behavior, block: 'start' });
      }
    },
    [feedItems.length]
  );

  // Jump immediately to restored slide index (returning from Model/Channel profile) or top of feed
  useEffect(() => {
    if (loading || feedItems.length === 0 || initialScrolledRef.current) return;
    initialScrolledRef.current = true;
    const container = feedRef.current;
    if (!container) return;

    const restoreShortIdx = pendingRestoreIndexRef.current;
    pendingRestoreIndexRef.current = null;
    const targetSlideIdx =
      restoreShortIdx !== null
        ? feedItems.findIndex((item) => item.kind === 'short' && item.shortIndex === restoreShortIdx)
        : -1;
    if (targetSlideIdx > 0 && targetSlideIdx < feedItems.length) {
      const targetEl = slideRefs.current[targetSlideIdx];
      const prevBehavior = container.style.scrollBehavior;
      container.style.scrollBehavior = 'auto';
      container.scrollTop = targetEl ? targetEl.offsetTop : targetSlideIdx * container.clientHeight;
      setActiveIndex(targetSlideIdx);
      activeIndexRef.current = targetSlideIdx;
      window.requestAnimationFrame(() => {
        container.style.scrollBehavior = prevBehavior;
      });
    } else {
      container.scrollTop = 0;
    }
  }, [loading, feedItems]);

  // Track which slide (Short or VAST Ad) is currently snapped in view
  useEffect(() => {
    const container = feedRef.current;
    if (!container || feedItems.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idxAttr = entry.target.getAttribute('data-slide-index');
            const parsed = idxAttr ? Number(idxAttr) : -1;
            if (parsed >= 0) {
              bestRatio = entry.intersectionRatio;
              bestIdx = parsed;
            }
          }
        }
        if (bestIdx >= 0 && bestRatio >= 0.55) {
          setActiveIndex(bestIdx);
        }
      },
      { root: container, threshold: [0.55, 0.75, 0.9] }
    );

    slideRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [feedItems]);

  // Keyboard navigation (ArrowDown/ArrowUp/J/K/M)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        scrollToSlide(activeIndex + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        scrollToSlide(activeIndex - 1);
      } else if (e.key === 'm' || e.key === 'M') {
        setMuted((m) => !m);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, scrollToSlide]);

  const handleLikeUpdate = (id: string, likes: number) => {
    setShorts((prev) => prev.map((s) => (s.id === id ? { ...s, likes } : s)));
  };

  // Hide top bar on all viewports; keep 52px mobile bottom nav visible on mobile
  const frameHeightClass = 'h-[calc(100dvh-52px)] md:h-[100dvh]';

  const backButton = (
    <button
      type="button"
      onClick={handleGoBack}
      aria-label="Go back"
      title="Back"
      className="fixed top-3.5 left-3.5 md:top-5 md:left-5 z-50 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/55 text-white backdrop-blur-md shadow-lg transition-colors hover:bg-black/80 hover:border-white/40 cursor-pointer"
    >
      <ArrowLeft className="h-5 w-5" />
    </button>
  );

  if (loading) {
    return (
      <div className={`relative flex ${frameHeightClass} w-full items-center justify-center bg-black sm:p-4`}>
        {backButton}
        <div className="h-full w-full max-w-[480px] sm:rounded-2xl kv-skeleton" />
      </div>
    );
  }

  if (shorts.length === 0) {
    return (
      <div className={`relative flex ${frameHeightClass} w-full items-center justify-center bg-black px-4`}>
        {backButton}
        <div className="w-full max-w-md rounded-2xl border border-[#1F1F2E] bg-[#12121A] p-8 text-center space-y-4 shadow-2xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#E50914]/15 text-[#E50914]">
            <Clapperboard className="h-7 w-7" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-[#F8FAFC]">No Shorts Added Yet</h1>
            <p className="text-sm text-[#94A3B8]">
              New vertical Shorts will appear right here as soon as they are published.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
            <Link
              to="/"
              className="inline-flex items-center gap-2 rounded-lg bg-[#E50914] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors"
            >
              <Home className="h-4 w-4" />
              Back to Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative flex ${frameHeightClass} w-full items-center justify-center bg-black sm:px-6 overflow-hidden`}
    >
      {backButton}
      {/* Vertical Scroll-Snap Feed */}
      <div
        ref={feedRef}
        role="region"
        aria-label="Vertical Shorts feed"
        className="h-full w-full max-w-[480px] overflow-y-auto snap-y snap-mandatory scroll-smooth kv-no-scrollbar overscroll-y-contain"
      >
        {feedItems.map((item, idx) => (
          <div
            key={item.key}
            data-slide-index={idx}
            ref={(el) => {
              slideRefs.current[idx] = el;
            }}
            className="flex h-full w-full snap-start snap-always items-center justify-center sm:py-3"
          >
            {item.kind === 'short' ? (
              <ShortSlide
                short={item.short}
                active={idx === activeIndex}
                shouldMount={
                  item.shortIndex === activeShortIndex ||
                  item.shortIndex === activeShortIndex + 1
                }
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                onLikeUpdate={handleLikeUpdate}
                onSignal={handleShortSignal}
                onBeforeNavigateProfile={saveReturnSnapshot}
                inpagePushDismissed={inpagePushDismissed}
                onDismissInpagePush={() => setInpagePushDismissed(true)}
              />
            ) : (
              <ShortsVastAdSlide
                adIndex={item.adIndex}
                active={idx === activeIndex}
                shouldMount={idx === activeIndex || idx === activeIndex + 1}
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                onSkipNext={() => scrollToSlide(idx + 1)}
                fallbackClickUrl={adConfig.preroll_click_url || adConfig.popup_url_or_code}
              />
            )}
          </div>
        ))}
      </div>

      {/* Desktop Previous/Next Controls */}
      <div className="hidden md:flex flex-col items-center gap-3 ml-6 shrink-0">
        <button
          type="button"
          onClick={() => scrollToSlide(activeIndex - 1)}
          disabled={activeIndex === 0}
          aria-label="Previous short"
          className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#1F1F2E] bg-[#12121A] text-[#F8FAFC] hover:border-[#E50914] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-colors"
        >
          <ChevronUp className="h-5 w-5" />
        </button>
        <span className="text-center font-mono text-xs text-[#94A3B8] tabular-nums">
          {activeIndex + 1}/{feedItems.length}
        </span>
        <button
          type="button"
          onClick={() => scrollToSlide(activeIndex + 1)}
          disabled={activeIndex >= feedItems.length - 1}
          aria-label="Next short"
          className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#1F1F2E] bg-[#12121A] text-[#F8FAFC] hover:border-[#E50914] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-colors"
        >
          <ChevronDown className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
