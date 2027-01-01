import { inferDirectStreamKind, isValidHttpsUrl } from '../shared/logic.ts';
import type { ShortsVastResolved } from '../shared/types.ts';
import { assertPublicDns } from './metaFetch.ts';

const MAX_VAST_BYTES = 512 * 1024;
const MAX_REDIRECTS = 4;
const MAX_WRAPPER_HOPS = 4;
const FETCH_TIMEOUT_MS = 8000;
const DEFAULT_VAST_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

export interface VastRequestContext {
  userAgent?: string;
  referer?: string;
  acceptLanguage?: string;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .trim();
}

function extractFirstTagText(xml: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = xml.match(re);
  return match ? decodeXmlEntities(match[1]) : '';
}

function extractAllTagTexts(xml: string, tagName: string): string[] {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'gi');
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    const val = decodeXmlEntities(match[1]);
    if (val) out.push(val);
  }
  return out;
}

function parseAttr(attrs: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  return m ? (m[1] ?? m[2] ?? '').trim() : '';
}

export function parseVastDurationSeconds(raw: string): number {
  const clean = raw.trim();
  const match = clean.match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.\d+)?$/);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

export function parseVastSkipOffsetSeconds(raw: string, durationSeconds: number = 0): number {
  const clean = raw.trim();
  if (!clean) return 0;
  if (/^\d+(?:\.\d+)?%$/.test(clean)) {
    const pct = Number(clean.slice(0, -1));
    if (!Number.isFinite(pct) || pct <= 0 || pct >= 100 || durationSeconds <= 0) return 0;
    return Math.max(1, Math.round((durationSeconds * pct) / 100));
  }
  const sec = parseVastDurationSeconds(clean);
  return sec > 0 ? sec : 0;
}

interface ParsedMediaCandidate {
  url: string;
  kind: 'mp4' | 'hls';
  score: number;
}

function pickBestMediaFile(
  xml: string,
  orientation: 'vertical' | 'landscape' = 'vertical'
): ParsedMediaCandidate | null {
  const re = /<MediaFile(\s[^>]*)?>([\s\S]*?)<\/MediaFile>/gi;
  const candidates: ParsedMediaCandidate[] = [];
  let match: RegExpExecArray | null;

  while ((match = re.exec(xml)) !== null) {
    const attrs = match[1] || '';
    const url = decodeXmlEntities(match[2]);
    if (!isValidHttpsUrl(url, true)) continue;

    const mime = parseAttr(attrs, 'type').toLowerCase();
    const delivery = parseAttr(attrs, 'delivery').toLowerCase();
    const bitrate = Number(parseAttr(attrs, 'bitrate') || 0);
    const width = Number(parseAttr(attrs, 'width') || 0);
    const height = Number(parseAttr(attrs, 'height') || 0);

    let kind: 'mp4' | 'hls' | null = null;
    if (
      mime.includes('mpegurl') ||
      mime.includes('m3u8') ||
      /\.m3u8(?:$|\?)/i.test(url)
    ) {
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
    // Prefer direct MP4 progressive streams (with slight edge over WebM for iOS/Safari support)
    if (kind === 'mp4') score += 500;
    if (mime.includes('mp4') || /\.mp4(?:$|\?)/i.test(url)) score += 60;
    if (delivery === 'progressive') score += 100;
    // Match preferred creative aspect ratio (vertical for Shorts, landscape for 16:9 Videos)
    if (width > 0 && height > 0) {
      if (orientation === 'vertical' && height > width) score += 150;
      if (orientation === 'landscape' && width >= height) score += 150;
    }
    // Prefer crisp but fast-loading bitrates (~500–3500 kbps)
    if (bitrate > 0) {
      if (bitrate <= 3500) score += Math.round(bitrate / 20);
      else score += 100;
    }

    candidates.push({ url, kind, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] || null;
}

export interface ParsedVastXmlResult {
  wrapperUrl?: string;
  resolved?: ShortsVastResolved;
  impressions: string[];
  clickUrl?: string;
}

export function parseVastXmlDocument(
  xml: string,
  orientation: 'vertical' | 'landscape' = 'vertical'
): ParsedVastXmlResult {
  const impressions = extractAllTagTexts(xml, 'Impression').filter((u) =>
    isValidHttpsUrl(u, false)
  );
  const clickUrlRaw = extractFirstTagText(xml, 'ClickThrough');
  const clickUrl = isValidHttpsUrl(clickUrlRaw, false) ? clickUrlRaw : undefined;

  const wrapperMatch = xml.match(/<Wrapper(?:\s[^>]*)?>([\s\S]*?)<\/Wrapper>/i);
  if (wrapperMatch) {
    const uri = extractFirstTagText(wrapperMatch[1], 'VASTAdTagURI');
    if (isValidHttpsUrl(uri, false)) {
      return { wrapperUrl: uri, impressions, clickUrl };
    }
  }

  const bestMedia = pickBestMediaFile(xml, orientation);
  if (!bestMedia) {
    return { impressions, clickUrl };
  }

  const title = extractFirstTagText(xml, 'AdTitle').slice(0, 120) || 'Sponsored Video';
  const durationSeconds = parseVastDurationSeconds(extractFirstTagText(xml, 'Duration'));
  const linearMatch = xml.match(/<Linear(\s[^>]*)?>/i);
  const rawSkipOffset = linearMatch ? parseAttr(linearMatch[1] || '', 'skipoffset') : '';
  const skipAfterSeconds = parseVastSkipOffsetSeconds(rawSkipOffset, durationSeconds);

  return {
    impressions,
    clickUrl,
    resolved: {
      kind: 'video',
      media_url: bestMedia.url,
      media_kind: bestMedia.kind,
      click_url: clickUrl || '',
      title,
      duration_seconds: durationSeconds,
      ...(skipAfterSeconds > 0 ? { skip_after_seconds: skipAfterSeconds } : {}),
      impression_urls: impressions.slice(0, 8),
    },
  };
}

export function looksLikeVastXml(raw: string): boolean {
  return /<VAST(?:\s|\/?>)/i.test(raw) || /<Ad(?:\s|>)/i.test(raw) || /<MediaFile(?:\s|>)/i.test(raw);
}

export function looksLikeDirectVideoUrl(raw: string): 'mp4' | 'hls' | null {
  if (!isValidHttpsUrl(raw, true)) return null;
  if (/\.m3u8(?:$|[?#])/i.test(raw)) return 'hls';
  if (/\.(?:mp4|webm|mov)(?:$|[?#])/i.test(raw)) return 'mp4';
  return null;
}

async function safeFetchVastXml(startUrl: string, ctx?: VastRequestContext): Promise<string> {
  let currentUrl = startUrl;
  const ua = (ctx?.userAgent || '').replace(/[\r\n]/g, '').trim().slice(0, 300) || DEFAULT_VAST_UA;
  const refererRaw = (ctx?.referer || '').replace(/[\r\n]/g, '').trim();
  const referer = refererRaw && isValidHttpsUrl(refererRaw, false) ? refererRaw : '';
  const acceptLanguage = (ctx?.acceptLanguage || '').replace(/[\r\n]/g, '').trim().slice(0, 80);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isValidHttpsUrl(currentUrl, false)) {
      throw new Error('Only https:// VAST URLs are allowed.');
    }
    const parsed = new URL(currentUrl);
    await assertPublicDns(parsed.hostname);

    const headers: Record<string, string> = {
      Accept: 'application/xml, text/xml, */*;q=0.8',
      'User-Agent': ua,
    };
    if (referer) headers.Referer = referer;
    if (acceptLanguage) headers['Accept-Language'] = acceptLanguage;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || hop >= MAX_REDIRECTS) {
          throw new Error('Too many redirects from VAST endpoint.');
        }
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      }

      if (!res.ok) {
        throw new Error(`VAST endpoint returned HTTP ${res.status}`);
      }

      const contentLen = Number(res.headers.get('content-length') || 0);
      if (contentLen > MAX_VAST_BYTES) {
        throw new Error('VAST response exceeds size limit.');
      }

      const text = await res.text();
      if (text.length > MAX_VAST_BYTES) {
        throw new Error('VAST response exceeds size limit.');
      }
      return text;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Unable to fetch VAST XML.');
}

/**
 * Resolves owner-configured Shorts ad code from ad_settings:
 * - Direct https:// MP4/HLS video URL
 * - Raw VAST XML pasted directly
 * - VAST Tag URL (follows Wrapper chains up to 3 hops with SSRF protection)
 * - Fallback HTML/script/iframe ad snippet (rendered inside a sandboxed vertical iframe)
 */
export async function resolveVastPayload(
  rawInput: string,
  orientation: 'vertical' | 'landscape' = 'vertical',
  ctx?: VastRequestContext
): Promise<ShortsVastResolved> {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return { kind: 'empty', reason: 'No VAST ad code configured.' };
  }

  const defaultTitle = orientation === 'vertical' ? 'Sponsored Short' : 'Sponsored Video';

  // 1. Direct MP4 / HLS video URL
  const directKind = looksLikeDirectVideoUrl(trimmed);
  if (directKind) {
    return {
      kind: 'video',
      media_url: trimmed,
      media_kind: directKind,
      click_url: '',
      title: defaultTitle,
      duration_seconds: 0,
      impression_urls: [],
    };
  }

  // 2. Raw VAST XML pasted directly into Monetization tab
  if (looksLikeVastXml(trimmed)) {
    const first = parseVastXmlDocument(trimmed, orientation);
    const collectedImpressions = [...first.impressions];
    let fallbackClick = first.clickUrl;

    if (first.resolved) {
      return {
        ...first.resolved,
        impression_urls: collectedImpressions.slice(0, 8),
      };
    }

    if (first.wrapperUrl) {
      let nextUrl: string | undefined = first.wrapperUrl;
      for (let hop = 0; hop < MAX_WRAPPER_HOPS && nextUrl; hop += 1) {
        const xml = await safeFetchVastXml(nextUrl, ctx);
        const step = parseVastXmlDocument(xml, orientation);
        collectedImpressions.push(...step.impressions);
        if (!fallbackClick && step.clickUrl) fallbackClick = step.clickUrl;
        if (step.resolved) {
          return {
            ...step.resolved,
            click_url: step.resolved.click_url || fallbackClick || '',
            impression_urls: Array.from(new Set(collectedImpressions)).slice(0, 8),
          };
        }
        nextUrl = step.wrapperUrl;
      }
    }

    return { kind: 'empty', reason: 'VAST XML did not contain a playable MP4/HLS media file.' };
  }

  // 3. Single https:// VAST Tag URL
  if (isValidHttpsUrl(trimmed, false) && !/\s/.test(trimmed)) {
    const collectedImpressions: string[] = [];
    let fallbackClick: string | undefined;
    let currentUrl: string | undefined = trimmed;

    for (let hop = 0; hop <= MAX_WRAPPER_HOPS && currentUrl; hop += 1) {
      const xml = await safeFetchVastXml(currentUrl, ctx);
      if (!looksLikeVastXml(xml)) {
        // Handle servers returning JSON or plain direct video URL
        const maybeVideo = looksLikeDirectVideoUrl(xml.trim());
        if (maybeVideo) {
          return {
            kind: 'video',
            media_url: xml.trim(),
            media_kind: maybeVideo,
            click_url: fallbackClick || '',
            title: defaultTitle,
            impression_urls: Array.from(new Set(collectedImpressions)).slice(0, 8),
          };
        }
        return { kind: 'empty', reason: 'VAST endpoint did not return XML.' };
      }

      const step = parseVastXmlDocument(xml, orientation);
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

    return { kind: 'empty', reason: 'No ad fill returned by VAST tag.' };
  }

  // 4. HTML / JS / iframe ad snippet (rendered safely in a sandboxed iframe)
  return {
    kind: 'html',
    html_code: trimmed,
    title: defaultTitle,
  };
}

export async function resolveShortsVastPayload(
  rawInput: string,
  ctx?: VastRequestContext
): Promise<ShortsVastResolved> {
  return resolveVastPayload(rawInput, 'vertical', ctx);
}
