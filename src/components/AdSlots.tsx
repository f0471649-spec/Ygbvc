import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Volume2, VolumeX } from 'lucide-react';
import { extractSafeHttpUrlFromCode, isValidHttpsUrl } from '../../shared/logic.ts';
import type { AdSettings } from '../../shared/types.ts';

/**
 * Strictly sandboxed iframe renderer for owner-configured Adsterra HTML/script snippets.
 * Never injects third-party scripts into the main React DOM.
 */
function SandboxedAdFrame({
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
      html,body{margin:0;padding:0;background:#12121A;color:#F8FAFC;font-family:system-ui,sans-serif;overflow:hidden;display:flex;align-items:center;justify-content:center;min-height:100vh;}
    </style>
  </head>
  <body>${code}</body>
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
}: {
  adIndex: number;
  code: string;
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
      className="group flex flex-col rounded-xl bg-[#12121A] border border-[#1F1F2E] overflow-hidden"
      aria-label={`Sponsored content slot ${adIndex}`}
    >
      <div className={`relative aspect-video w-full overflow-hidden bg-gradient-to-br ${gradient}`}>
        {hasRealCode && !isValidHttpsUrl(code.trim()) ? (
          <SandboxedAdFrame
            code={code}
            title={`Sponsored native ad ${adIndex}`}
            className="w-full h-full border-0"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center px-5 text-center gap-1.5">
            <p className="text-sm font-semibold text-[#F8FAFC]">
              Native Ad Slot #{adIndex}
            </p>
            <p className="text-xs text-[#94A3B8] max-w-[230px] leading-relaxed">
              Sponsored placement space.
            </p>
            {directUrl && (
              <a
                href={directUrl}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-[#E50914] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#F40612] transition-colors"
              >
                <span>Learn More</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        )}

        {/* Clear corner Ad indicator */}
        <span className="pointer-events-none absolute top-2.5 left-2.5 rounded bg-[#09090D]/88 border border-[#1F1F2E] px-2 py-0.5 text-[10px] font-semibold text-[#F8FAFC]">
          Ad
        </span>
      </div>

      <div className="flex items-start justify-between gap-3 p-3.5">
        <div className="min-w-0">
          <p className="truncate text-[14px] font-semibold text-[#F8FAFC]">
            Partner Spotlight
          </p>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Adsterra Native Placement
          </p>
        </div>
        <span className="shrink-0 rounded-full border border-[#E50914]/35 bg-[#E50914]/12 px-2 py-0.5 text-[10px] font-medium text-[#F8FAFC]">
          Sponsored
        </span>
      </div>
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
      className={`relative w-full ${heightClass} overflow-hidden rounded-xl border border-[#1F1F2E] bg-[#12121A]`}
      aria-label={label}
    >
      {hasRealCode ? (
        <SandboxedAdFrame code={code} title={label} className="w-full h-full border-0" />
      ) : (
        <div className="flex h-full w-full items-center justify-between gap-4 px-5 bg-gradient-to-r from-[#12121A] via-[#171722] to-[#1A1216]">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2">
              <span className="rounded bg-[#E50914]/15 border border-[#E50914]/30 px-1.5 py-0.5 text-[10px] font-semibold text-[#F8FAFC]">
                Ad
              </span>
              <span className="truncate text-sm font-medium text-[#F8FAFC]">{label}</span>
            </div>
            <p className="truncate text-xs text-[#94A3B8]">
              Sponsored banner placement.
            </p>
          </div>
          {directUrl ? (
            <a
              href={directUrl}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-xs font-medium text-[#F8FAFC] hover:border-[#E50914] transition-colors whitespace-nowrap"
            >
              <span>Visit Sponsor</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          ) : (
            <span className="shrink-0 rounded-md border border-[#1F1F2E] px-2.5 py-1 text-[11px] text-[#94A3B8] whitespace-nowrap">
              Placeholder
            </span>
          )}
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
  const initialDelay = Math.min(15, Math.max(3, config.preroll_skip_seconds || 5));
  const [secondsLeft, setSecondsLeft] = useState(initialDelay);
  const [muted, setMuted] = useState(true);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    setSecondsLeft(initialDelay);
  }, [initialDelay]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [secondsLeft]);

  const canSkip = secondsLeft <= 0;
  const clickUrl = isValidHttpsUrl(config.preroll_click_url) ? config.preroll_click_url : '';
  const hasVideoCreative =
    config.preroll_type === 'video' && isValidHttpsUrl(config.preroll_media_url, true);

  return (
    <div
      data-testid="preroll-ad-overlay"
      className="relative aspect-video w-full overflow-hidden rounded-xl border border-[#1F1F2E] bg-[#0B0B11]"
    >
      {hasVideoCreative ? (
        <video
          ref={videoRef}
          src={config.preroll_media_url}
          autoPlay
          muted={muted}
          playsInline
          onEnded={onComplete}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center bg-gradient-to-br from-[#11111A] via-[#15121B] to-[#1F1016]">
          <span className="mb-3 inline-flex items-center rounded-full border border-[#E50914]/40 bg-[#E50914]/15 px-3 py-0.5 text-[11px] font-semibold text-[#F8FAFC]">
            Sponsored Pre-Roll
          </span>
          <h3 className="text-lg md:text-2xl font-semibold text-[#F8FAFC] max-w-md">
            Your feature begins in a moment
          </h3>
          <p className="mt-2 text-xs md:text-sm text-[#94A3B8] max-w-md">
            Sponsored content will play here shortly.
          </p>
        </div>
      )}

      {/* Subtle top-left Ad label */}
      <div className="absolute top-3 left-3 flex items-center gap-2">
        <span className="rounded bg-[#09090D]/85 border border-[#1F1F2E] px-2 py-0.5 text-[11px] font-semibold text-[#F8FAFC]">
          Ad
        </span>
        {hasVideoCreative && (
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? 'Unmute ad audio' : 'Mute ad audio'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[#09090D]/80 border border-[#1F1F2E] text-[#F8FAFC] hover:bg-[#12121A] cursor-pointer"
          >
            {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>
        )}
      </div>

      {/* Bottom control bar: Visit Sponsor CTA + Countdown / Skip Ad button */}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 bg-gradient-to-t from-[#09090D]/95 via-[#09090D]/60 to-transparent px-4 py-4">
        {clickUrl ? (
          <a
            href={clickUrl}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#F8FAFC]/25 bg-[#12121A]/85 px-4 py-2 text-xs md:text-sm font-medium text-[#F8FAFC] hover:border-[#F8FAFC] transition-colors whitespace-nowrap"
          >
            <span>Visit Sponsor</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        ) : (
          <span className="text-xs text-[#94A3B8]">Sponsor Link Ready</span>
        )}

        <button
          type="button"
          onClick={canSkip ? onComplete : undefined}
          disabled={!canSkip}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs md:text-sm font-semibold tabular-nums transition-colors whitespace-nowrap ${
            canSkip
              ? 'bg-[#E50914] text-white hover:bg-[#F40612] cursor-pointer'
              : 'bg-[#12121A]/90 text-[#F8FAFC]/90 border border-[#1F1F2E] cursor-not-allowed'
          }`}
        >
          {canSkip ? 'Skip Ad' : `Skip Ad in ${secondsLeft}s`}
        </button>
      </div>
    </div>
  );
}
