/**
 * Fast-path HLS stream refresher for `pornhat.com` long videos.
 *
 * Extracts and caches the permanent (non-expiring) `/get_file/.../<vid>_720p.mp4/`
 * (preferring highest available quality: 2160p > 1440p > 1080p > 720p > base)
 * redirect URL so subsequent token refreshes skip HTML scraping entirely (~180ms),
 * and cold refreshes skip avatar lookups and headless Chromium (~700-950ms).
 */

import { inferDirectStreamKind, isValidHttpsUrl } from '../shared/logic.ts';

const CACHE_MAX_ENTRIES = 500;
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const FETCH_TIMEOUT_MS = 5000;
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface CachedGetFile {
  url: string;
  expiresAt: number;
}

const getFileCache = new Map<string, CachedGetFile>();

export function isPornhatVideoUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'pornhat.com' || host.endsWith('.pornhat.com');
  } catch {
    return false;
  }
}

function extractNumericId(thumbnailUrl: string | null | undefined): string | null {
  if (!thumbnailUrl || typeof thumbnailUrl !== 'string') return null;
  const m = thumbnailUrl.match(/videos_screenshots\/\d+\/(\d+)\//i);
  return m ? m[1] : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readCachedGetFile(key: string): string | null {
  const entry = getFileCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    getFileCache.delete(key);
    return null;
  }
  getFileCache.delete(key);
  getFileCache.set(key, entry);
  return entry.url;
}

function writeCachedGetFile(key: string, url: string): void {
  if (getFileCache.has(key)) {
    getFileCache.delete(key);
  } else if (getFileCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = getFileCache.keys().next().value;
    if (oldest !== undefined) getFileCache.delete(oldest);
  }
  getFileCache.set(key, { url, expiresAt: Date.now() + CACHE_TTL_MS });
}

function qualityRank(fileName: string): number {
  const lower = fileName.toLowerCase();
  if (lower.includes('2160p') || lower.includes('4k')) return 2160;
  if (lower.includes('1440p')) return 1440;
  if (lower.includes('1080p')) return 1080;
  if (lower.includes('720p')) return 720;
  if (lower.includes('480p')) return 480;
  if (lower.includes('360p')) return 360;
  if (lower.includes('240p')) return 240;
  // Base `<vid>.mp4` on pornhat is typically 480p
  return 480;
}

function pickBestGetFileUrl(html: string, numericId: string | null): string | null {
  if (!html) return null;
  const pattern = numericId
    ? new RegExp(
        `https:\\/\\/www\\.pornhat\\.com\\/get_file\\/[^"'\\s<>]+\\/${escapeRegExp(numericId)}(?:_\\d+p)?\\.mp4\\/`,
        'gi'
      )
    : /https:\/\/www\.pornhat\.com\/get_file\/[^"'\s<>]+\/\d+(?:_\d+p)?\.mp4\//gi;

  const matches = Array.from(new Set(html.match(pattern) || [])).filter(
    (u) => !/preview/i.test(u) && isPornhatVideoUrl(u)
  );
  if (matches.length === 0) return null;

  matches.sort((a, b) => {
    const fa = a.split('/').filter(Boolean).pop() || '';
    const fb = b.split('/').filter(Boolean).pop() || '';
    return qualityRank(fb) - qualityRank(fa);
  });
  return matches[0] || null;
}

async function resolveGetFileRedirect(getFileUrl: string, refererUrl: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = getFileUrl;
    for (let hop = 0; hop < 3; hop++) {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_UA,
          Referer: hop === 0 ? refererUrl : 'https://www.pornhat.com/',
        },
      });
      await res.body?.cancel().catch(() => {});
      if (res.status < 300 || res.status >= 400) break;
      const loc = res.headers.get('location');
      if (!loc) break;
      const next = new URL(loc, current).toString();
      if (!isValidHttpsUrl(next)) return null;
      // Return immediately once we hit the edge media host with a direct HLS/MP4 URL
      if (inferDirectStreamKind(next) && !/^https:\/\/cdn\.privatehost\.com\//i.test(next)) {
        return next;
      }
      current = next;
    }
    return inferDirectStreamKind(current) && !isPornhatVideoUrl(current) ? current : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fastRefreshPornhatVideo(
  cacheKey: string,
  originalUrl: string,
  thumbnailUrl?: string | null
): Promise<{ playable_url: string; kind: 'hls' | 'mp4' } | null> {
  if (!isPornhatVideoUrl(originalUrl)) return null;

  const key = String(cacheKey || originalUrl).trim();

  // 1. Try cached permanent /get_file/... URL first (~180-350ms, skips HTML fetch!)
  const cachedGetFile = readCachedGetFile(key);
  if (cachedGetFile) {
    const freshUrl = await resolveGetFileRedirect(cachedGetFile, originalUrl);
    if (freshUrl) {
      const kind = inferDirectStreamKind(freshUrl) || 'hls';
      return { playable_url: freshUrl, kind };
    }
    // Cached path changed or got removed — fall through to re-fetch HTML
    getFileCache.delete(key);
  }

  // 2. Fetch page HTML directly (no avatar lookups, no headless Chromium)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const pageRes = await fetch(originalUrl.trim(), {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (!pageRes.ok || !isPornhatVideoUrl(pageRes.url || originalUrl)) {
      return null;
    }
    const html = await pageRes.text();
    const numericId = extractNumericId(thumbnailUrl);
    const getFileUrl = pickBestGetFileUrl(html, numericId);
    if (!getFileUrl) return null;

    writeCachedGetFile(key, getFileUrl);
    const freshUrl = await resolveGetFileRedirect(getFileUrl, originalUrl);
    if (!freshUrl) return null;

    const kind = inferDirectStreamKind(freshUrl) || 'hls';
    return { playable_url: freshUrl, kind };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
