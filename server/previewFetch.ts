/**
 * Isolated helper to resolve permanent official hover-preview MP4 URLs
 * from supported source pages:
 *  - `pornhat.com` (`*_preview360p.mp4/` redirect — fresh signed URL per browser IP)
 *  - `xhamster*` (`thumb-nss.xhcdn.com/.../*.t.mp4` — direct H.264 clip, CORS `*`, ~120 KB)
 *
 * Also exposes a tiny SSRF-safe preview proxy (`streamOfficialPreviewFallback`) used ONLY
 * when a user's browser fails to load the direct preview MP4 (e.g. ISP/network block).
 */

const CACHE_MAX_ENTRIES = 500;
const HIT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MISS_TTL_MS = 30 * 1000; // 30 seconds
const FETCH_TIMEOUT_MS = 6000;
const MAX_PREVIEW_PROXY_BYTES = 4 * 1024 * 1024; // 4 MB safety cap for tiny preview clips

interface CacheEntry {
  url: string | null;
  expiresAt: number;
}

const previewCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<{ preview_url: string | null }>>();

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const XHAMSTER_HOST_RE = /(?:^|\.)xhamster\d*\.(?:com|desi|xxx|live|one|tv|org|net)$/i;

type PreviewProvider = 'pornhat' | 'xhamster';

function isAllowedPornhatHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === 'pornhat.com' || lower.endsWith('.pornhat.com');
}

function isAllowedXhamsterHost(hostname: string): boolean {
  return XHAMSTER_HOST_RE.test(hostname.toLowerCase());
}

function isAllowedXhcdnHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'xhcdn.com' ||
    lower.endsWith('.xhcdn.com') ||
    lower === 'xhpingcdn.com' ||
    lower.endsWith('.xhpingcdn.com')
  );
}

function isAllowedPreviewMediaHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    isAllowedPornhatHost(lower) ||
    isAllowedXhcdnHost(lower) ||
    lower === 'privatehost.com' ||
    lower.endsWith('.privatehost.com')
  );
}

function detectProvider(rawUrl: string): { url: URL; provider: PreviewProvider } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (isAllowedPornhatHost(parsed.hostname)) {
      return { url: parsed, provider: 'pornhat' };
    }
    if (isAllowedXhamsterHost(parsed.hostname)) {
      return { url: parsed, provider: 'xhamster' };
    }
    return null;
  } catch {
    return null;
  }
}

function extractPornhatVideoIdFromThumb(thumbnailUrl: string): string | null {
  if (!thumbnailUrl || typeof thumbnailUrl !== 'string') return null;
  const match = thumbnailUrl.match(/videos_screenshots\/\d+\/(\d+)\//i);
  return match ? match[1] : null;
}

function extractXhamsterIdPathFromThumb(thumbnailUrl: string): string | null {
  if (!thumbnailUrl || typeof thumbnailUrl !== 'string') return null;
  const match = thumbnailUrl.match(/\/(\d{3}\/\d{3}\/\d{3})(?:\/|$)/);
  return match ? match[1] : null;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validatePornhatPreviewUrl(candidate: string): string | null {
  const unescaped = candidate.replace(/\\\//g, '/').trim();
  try {
    const parsed = new URL(unescaped);
    if (parsed.protocol !== 'https:') return null;
    if (!isAllowedPornhatHost(parsed.hostname)) return null;
    if (!parsed.pathname.startsWith('/get_file/')) return null;
    if (!/_preview360p\.mp4\/$/i.test(parsed.pathname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function validateXhamsterPreviewUrl(candidate: string): string | null {
  const unescaped = candidate.replace(/\\\//g, '/').trim();
  try {
    const parsed = new URL(unescaped);
    if (parsed.protocol !== 'https:') return null;
    if (!isAllowedXhcdnHost(parsed.hostname)) return null;
    if (!/\.mp4$/i.test(parsed.pathname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractPornhatPreviewFromHtml(html: string, videoId: string | null): string | null {
  if (!html) return null;

  if (videoId) {
    const exactRe = new RegExp(
      `https:\\/\\/www\\.pornhat\\.com\\/get_file\\/[^"'\\s<>]+\\/${escapeRegExp(videoId)}_preview360p\\.mp4\\/`,
      'i'
    );
    const exactMatch = html.match(exactRe);
    if (exactMatch) {
      const valid = validatePornhatPreviewUrl(exactMatch[0]);
      if (valid) return valid;
    }

    const attrExactRe = new RegExp(
      `data-preview-custom=["']([^"']*\\/${escapeRegExp(videoId)}_preview360p\\.mp4\\/)["']`,
      'i'
    );
    const attrExactMatch = html.match(attrExactRe);
    if (attrExactMatch?.[1]) {
      const valid = validatePornhatPreviewUrl(attrExactMatch[1]);
      if (valid) return valid;
    }
    return null;
  }

  const genericAttr = html.match(/data-preview-custom=["']([^"']*_preview360p\.mp4\/)["']/i);
  if (genericAttr?.[1]) {
    return validatePornhatPreviewUrl(genericAttr[1]);
  }
  return null;
}

function extractXhamsterPreviewFromHtml(html: string, idPath: string | null): string | null {
  if (!html) return null;
  const normalized = html.replace(/\\\//g, '/');

  if (idPath) {
    const pathRe = new RegExp(
      `https://[a-z0-9-]+\\.(?:xhcdn|xhpingcdn)\\.com/[^"'\\s<>]*/${escapeRegExp(idPath)}/[^"'\\s<>]*\\.t(?:\\.av1)?\\.mp4`,
      'gi'
    );
    const matches = Array.from(new Set(normalized.match(pathRe) || []));
    const h264 = matches.find((u) => !/\.av1\.mp4$/i.test(u));
    const chosen = h264 || matches[0];
    if (chosen) {
      const valid = validateXhamsterPreviewUrl(chosen);
      if (valid) return valid;
    }
    return null;
  }

  const firstTrailer = normalized.match(/"trailerURL"\s*:\s*"(https:\/\/[^"]+\.mp4)"/i);
  if (firstTrailer?.[1]) {
    return validateXhamsterPreviewUrl(firstTrailer[1]);
  }
  return null;
}

function readCache(key: string): { hit: true; url: string | null } | { hit: false } {
  const entry = previewCache.get(key);
  if (!entry) return { hit: false };
  if (Date.now() > entry.expiresAt) {
    previewCache.delete(key);
    return { hit: false };
  }
  previewCache.delete(key);
  previewCache.set(key, entry);
  return { hit: true, url: entry.url };
}

function writeCache(key: string, url: string | null): void {
  if (previewCache.has(key)) {
    previewCache.delete(key);
  } else if (previewCache.size >= CACHE_MAX_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey !== undefined) {
      previewCache.delete(oldestKey);
    }
  }
  previewCache.set(key, {
    url,
    expiresAt: Date.now() + (url ? HIT_TTL_MS : MISS_TTL_MS),
  });
}

export async function resolveOfficialPreviewVideo(
  cacheKey: string,
  originalUrl: string | null | undefined,
  thumbnailUrl: string | null | undefined
): Promise<{ preview_url: string | null }> {
  const detected = detectProvider(originalUrl || '');
  if (!detected) {
    return { preview_url: null };
  }

  const normalizedKey = String(cacheKey || detected.url.toString()).trim();
  const cached = readCache(normalizedKey);
  if (cached.hit) {
    return { preview_url: cached.url };
  }

  const existingPromise = inFlight.get(normalizedKey);
  if (existingPromise) {
    return existingPromise;
  }

  const task = (async (): Promise<{ preview_url: string | null }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(detected.url.toString(), {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': BROWSER_UA,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });
      if (!response.ok) {
        writeCache(normalizedKey, null);
        return { preview_url: null };
      }
      const finalDetected = detectProvider(response.url || detected.url.toString());
      if (!finalDetected || finalDetected.provider !== detected.provider) {
        writeCache(normalizedKey, null);
        return { preview_url: null };
      }
      const html = await response.text();
      const previewUrl =
        detected.provider === 'xhamster'
          ? extractXhamsterPreviewFromHtml(html, extractXhamsterIdPathFromThumb(thumbnailUrl || ''))
          : extractPornhatPreviewFromHtml(html, extractPornhatVideoIdFromThumb(thumbnailUrl || ''));
      writeCache(normalizedKey, previewUrl);
      return { preview_url: previewUrl };
    } catch {
      writeCache(normalizedKey, null);
      return { preview_url: null };
    } finally {
      clearTimeout(timer);
      inFlight.delete(normalizedKey);
    }
  })();

  inFlight.set(normalizedKey, task);
  return task;
}

/**
 * Fetches a validated tiny preview MP4 strictly from allowlisted CDN hosts
 * so the browser has a fallback when a user's ISP/network blocks direct CDN playback.
 */
export async function fetchOfficialPreviewBytes(
  previewUrl: string,
  rangeHeader?: string
): Promise<{
  status: number;
  contentType: string;
  contentRange?: string;
  acceptRanges?: string;
  body: Buffer;
} | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    let current = previewUrl;
    for (let hop = 0; hop < 4; hop++) {
      let parsed: URL;
      try {
        parsed = new URL(current);
      } catch {
        return null;
      }
      if (parsed.protocol !== 'https:' || !isAllowedPreviewMediaHost(parsed.hostname)) {
        return null;
      }
      const headers: Record<string, string> = {
        'User-Agent': BROWSER_UA,
        Accept: 'video/mp4,video/*;q=0.9,*/*;q=0.8',
      };
      if (rangeHeader && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
        headers.Range = rangeHeader.trim();
      }
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        await res.body?.cancel().catch(() => {});
        if (!loc) return null;
        current = new URL(loc, current).toString();
        continue;
      }
      if (res.status !== 200 && res.status !== 206) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const ct = (res.headers.get('content-type') || 'video/mp4').toLowerCase();
      if (!ct.startsWith('video/') && !ct.includes('octet-stream')) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const contentLen = Number(res.headers.get('content-length') || '0');
      if (contentLen > MAX_PREVIEW_PROXY_BYTES) {
        await res.body?.cancel().catch(() => {});
        return null;
      }
      const reader = res.body?.getReader();
      if (!reader) return null;
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > MAX_PREVIEW_PROXY_BYTES) {
              await reader.cancel();
              return null;
            }
            chunks.push(value);
          }
        }
      } finally {
        reader.releaseLock();
      }
      return {
        status: res.status,
        contentType: 'video/mp4',
        contentRange: res.headers.get('content-range') || undefined,
        acceptRanges: res.headers.get('accept-ranges') || 'bytes',
        body: Buffer.concat(chunks),
      };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
