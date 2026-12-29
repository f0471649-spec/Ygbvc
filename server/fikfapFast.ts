import { isValidHttpsUrl } from '../shared/logic.ts';
import { findChromiumExecutablePath } from './browserSniffer.ts';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface CachedFikfapHeaders {
  headers: Record<string, string>;
  expiresAt: number;
}

const HEADER_CACHE_TTL_MS = 45 * 60 * 1000; // 45 minutes
const HEADER_CAPTURE_TIMEOUT_MS = 12_000;
const POST_FETCH_TIMEOUT_MS = 6_000;

let cachedHeaders: CachedFikfapHeaders | null = null;
let inFlightHeaderCapture: Promise<Record<string, string> | null> | null = null;

export function extractFikfapPostId(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    if (!/(^|\.)fikfap\.com$/i.test(parsed.hostname)) return null;
    const match = parsed.pathname.match(/\/post\/(\d+)(?:\/|$)/i);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export function clearFikfapHeaderCache(): void {
  cachedHeaders = null;
}

async function captureFikfapHeadersOnce(samplePostUrl: string): Promise<Record<string, string> | null> {
  if (cachedHeaders && Date.now() < cachedHeaders.expiresAt) {
    return cachedHeaders.headers;
  }
  if (inFlightHeaderCapture) {
    return inFlightHeaderCapture;
  }

  inFlightHeaderCapture = (async (): Promise<Record<string, string> | null> => {
    const executablePath = findChromiumExecutablePath();
    let browser: import('playwright-core').Browser | null = null;
    try {
      const { chromium } = await import('playwright-core');
      browser = await chromium.launch({
        headless: true,
        executablePath,
        args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
      });
      const context = await browser.newContext({
        userAgent: BROWSER_UA,
        viewport: { width: 1280, height: 800 },
      });
      const page = await context.newPage();

      // Block heavy media/images/fonts during lightweight token capture
      await page.route('**/*', (route) => {
        const type = route.request().resourceType();
        if (type === 'image' || type === 'media' || type === 'font' || type === 'stylesheet') {
          return route.abort();
        }
        return route.continue();
      });

      const found = await new Promise<Record<string, string> | null>((resolve) => {
        let settled = false;
        const done = (val: Record<string, string> | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        };
        const timer = setTimeout(() => done(null), HEADER_CAPTURE_TIMEOUT_MS);

        page.on('request', (req) => {
          if (settled) return;
          const u = req.url();
          if (!u.includes('api.fikfap.com/')) return;
          const reqHeaders = req.headers();
          const anon = reqHeaders['authorization-anonymous'];
          if (!anon) return;
          const clean: Record<string, string> = {
            'user-agent': reqHeaders['user-agent'] || BROWSER_UA,
            'authorization-anonymous': anon,
            origin: 'https://fikfap.com',
            referer: 'https://fikfap.com/',
            accept: 'application/json',
          };
          for (const key of [
            'x-client-app-commit-sha',
            'x-client-type',
            'x-client-logged-in',
            'x-client-app-version',
          ]) {
            if (reqHeaders[key]) clean[key] = reqHeaders[key];
          }
          done(clean);
        });

        page
          .goto(samplePostUrl, { waitUntil: 'domcontentloaded', timeout: HEADER_CAPTURE_TIMEOUT_MS })
          .catch(() => done(null));
      });

      if (found) {
        cachedHeaders = {
          headers: found,
          expiresAt: Date.now() + HEADER_CACHE_TTL_MS,
        };
      }
      return found;
    } catch {
      return null;
    } finally {
      if (browser) {
        await browser.close().catch(() => {});
      }
      inFlightHeaderCapture = null;
    }
  })();

  return inFlightHeaderCapture;
}

export interface FikfapFastRefreshResult {
  playable_url: string;
  duration_seconds: number;
}

/**
 * Refreshes a Fikfap Short's signed BunnyCDN HLS URL via the lightweight JSON API (~300ms)
 * using a cached anonymous session header captured once every 45 minutes.
 */
export async function fastRefreshFikfapPost(
  originalUrl: string
): Promise<FikfapFastRefreshResult | null> {
  const postId = extractFikfapPostId(originalUrl);
  if (!postId) return null;

  const sampleUrl = `https://fikfap.com/post/${postId}`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const headers = await captureFikfapHeadersOnce(sampleUrl);
    if (!headers) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), POST_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`https://api.fikfap.com/posts/${encodeURIComponent(postId)}`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });

      if (res.status === 401 || res.status === 403) {
        clearFikfapHeaderCache();
        if (attempt === 0) continue;
        return null;
      }

      if (!res.ok) return null;
      const data = (await res.json()) as {
        videoStreamUrl?: unknown;
        duration?: unknown;
      };
      const streamUrl = typeof data.videoStreamUrl === 'string' ? data.videoStreamUrl.trim() : '';
      if (!isValidHttpsUrl(streamUrl)) return null;
      const duration =
        typeof data.duration === 'number' && Number.isFinite(data.duration) && data.duration > 0
          ? Math.round(data.duration)
          : 0;
      return { playable_url: streamUrl, duration_seconds: duration };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}
