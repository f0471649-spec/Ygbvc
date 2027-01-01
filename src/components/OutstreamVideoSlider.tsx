import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ExternalLink, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';
import type { ShortsVastResolved } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

/**
 * Out-Stream Video Slider rendered in the bottom-right corner on:
 * - Home screen (`/`)
 * - Channel profile pages (`/channels/:slug`)
 * - Model / creator profile pages (`/models/:slug`)
 *
 * Slides up smoothly, auto-plays muted, supports VAST Tag URL / raw VAST XML,
 * direct MP4/HLS video URLs, HTML/JS snippets (sandboxed), and direct https:// links.
 * Silently hides if disabled, empty, no-fill, or dismissed.
 */
export function OutstreamVideoSlider({
  enabled,
  code,
  visible,
}: {
  enabled: boolean;
  code: string;
  visible: boolean;
}) {
  const [resolved, setResolved] = useState<ShortsVastResolved | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [slidIn, setSlidIn] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const impressionSentRef = useRef(false);
  const fetchedKeyRef = useRef<string>('');

  const trimmedCode = code.trim();
  const canFetch = enabled && trimmedCode.length > 0 && visible && !dismissed;

  useEffect(() => {
    if (!canFetch) return;
    const key = trimmedCode;
    if (fetchedKeyRef.current === key && resolved) return;
    fetchedKeyRef.current = key;
    let cancelled = false;
    setMediaFailed(false);

    api
      .getOutstreamAd()
      .then((res) => {
        if (cancelled) return;
        setResolved(res);
      })
      .catch(() => {
        if (!cancelled) setResolved({ kind: 'empty', reason: 'Unable to load out-stream ad.' });
      });

    return () => {
      cancelled = true;
    };
  }, [canFetch, trimmedCode, resolved]);

  // Reset fetched cache if admin code changes
  useEffect(() => {
    if (fetchedKeyRef.current && fetchedKeyRef.current !== trimmedCode) {
      fetchedKeyRef.current = '';
      impressionSentRef.current = false;
      setResolved(null);
      setDismissed(false);
    }
  }, [trimmedCode]);

  const hasCreative = Boolean(
    canFetch &&
      resolved &&
      resolved.kind !== 'empty' &&
      !(resolved.kind === 'video' && mediaFailed)
  );

  // Trigger smooth slide-up entrance when creative is ready
  useEffect(() => {
    if (!hasCreative) {
      setSlidIn(false);
      return;
    }
    const timer = window.setTimeout(() => setSlidIn(true), 60);
    return () => window.clearTimeout(timer);
  }, [hasCreative]);

  // Fire VAST impression tracking pixels once visible
  useEffect(() => {
    if (!hasCreative || impressionSentRef.current || resolved?.kind !== 'video') return;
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
  }, [hasCreative, resolved]);

  const isVideo =
    hasCreative &&
    resolved?.kind === 'video' &&
    Boolean(resolved.media_url && isValidHttpsUrl(resolved.media_url, true)) &&
    !mediaFailed;
  const mediaKind = resolved?.media_kind || 'mp4';

  // Mount HLS.js when creative is an .m3u8 playlist
  useEffect(() => {
    if (!isVideo || mediaKind !== 'hls' || !resolved?.media_url) return;
    const el = videoRef.current;
    if (!el) return;

    let hls: Hls | null = null;
    if (Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 8,
        maxMaxBufferLength: 16,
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

  // Keep muted state in sync and autoplay whenever active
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
      html,body{margin:0;padding:0;width:100%;height:100%;background:#09090D;color:#F8FAFC;font-family:system-ui,sans-serif;overflow:hidden;display:flex;align-items:center;justify-content:center;}
      img,video,iframe{max-width:100%;max-height:100%;}
    </style>
  </head>
  <body>${resolved.html_code}</body>
</html>`;
  }, [resolved?.kind, resolved?.html_code]);

  if (!hasCreative || !resolved) return null;

  const safeClickUrl =
    resolved.click_url && isValidHttpsUrl(resolved.click_url, false) ? resolved.click_url : '';

  return (
    <aside
      data-testid="outstream-video-slider"
      aria-label="Out-stream sponsored video ad"
      className={`fixed bottom-16 right-3 md:bottom-5 md:right-5 z-40 w-[264px] sm:w-[300px] overflow-hidden rounded-xl border border-[#242436] bg-[#12121A] text-[#F8FAFC] shadow-2xl transition-all duration-500 ease-out ${
        slidIn ? 'translate-y-0 opacity-100' : 'translate-y-8 opacity-0 pointer-events-none'
      }`}
    >
      {/* Top overlay controls inside video slider */}
      <div className="relative">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-center justify-end gap-2 bg-gradient-to-b from-black/80 via-black/35 to-transparent px-2.5 pt-2 pb-4">
          <div className="pointer-events-auto flex items-center gap-1">
            {isVideo && (
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                aria-label={muted ? 'Unmute video' : 'Mute video'}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/20 bg-[#09090D]/85 text-white hover:border-[#E50914] transition-colors cursor-pointer"
              >
                {muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
              </button>
            )}
            <button
              type="button"
              data-testid="outstream-close-btn"
              onClick={() => setDismissed(true)}
              aria-label="Close video slider"
              className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/20 bg-[#09090D]/85 text-white hover:border-[#E50914] transition-colors cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {isVideo && resolved.media_url ? (
          <div className="relative aspect-video w-full bg-black">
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
              className="h-full w-full object-contain bg-black"
            />
            {safeClickUrl && (
              <a
                href={safeClickUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="absolute bottom-2 left-2 z-20 inline-flex items-center gap-1 rounded-md bg-[#E50914]/95 px-2.5 py-1 text-[10px] font-semibold text-white shadow-md hover:bg-[#F40612] transition-colors"
              >
                <span>Visit</span>
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            )}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/20">
              <div className="h-full bg-[#E50914]" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : resolved.kind === 'html' && sandboxedHtmlDoc ? (
          <div className="aspect-video w-full bg-[#09090D]">
            <iframe
              title="Featured video slider"
              srcDoc={sandboxedHtmlDoc}
              sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
              className="h-full w-full border-0"
            />
          </div>
        ) : (
          <div className="relative flex aspect-video w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#161622] via-[#12121A] to-[#231015] px-4 text-center">
            <Sparkles className="h-6 w-6 text-[#E50914]" />
            {safeClickUrl && (
              <a
                href={safeClickUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1 rounded-md bg-[#E50914] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#F40612] transition-colors"
              >
                <span>Visit</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
