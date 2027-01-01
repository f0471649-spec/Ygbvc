import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ExternalLink, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';
import type { ShortsVastResolved } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { resolveClientVastTag } from '../lib/clientVast.ts';
import { SandboxedAdFrame } from './AdSlots.tsx';

/**
 * Fixed In-Banner Video (IBV) / Header MP4 Video Banner placed inline
 * between the Shorts shelf and Discover Videos section on the Home screen.
 *
 * Supports VAST Tag URL / raw VAST XML, direct MP4/HLS video URLs,
 * HTML/JS/iframe snippets (sandboxed & proportionally scaled), and direct https:// sponsor links.
 * Silently hides when disabled, empty, no-fill, or on media error.
 */
export function InBannerVideoSlot({
  enabled,
  code,
  className = '',
}: {
  enabled: boolean;
  code: string;
  className?: string;
}) {
  const [resolved, setResolved] = useState<ShortsVastResolved | null>(null);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [naturalRatio, setNaturalRatio] = useState<number>(16 / 9);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const impressionSentRef = useRef(false);

  const trimmedCode = code.trim();
  const isEnabled = enabled && trimmedCode.length > 0;

  useEffect(() => {
    if (!isEnabled) {
      setResolved(null);
      setMediaFailed(false);
      setNaturalRatio(16 / 9);
      impressionSentRef.current = false;
      return;
    }
    let cancelled = false;
    setMediaFailed(false);
    setNaturalRatio(16 / 9);
    impressionSentRef.current = false;

    void (async () => {
      try {
        const serverRes = await api.getIbvAd();
        if (cancelled) return;
        if (serverRes.kind === 'video' || serverRes.kind === 'html') {
          setResolved(serverRes);
          return;
        }
        // Fallback to direct browser VAST fetch when datacenter backend gets no fill / falls back to link
        const clientRes = await resolveClientVastTag(trimmedCode, 'landscape');
        if (cancelled) return;
        if (clientRes && clientRes.kind === 'video') {
          setResolved(clientRes);
          return;
        }
        setResolved(serverRes);
      } catch {
        try {
          const clientRes = await resolveClientVastTag(trimmedCode, 'landscape');
          if (cancelled) return;
          if (clientRes && clientRes.kind === 'video') {
            setResolved(clientRes);
            return;
          }
        } catch {
          // ignore
        }
        if (!cancelled) {
          setResolved({ kind: 'empty', reason: 'Unable to load video banner ad.' });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isEnabled, trimmedCode]);

  // Fire VAST impression tracking pixels once loaded
  useEffect(() => {
    if (!isEnabled || impressionSentRef.current || resolved?.kind !== 'video') return;
    if (!resolved.impression_urls?.length) return;
    impressionSentRef.current = true;
    for (const url of resolved.impression_urls) {
      if (!isValidHttpsUrl(url, false)) continue;
      try {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.src = url;
      } catch {
        // Ignore tracking pixel errors
      }
    }
  }, [isEnabled, resolved]);

  const isVideo =
    isEnabled &&
    resolved?.kind === 'video' &&
    Boolean(resolved.media_url && isValidHttpsUrl(resolved.media_url, true)) &&
    !mediaFailed;
  const mediaKind = resolved?.media_kind || 'mp4';

  // Mount HLS.js when creative is .m3u8
  useEffect(() => {
    if (!isVideo || mediaKind !== 'hls' || !resolved?.media_url) return;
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
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        el.muted = true;
        void el.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) setMediaFailed(true);
      });
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = resolved.media_url;
      el.muted = true;
      void el.play().catch(() => {});
    } else {
      setMediaFailed(true);
    }

    return () => {
      if (hls) hls.destroy();
      hlsRef.current = null;
    };
  }, [isVideo, mediaKind, resolved?.media_url]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !isVideo) return;
    el.muted = muted;
    void el.play().catch(() => {
      // Autoplay blocked silently
    });
  }, [isVideo, muted]);

  if (!isEnabled || !resolved || resolved.kind === 'empty' || (resolved.kind === 'video' && mediaFailed)) {
    return null;
  }

  const safeClickUrl =
    resolved.click_url && isValidHttpsUrl(resolved.click_url, false) ? resolved.click_url : '';
  const isVerticalVideo = naturalRatio < 0.95;

  return (
    <section
      data-testid="ibv-banner-slot"
      aria-label="Featured video banner"
      className={`mx-auto w-full max-w-[1040px] overflow-hidden rounded-none border-y sm:border border-[#1F1F2E] bg-[#12121A] shadow-xl ${className}`.trim()}
    >
      {isVideo && resolved.media_url ? (
        <div className="flex w-full items-center justify-center bg-black">
          <div
            className={`relative overflow-hidden bg-black ${
              isVerticalVideo
                ? 'h-[400px] sm:h-[460px] max-w-full'
                : 'w-full max-w-[780px] max-h-[460px]'
            }`}
            style={{ aspectRatio: String(naturalRatio) }}
          >
            <video
              ref={(el) => {
                videoRef.current = el;
                el?.setAttribute('referrerpolicy', 'no-referrer');
              }}
              src={mediaKind === 'mp4' ? resolved.media_url : undefined}
              autoPlay
              muted={muted}
              loop
              playsInline
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (el.videoWidth > 0 && el.videoHeight > 0) {
                  const ratio = el.videoWidth / el.videoHeight;
                  if (Number.isFinite(ratio) && ratio > 0.25 && ratio < 4) {
                    setNaturalRatio(ratio);
                  }
                }
              }}
              onCanPlay={(e) => {
                const el = e.currentTarget;
                if (el.paused) {
                  el.muted = true;
                  setMuted(true);
                  void el.play().catch(() => {});
                }
              }}
              onError={() => setMediaFailed(true)}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                if (Number.isFinite(el.duration) && el.duration > 0) {
                  setProgress(Math.min(100, (el.currentTime / el.duration) * 100));
                }
              }}
              className="h-full w-full object-contain bg-black"
            />

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Unmute video banner' : 'Mute video banner'}
              className="absolute top-2.5 right-2.5 z-20 inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-[#09090D]/80 text-white hover:border-[#E50914] transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>

            {safeClickUrl && (
              <a
                href={safeClickUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="absolute bottom-3 left-3 z-20 inline-flex items-center gap-1.5 rounded-lg bg-[#E50914]/95 px-3.5 py-2 text-xs md:text-sm font-semibold text-white shadow-lg hover:bg-[#F40612] transition-colors whitespace-nowrap"
              >
                <span>Visit</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}

            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-1 bg-white/20">
              <div className="h-full bg-[#E50914]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        </div>
      ) : resolved.kind === 'html' && resolved.html_code ? (
        <div className="relative h-[250px] sm:h-[280px] w-full bg-[#12121A]">
          <SandboxedAdFrame
            code={resolved.html_code}
            title="Featured video banner"
            className="h-full w-full border-0"
          />
        </div>
      ) : safeClickUrl ? (
        <div className="relative flex h-[96px] w-full items-center justify-center bg-gradient-to-r from-[#12121A] via-[#171722] to-[#1E1117]">
          <Sparkles className="mr-3 h-5 w-5 text-[#E50914]" />
          <a
            href={safeClickUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#E50914] px-5 py-2 text-xs font-semibold text-white hover:bg-[#F40612] transition-colors whitespace-nowrap"
          >
            <span>Visit</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      ) : null}
    </section>
  );
}
