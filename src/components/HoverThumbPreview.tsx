import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import Hls from 'hls.js';
import { buildApiUrl, resolveMediaUrl } from '../lib/api.ts';
import { ENABLE_THUMB_PREVIEW, supportsVideoPreview } from '../lib/thumbPreview.ts';

const HOVER_INTENT_MS = 160;

// Module-level cache so re-previewing any card starts instantaneously (0ms API wait)
// Hits stay cached; misses expire after 30s so transient errors recover automatically.
const previewUrlCache = new Map<string, { url: string | null; expiresAt: number }>();
const inFlightPreviewFetch = new Map<string, Promise<string | null>>();
const CLIENT_HIT_TTL_MS = 60 * 60 * 1000;
const CLIENT_MISS_TTL_MS = 30 * 1000;

function readClientPreviewCache(videoId: string): { hit: true; url: string | null } | { hit: false } {
  const entry = previewUrlCache.get(videoId);
  if (!entry) return { hit: false };
  if (Date.now() > entry.expiresAt) {
    previewUrlCache.delete(videoId);
    return { hit: false };
  }
  return { hit: true, url: entry.url };
}

// Global single-active-preview coordinator: only ONE card (long video OR short) plays at a time.
// Once started, it keeps looping automatically until another card is previewed (or unmounted).
let activeOwnerId: string | null = null;
const ownerStopCallbacks = new Map<string, () => void>();

function claimActivePreview(ownerId: string, onStop: () => void): void {
  if (activeOwnerId && activeOwnerId !== ownerId) {
    const prevStop = ownerStopCallbacks.get(activeOwnerId);
    ownerStopCallbacks.delete(activeOwnerId);
    activeOwnerId = null;
    if (prevStop) prevStop();
  }
  activeOwnerId = ownerId;
  ownerStopCallbacks.set(ownerId, onStop);
}

function releaseActivePreview(ownerId: string): void {
  ownerStopCallbacks.delete(ownerId);
  if (activeOwnerId === ownerId) {
    activeOwnerId = null;
  }
}

function fetchPreviewUrlOnce(videoId: string): Promise<string | null> {
  const cached = readClientPreviewCache(videoId);
  if (cached.hit) {
    return Promise.resolve(cached.url);
  }
  const existing = inFlightPreviewFetch.get(videoId);
  if (existing) return existing;

  const task = fetch(buildApiUrl(`/api/videos/${encodeURIComponent(videoId)}/preview`))
    .then(async (res) => {
      if (!res.ok) return null;
      const data = (await res.json()) as { preview_url?: unknown };
      return typeof data?.preview_url === 'string' && data.preview_url.startsWith('https://')
        ? data.preview_url
        : null;
    })
    .catch(() => null)
    .then((url) => {
      previewUrlCache.set(videoId, {
        url,
        expiresAt: Date.now() + (url ? CLIENT_HIT_TTL_MS : CLIENT_MISS_TTL_MS),
      });
      inFlightPreviewFetch.delete(videoId);
      return url;
    });

  inFlightPreviewFetch.set(videoId, task);
  return task;
}

/**
 * Video-only hover/slide preview overlay for long videos.
 * - Controlled globally by `ENABLE_THUMB_PREVIEW` in `src/lib/thumbPreview.ts`.
 * - Zero extra requests until the user actually hovers (desktop) or slides horizontally (mobile).
 * - Uses a per-instance unique ID so identical videos in both "Up Next" and "Suggested For You"
 *   never collide or cancel each other's preview.
 * - Keeps playing the muted looping official MP4 preview automatically even after finger lift
 *   or mouse leave, until the user previews another video.
 * - Shows a slim red streaming progress bar flush at the bottom edge of the thumbnail.
 */
export function HoverThumbPreview({
  videoId,
  thumbnailUrl,
  alt,
  className,
  onError,
  children,
}: {
  videoId?: string;
  thumbnailUrl: string;
  alt: string;
  className: string;
  onError: () => void;
  children?: React.ReactNode;
}) {
  const instanceId = useId();
  const canPreview = ENABLE_THUMB_PREVIEW && Boolean(videoId) && supportsVideoPreview(thumbnailUrl);
  const ownerId = `${videoId || thumbnailUrl}::${instanceId}`;

  const [active, setActive] = useState(false);
  const [previewVideoUrl, setPreviewVideoUrl] = useState<string | null>(null);
  const [usedFallbackProxy, setUsedFallbackProxy] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [progressPct, setProgressPct] = useState(0);

  const intentTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchTriggeredRef = useRef(false);
  const videoElRef = useRef<HTMLVideoElement | null>(null);

  const stopProgressLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const clearIntentTimer = useCallback(() => {
    if (intentTimerRef.current !== null) {
      window.clearTimeout(intentTimerRef.current);
      intentTimerRef.current = null;
    }
  }, []);

  const stopAndReleaseVideo = useCallback(() => {
    stopProgressLoop();
    const el = videoElRef.current;
    if (el) {
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // Ignore teardown errors
      }
    }
  }, [stopProgressLoop]);

  const deactivate = useCallback(() => {
    clearIntentTimer();
    stopAndReleaseVideo();
    activeRef.current = false;
    setActive(false);
    setVideoReady(false);
    setPreviewVideoUrl(null);
    setUsedFallbackProxy(false);
    setProgressPct(0);
    releaseActivePreview(ownerId);
  }, [clearIntentTimer, stopAndReleaseVideo, ownerId]);

  useEffect(() => {
    clearIntentTimer();
    stopAndReleaseVideo();
    activeRef.current = false;
    setActive(false);
    setPreviewVideoUrl(null);
    setUsedFallbackProxy(false);
    setVideoReady(false);
    setVideoFailed(false);
    setProgressPct(0);
    return () => {
      clearIntentTimer();
      stopAndReleaseVideo();
      activeRef.current = false;
      releaseActivePreview(ownerId);
    };
  }, [thumbnailUrl, ownerId, clearIntentTimer, stopAndReleaseVideo]);

  // Smoothly update the red progress line while the preview video is playing
  useEffect(() => {
    if (!active || !videoReady) {
      stopProgressLoop();
      return;
    }
    const tick = () => {
      const el = videoElRef.current;
      if (el && Number.isFinite(el.duration) && el.duration > 0) {
        const pct = Math.max(0, Math.min(100, (el.currentTime / el.duration) * 100));
        setProgressPct(pct);
      }
      if (activeRef.current) {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };
    rafRef.current = window.requestAnimationFrame(tick);
    return stopProgressLoop;
  }, [active, videoReady, stopProgressLoop]);

  // If the user's ISP/network silently drops packets to the direct CDN (no fast error event),
  // automatically switch once to the lightweight SSRF-safe preview relay after 3.5s.
  useEffect(() => {
    if (!active || !previewVideoUrl || videoReady || usedFallbackProxy || videoFailed || !videoId) {
      return;
    }
    if (!previewVideoUrl.startsWith('https://')) return;
    const stallTimer = window.setTimeout(() => {
      if (!activeRef.current || activeOwnerId !== ownerId) return;
      setUsedFallbackProxy(true);
      setPreviewVideoUrl(buildApiUrl(`/api/videos/${encodeURIComponent(videoId)}/preview-media`));
    }, 3500);
    return () => window.clearTimeout(stallTimer);
  }, [active, previewVideoUrl, videoReady, usedFallbackProxy, videoFailed, videoId, ownerId]);

  const activatePreview = useCallback(() => {
    if (!canPreview || !videoId || videoFailed) return;

    if (activeRef.current && activeOwnerId === ownerId) return;

    claimActivePreview(ownerId, deactivate);
    activeRef.current = true;
    setActive(true);
    setProgressPct(0);
    setUsedFallbackProxy(false);

    const cached = readClientPreviewCache(videoId);
    if (cached.hit) {
      if (cached.url && activeRef.current) {
        setPreviewVideoUrl(cached.url);
      } else {
        setVideoFailed(true);
        deactivate();
      }
      return;
    }

    void fetchPreviewUrlOnce(videoId).then((url) => {
      if (!activeRef.current || activeOwnerId !== ownerId) return;
      if (url) {
        setPreviewVideoUrl(url);
      } else {
        setVideoFailed(true);
        deactivate();
      }
    });
  }, [canPreview, videoId, videoFailed, ownerId, deactivate]);

  const handleMouseEnter = () => {
    if (!canPreview || videoFailed) return;
    if (activeRef.current && activeOwnerId === ownerId) return;
    clearIntentTimer();
    intentTimerRef.current = window.setTimeout(() => {
      intentTimerRef.current = null;
      activatePreview();
    }, HOVER_INTENT_MS);
  };

  const handleMouseLeave = () => {
    clearIntentTimer();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!canPreview || e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    touchTriggeredRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!canPreview || !touchStartRef.current || touchTriggeredRef.current || e.touches.length !== 1) {
      return;
    }
    const touch = e.touches[0];
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;

    if (Math.abs(dx) < 10 || Math.abs(dy) > Math.abs(dx)) return;
    touchTriggeredRef.current = true;
    activatePreview();
  };

  const handleTouchEnd = () => {
    touchStartRef.current = null;
    touchTriggeredRef.current = false;
  };

  const handleVideoRef = useCallback((el: HTMLVideoElement | null) => {
    videoElRef.current = el;
    if (el) {
      el.setAttribute('referrerpolicy', 'no-referrer');
      el.muted = true;
    }
  }, []);

  const handleVideoReady = () => {
    if (!activeRef.current || activeOwnerId !== ownerId) return;
    setVideoReady(true);
    const el = videoElRef.current;
    if (el && el.paused) {
      void el.play().catch(() => {
        // Ignore transient autoplay rejection
      });
    }
  };

  const handleVideoError = () => {
    // If direct CDN preview is blocked on the user's ISP/network (e.g. xhcdn), retry once via our tiny preview relay
    if (!usedFallbackProxy && videoId && activeRef.current && activeOwnerId === ownerId) {
      setUsedFallbackProxy(true);
      setVideoReady(false);
      setPreviewVideoUrl(buildApiUrl(`/api/videos/${encodeURIComponent(videoId)}/preview-media`));
      return;
    }
    setVideoFailed(true);
    deactivate();
  };

  const shouldMountVideo = active && Boolean(previewVideoUrl) && !videoFailed;

  return (
    <div
      className="relative h-full w-full"
      onMouseEnter={canPreview ? handleMouseEnter : undefined}
      onMouseLeave={canPreview ? handleMouseLeave : undefined}
      onTouchStart={canPreview ? handleTouchStart : undefined}
      onTouchMove={canPreview ? handleTouchMove : undefined}
      onTouchEnd={canPreview ? handleTouchEnd : undefined}
      onTouchCancel={canPreview ? handleTouchEnd : undefined}
    >
      <img
        src={resolveMediaUrl(thumbnailUrl)}
        alt={alt}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={onError}
        className={className}
      />

      {shouldMountVideo && previewVideoUrl && (
        <video
          key={usedFallbackProxy ? 'fallback' : 'direct'}
          ref={handleVideoRef}
          src={previewVideoUrl}
          muted
          loop
          playsInline
          autoPlay
          preload="auto"
          aria-hidden="true"
          onLoadedData={handleVideoReady}
          onCanPlay={handleVideoReady}
          onPlaying={handleVideoReady}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            if (Number.isFinite(el.duration) && el.duration > 0) {
              setProgressPct(Math.max(0, Math.min(100, (el.currentTime / el.duration) * 100)));
            }
          }}
          onError={handleVideoError}
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {children}

      {/* Slim red preview streaming line at bottom of thumbnail */}
      {active && (
        <div
          aria-hidden="true"
          data-testid="preview-progress-bar"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] overflow-hidden bg-white/25"
        >
          {videoReady ? (
            <div
              className="h-full bg-[#E50914] shadow-[0_0_8px_rgba(229,9,20,0.7)]"
              style={{ width: `${progressPct}%` }}
            />
          ) : (
            <div className="h-full w-2/5 animate-pulse bg-[#E50914]/90" />
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Lightweight muted looping preview for vertical Suggested Shorts cards.
 * Shares the exact same `ENABLE_THUMB_PREVIEW` flag and global single-active-preview coordinator.
 */
export function ShortHoverPreview({
  videoId,
  thumbnailUrl,
  alt,
  className,
}: {
  videoId: string;
  thumbnailUrl: string;
  alt: string;
  className: string;
}) {
  const instanceId = useId();
  const canPreview = ENABLE_THUMB_PREVIEW && Boolean(videoId);
  const ownerId = `short:${videoId}::${instanceId}`;

  const [active, setActive] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const [progressPct, setProgressPct] = useState(0);

  const intentTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const activeRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchTriggeredRef = useRef(false);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const stopProgressLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const clearIntentTimer = useCallback(() => {
    if (intentTimerRef.current !== null) {
      window.clearTimeout(intentTimerRef.current);
      intentTimerRef.current = null;
    }
  }, []);

  const destroyStream = useCallback(() => {
    stopProgressLoop();
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy();
      } catch {
        // Ignore teardown errors
      }
      hlsRef.current = null;
    }
    const el = videoElRef.current;
    if (el) {
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // Ignore teardown errors
      }
    }
  }, [stopProgressLoop]);

  const deactivate = useCallback(() => {
    clearIntentTimer();
    destroyStream();
    activeRef.current = false;
    setActive(false);
    setVideoReady(false);
    setProgressPct(0);
    releaseActivePreview(ownerId);
  }, [clearIntentTimer, destroyStream, ownerId]);

  useEffect(() => {
    return () => {
      clearIntentTimer();
      destroyStream();
      activeRef.current = false;
      releaseActivePreview(ownerId);
    };
  }, [ownerId, clearIntentTimer, destroyStream]);

  // Attach lightweight HLS preview only when actively previewing
  useEffect(() => {
    if (!active || !canPreview || videoFailed) return;
    const el = videoElRef.current;
    if (!el) return;

    const src = buildApiUrl(`/api/videos/${encodeURIComponent(videoId)}/stream`);
    let cancelled = false;

    if (Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        capLevelToPlayerSize: true,
        maxBufferLength: 6,
        maxMaxBufferLength: 10,
        maxBufferSize: 5 * 1000 * 1000,
        backBufferLength: 4,
        manifestLoadingMaxRetry: 2,
        fragLoadingMaxRetry: 2,
        xhrSetup: (xhr) => {
          xhr.withCredentials = false;
        },
      });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (cancelled || !activeRef.current) return;
        el.muted = true;
        void el.play().catch(() => {
          if (!cancelled) {
            setVideoFailed(true);
            deactivate();
          }
        });
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (cancelled || !data.fatal) return;
        setVideoFailed(true);
        deactivate();
      });
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = src;
      el.muted = true;
      void el.play().catch(() => {
        if (!cancelled) {
          setVideoFailed(true);
          deactivate();
        }
      });
    } else {
      setVideoFailed(true);
      deactivate();
    }

    return () => {
      cancelled = true;
      if (hlsRef.current) {
        try {
          hlsRef.current.destroy();
        } catch {
          // ignore
        }
        hlsRef.current = null;
      }
    };
  }, [active, canPreview, videoFailed, videoId, deactivate]);

  useEffect(() => {
    if (!active || !videoReady) {
      stopProgressLoop();
      return;
    }
    const tick = () => {
      const el = videoElRef.current;
      if (el && Number.isFinite(el.duration) && el.duration > 0) {
        setProgressPct(Math.max(0, Math.min(100, (el.currentTime / el.duration) * 100)));
      }
      if (activeRef.current) {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };
    rafRef.current = window.requestAnimationFrame(tick);
    return stopProgressLoop;
  }, [active, videoReady, stopProgressLoop]);

  const activatePreview = useCallback(() => {
    if (!canPreview || videoFailed) return;
    if (activeRef.current && activeOwnerId === ownerId) return;
    claimActivePreview(ownerId, deactivate);
    activeRef.current = true;
    setActive(true);
    setProgressPct(0);
  }, [canPreview, videoFailed, ownerId, deactivate]);

  const handleMouseEnter = () => {
    if (!canPreview || videoFailed) return;
    if (activeRef.current && activeOwnerId === ownerId) return;
    clearIntentTimer();
    intentTimerRef.current = window.setTimeout(() => {
      intentTimerRef.current = null;
      activatePreview();
    }, HOVER_INTENT_MS);
  };

  const handleMouseLeave = () => {
    clearIntentTimer();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!canPreview || e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    touchTriggeredRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!canPreview || !touchStartRef.current || touchTriggeredRef.current || e.touches.length !== 1) {
      return;
    }
    const touch = e.touches[0];
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    if (Math.abs(dx) < 10 || Math.abs(dy) > Math.abs(dx)) return;
    touchTriggeredRef.current = true;
    activatePreview();
  };

  const handleTouchEnd = () => {
    touchStartRef.current = null;
    touchTriggeredRef.current = false;
  };

  return (
    <div
      className="relative h-full w-full"
      onMouseEnter={canPreview ? handleMouseEnter : undefined}
      onMouseLeave={canPreview ? handleMouseLeave : undefined}
      onTouchStart={canPreview ? handleTouchStart : undefined}
      onTouchMove={canPreview ? handleTouchMove : undefined}
      onTouchEnd={canPreview ? handleTouchEnd : undefined}
      onTouchCancel={canPreview ? handleTouchEnd : undefined}
    >
      <img
        src={resolveMediaUrl(thumbnailUrl)}
        alt={alt}
        loading="lazy"
        referrerPolicy="no-referrer"
        className={className}
      />

      {active && !videoFailed && (
        <video
          ref={videoElRef}
          muted
          loop
          playsInline
          autoPlay
          aria-hidden="true"
          onLoadedData={() => {
            if (activeRef.current && activeOwnerId === ownerId) {
              setVideoReady(true);
            }
          }}
          onError={() => {
            setVideoFailed(true);
            deactivate();
          }}
          className={`pointer-events-none absolute inset-0 h-full w-full object-cover transition-opacity duration-200 ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}

      {active && (
        <div
          aria-hidden="true"
          data-testid="preview-progress-bar"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[3px] overflow-hidden bg-white/25"
        >
          {videoReady ? (
            <div
              className="h-full bg-[#E50914] shadow-[0_0_8px_rgba(229,9,20,0.7)]"
              style={{ width: `${progressPct}%` }}
            />
          ) : (
            <div className="h-full w-2/5 animate-pulse bg-[#E50914]/90" />
          )}
        </div>
      )}
    </div>
  );
}
