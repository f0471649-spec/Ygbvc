import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ExternalLink, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';
import type { ShortsVastResolved } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

/**
 * Fixed In-Banner Video (IBV) / Header MP4 Video Banner placed inline
 * between the Shorts shelf and Discover Videos section on the Home screen.
 *
 * Supports VAST Tag URL / raw VAST XML, direct MP4/HLS video URLs,
 * HTML/JS/iframe snippets (sandboxed), and direct https:// sponsor links.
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

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const impressionSentRef = useRef(false);

  const trimmedCode = code.trim();
  const isEnabled = enabled && trimmedCode.length > 0;

  useEffect(() => {
    if (!isEnabled) {
      setResolved(null);
      setMediaFailed(false);
      impressionSentRef.current = false;
      return;
    }
    let cancelled = false;
    setMediaFailed(false);
    api
      .getIbvAd()
      .then((res) => {
        if (!cancelled) setResolved(res);
      })
      .catch(() => {
        if (!cancelled) setResolved({ kind: 'empty', reason: 'Unable to load video banner ad.' });
      });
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
  }, [isVideo, mediaKind, resolved?.media_url]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !isVideo) return;
    el.muted = muted;
    void el.play().catch(() => {
      // Autoplay blocked silently
    });
  }, [isVideo, muted]);

  const sandboxedHtmlDoc = useMemo(() => {
    if (resolved?.kind !== 'html' || !resolved.html_code) return '';
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      html,body{margin:0;padding:0;width:100%;height:100%;background:#12121A;color:#F8FAFC;font-family:system-ui,sans-serif;overflow:hidden;display:flex;align-items:center;justify-content:center;}
      img,video,iframe{max-width:100%;max-height:100%;}
    </style>
  </head>
  <body>${resolved.html_code}</body>
</html>`;
  }, [resolved?.kind, resolved?.html_code]);

  if (!isEnabled || !resolved || resolved.kind === 'empty' || (resolved.kind === 'video' && mediaFailed)) {
    return null;
  }

  const safeClickUrl =
    resolved.click_url && isValidHttpsUrl(resolved.click_url, false) ? resolved.click_url : '';

  return (
    <section
      data-testid="ibv-banner-slot"
      aria-label="Featured video banner"
      className={`mx-auto w-full max-w-[1040px] overflow-hidden rounded-none border-y sm:border border-[#1F1F2E] bg-[#12121A] shadow-xl ${className}`.trim()}
    >
      {isVideo && resolved.media_url ? (
        <div className="flex flex-col md:flex-row">
          <div className="relative h-[180px] sm:h-[210px] md:h-[200px] md:w-[360px] shrink-0 overflow-hidden bg-black">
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
              onError={() => setMediaFailed(true)}
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                if (Number.isFinite(el.duration) && el.duration > 0) {
                  setProgress(Math.min(100, (el.currentTime / el.duration) * 100));
                }
              }}
              className="h-full w-full object-cover bg-black"
            />

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Unmute video banner' : 'Mute video banner'}
              className="absolute top-2.5 right-2.5 inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/20 bg-[#09090D]/80 text-white hover:border-[#E50914] transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/20">
              <div className="h-full bg-[#E50914]" style={{ width: `${progress}%` }} />
            </div>
          </div>

          <div className="flex flex-1 flex-col justify-between gap-3 p-4 md:p-5 bg-gradient-to-r from-[#12121A] via-[#151520] to-[#1A1216]">
            <div className="space-y-1.5">
              <h3 className="line-clamp-1 text-base md:text-lg font-semibold text-[#F8FAFC]">
                {resolved.title || 'Featured Video'}
              </h3>
              <p className="line-clamp-2 text-xs md:text-sm text-[#94A3B8]">
                Watch muted highlights or visit our featured partner.
              </p>
            </div>

            {safeClickUrl && (
              <div>
                <a
                  href={safeClickUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E50914] px-4 py-2 text-xs md:text-sm font-semibold text-white hover:bg-[#F40612] transition-colors"
                >
                  <span>Visit</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </div>
        </div>
      ) : resolved.kind === 'html' && sandboxedHtmlDoc ? (
        <div className="relative h-[160px] sm:h-[200px] w-full bg-[#12121A]">
          <iframe
            title="Featured video banner"
            srcDoc={sandboxedHtmlDoc}
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
            className="h-full w-full border-0"
          />
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 px-5 py-4 bg-gradient-to-r from-[#12121A] via-[#171722] to-[#1E1117]">
          <div className="flex items-center gap-3 min-w-0">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-none border border-[#E50914]/35 bg-[#E50914]/15 text-[#E50914]">
              <Sparkles className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-[#F8FAFC]">
                {resolved.title || 'Featured Partner'}
              </p>
            </div>
          </div>
          {safeClickUrl && (
            <a
              href={safeClickUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#E50914] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F40612] transition-colors whitespace-nowrap"
            >
              <span>Visit</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          )}
        </div>
      )}
    </section>
  );
}
