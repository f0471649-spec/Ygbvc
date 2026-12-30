import { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ArrowRight, ExternalLink, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';
import type { ShortsVastResolved } from '../../shared/types.ts';
import { api } from '../lib/api.ts';

/**
 * Full-screen Interstitial Ad modal shown before navigating on:
 * - Shorts model/channel profile clicks
 * - Watch page suggested video clicks
 *
 * Supports HTML/JS/iframe snippets (sandboxed), VAST Tag URL / raw VAST XML,
 * direct MP4/HLS video URLs, and direct https:// sponsor links.
 * Automatically bypasses cleanly if disabled, empty, or no-fill so navigation is never stuck.
 */
export function InterstitialAdOverlay({
  skipSeconds,
  onContinue,
}: {
  skipSeconds: number;
  onContinue: () => void;
}) {
  const initialDelay = Math.min(15, Math.max(0, Number.isFinite(skipSeconds) ? skipSeconds : 5));

  const [loading, setLoading] = useState(true);
  const [resolved, setResolved] = useState<ShortsVastResolved | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(initialDelay);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [mediaFailed, setMediaFailed] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const impressionSentRef = useRef(false);
  const onContinueRef = useRef(onContinue);
  onContinueRef.current = onContinue;

  // Lock background page scroll while interstitial is active
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Fetch fresh interstitial ad creative from backend
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getInterstitialAd()
      .then((res) => {
        if (cancelled) return;
        if (res.kind === 'empty') {
          onContinueRef.current();
          return;
        }
        setResolved(res);
      })
      .catch(() => {
        if (!cancelled) onContinueRef.current();
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Fire VAST impression tracking pixels once loaded
  useEffect(() => {
    if (impressionSentRef.current || resolved?.kind !== 'video') return;
    if (!resolved.impression_urls?.length) return;
    impressionSentRef.current = true;
    for (const url of resolved.impression_urls) {
      if (!isValidHttpsUrl(url, false)) continue;
      try {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.src = url;
      } catch {
        // Ignore tracking errors
      }
    }
  }, [resolved]);

  // Countdown starts once creative is loaded
  useEffect(() => {
    if (loading || secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading, secondsLeft]);

  const isVideo =
    resolved?.kind === 'video' &&
    Boolean(resolved.media_url && isValidHttpsUrl(resolved.media_url, true)) &&
    !mediaFailed;
  const mediaKind = resolved?.media_kind || 'mp4';

  // Mount HLS if creative is .m3u8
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
      });
      hlsRef.current = hls;
      hls.loadSource(resolved.media_url);
      hls.attachMedia(el);
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) {
          setMediaFailed(true);
          onContinueRef.current();
        }
      });
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = resolved.media_url;
    } else {
      setMediaFailed(true);
      onContinueRef.current();
    }

    return () => {
      if (hls) hls.destroy();
      hlsRef.current = null;
    };
  }, [isVideo, mediaKind, resolved?.media_url]);

  const sandboxedHtmlDoc = useMemo(() => {
    if (resolved?.kind !== 'html' || !resolved.html_code) return '';
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      html,body{margin:0;padding:0;width:100%;height:100%;background:#09090D;color:#F8FAFC;font-family:system-ui,sans-serif;overflow:auto;display:flex;align-items:center;justify-content:center;}
      img,video,iframe{max-width:100%;max-height:100%;}
    </style>
  </head>
  <body>${resolved.html_code}</body>
</html>`;
  }, [resolved?.kind, resolved?.html_code]);

  const canClose = !loading && secondsLeft <= 0;
  const safeClickUrl =
    resolved?.click_url && isValidHttpsUrl(resolved.click_url, false) ? resolved.click_url : '';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Partner break overlay"
      data-testid="interstitial-ad-overlay"
      className="fixed inset-0 z-[100] flex flex-col bg-[#09090D]/96 text-[#F8FAFC] backdrop-blur-md"
    >
      {/* Top bar with title + countdown / Continue */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#1F1F2E] bg-[#09090D]/90 px-4 sm:px-6">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate text-xs font-medium text-[#94A3B8]">
            {resolved?.title || ''}
          </span>
        </div>

        <button
          type="button"
          data-testid="interstitial-close-btn"
          disabled={!canClose}
          onClick={canClose ? onContinue : undefined}
          className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold tabular-nums transition-colors whitespace-nowrap ${
            canClose
              ? 'bg-[#E50914] text-white hover:bg-[#F40612] cursor-pointer'
              : 'border border-[#1F1F2E] bg-[#12121A] text-[#CBD5E1] cursor-not-allowed'
          }`}
        >
          {loading ? (
            'Loading...'
          ) : canClose ? (
            <>
              <span>Continue</span>
              <X className="h-3.5 w-3.5" />
            </>
          ) : (
            `Continue in ${secondsLeft}s`
          )}
        </button>
      </header>

      {/* Main full-screen ad stage */}
      <div className="flex flex-1 items-center justify-center overflow-hidden p-3 sm:p-6">
        {loading ? (
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-[#E50914]" />
        ) : isVideo && resolved?.media_url ? (
          <div className="relative flex w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#1F1F2E] bg-black shadow-2xl">
            <div className="relative aspect-video w-full bg-black">
              <video
                ref={(el) => {
                  videoRef.current = el;
                  el?.setAttribute('referrerpolicy', 'no-referrer');
                }}
                src={mediaKind === 'mp4' ? resolved.media_url : undefined}
                autoPlay
                muted={muted}
                playsInline
                onEnded={() => setSecondsLeft(0)}
                onError={() => {
                  setMediaFailed(true);
                  onContinue();
                }}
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
                aria-label={muted ? 'Unmute ad' : 'Mute ad'}
                className="absolute top-3 left-3 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-[#09090D]/80 text-white hover:border-[#E50914] cursor-pointer"
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>

              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/20">
                <div className="h-full bg-[#E50914]" style={{ width: `${progress}%` }} />
              </div>
            </div>

            {safeClickUrl && (
              <div className="flex items-center justify-between gap-3 border-t border-[#1F1F2E] bg-[#12121A] px-4 py-3">
                <p className="truncate text-xs sm:text-sm font-medium text-[#F8FAFC]">
                  {resolved.title || ''}
                </p>
                <a
                  href={safeClickUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#E50914] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F40612] transition-colors"
                >
                  <span>Visit</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
            )}
          </div>
        ) : resolved?.kind === 'html' && sandboxedHtmlDoc ? (
          <div className="h-full w-full max-w-4xl overflow-hidden rounded-2xl border border-[#1F1F2E] bg-[#12121A] shadow-2xl">
            <iframe
              title="Featured break panel"
              srcDoc={sandboxedHtmlDoc}
              sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
              className="h-full w-full border-0"
            />
          </div>
        ) : (
          <div className="w-full max-w-md rounded-2xl border border-[#1F1F2E] bg-[#12121A] p-7 text-center shadow-2xl space-y-5">
            <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-[#E50914]/35 bg-[#E50914]/15 text-[#E50914]">
              <Sparkles className="h-7 w-7" />
            </div>
            <div className="space-y-1.5">
              <h2 className="font-display text-xl font-bold text-[#F8FAFC]">
                Featured Partner
              </h2>
              <p className="text-sm text-[#94A3B8] leading-relaxed">
                Check out our partner, or continue to your page.
              </p>
            </div>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              {safeClickUrl && (
                <a
                  href={safeClickUrl}
                  target="_blank"
                  rel="noopener noreferrer nofollow"
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#E50914] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors"
                >
                  <span>Visit</span>
                  <ExternalLink className="h-4 w-4" />
                </a>
              )}
              <button
                type="button"
                disabled={!canClose}
                onClick={canClose ? onContinue : undefined}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#1F1F2E] bg-[#171722] px-5 py-2.5 text-sm font-semibold text-[#F8FAFC] hover:border-[#E50914] disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <span>{canClose ? 'Continue' : `Wait ${secondsLeft}s`}</span>
                {canClose && <ArrowRight className="h-4 w-4" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
