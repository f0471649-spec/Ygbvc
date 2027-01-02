import { useEffect, useMemo, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';

/**
 * Option 2 — Clean circular Notification Icon / Badge style driven by a Direct HTTPS Link.
 * Never injects third-party floating scripts into the page DOM.
 *
 * Placements:
 * - `variant="shorts"`: circular bell badge matching the Shorts Mute/Unmute & Like rail.
 * - `variant="category"`: floating bottom-right circular notification badge on Categories pages.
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

  const directUrl = useMemo(() => {
    const trimmed = code.trim();
    if (!trimmed || /\s/.test(trimmed)) return '';
    if (!isValidHttpsUrl(trimmed, false)) return '';
    if (/\.js(?:$|[?#])/i.test(trimmed)) return '';
    return trimmed;
  }, [code]);

  const isActive = enabled && Boolean(directUrl);
  const isDismissed = controlledDismissed ?? localDismissed;

  useEffect(() => {
    if (variant !== 'category' || !isActive || isDismissed) {
      setEntered(variant === 'shorts');
      return;
    }
    const raf = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(raf);
  }, [variant, isActive, isDismissed]);

  if (!isActive || isDismissed) return null;

  const handleClose = (e: React.MouseEvent) => {
    e.preventDefault();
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
        className="relative inline-flex items-center justify-center"
      >
        <a
          href={directUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label="Open featured offer"
          className="relative flex h-11 w-11 items-center justify-center rounded-full border border-white/25 bg-[#09090D]/80 text-white shadow-xl backdrop-blur-md transition-transform duration-150 hover:scale-105 hover:border-[#E50914]"
        >
          <Bell className="h-5 w-5" />
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 h-2.5 w-2.5 rounded-full bg-[#E50914] ring-2 ring-[#09090D]"
          />
        </a>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close"
          data-testid="inpage-push-shorts-close"
          className="absolute -top-1.5 -right-1.5 flex h-4.5 w-4.5 items-center justify-center rounded-full border border-white/25 bg-[#12121A] text-white/80 hover:bg-[#E50914] hover:text-white transition-colors cursor-pointer"
        >
          <X className="h-2.5 w-2.5" />
        </button>
      </aside>
    );
  }

  return (
    <aside
      data-testid="inpage-push-category"
      aria-label="Featured notification"
      className={`fixed bottom-20 right-4 md:bottom-6 md:right-6 z-40 transition-all duration-300 ease-out ${
        entered ? 'translate-y-0 opacity-100 scale-100' : 'translate-y-4 opacity-0 scale-95'
      }`}
    >
      <div className="relative inline-flex items-center justify-center">
        <a
          href={directUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label="Open featured offer"
          className="relative flex h-13 w-13 items-center justify-center rounded-full border border-[#E50914]/60 bg-[#12121A]/95 text-[#F8FAFC] shadow-2xl backdrop-blur-md transition-transform duration-150 hover:scale-105 hover:border-[#E50914]"
        >
          <Bell className="h-6 w-6 text-[#F8FAFC]" />
          <span
            aria-hidden="true"
            className="absolute top-2.5 right-2.5 flex h-3 w-3 items-center justify-center"
          >
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#E50914] opacity-75" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#E50914] ring-2 ring-[#12121A]" />
          </span>
        </a>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close"
          data-testid="inpage-push-category-close"
          className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-[#2A2A3D] bg-[#09090D] text-[#CBD5E1] hover:bg-[#E50914] hover:border-[#E50914] hover:text-white transition-colors cursor-pointer"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </aside>
  );
}
