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
    preroll_skip_seconds: initialConfig.preroll_skip_seconds,
    preroll_type: initialConfig.preroll_type as PrerollType,
    preroll_media_url: initialConfig.preroll_media_url,
    preroll_click_url: initialConfig.preroll_click_url,
    banner_under_player_enabled: initialConfig.banner_under_player_enabled,
    banner_under_player_code: initialConfig.banner_under_player_code,
    banner_footer_enabled: initialConfig.banner_footer_enabled,
    banner_footer_code: initialConfig.banner_footer_code,
    block_youtube_shorts: initialConfig.block_youtube_shorts,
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
                  preroll_skip_seconds: Math.min(15, Math.max(3, Number(e.target.value) || 5)),
                }))
              }
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] tabular-nums focus:border-[#E50914] focus:outline-none"
            />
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
