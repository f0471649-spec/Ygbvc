import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ChevronDown, ExternalLink, Pause, Play, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';
import type { ShortsVastResolved } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

function fireImpressionPixels(urls: string[]): void {
  for (const url of urls) {
    if (!isValidHttpsUrl(url, false)) continue;
    try {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = url;
    } catch {
      // Ignore tracking pixel errors
    }
  }
}

export function ShortsVastAdSlide({
  adIndex,
  active,
  shouldMount,
  muted,
  onToggleMute,
  onSkipNext,
  fallbackClickUrl,
}: {
  adIndex: number;
  active: boolean;
  shouldMount: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onSkipNext: () => void;
  fallbackClickUrl?: string;
}) {
  const [resolved, setResolved] = useState<ShortsVastResolved | null>(null);
  const [loading, setLoading] = useState(false);
  const [pausedByUser, setPausedByUser] = useState(false);
  const [progress, setProgress] = useState(0);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const fetchedRef = useRef(false);
  const impressionSentRef = useRef(false);

  // Fetch a fresh VAST payload once the slide is active or immediately upcoming
  useEffect(() => {
    if (!shouldMount || fetchedRef.current) return;
    fetchedRef.current = true;
    let cancelled = false;
    setLoading(true);
    api
      .getShortsVastAd()
      .then((res) => {
        if (!cancelled) setResolved(res);
      })
      .catch(() => {
        if (!cancelled) setResolved({ kind: 'empty', reason: 'Unable to load ad.' });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [shouldMount]);

  // Fire VAST impression tracking pixels once when the slide becomes visible
  useEffect(() => {
    if (!active || impressionSentRef.current || !resolved) return;
    if (resolved.kind === 'video' && resolved.impression_urls?.length) {
      impressionSentRef.current = true;
      fireImpressionPixels(resolved.impression_urls);
    }
  }, [active, resolved]);

  const isVideo =
    resolved?.kind === 'video' &&
    Boolean(resolved.media_url && isValidHttpsUrl(resolved.media_url, true)) &&
    !mediaFailed;
  const mediaKind = resolved?.media_kind || 'mp4';
  const safeClickUrl =
    resolved?.click_url && isValidHttpsUrl(resolved.click_url, false)
      ? resolved.click_url
      : fallbackClickUrl && isValidHttpsUrl(fallbackClickUrl, false)
        ? fallbackClickUrl
        : '';

  // Mount HLS if VAST creative is an .m3u8 playlist
  useEffect(() => {
    if (!shouldMount || !isVideo || mediaKind !== 'hls' || !resolved?.media_url) return;
    const el = videoRef.current;
    if (!el) return;

    let hls: Hls | null = null;
    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 10,
        maxMaxBufferLength: 20,
      });
      hlsRef.current = hls;
      hls.loadSource(resolved.media_url);
      hls.attachMedia(el);
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) setMediaFailed(true);
      });
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = resolved.media_url;
    } else {
      setMediaFailed(true);
    }

    return () => {
      if (hls) hls.destroy();
      hlsRef.current = null;
    };
  }, [shouldMount, isVideo, mediaKind, resolved?.media_url]);

  const activatedAtRef = useRef(0);
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null);
  const touchMovedRef = useRef(false);

  // Reset pause state whenever sliding onto or away from the ad slide
  useEffect(() => {
    setPausedByUser(false);
    touchMovedRef.current = false;
    if (active) activatedAtRef.current = Date.now();
  }, [active]);

  // Auto-play when snapped into view, pause when scrolled away
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !isVideo) return;
    el.muted = muted;
    if (active && !pausedByUser) {
      void el.play().catch((err: unknown) => {
        const name = (err as { name?: string } | null)?.name;
        if (name === 'NotAllowedError' && !el.muted) {
          el.muted = true;
          void el.play().catch(() => {});
        }
      });
    } else {
      el.pause();
    }
  }, [active, muted, pausedByUser, isVideo]);

  const handleTogglePlay = (skipGuard = false) => {
    if (!skipGuard && (!active || touchMovedRef.current || Date.now() - activatedAtRef.current < 350)) {
      touchMovedRef.current = false;
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) {
      setPausedByUser(false);
      void el.play().catch(() => {});
    } else {
      setPausedByUser(true);
      el.pause();
    }
  };

  const sandboxedHtmlDoc = useMemo(() => {
    if (resolved?.kind !== 'html' || !resolved.html_code) return '';
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      html,body{margin:0;padding:0;width:100%;height:100%;background:#09090D;color:#F8FAFC;font-family:system-ui,sans-serif;overflow:hidden;display:flex;align-items:center;justify-content:center;}
      img,video,iframe{max-width:100%;max-height:100%;}
    </style>
  </head>
  <body>${resolved.html_code}</body>
</html>`;
  }, [resolved?.kind, resolved?.html_code]);

  return (
    <div
      data-testid={`shorts-vast-ad-slide-${adIndex}`}
      className="relative h-full w-full max-w-[480px] mx-auto overflow-hidden sm:rounded-2xl sm:border sm:border-[#242436] bg-[#09090D] shadow-2xl select-none"
    >
      {isVideo && resolved?.media_url ? (
        <>
          <video
            ref={(el) => {
              videoRef.current = el;
              el?.setAttribute('referrerpolicy', 'no-referrer');
            }}
            src={mediaKind === 'mp4' ? resolved.media_url : undefined}
            autoPlay={active && !pausedByUser}
            loop
            muted={muted}
            playsInline
            preload={active ? 'auto' : 'metadata'}
            onLoadedData={(e) => {
              setVideoReady(true);
              if (active && !pausedByUser && e.currentTarget.paused) {
                void e.currentTarget.play().catch(() => {});
              }
            }}
            onCanPlay={(e) => {
              setVideoReady(true);
              if (active && !pausedByUser && e.currentTarget.paused) {
                void e.currentTarget.play().catch(() => {});
              }
            }}
            onPlaying={() => setVideoReady(true)}
            onError={() => setMediaFailed(true)}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              if (Number.isFinite(el.duration) && el.duration > 0) {
                setProgress(Math.min(100, (el.currentTime / el.duration) * 100));
              }
            }}
            className="h-full w-full object-contain bg-black"
          />

          {!videoReady && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/20 border-t-[#E50914]" />
            </div>
          )}

          {/* Tap screen to pause/play (ignores swipe gestures) */}
          <div
            onClick={() => handleTogglePlay(false)}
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
              if (start && t && (Math.abs(t.clientY - start.y) > 8 || Math.abs(t.clientX - start.x) > 8)) {
                touchMovedRef.current = true;
              }
            }}
            role="button"
            tabIndex={0}
            aria-label={pausedByUser ? 'Play sponsored video' : 'Pause sponsored video'}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleTogglePlay(true);
              }
            }}
            className="absolute inset-0 z-10 cursor-pointer"
          />

          {active && pausedByUser && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/25 bg-[#09090D]/70 text-white backdrop-blur-md shadow-xl">
                <Play className="h-6 w-6 fill-current ml-0.5" />
              </span>
            </div>
          )}

          {/* Subtle bottom readability scrim matching real Shorts */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-44 bg-gradient-to-t from-black/85 via-black/40 to-transparent"
          />

          {/* Bottom-left info + CTA */}
          <div className="absolute bottom-5 left-3.5 right-16 z-20 space-y-2.5">
            {resolved.title && (
              <h2 className="line-clamp-2 text-sm sm:text-[15px] font-semibold text-white leading-snug drop-shadow-[0_1px_4px_rgba(0,0,0,0.95)]">
                {resolved.title}
              </h2>
            )}

            {safeClickUrl && (
              <a
                href={safeClickUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E50914] px-4 py-2 text-xs font-semibold text-white shadow-lg transition-colors hover:bg-[#F40612]"
              >
                <span>Learn More</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>

          {/* Right action rail matching real Shorts */}
          <div className="absolute bottom-5 right-2.5 z-20 flex flex-col items-center gap-3.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleMute();
              }}
              aria-label={muted ? 'Unmute ad' : 'Mute ad'}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#09090D]/75 border border-white/15 text-[#F8FAFC] backdrop-blur-md cursor-pointer hover:border-[#E50914] transition-colors"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleTogglePlay(true);
              }}
              aria-label={pausedByUser ? 'Play ad' : 'Pause ad'}
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#09090D]/75 border border-white/15 text-[#F8FAFC] backdrop-blur-md cursor-pointer hover:border-[#E50914] transition-colors"
            >
              {pausedByUser ? <Play className="h-4 w-4 fill-current ml-0.5" /> : <Pause className="h-4 w-4 fill-current" />}
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSkipNext();
              }}
              aria-label="Skip to next short"
              className="flex h-10 w-10 items-center justify-center rounded-full bg-[#09090D]/75 border border-white/15 text-[#F8FAFC] backdrop-blur-md cursor-pointer hover:border-[#E50914] transition-colors"
            >
              <ChevronDown className="h-5 w-5" />
            </button>
          </div>

          {/* Slim red progress line at bottom edge */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-1 bg-white/20">
            <div className="h-full bg-[#E50914]" style={{ width: `${progress}%` }} />
          </div>
        </>
      ) : resolved?.kind === 'html' && sandboxedHtmlDoc ? (
        <div className="relative h-full w-full bg-[#09090D]">
          <iframe
            title={`Featured short ${adIndex}`}
            srcDoc={sandboxedHtmlDoc}
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
            className="h-full w-full border-0"
          />
          <button
            type="button"
            onClick={onSkipNext}
            className="absolute bottom-5 right-3.5 z-30 inline-flex items-center gap-1 rounded-full border border-white/20 bg-[#09090D]/85 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-md shadow-lg cursor-pointer hover:border-[#E50914]"
          >
            <span>Next Short</span>
            <ChevronDown className="h-4 w-4" />
          </button>
        </div>
      ) : loading ? (
        <div className="flex h-full w-full items-center justify-center bg-[#0B0B11]">
          <div className="h-9 w-9 animate-spin rounded-full border-2 border-white/20 border-t-[#E50914]" />
        </div>
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center gap-4 bg-gradient-to-b from-[#11111A] via-[#09090D] to-[#1A0E12] px-6 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E50914]/15 text-[#E50914] border border-[#E50914]/30">
            <Sparkles className="h-6 w-6" />
          </span>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-[#F8FAFC]">Featured</h2>
            <p className="text-xs text-[#94A3B8] max-w-[260px] leading-relaxed">
              {safeClickUrl
                ? 'Check out our featured partner before continuing.'
                : 'Swipe up to continue watching Shorts.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {safeClickUrl && (
              <a
                href={safeClickUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1.5 rounded-full bg-[#E50914] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#F40612] transition-colors"
              >
                <span>Visit</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={onSkipNext}
              className="inline-flex items-center gap-1 rounded-full border border-[#1F1F2E] bg-[#12121A] px-4 py-2.5 text-xs font-medium text-[#F8FAFC] hover:border-[#E50914] cursor-pointer transition-colors"
            >
              <span>Next Short</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
