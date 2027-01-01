import React, { useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { ExternalLink, Volume2, VolumeX } from 'lucide-react';
import { extractSafeHttpUrlFromCode, isValidHttpsUrl } from '../../shared/logic.ts';
import type { AdSettings, ShortsVastResolved } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { resolveClientVastTag } from '../lib/clientVast.ts';

const SANDBOX_FIT_SCRIPT = `(function(){
  var scheduled = false;
  function parsePx(v){
    if(v == null) return 0;
    var s = String(v).trim();
    if(!s || /%|vw|vh|auto|em|rem/i.test(s)) return 0;
    var n = parseFloat(s);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function fit(){
    scheduled = false;
    var stage = document.getElementById('kv-ad-stage');
    if(!stage) return;
    var vw = window.innerWidth || document.documentElement.clientWidth || 0;
    var vh = window.innerHeight || document.documentElement.clientHeight || 0;
    if(vw < 20 || vh < 20) return;

    var w = 0, h = 0;
    var frames = stage.querySelectorAll('iframe');
    for(var i=0;i<frames.length;i++){
      var f = frames[i];
      var fw = parsePx(f.getAttribute('width')) || parsePx(f.style.width) || f.offsetWidth || 0;
      var fh = parsePx(f.getAttribute('height')) || parsePx(f.style.height) || f.offsetHeight || 0;
      if(fw > w) w = fw;
      if(fh > h) h = fh;
    }

    if(!w || !h){
      var sw = stage.scrollWidth || stage.offsetWidth || 0;
      var sh = stage.scrollHeight || stage.offsetHeight || 0;
      if(sw > w) w = sw;
      if(sh > h) h = sh;
    }

    if(w > 0 && h > 0 && (w > vw + 1 || h > vh + 1)){
      var scale = Math.max(0.25, Math.min(1, vw / w, vh / h));
      stage.style.transform = 'scale(' + scale.toFixed(4) + ')';
    } else {
      stage.style.transform = '';
    }
  }
  function schedule(){
    if(scheduled) return;
    scheduled = true;
    (window.requestAnimationFrame || setTimeout)(fit, 16);
  }
  window.addEventListener('DOMContentLoaded', schedule);
  window.addEventListener('load', schedule);
  window.addEventListener('resize', schedule);
  if(window.ResizeObserver){
    try{ new ResizeObserver(schedule).observe(document.documentElement); }catch(e){}
  }
  if(window.MutationObserver){
    try{
      var obs = new MutationObserver(function(muts){
        for(var i=0;i<muts.length;i++){
          var t = muts[i].target;
          if(t && t.id === 'kv-ad-stage' && muts[i].type === 'attributes') continue;
          schedule();
          return;
        }
      });
      obs.observe(document.documentElement, {childList:true, subtree:true, attributes:true, attributeFilter:['width','height','src','style']});
    }catch(e){}
  }
  [120, 400, 900, 1800, 3200].forEach(function(ms){ setTimeout(schedule, ms); });
})();`;

/**
 * Strictly sandboxed iframe renderer for owner-configured HTML/script banner snippets.
 * Proportionally scales oversized fixed-pixel creatives (e.g. 300x250) down to fit the
 * card without cropping or zooming, and never injects third-party scripts into the main DOM.
 */
export function SandboxedAdFrame({
  code,
  title,
  className = 'w-full h-full border-0',
}: {
  code: string;
  title: string;
  className?: string;
}) {
  const srcDoc = useMemo(() => {
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      *,*::before,*::after{box-sizing:border-box;}
      html,body{margin:0;padding:0;width:100%;height:100%;background:#12121A;color:#F8FAFC;font-family:system-ui,sans-serif;overflow:hidden;display:flex;align-items:center;justify-content:center;}
      #kv-ad-stage{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;transform-origin:center center;max-width:none;max-height:none;}
      #kv-ad-stage img,#kv-ad-stage video{max-width:100vw;max-height:100vh;width:auto;height:auto;object-fit:contain;display:block;}
      #kv-ad-stage iframe{border:0;display:block;}
    </style>
    <script>${SANDBOX_FIT_SCRIPT}<\/script>
  </head>
  <body><div id="kv-ad-stage">${code}</div></body>
</html>`;
  }, [code]);

  return (
    <iframe
      title={title}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      loading="lazy"
      className={className}
    />
  );
}

/**
 * 1. In-Feed Native Ad Thumbnail matching dark premium 16:9 card proportions.
 * Appears strictly after every Nth video card (default 3).
 */
export function InFeedAdCard({
  adIndex,
  code,
  edgeToEdge = false,
}: {
  adIndex: number;
  code: string;
  edgeToEdge?: boolean;
}) {
  const hasRealCode = code.trim().length > 0;
  const directUrl = extractSafeHttpUrlFromCode(code);
  const gradients = [
    'from-[#161622] via-[#12121A] to-[#1E1319]',
    'from-[#131823] via-[#12121A] to-[#1B141D]',
    'from-[#191520] via-[#12121A] to-[#141A22]',
  ];
  const gradient = gradients[(adIndex - 1) % gradients.length];

  return (
    <article
      data-testid="in-feed-ad-card"
      className="group flex flex-col rounded-none bg-[#12121A] overflow-hidden"
      aria-label={`Partner content slot ${adIndex}`}
    >
      <div className={`relative aspect-video w-full overflow-hidden bg-gradient-to-br ${gradient}`}>
        {hasRealCode && !isValidHttpsUrl(code.trim()) ? (
          <SandboxedAdFrame
            code={code}
            title={`Partner content ${adIndex}`}
            className="w-full h-full border-0"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-5 text-center gap-2">
            {directUrl && (
              <a
                href={directUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1.5 rounded-md bg-[#E50914] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#F40612] transition-colors"
              >
                <span>Learn More</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}
      </div>

      <div className={`flex items-start justify-between gap-3 py-1 sm:py-1.5 ${edgeToEdge ? 'px-1.5 sm:px-0' : 'px-0'}`} aria-hidden="true" />
    </article>
  );
}

/**
 * 4. Optional Responsive Banner Slot (Under-player or Footer).
 */
export function BannerAdSlot({
  label,
  code,
  heightClass = 'h-[92px]',
}: {
  label: string;
  code: string;
  heightClass?: string;
}) {
  const hasRealCode = code.trim().length > 0 && !isValidHttpsUrl(code.trim());
  const directUrl = extractSafeHttpUrlFromCode(code);

  return (
    <div
      data-testid="banner-ad-slot"
      className={`relative w-full ${heightClass} overflow-hidden rounded-none border-y sm:border border-[#1F1F2E] bg-[#12121A]`}
      aria-label={label}
    >
      {hasRealCode ? (
        <SandboxedAdFrame code={code} title={label} className="w-full h-full border-0" />
      ) : (
        <div className="flex h-full w-full items-center justify-between gap-4 px-5 bg-gradient-to-r from-[#12121A] via-[#171722] to-[#1A1216]">
          <div className="min-w-0 space-y-0.5">
            <span className="block truncate text-sm font-medium text-[#F8FAFC]">{label}</span>
          </div>
          {directUrl ? (
            <a
              href={directUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-xs font-medium text-[#F8FAFC] hover:border-[#E50914] transition-colors whitespace-nowrap"
            >
              <span>Visit</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : null}
        </div>
      )}
    </div>
  );
}

/**
 * 3. Skippable Pre-Roll Ad Overlay mounted inside the 16:9 player stage
 * BEFORE mounting the actual video or third-party iframe.
 */
export function PrerollAdOverlay({
  config,
  onComplete,
}: {
  config: AdSettings;
  onComplete: () => void;
}) {
  const initialDelay = Math.min(15, Math.max(3, config.preroll_skip_seconds || 8));
  const hasVastCode = Boolean(config.preroll_vast_code && config.preroll_vast_code.trim().length > 0);

  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [muted, setMuted] = useState(true);
  const [progress, setProgress] = useState(0);
  const [vastLoading, setVastLoading] = useState(hasVastCode);
  const [vastResolved, setVastResolved] = useState<ShortsVastResolved | null>(null);
  const [vastFailed, setVastFailed] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const impressionSentRef = useRef(false);
  const loopOffsetRef = useRef(0);
  const onCompleteRef = useRef(onComplete);
  onCompleteRef.current = onComplete;

  useEffect(() => {
    setElapsedSeconds(0);
    setProgress(0);
    loopOffsetRef.current = 0;
  }, [initialDelay, vastResolved?.media_url]);

  // Resolve VAST via the backend first so User-Agent and Referer are preserved across manual
  // 302 wrapper redirects (preventing browser no-referrer Origin: null empty responses) and
  // bypassing client ISP/adblock drops; fall back to direct browser fetch if backend has no fill.
  useEffect(() => {
    if (!hasVastCode) {
      setVastLoading(false);
      setVastResolved(null);
      return;
    }
    let cancelled = false;
    let settled = false;
    setVastLoading(true);
    setVastFailed(false);

    const finishEmpty = () => {
      if (cancelled || settled) return;
      settled = true;
      setVastLoading(false);
      onCompleteRef.current();
    };

    const finishResolved = (res: ShortsVastResolved) => {
      if (cancelled || settled) return;
      settled = true;
      setVastResolved(res);
      setVastLoading(false);
    };

    const safetyTimer = window.setTimeout(finishEmpty, 11000);

    void (async () => {
      try {
        const serverResolved = await api.getPrerollVastAd();
        if (serverResolved.kind !== 'empty') {
          finishResolved(serverResolved);
          return;
        }
        const clientResolved = await resolveClientVastTag(config.preroll_vast_code, 'landscape');
        if (clientResolved && clientResolved.kind === 'video') {
          finishResolved(clientResolved);
          return;
        }
        finishEmpty();
      } catch {
        try {
          const clientResolved = await resolveClientVastTag(config.preroll_vast_code, 'landscape');
          if (clientResolved && clientResolved.kind === 'video') {
            finishResolved(clientResolved);
            return;
          }
        } catch {
          // ignore
        }
        finishEmpty();
      } finally {
        window.clearTimeout(safetyTimer);
      }
    })();

    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
    };
  }, [hasVastCode, config.preroll_vast_code]);

  // Fire VAST impression tracking pixels once loaded
  useEffect(() => {
    if (impressionSentRef.current || vastResolved?.kind !== 'video') return;
    if (!vastResolved.impression_urls?.length) return;
    impressionSentRef.current = true;
    for (const url of vastResolved.impression_urls) {
      if (!isValidHttpsUrl(url, false)) continue;
      try {
        const img = new Image();
        img.referrerPolicy = 'no-referrer';
        img.src = url;
      } catch {
        // Ignore tracking pixel error
      }
    }
  }, [vastResolved]);

  const useVastVideo =
    hasVastCode &&
    vastResolved?.kind === 'video' &&
    Boolean(vastResolved.media_url && isValidHttpsUrl(vastResolved.media_url, true)) &&
    !vastFailed;
  const useVastHtml =
    hasVastCode && vastResolved?.kind === 'html' && Boolean(vastResolved.html_code);
  const useLegacyVideo =
    !hasVastCode &&
    config.preroll_type === 'video' &&
    isValidHttpsUrl(config.preroll_media_url, true);

  const activeVideoUrl = useVastVideo ? vastResolved?.media_url || '' : useLegacyVideo ? config.preroll_media_url : '';
  const activeVideoKind = useVastVideo ? vastResolved?.media_kind || 'mp4' : 'mp4';
  const hasVideoCreative = Boolean(activeVideoUrl);

  const targetDurationSeconds =
    useVastVideo && vastResolved?.duration_seconds && vastResolved.duration_seconds > 0
      ? vastResolved.duration_seconds
      : 0;
  const effectiveSkipSeconds =
    useVastVideo && vastResolved?.skip_after_seconds && vastResolved.skip_after_seconds > 0
      ? vastResolved.skip_after_seconds
      : initialDelay;
  const secondsLeft = Math.max(0, Math.ceil(effectiveSkipSeconds - elapsedSeconds));

  // Wall-clock timer only for non-video creatives (HTML snippets / banner cards).
  // Video creatives advance elapsedSeconds strictly from real media playback progress.
  useEffect(() => {
    if (vastLoading || hasVideoCreative) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [vastLoading, hasVideoCreative]);

  // Mount HLS.js when VAST creative is an .m3u8 playlist
  useEffect(() => {
    if (!useVastVideo || activeVideoKind !== 'hls' || !activeVideoUrl) return;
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
      hls.loadSource(activeVideoUrl);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        el.muted = true;
        void el.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (data.fatal) {
          setVastFailed(true);
          onCompleteRef.current();
        }
      });
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = activeVideoUrl;
      el.muted = true;
      void el.play().catch(() => {});
    } else {
      setVastFailed(true);
      onCompleteRef.current();
    }

    return () => {
      if (hls) hls.destroy();
      hlsRef.current = null;
    };
  }, [useVastVideo, activeVideoKind, activeVideoUrl]);

  const canSkip = !vastLoading && elapsedSeconds >= effectiveSkipSeconds;
  const clickUrl =
    useVastVideo && vastResolved?.click_url && isValidHttpsUrl(vastResolved.click_url, false)
      ? vastResolved.click_url
      : isValidHttpsUrl(config.preroll_click_url, false)
        ? config.preroll_click_url
        : '';

  return (
    <div
      data-testid="preroll-ad-overlay"
      className="relative aspect-video w-full overflow-hidden rounded-none bg-[#0B0B11]"
    >
      {vastLoading ? (
        <div className="flex h-full w-full items-center justify-center bg-[#09090D]">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-[#E50914]" />
        </div>
      ) : hasVideoCreative ? (
        <video
          ref={(el) => {
            videoRef.current = el;
            el?.setAttribute('referrerpolicy', 'no-referrer');
          }}
          src={activeVideoKind === 'mp4' ? activeVideoUrl : undefined}
          autoPlay
          muted={muted}
          playsInline
          onCanPlay={(e) => {
            const el = e.currentTarget;
            if (el.paused && el.currentTime === 0) {
              el.muted = true;
              setMuted(true);
              void el.play().catch(() => {});
            }
          }}
          onEnded={(e) => {
            const el = e.currentTarget;
            const clipDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
            const totalElapsed = loopOffsetRef.current + clipDur;
            if (targetDurationSeconds > 0 && totalElapsed + 0.5 < targetDurationSeconds) {
              loopOffsetRef.current = totalElapsed;
              setElapsedSeconds(totalElapsed);
              el.currentTime = 0;
              void el.play().catch(() => {});
              return;
            }
            onCompleteRef.current();
          }}
          onError={() => {
            if (useVastVideo) {
              setVastFailed(true);
              onCompleteRef.current();
            }
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const totalElapsed = loopOffsetRef.current + el.currentTime;
            setElapsedSeconds(totalElapsed);
            const denom =
              targetDurationSeconds > 0
                ? targetDurationSeconds
                : Number.isFinite(el.duration) && el.duration > 0
                  ? el.duration
                  : 0;
            if (denom > 0) {
              setProgress(Math.min(100, (totalElapsed / denom) * 100));
            }
            if (targetDurationSeconds > 0 && totalElapsed >= targetDurationSeconds) {
              onCompleteRef.current();
            }
          }}
          className="h-full w-full object-contain bg-black"
        />
      ) : useVastHtml && vastResolved?.html_code ? (
        <SandboxedAdFrame
          code={vastResolved.html_code}
          title="Partner Pre-Roll"
          className="h-full w-full border-0"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center bg-gradient-to-br from-[#11111A] via-[#15121B] to-[#1F1016]">
          <h3 className="text-lg md:text-2xl font-semibold text-[#F8FAFC] max-w-md">
            Your feature begins in a moment
          </h3>
        </div>
      )}

      {/* Mute toggle */}
      {hasVideoCreative && (
        <div className="absolute top-3 left-3 z-20 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#09090D]/80 border border-[#1F1F2E] text-[#F8FAFC] hover:bg-[#12121A] cursor-pointer"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        </div>
      )}

      {/* Bottom control bar: Visit CTA + Countdown / Skip button */}
      <div className="absolute inset-x-0 bottom-0 z-20 flex items-center justify-between gap-3 bg-gradient-to-t from-[#09090D]/95 via-[#09090D]/60 to-transparent px-4 py-4">
        {clickUrl ? (
          <a
            href={clickUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F8FAFC]/25 bg-[#12121A]/85 px-4 py-2 text-xs md:text-sm font-medium text-[#F8FAFC] hover:border-[#F8FAFC] transition-colors whitespace-nowrap"
          >
            <span>Visit</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : (
          <span />
        )}

        <button
          type="button"
          data-testid="preroll-skip-btn"
          onClick={canSkip ? onComplete : undefined}
          disabled={!canSkip}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs md:text-sm font-semibold tabular-nums transition-colors whitespace-nowrap ${
            canSkip
              ? 'bg-[#E50914] text-white hover:bg-[#F40612] cursor-pointer'
              : 'bg-[#12121A]/90 text-[#F8FAFC]/90 border border-[#1F1F2E] cursor-not-allowed'
          }`}
        >
          {vastLoading ? 'Loading...' : canSkip ? 'Skip' : `Skip in ${secondsLeft}s`}
        </button>
      </div>

      {/* Slim red progress bar flush at bottom of 16:9 ad frame */}
      {hasVideoCreative && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-1 bg-white/20">
          <div className="h-full bg-[#E50914]" style={{ width: `${progress}%` }} />
        </div>
      )}
    </div>
  );
}
