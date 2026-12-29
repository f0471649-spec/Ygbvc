import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  evaluatePopunderTrigger,
  extractSafeHttpUrlFromCode,
  markPopunderFired,
} from '../../shared/logic.ts';
import type { AdSettings } from '../../shared/types.ts';
import { api } from './api.ts';

export const DEFAULT_AD_CONFIG: AdSettings = {
  id: 1,
  native_enabled: true,
  native_every_n: 3,
  native_ad_code: '',
  popup_enabled: true,
  popup_mode: 'once_per_session',
  popup_url_or_code: '',
  preroll_enabled: false,
  preroll_skip_seconds: 5,
  preroll_type: 'banner',
  preroll_media_url: '',
  preroll_click_url: '',
  banner_under_player_enabled: true,
  banner_under_player_code: '',
  banner_footer_enabled: false,
  banner_footer_code: '',
  block_youtube_shorts: true,
  updated_at: new Date().toISOString(),
};

interface AdContextValue {
  adConfig: AdSettings;
  refreshAdConfig: () => Promise<void>;
  /**
   * Triggers the configured popunder/direct-link at most ONCE per session
   * (or once per video, depending on Admin config) strictly on video card click.
   * Never traps or blocks navigation even if popups are blocked by the browser.
   */
  triggerVideoClickPopunder: (videoId: string) => void;
  lastPopunderNotice: string | null;
  dismissPopunderNotice: () => void;
}

const AdContext = createContext<AdContextValue>({
  adConfig: DEFAULT_AD_CONFIG,
  refreshAdConfig: async () => {},
  triggerVideoClickPopunder: () => {},
  lastPopunderNotice: null,
  dismissPopunderNotice: () => {},
});

export function AdConfigProvider({ children }: { children: React.ReactNode }) {
  const [adConfig, setAdConfig] = useState<AdSettings>(DEFAULT_AD_CONFIG);
  const [lastPopunderNotice, setLastPopunderNotice] = useState<string | null>(null);

  const refreshAdConfig = useCallback(async () => {
    try {
      const cfg = await api.getAdConfig();
      setAdConfig(cfg);
    } catch {
      // Keep safe defaults silently if offline
    }
  }, []);

  useEffect(() => {
    void refreshAdConfig();
  }, [refreshAdConfig]);

  const triggerVideoClickPopunder = useCallback(
    (videoId: string) => {
      try {
        const result = evaluatePopunderTrigger(adConfig, videoId, window.sessionStorage);
        if (!result.shouldFire) return;
        markPopunderFired(result.storageKey, window.sessionStorage);

        const targetUrl = extractSafeHttpUrlFromCode(adConfig.popup_url_or_code);
        if (targetUrl) {
          // Open non-blocking sponsor tab if a real Adsterra direct/popunder URL is configured.
          const anchor = document.createElement('a');
          anchor.href = targetUrl;
          anchor.target = '_blank';
          anchor.rel = 'noopener noreferrer nofollow';
          anchor.style.display = 'none';
          document.body.appendChild(anchor);
          anchor.click();
          document.body.removeChild(anchor);
        } else {
          // Preview mode notice: clearly shows the one-time trigger fired without blocking playback.
          setLastPopunderNotice(
            adConfig.popup_mode === 'once_per_video'
              ? 'One-time sponsor popunder slot fired for this video.'
              : 'One-time session sponsor popunder slot fired (won’t repeat this session).'
          );
          window.setTimeout(() => setLastPopunderNotice(null), 3500);
        }
      } catch {
        // Never disrupt user navigation
      }
    },
    [adConfig]
  );

  const dismissPopunderNotice = useCallback(() => setLastPopunderNotice(null), []);

  return (
    <AdContext.Provider
      value={{
        adConfig,
        refreshAdConfig,
        triggerVideoClickPopunder,
        lastPopunderNotice,
        dismissPopunderNotice,
      }}
    >
      {children}
      {lastPopunderNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 right-4 z-50 md:bottom-5 flex items-center gap-3 rounded-lg border border-[#1F1F2E] bg-[#12121A]/95 px-4 py-2.5 text-xs text-[#94A3B8] backdrop-blur-md shadow-2xl"
        >
          <span className="inline-block rounded bg-[#E50914]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F8FAFC]">
            Ad Preview
          </span>
          <span>{lastPopunderNotice}</span>
          <button
            type="button"
            onClick={dismissPopunderNotice}
            aria-label="Dismiss ad preview notice"
            className="text-[#94A3B8] hover:text-[#F8FAFC] transition-colors cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}
    </AdContext.Provider>
  );
}

export function useAdConfig(): AdContextValue {
  return useContext(AdContext);
}

export function useLikeState(videoId: string) {
  const key = `kv_liked_${videoId}`;
  const [liked, setLiked] = useState(() => {
    try {
      return window.localStorage.getItem(key) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      setLiked(window.localStorage.getItem(key) === '1');
    } catch {
      setLiked(false);
    }
  }, [key]);

  const persistLiked = useCallback(
    (next: boolean) => {
      setLiked(next);
      try {
        if (next) window.localStorage.setItem(key, '1');
        else window.localStorage.removeItem(key);
      } catch {
        // ignore storage quota errors
      }
    },
    [key]
  );

  return { liked, persistLiked };
}
