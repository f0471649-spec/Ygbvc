import React, { useState } from 'react';
import type { AdSettings, PopupMode, PrerollType } from '../../../shared/types.ts';
import { api } from '../../lib/api.ts';

export function AdsSettingsTab({
  initialConfig,
  onSaved,
}: {
  initialConfig: AdSettings;
  onSaved: (next: AdSettings) => void;
}) {
  const [form, setForm] = useState({
    native_enabled: initialConfig.native_enabled,
    native_every_n: initialConfig.native_every_n,
    native_ad_code: initialConfig.native_ad_code,
    popup_enabled: initialConfig.popup_enabled,
    popup_mode: initialConfig.popup_mode as PopupMode,
    popup_url_or_code: initialConfig.popup_url_or_code,
    preroll_enabled: initialConfig.preroll_enabled,
    preroll_skip_seconds: initialConfig.preroll_skip_seconds || 8,
    preroll_type: initialConfig.preroll_type as PrerollType,
    preroll_media_url: initialConfig.preroll_media_url,
    preroll_click_url: initialConfig.preroll_click_url,
    preroll_vast_code: initialConfig.preroll_vast_code || '',
    banner_under_player_enabled: initialConfig.banner_under_player_enabled,
    banner_under_player_code: initialConfig.banner_under_player_code,
    banner_footer_enabled: initialConfig.banner_footer_enabled,
    banner_footer_code: initialConfig.banner_footer_code,
    block_youtube_shorts: initialConfig.block_youtube_shorts,
    shorts_vast_enabled: initialConfig.shorts_vast_enabled,
    shorts_vast_every_n: initialConfig.shorts_vast_every_n || 4,
    shorts_vast_code: initialConfig.shorts_vast_code || '',
    interstitial_enabled: initialConfig.interstitial_enabled,
    interstitial_skip_seconds: initialConfig.interstitial_skip_seconds ?? 5,
    interstitial_code: initialConfig.interstitial_code || '',
    inpage_push_enabled: initialConfig.inpage_push_enabled,
    inpage_push_code: initialConfig.inpage_push_code || '',
    outstream_enabled: initialConfig.outstream_enabled,
    outstream_code: initialConfig.outstream_code || '',
    ibv_enabled: initialConfig.ibv_enabled,
    ibv_code: initialConfig.ibv_code || '',
  });

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const updated = await api.updateAdConfig(form);
      onSaved(updated);
      setMessage('Adsterra monetization and Shorts policy settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* 1. In-Feed Native Ads */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">1. In-Feed Native Ad Card</h3>
            <p className="text-xs text-[#94A3B8]">
              Renders a Sponsored card after every N video thumbnails across all grids and Watch suggestions.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={form.native_enabled}
              onChange={(e) => setForm((f) => ({ ...f, native_enabled: e.target.checked }))}
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-4">
          <div className="space-y-1.5">
            <label htmlFor="native-every-n" className="block text-xs font-medium text-[#CBD5E1]">
              Insert after every N
            </label>
            <input
              id="native-every-n"
              type="number"
              min={1}
              max={12}
              value={form.native_every_n}
              onChange={(e) =>
                setForm((f) => ({ ...f, native_every_n: Math.max(1, Number(e.target.value) || 3) }))
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] tabular-nums focus:border-[#E50914] focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="native-code" className="block text-xs font-medium text-[#CBD5E1]">
              Adsterra Native Banner Script / Direct URL
            </label>
            <textarea
              id="native-code"
              rows={3}
              value={form.native_ad_code}
              onChange={(e) => setForm((f) => ({ ...f, native_ad_code: e.target.value }))}
              placeholder="Paste live Adsterra Native Banner script/HTML container (rendered inside a sandboxed iframe)"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 2. One-Time Click Popunder */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">2. One-Time Click Popunder</h3>
            <p className="text-xs text-[#94A3B8]">
              Triggers strictly on video thumbnail click once per session or once per video without blocking playback.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={form.popup_enabled}
              onChange={(e) => setForm((f) => ({ ...f, popup_enabled: e.target.checked }))}
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[220px_1fr] gap-4">
          <div className="space-y-1.5">
            <label htmlFor="popup-mode" className="block text-xs font-medium text-[#CBD5E1]">
              Frequency Mode
            </label>
            <select
              id="popup-mode"
              value={form.popup_mode}
              onChange={(e) => setForm((f) => ({ ...f, popup_mode: e.target.value as PopupMode }))}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            >
              <option value="once_per_session">Once per session (default)</option>
              <option value="once_per_video">Once per video</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="popup-url" className="block text-xs font-medium text-[#CBD5E1]">
              Adsterra Smartlink / Popunder HTTPS URL
            </label>
            <input
              id="popup-url"
              type="text"
              value={form.popup_url_or_code}
              onChange={(e) => setForm((f) => ({ ...f, popup_url_or_code: e.target.value }))}
              placeholder="https://your-adsterra-direct-link.com/..."
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 3. Skippable Pre-Roll Overlay */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">3. Skippable Pre-Roll Ad (Inside Player)</h3>
            <p className="text-xs text-[#94A3B8]">
              Plays inside the 16:9 stage after clicking Play and BEFORE mounting the video or third-party iframe.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={form.preroll_enabled}
              onChange={(e) => setForm((f) => ({ ...f, preroll_enabled: e.target.checked }))}
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="preroll-type" className="block text-xs font-medium text-[#CBD5E1]">
              Pre-Roll Creative Type
            </label>
            <select
              id="preroll-type"
              value={form.preroll_type}
              onChange={(e) => setForm((f) => ({ ...f, preroll_type: e.target.value as PrerollType }))}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            >
              <option value="banner">Banner / Direct Link Card</option>
              <option value="video">MP4 Video Creative</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="preroll-skip" className="block text-xs font-medium text-[#CBD5E1]">
              Skip Delay (3–15 seconds)
            </label>
            <input
              id="preroll-skip"
              type="number"
              min={3}
              max={15}
              value={form.preroll_skip_seconds}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  preroll_skip_seconds: Math.min(15, Math.max(3, Number(e.target.value) || 8)),
                }))
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] tabular-nums focus:border-[#E50914] focus:outline-none"
            />
          </div>
          <div className="space-y-1.5 md:col-span-2">
            <label htmlFor="preroll-vast-code" className="block text-xs font-medium text-[#CBD5E1]">
              VAST Tag URL / Raw VAST XML / Direct Video URL / Ad Snippet (Recommended — Skippable)
            </label>
            <textarea
              id="preroll-vast-code"
              data-testid="preroll-vast-code"
              rows={3}
              value={form.preroll_vast_code}
              onChange={(e) => setForm((f) => ({ ...f, preroll_vast_code: e.target.value }))}
              placeholder="https://example.com/vast.xml  OR  <VAST version=&quot;3.0&quot;>...</VAST>  OR  https://cdn.example.com/ad.mp4"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <p className="text-[11px] text-[#94A3B8]">
              When filled, automatically plays the VAST video ad inside the 16:9 player before each video and unlocks Skip Ad after the countdown above (default 8 seconds).
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="preroll-media" className="block text-xs font-medium text-[#CBD5E1]">
              Sponsor MP4 Media URL (optional)
            </label>
            <input
              id="preroll-media"
              type="text"
              value={form.preroll_media_url}
              onChange={(e) => setForm((f) => ({ ...f, preroll_media_url: e.target.value }))}
              placeholder="https://cdn.example.com/sponsor-preroll.mp4"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="preroll-click" className="block text-xs font-medium text-[#CBD5E1]">
              Visit Sponsor Direct Link URL
            </label>
            <input
              id="preroll-click"
              type="text"
              value={form.preroll_click_url}
              onChange={(e) => setForm((f) => ({ ...f, preroll_click_url: e.target.value }))}
              placeholder="https://your-adsterra-smartlink.com/..."
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 4. Optional Banners & Shorts Policy */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-5">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-[#F8FAFC]">4. Optional Banner Slots</h3>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={form.banner_under_player_enabled}
              onChange={(e) =>
                setForm((f) => ({ ...f, banner_under_player_enabled: e.target.checked }))
              }
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Under-Player Responsive Banner</span>
          </label>
          <textarea
            rows={2}
            value={form.banner_under_player_code}
            onChange={(e) => setForm((f) => ({ ...f, banner_under_player_code: e.target.value }))}
            placeholder="Adsterra 728x90 / responsive banner HTML"
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />

          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer pt-2">
            <input
              type="checkbox"
              checked={form.banner_footer_enabled}
              onChange={(e) => setForm((f) => ({ ...f, banner_footer_enabled: e.target.checked }))}
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Footer Responsive Banner</span>
          </label>
          <textarea
            rows={2}
            value={form.banner_footer_code}
            onChange={(e) => setForm((f) => ({ ...f, banner_footer_code: e.target.value }))}
            placeholder="Adsterra footer banner HTML"
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
        </div>

        <div className="border-t border-[#1F1F2E] pt-4">
          <label className="inline-flex items-start gap-2.5 text-sm text-[#F8FAFC] cursor-pointer">
            <input
              type="checkbox"
              checked={form.block_youtube_shorts}
              onChange={(e) => setForm((f) => ({ ...f, block_youtube_shorts: e.target.checked }))}
              className="mt-0.5 h-4 w-4 accent-[#E50914]"
            />
            <span>
              <span className="font-medium">Block YouTube URLs on vertical Shorts uploads</span>
              <span className="block text-xs text-[#94A3B8]">
                Enforced by default on both metadata fetch and video creation for 9:16 Shorts.
              </span>
            </span>
          </label>
        </div>
      </section>

      {/* 5. Shorts Feed VAST Ad */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">
              5. Shorts Feed VAST Ad (Every N Shorts)
            </h3>
            <p className="text-xs text-[#94A3B8]">
              Shows a full-screen 9:16 Sponsored Short ad slide after every N Shorts. Paste a VAST Tag URL, raw VAST XML, direct MP4/HLS video URL, or HTML/script snippet.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              data-testid="shorts-vast-enabled"
              checked={form.shorts_vast_enabled}
              onChange={(e) =>
                setForm((f) => ({ ...f, shorts_vast_enabled: e.target.checked }))
              }
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-4">
          <div className="space-y-1.5">
            <label htmlFor="shorts-vast-every-n" className="block text-xs font-medium text-[#CBD5E1]">
              Show after every N
            </label>
            <input
              id="shorts-vast-every-n"
              type="number"
              min={1}
              max={20}
              value={form.shorts_vast_every_n}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  shorts_vast_every_n: Math.min(20, Math.max(1, Number(e.target.value) || 4)),
                }))
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] tabular-nums focus:border-[#E50914] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="shorts-vast-code" className="block text-xs font-medium text-[#CBD5E1]">
              VAST Tag URL / XML / Direct MP4 / Ad Snippet
            </label>
            <textarea
              id="shorts-vast-code"
              data-testid="shorts-vast-code"
              rows={4}
              value={form.shorts_vast_code}
              onChange={(e) => setForm((f) => ({ ...f, shorts_vast_code: e.target.value }))}
              placeholder="https://example.com/vast.xml  OR  <VAST version=&quot;3.0&quot;>...</VAST>  OR  https://cdn.example.com/ad.mp4"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 6. Interstitial (Full-Screen) Ad */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">
              6. Interstitial (Full-Screen) Ad
            </h3>
            <p className="text-xs text-[#94A3B8]">
              Opens full-screen before navigating when a user clicks a model/channel inside Shorts or clicks any suggested video on the Watch page.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              data-testid="interstitial-enabled"
              checked={form.interstitial_enabled}
              onChange={(e) =>
                setForm((f) => ({ ...f, interstitial_enabled: e.target.checked }))
              }
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-[180px_1fr] gap-4">
          <div className="space-y-1.5">
            <label htmlFor="interstitial-skip" className="block text-xs font-medium text-[#CBD5E1]">
              Close Delay (0–15s)
            </label>
            <input
              id="interstitial-skip"
              type="number"
              min={0}
              max={15}
              value={form.interstitial_skip_seconds}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  interstitial_skip_seconds: Math.min(15, Math.max(0, Number(e.target.value) || 0)),
                }))
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] tabular-nums focus:border-[#E50914] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="interstitial-code" className="block text-xs font-medium text-[#CBD5E1]">
              Ad Snippet / VAST Tag URL / XML / Video URL / Direct Sponsor Link
            </label>
            <textarea
              id="interstitial-code"
              data-testid="interstitial-code"
              rows={4}
              value={form.interstitial_code}
              onChange={(e) => setForm((f) => ({ ...f, interstitial_code: e.target.value }))}
              placeholder="Paste HTML/JS banner code, VAST URL/XML, MP4/HLS video URL, or https://sponsor-link.com"
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* 7. In-Page Push / Social Bar */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">
              7. In-Page Push / Social Bar
            </h3>
            <p className="text-xs text-[#94A3B8]">
              Shows directly above the Mute/Unmute and Likes buttons inside Shorts player, and as a floating notification bar on every Category page.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              data-testid="inpage-push-enabled"
              checked={form.inpage_push_enabled}
              onChange={(e) =>
                setForm((f) => ({ ...f, inpage_push_enabled: e.target.checked }))
              }
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="inpage-push-code" className="block text-xs font-medium text-[#CBD5E1]">
            Social Bar / In-Page Push HTML/JS Snippet or Direct HTTPS Sponsor Link
          </label>
          <textarea
            id="inpage-push-code"
            data-testid="inpage-push-code"
            rows={4}
            value={form.inpage_push_code}
            onChange={(e) => setForm((f) => ({ ...f, inpage_push_code: e.target.value }))}
            placeholder="Paste HTML/JS Social Bar code (sandboxed iframe) OR https://your-sponsor-link.com"
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
        </div>
      </section>

      {/* 8. Video Slider (Out-Stream) */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">
              8. Video Slider (Out-Stream)
            </h3>
            <p className="text-xs text-[#94A3B8]">
              Slides in at the bottom-right corner and auto-plays muted on the Home screen, Channel profile pages, and Model profile pages.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              data-testid="outstream-enabled"
              checked={form.outstream_enabled}
              onChange={(e) =>
                setForm((f) => ({ ...f, outstream_enabled: e.target.checked }))
              }
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="outstream-code" className="block text-xs font-medium text-[#CBD5E1]">
            VAST Tag URL / Raw VAST XML / Direct MP4 or HLS URL / HTML Snippet / Sponsor Link
          </label>
          <textarea
            id="outstream-code"
            data-testid="outstream-code"
            rows={4}
            value={form.outstream_code}
            onChange={(e) => setForm((f) => ({ ...f, outstream_code: e.target.value }))}
            placeholder="https://example.com/vast.xml  OR  <VAST version=&quot;3.0&quot;>...</VAST>  OR  https://cdn.example.com/ad.mp4"
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
        </div>
      </section>

      {/* 9. In-Banner Video (IBV) / Fixed Video Banner */}
      <section className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-[#F8FAFC]">
              9. In-Banner Video (IBV) / Fixed Video Banner
            </h3>
            <p className="text-xs text-[#94A3B8]">
              Displays a fixed muted auto-playing video banner on the Home screen (between Shorts and Discover Videos) and on the Watch page (between suggestion videos and Suggested Shorts).
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F8FAFC] cursor-pointer shrink-0">
            <input
              type="checkbox"
              data-testid="ibv-enabled"
              checked={form.ibv_enabled}
              onChange={(e) =>
                setForm((f) => ({ ...f, ibv_enabled: e.target.checked }))
              }
              className="h-4 w-4 accent-[#E50914]"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="ibv-code" className="block text-xs font-medium text-[#CBD5E1]">
            VAST Tag URL / Raw VAST XML / Direct MP4 or HLS URL / HTML Snippet / Sponsor Link
          </label>
          <textarea
            id="ibv-code"
            data-testid="ibv-code"
            rows={4}
            value={form.ibv_code}
            onChange={(e) => setForm((f) => ({ ...f, ibv_code: e.target.value }))}
            placeholder="https://example.com/vast.xml  OR  <VAST version=&quot;3.0&quot;>...</VAST>  OR  https://cdn.example.com/banner.mp4"
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 font-mono text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
        </div>
      </section>

      {error && (
        <div role="alert" className="rounded-lg border border-[#E50914]/40 bg-[#E50914]/10 px-4 py-2.5 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          {message}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="rounded-lg bg-[#E50914] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Monetization Settings'}
        </button>
      </div>
    </form>
  );
}
