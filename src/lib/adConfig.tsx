import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  BACK_INTERSTITIAL_SESSION_KEY,
  shouldFireBackInterstitialOnce,
} from '../../shared/adPlacement.ts';
import {
  evaluatePopunderTrigger,
  extractSafeHttpUrlFromCode,
  markPopunderFired,
} from '../../shared/logic.ts';
import type { AdSettings } from '../../shared/types.ts';
import { api } from './api.ts';
import { InterstitialAdOverlay } from '../components/InterstitialAdOverlay.tsx';

export const DEFAULT_AD_CONFIG: AdSettings = {
  id: 1,
  native_enabled: true,
  native_every_n: 3,
  native_ad_code: '',
  popup_enabled: true,
  popup_mode: 'once_per_session',
  popup_url_or_code: '',
  preroll_enabled: false,
  preroll_skip_seconds: 8,
  preroll_type: 'banner',
  preroll_media_url: '',
  preroll_click_url: '',
  preroll_vast_code: '',
  banner_under_player_enabled: true,
  banner_under_player_code: '',
  banner_footer_enabled: false,
  banner_footer_code: '',
  block_youtube_shorts: true,
  shorts_vast_enabled: false,
  shorts_vast_every_n: 4,
  shorts_vast_code: '',
  interstitial_enabled: false,
  interstitial_skip_seconds: 5,
  interstitial_code: '',
  inpage_push_enabled: false,
  inpage_push_code: '',
  outstream_enabled: false,
  outstream_code: '',
  ibv_enabled: false,
  ibv_code: '',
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
  /**
   * Opens the full-screen Interstitial Ad before executing `action` when enabled.
   * Calls `action()` immediately when interstitial ads are disabled or unconfigured.
   */
  showInterstitialThen: (action: () => void) => void;
  /**
   * Shows the full-screen Interstitial Ad at most ONCE per session when the user
   * clicks an in-app Back button (Shorts / Watch). Never hijacks native browser history.
   */
  showBackInterstitialOnceThen: (action: () => void) => void;
  lastPopunderNotice: string | null;
  dismissPopunderNotice: () => void;
}

const AdContext = createContext<AdContextValue>({
  adConfig: DEFAULT_AD_CONFIG,
  refreshAdConfig: async () => {},
  triggerVideoClickPopunder: () => {},
  showInterstitialThen: (action) => action(),
  showBackInterstitialOnceThen: (action) => action(),
  lastPopunderNotice: null,
  dismissPopunderNotice: () => {},
});

export function AdConfigProvider({ children }: { children: React.ReactNode }) {
  const [adConfig, setAdConfig] = useState<AdSettings>(DEFAULT_AD_CONFIG);
  const [lastPopunderNotice, setLastPopunderNotice] = useState<string | null>(null);
  const [interstitialSeq, setInterstitialSeq] = useState<number>(0);
  const pendingInterstitialActionRef = React.useRef<(() => void) | null>(null);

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

  const showInterstitialThen = useCallback(
    (action: () => void) => {
      if (!adConfig.interstitial_enabled || !adConfig.interstitial_code.trim()) {
        action();
        return;
      }
      pendingInterstitialActionRef.current = action;
      setInterstitialSeq((s) => s + 1);
    },
    [adConfig.interstitial_enabled, adConfig.interstitial_code]
  );

  const showBackInterstitialOnceThen = useCallback(
    (action: () => void) => {
      try {
        if (!shouldFireBackInterstitialOnce(adConfig, window.sessionStorage)) {
          action();
          return;
        }
        window.sessionStorage.setItem(BACK_INTERSTITIAL_SESSION_KEY, '1');
      } catch {
        action();
        return;
      }
      pendingInterstitialActionRef.current = action;
      setInterstitialSeq((s) => s + 1);
    },
    [adConfig]
  );

  const handleInterstitialContinue = useCallback(() => {
    const nextAction = pendingInterstitialActionRef.current;
    pendingInterstitialActionRef.current = null;
    setInterstitialSeq(0);
    if (nextAction) nextAction();
  }, []);

  return (
    <AdContext.Provider
      value={{
        adConfig,
        refreshAdConfig,
        triggerVideoClickPopunder,
        showInterstitialThen,
        showBackInterstitialOnceThen,
        lastPopunderNotice,
        dismissPopunderNotice,
      }}
    >
      {children}
      {interstitialSeq > 0 && (
        <InterstitialAdOverlay
          key={interstitialSeq}
          skipSeconds={adConfig.interstitial_skip_seconds}
          onContinue={handleInterstitialContinue}
        />
      )}
      {lastPopunderNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 right-4 z-50 md:bottom-5 flex items-center gap-3 rounded-lg border border-[#1F1F2E] bg-[#12121A]/95 px-4 py-2.5 text-xs text-[#94A3B8] backdrop-blur-md shadow-2xl"
        >
          <span className="inline-block rounded bg-[#E50914]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F8FAFC]">
            Notice
          </span>
          <span>{lastPopunderNotice}</span>
          <button
            type="button"
            onClick={dismissPopunderNotice}
            aria-label="Dismiss notice"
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
