import { inferDirectStreamKind, isValidHttpsUrl } from '../../shared/logic.ts';
import type { ShortsVastResolved } from '../../shared/types.ts';

const MAX_WRAPPER_HOPS = 3;
const CLIENT_VAST_TIMEOUT_MS = 4500;

function parseDurationSeconds(raw: string): number {
  const clean = raw.trim();
  const match = clean.match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.\d+)?$/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function parseSkipOffsetSeconds(raw: string, durationSeconds: number): number {
  const clean = raw.trim();
  if (!clean) return 0;
  if (/^\d+(?:\.\d+)?%$/.test(clean)) {
    const pct = Number(clean.slice(0, -1));
    if (!Number.isFinite(pct) || pct <= 0 || pct >= 100 || durationSeconds <= 0) return 0;
    return Math.max(1, Math.round((durationSeconds * pct) / 100));
  }
  return parseDurationSeconds(clean);
}

function isDirectVideoUrl(raw: string): 'mp4' | 'hls' | null {
  if (!isValidHttpsUrl(raw, true)) return null;
  if (/\.m3u8(?:$|[?#])/i.test(raw)) return 'hls';
  if (/\.(?:mp4|webm|mov)(?:$|[?#])/i.test(raw)) return 'mp4';
  return null;
}

function looksLikeVastXmlClient(raw: string): boolean {
  return /<VAST(?:\s|\/?>)/i.test(raw) || /<Ad(?:\s|>)/i.test(raw) || /<MediaFile(?:\s|>)/i.test(raw);
}

function parseXmlDocument(
  xmlText: string,
  orientation: 'vertical' | 'landscape'
): {
  wrapperUrl?: string;
  resolved?: ShortsVastResolved;
  impressions: string[];
  clickUrl?: string;
} {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return { impressions: [] };
  }

  const impressions = Array.from(doc.getElementsByTagName('Impression'))
    .map((el) => (el.textContent || '').trim())
    .filter((u) => isValidHttpsUrl(u, false));

  const clickThroughEl = doc.getElementsByTagName('ClickThrough')[0];
  const clickUrlRaw = (clickThroughEl?.textContent || '').trim();
  const clickUrl = isValidHttpsUrl(clickUrlRaw, false) ? clickUrlRaw : undefined;

  const wrapperEl = doc.getElementsByTagName('Wrapper')[0];
  if (wrapperEl) {
    const uriEl = wrapperEl.getElementsByTagName('VASTAdTagURI')[0];
    const uri = (uriEl?.textContent || '').trim();
    if (isValidHttpsUrl(uri, false)) {
      return { wrapperUrl: uri, impressions, clickUrl };
    }
  }

  const mediaFiles = Array.from(doc.getElementsByTagName('MediaFile'));
  const candidates: Array<{ url: string; kind: 'mp4' | 'hls'; score: number }> = [];

  for (const el of mediaFiles) {
    const url = (el.textContent || '').trim();
    if (!isValidHttpsUrl(url, true)) continue;

    const mime = (el.getAttribute('type') || '').toLowerCase();
    const delivery = (el.getAttribute('delivery') || '').toLowerCase();
    const bitrate = Number(el.getAttribute('bitrate') || 0);
    const width = Number(el.getAttribute('width') || 0);
    const height = Number(el.getAttribute('height') || 0);

    let kind: 'mp4' | 'hls' | null = null;
    if (mime.includes('mpegurl') || mime.includes('m3u8') || /\.m3u8(?:$|\?)/i.test(url)) {
      kind = 'hls';
    } else if (
      mime.includes('mp4') ||
      mime.includes('webm') ||
      mime.includes('quicktime') ||
      /\.(?:mp4|webm|mov)(?:$|\?)/i.test(url) ||
      inferDirectStreamKind(url) === 'mp4'
    ) {
      kind = 'mp4';
    }

    if (!kind) continue;

    let score = 0;
    if (kind === 'mp4') score += 500;
    if (mime.includes('mp4') || /\.mp4(?:$|\?)/i.test(url)) score += 60;
    if (delivery === 'progressive') score += 100;
    if (width > 0 && height > 0) {
      if (orientation === 'vertical' && height > width) score += 150;
      if (orientation === 'landscape' && width >= height) score += 150;
    }
    if (bitrate > 0) {
      score += bitrate <= 3500 ? Math.round(bitrate / 20) : 100;
    }

    candidates.push({ url, kind, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  if (!best) {
    return { impressions, clickUrl };
  }

  const titleEl = doc.getElementsByTagName('AdTitle')[0];
  const title = (titleEl?.textContent || '').trim().slice(0, 120) || 'Sponsored Video';
  const durationEl = doc.getElementsByTagName('Duration')[0];
  const durationSeconds = parseDurationSeconds(durationEl?.textContent || '');
  const linearEl = doc.getElementsByTagName('Linear')[0];
  const skipAfterSeconds = parseSkipOffsetSeconds(
    linearEl?.getAttribute('skipoffset') || '',
    durationSeconds
  );

  return {
    impressions,
    clickUrl,
    resolved: {
      kind: 'video',
      media_url: best.url,
      media_kind: best.kind,
      click_url: clickUrl || '',
      title,
      duration_seconds: durationSeconds,
      ...(skipAfterSeconds > 0 ? { skip_after_seconds: skipAfterSeconds } : {}),
      impression_urls: impressions.slice(0, 8),
    },
  };
}

async function fetchXmlWithTimeout(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), CLIENT_VAST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      signal: controller.signal,
      headers: {
        Accept: 'application/xml, text/xml, */*;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.text();
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Fetches a single https:// VAST tag directly from the viewer's browser so ad networks
 * see the viewer's real IP, User-Agent, and Referer instead of a datacenter server IP.
 * Returns null if the input is not a VAST URL, CORS fails, or no playable video fill is returned.
 */
export async function resolveClientVastTag(
  rawInput: string,
  orientation: 'vertical' | 'landscape' = 'landscape'
): Promise<ShortsVastResolved | null> {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) return null;

  // Direct MP4/HLS video URLs can play immediately without fetching XML
  const directKind = isDirectVideoUrl(trimmed);
  if (directKind) {
    return {
      kind: 'video',
      media_url: trimmed,
      media_kind: directKind,
      click_url: '',
      title: orientation === 'vertical' ? 'Sponsored Short' : 'Sponsored Video',
      duration_seconds: 0,
      impression_urls: [],
    };
  }

  // Only attempt direct browser fetch for single https:// URLs
  if (!isValidHttpsUrl(trimmed, false) || /\s/.test(trimmed)) {
    return null;
  }

  const collectedImpressions: string[] = [];
  let fallbackClick: string | undefined;
  let currentUrl: string | undefined = trimmed;

  try {
    for (let hop = 0; hop <= MAX_WRAPPER_HOPS && currentUrl; hop += 1) {
      const xml = await fetchXmlWithTimeout(currentUrl);
      if (!looksLikeVastXmlClient(xml)) {
        const directFromBody = isDirectVideoUrl(xml.trim());
        if (directFromBody) {
          return {
            kind: 'video',
            media_url: xml.trim(),
            media_kind: directFromBody,
            click_url: fallbackClick || '',
            title: orientation === 'vertical' ? 'Sponsored Short' : 'Sponsored Video',
            impression_urls: Array.from(new Set(collectedImpressions)).slice(0, 8),
          };
        }
        return null;
      }

      const step = parseXmlDocument(xml, orientation);
      collectedImpressions.push(...step.impressions);
      if (!fallbackClick && step.clickUrl) fallbackClick = step.clickUrl;

      if (step.resolved) {
        return {
          ...step.resolved,
          click_url: step.resolved.click_url || fallbackClick || '',
          impression_urls: Array.from(new Set(collectedImpressions)).slice(0, 8),
        };
      }
      currentUrl = step.wrapperUrl;
    }
  } catch {
    return null;
  }

  return null;
}
