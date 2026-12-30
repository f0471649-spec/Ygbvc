import { useEffect, useMemo, useState } from 'react';
import { Bell, ExternalLink, X } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';

/**
 * In-Page Push / Social Bar slot supporting both:
 * - HTML/JS/script ad network snippets (strictly sandboxed iframe)
 * - Direct https:// sponsor URLs (Cinema Dark notification-style card)
 *
 * Placements:
 * - `variant="shorts"`: compact card placed directly above the Shorts Mute/Unmute & Like rail.
 * - `variant="category"`: floating bottom-right notification bar on every Categories page.
 */
export function InPagePushSlot({
  enabled,
  code,
  variant,
  dismissed: controlledDismissed,
  onDismiss,
}: {
  enabled: boolean;
  code: string;
  variant: 'shorts' | 'category';
  dismissed?: boolean;
  onDismiss?: () => void;
}) {
  const [localDismissed, setLocalDismissed] = useState(false);
  const [entered, setEntered] = useState(variant === 'shorts');

  const trimmed = code.trim();
  const isActive = enabled && trimmed.length > 0;
  const isDismissed = controlledDismissed ?? localDismissed;

  useEffect(() => {
    if (variant !== 'category' || !isActive || isDismissed) {
      setEntered(variant === 'shorts');
      return;
    }
    const raf = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(raf);
  }, [variant, isActive, isDismissed]);

  const isPlainHttpsLink = useMemo(
    () => trimmed.length > 0 && !/\s/.test(trimmed) && isValidHttpsUrl(trimmed, false),
    [trimmed]
  );

  const srcDoc = useMemo(() => {
    if (!isActive || isPlainHttpsLink) return '';
    const bg = variant === 'shorts' ? '#09090D' : '#12121A';
    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      html,body{margin:0;padding:0;width:100%;height:100%;background:${bg};color:#F8FAFC;font-family:system-ui,sans-serif;overflow:hidden;display:flex;align-items:center;justify-content:center;}
      img,iframe,video{max-width:100%;max-height:100%;}
      a{color:#F8FAFC;}
    </style>
  </head>
  <body>${trimmed}</body>
</html>`;
  }, [isActive, isPlainHttpsLink, trimmed, variant]);

  if (!isActive || isDismissed) return null;

  const handleClose = (e: React.MouseEvent) => {
    e.stopPropagation();
    setLocalDismissed(true);
    onDismiss?.();
  };

  if (variant === 'shorts') {
    return (
      <aside
        data-testid="inpage-push-shorts"
        aria-label="Featured notification"
        onClick={(e) => e.stopPropagation()}
        className={`${isPlainHttpsLink ? 'w-[84px]' : 'w-[116px]'} overflow-hidden rounded-xl border border-white/20 bg-[#09090D]/90 text-[#F8FAFC] backdrop-blur-md shadow-xl`}
      >
        <div className="flex items-center justify-end gap-1 border-b border-white/10 bg-black/55 px-1.5 py-0.5">
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close"
            data-testid="inpage-push-shorts-close"
            className="inline-flex h-4 w-4 items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white cursor-pointer"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>

        {isPlainHttpsLink ? (
          <a
            href={trimmed}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="flex flex-col items-center gap-1.5 px-1.5 py-2 text-center hover:bg-white/5 transition-colors"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#E50914]/20 text-[#E50914]">
              <Bell className="h-3 w-3" />
            </span>
            <span className="inline-flex items-center gap-0.5 rounded-full bg-[#E50914] px-2 py-0.5 text-[9px] font-semibold text-white">
              Open
              <ExternalLink className="h-2.5 w-2.5" />
            </span>
          </a>
        ) : (
          <iframe
            title="Featured Shorts panel"
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
            className="h-[78px] w-full border-0 bg-[#09090D]"
          />
        )}
      </aside>
    );
  }

  return (
    <aside
      data-testid="inpage-push-category"
      aria-label="Featured notification"
      className={`fixed bottom-16 right-3 md:bottom-5 md:right-5 z-40 w-[276px] sm:w-[320px] overflow-hidden rounded-xl border border-[#242436] bg-[#12121A]/96 text-[#F8FAFC] shadow-2xl backdrop-blur-md transition-all duration-300 ease-out ${
        entered ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
      }`}
    >
      <div className="flex items-center justify-end gap-2 border-b border-[#1F1F2E] bg-[#0B0B11]/90 px-3 py-1">
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close"
          data-testid="inpage-push-category-close"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[#94A3B8] hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {isPlainHttpsLink ? (
        <a
          href={trimmed}
          target="_blank"
          rel="noopener noreferrer nofollow"
          className="flex items-center gap-3 p-3 hover:bg-white/[0.03] transition-colors"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#E50914]/30 bg-[#E50914]/15 text-[#E50914]">
            <Bell className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[#F8FAFC]">
              Featured Offer
            </p>
            <p className="mt-0.5 line-clamp-1 text-[11px] text-[#94A3B8]">
              Tap to explore our partner link.
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#E50914] px-2.5 py-1.5 text-[11px] font-semibold text-white">
            <span>Visit</span>
            <ExternalLink className="h-3 w-3" />
          </span>
        </a>
      ) : (
        <iframe
          title="Featured category panel"
          srcDoc={srcDoc}
          sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
          className="h-[100px] w-full border-0 bg-[#12121A]"
        />
      )}
    </aside>
  );
}
