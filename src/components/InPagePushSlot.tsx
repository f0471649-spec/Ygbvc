import { useEffect, useMemo, useState } from 'react';
import { Bell, ExternalLink, X } from 'lucide-react';
import { isValidHttpsUrl } from '../../shared/logic.ts';

const INJECTED_ATTR = 'data-kv-inpage-push';
const executedPushKeys = new Set<string>();
const mountedPushCounts = new Map<string, number>();

function hashSnippet(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function normalizeScriptSrc(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  return isValidHttpsUrl(candidate, false) ? candidate : null;
}

function isSafeScriptAttr(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower.startsWith('data-')) return true;
  return (
    lower === 'async' ||
    lower === 'defer' ||
    lower === 'type' ||
    lower === 'crossorigin' ||
    lower === 'referrerpolicy' ||
    lower === 'integrity' ||
    lower === 'charset'
  );
}

/**
 * Safely parses and mounts owner-configured In-Page Push / Social Bar scripts
 * directly into document.body (floating mode) so network notification/icon layouts
 * render at their real size instead of being trapped inside a tiny iframe box.
 * Deduplicated across repeated mounts (e.g. multiple Shorts slides).
 */
function mountFloatingPushSnippet(snippet: string, key: string): void {
  if (typeof document === 'undefined' || executedPushKeys.has(key)) return;
  executedPushKeys.add(key);

  const parser = new DOMParser();
  const doc = parser.parseFromString(snippet, 'text/html');

  // Mount safe non-script container nodes (e.g. network target <div>s) if provided
  const topNodes = Array.from(doc.body.childNodes);
  for (const node of topNodes) {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style' || tag === 'iframe') continue;
      if (tag === 'div' || tag === 'span' || tag === 'ins' || tag === 'aside') {
        const clone = document.createElement(tag);
        for (const attr of Array.from(el.attributes)) {
          const lower = attr.name.toLowerCase();
          if (lower.startsWith('on') || lower === 'srcdoc') continue;
          if (lower === 'id' || lower === 'class' || lower === 'style' || lower.startsWith('data-')) {
            clone.setAttribute(attr.name, attr.value);
          }
        }
        clone.setAttribute(INJECTED_ATTR, key);
        document.body.appendChild(clone);
      }
    }
  }

  // Re-create and execute each <script> tag directly on document.body
  const scripts = Array.from(doc.querySelectorAll('script'));
  for (const srcScript of scripts) {
    const scriptEl = document.createElement('script');
    scriptEl.setAttribute(INJECTED_ATTR, key);

    const rawSrc = srcScript.getAttribute('src');
    if (rawSrc !== null) {
      const safeSrc = normalizeScriptSrc(rawSrc);
      if (!safeSrc) continue;
      scriptEl.src = safeSrc;
      scriptEl.async = srcScript.hasAttribute('defer') ? false : true;
    }

    for (const attr of Array.from(srcScript.attributes)) {
      if (attr.name.toLowerCase() === 'src') continue;
      if (isSafeScriptAttr(attr.name)) {
        scriptEl.setAttribute(attr.name, attr.value);
      }
    }

    if (rawSrc === null) {
      const inlineCode = (srcScript.textContent || '').trim();
      if (!inlineCode) continue;
      scriptEl.textContent = inlineCode;
    }

    document.body.appendChild(scriptEl);
  }
}

/**
 * In-Page Push / Social Bar slot supporting both:
 * - HTML/JS/script ad network snippets: mounted directly in floating mode (no tiny box)
 * - Direct https:// sponsor URLs: Cinema Dark notification-style card/button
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

  const isPlainHttpsLink = useMemo(
    () => trimmed.length > 0 && !/\s/.test(trimmed) && isValidHttpsUrl(trimmed, false),
    [trimmed]
  );

  const snippetKey = useMemo(
    () => (isActive && !isPlainHttpsLink ? hashSnippet(trimmed) : ''),
    [isActive, isPlainHttpsLink, trimmed]
  );

  // Floating script mode: run once directly on document.body (deduplicated across slides)
  useEffect(() => {
    if (!isActive || isPlainHttpsLink || isDismissed || !snippetKey) return;
    mountedPushCounts.set(snippetKey, (mountedPushCounts.get(snippetKey) || 0) + 1);
    mountFloatingPushSnippet(trimmed, snippetKey);
    return () => {
      const next = Math.max(0, (mountedPushCounts.get(snippetKey) || 1) - 1);
      if (next === 0) {
        mountedPushCounts.delete(snippetKey);
      } else {
        mountedPushCounts.set(snippetKey, next);
      }
    };
  }, [isActive, isPlainHttpsLink, isDismissed, snippetKey, trimmed]);

  useEffect(() => {
    if (variant !== 'category' || !isActive || isDismissed || !isPlainHttpsLink) {
      setEntered(variant === 'shorts');
      return;
    }
    const raf = window.requestAnimationFrame(() => setEntered(true));
    return () => window.cancelAnimationFrame(raf);
  }, [variant, isActive, isDismissed, isPlainHttpsLink]);

  if (!isActive || isDismissed) return null;

  // Script-based In-Page Push networks render their own floating notification/icon overlay
  if (!isPlainHttpsLink) return null;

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
        className="w-[84px] overflow-hidden rounded-xl border border-white/20 bg-[#09090D]/90 text-[#F8FAFC] backdrop-blur-md shadow-xl"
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
    </aside>
  );
}
