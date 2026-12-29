import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  inferDirectStreamKind,
  isDummyMediaUrl,
  isPrivateOrLoopbackHost,
  isValidHttpsUrl,
  resolveAbsoluteHttpsUrl,
} from '../shared/logic.ts';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export interface SniffedMediaResult {
  stream_url: string;
  provider: 'hls' | 'mp4';
  referer: string;
  title: string;
  description: string;
  thumbnail_url: string;
  duration_seconds: number;
  authors: string[];
  author_avatar_url?: string;
}

export interface SniffCandidateScore {
  match: boolean;
  kind: 'hls' | 'mp4' | null;
  score: number;
}

const PREVIEW_OR_AD_RE =
  /(?:preview|trailer|teaser|thumb|sprite|poster|storyboard|preroll|vast|vmap|doubleclick|googlesyndication|adserver|ad[-_]?break|bump|sample[-_]?clip|blank\.mp4|pixel)/i;

const SEGMENT_ONLY_RE = /\.(?:ts|m4s|m2ts|aac|vtt)(?:\?|$|&|#)/i;

/**
 * Classifies and scores a network/DOM URL discovered during headless browser inspection.
 * Pure helper exported for unit testing.
 */
export function classifySniffedMediaUrl(
  rawUrl: string,
  contentType: string = '',
  contentLength: number = 0
): SniffCandidateScore {
  if (!rawUrl || !isValidHttpsUrl(rawUrl)) {
    return { match: false, kind: null, score: 0 };
  }
  if (SEGMENT_ONLY_RE.test(rawUrl) || isDummyMediaUrl(rawUrl)) {
    return { match: false, kind: null, score: 0 };
  }

  const ct = (contentType || '').toLowerCase().split(';')[0].trim();
  const isHls =
    ct === 'application/vnd.apple.mpegurl' ||
    ct === 'application/x-mpegurl' ||
    ct === 'audio/mpegurl' ||
    /\.m3u8(?:\?|$|&|#)/i.test(rawUrl);

  const isVideoMime = ct.startsWith('video/');
  const directKind = inferDirectStreamKind(rawUrl);
  const isMp4OrWebm = !isHls && (directKind === 'mp4' || isVideoMime);

  if (!isHls && !isMp4OrWebm) {
    return { match: false, kind: null, score: 0 };
  }

  // Skip tiny non-playlist video files (usually tracking pixels, keep-alive unlock clips, or hover thumbnails)
  if (isMp4OrWebm && contentLength > 0 && contentLength < 45_000) {
    return { match: false, kind: null, score: 0 };
  }

  let score = isHls ? 120 : 100;
  // Strongly prefer master/root HLS playlists over single-track video.m3u8 / audio.m3u8 sub-playlists
  if (isHls) {
    if (/\/(?:master|playlist|index)\.m3u8(?:\?|$|&|#)/i.test(rawUrl) || /_tpl_/i.test(rawUrl)) {
      score += 32;
    }
    if (/\/(?:audio|sound|subtitles?|captions?|thumb)\b[^/]*\.m3u8/i.test(rawUrl)) {
      return { match: false, kind: null, score: 0 };
    }
    if (/\/(?:video|1080p|720p|480p|360p|240p)\/video\.m3u8/i.test(rawUrl)) {
      score -= 22;
    }
  }
  if (/1080p?|fhd/i.test(rawUrl)) score += 25;
  else if (/720p?|hd/i.test(rawUrl)) score += 18;
  else if (/480p?|sd/i.test(rawUrl)) score += 8;
  if (/h264|avc|h\.264/i.test(rawUrl)) score += 14;
  if (/av1|hevc|h265|h\.265/i.test(rawUrl)) score -= 8;
  if (contentLength > 5_000_000) score += 20;
  else if (contentLength > 1_000_000) score += 10;

  if (PREVIEW_OR_AD_RE.test(rawUrl)) score -= 80;
  if (score <= 30) {
    return { match: false, kind: null, score: 0 };
  }

  return {
    match: true,
    kind: isHls ? 'hls' : 'mp4',
    score,
  };
}

const UUID_RE = /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/gi;

/**
 * Extracts UUID strings embedded inside a CDN stream or thumbnail URL.
 */
export function extractUuidsFromText(text: string): string[] {
  if (!text || typeof text !== 'string') return [];
  const matches = text.match(UUID_RE) || [];
  return Array.from(new Set(matches.map((m) => m.toLowerCase())));
}

/**
 * Recursively searches SPA JSON feed payloads for the object matching targetPostId
 * and returns its exact media UUIDs / stream URLs so the right video plays for the right thumbnail.
 */
export function matchMediaIdsFromJson(
  parsedJson: unknown,
  targetPostId: string
): { mediaIds: string[]; streamUrls: string[]; thumbnailUrl: string; authorAvatarUrl: string } {
  const mediaIds = new Set<string>();
  const streamUrls = new Set<string>();
  let thumbnailUrl = '';
  let authorAvatarUrl = '';
  const target = (targetPostId || '').trim().toLowerCase();
  if (!target || !parsedJson) {
    return { mediaIds: [], streamUrls: [], thumbnailUrl: '', authorAvatarUrl: '' };
  }

  const visited = new Set<unknown>();
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const obj = node as Record<string, unknown>;
    const idCandidates = [obj.postId, obj.id, obj.videoId, obj.slug]
      .filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
      .map((v) => String(v).trim().toLowerCase());

    const collectFromObject = (targetObj: Record<string, unknown>) => {
      for (const key of ['bunnyVideoId', 'mediaId', 'videoUuid', 'streamId', 'guid', 'videoGuid']) {
        const val = targetObj[key];
        if (typeof val === 'string' && val.trim().length >= 8) {
          mediaIds.add(val.trim().toLowerCase());
        }
      }
      for (const key of ['videoStreamUrl', 'streamUrl', 'hlsUrl', 'playlistUrl', 'mp4Url', 'contentUrl']) {
        const val = targetObj[key];
        if (typeof val === 'string' && isValidHttpsUrl(val)) {
          streamUrls.add(val.trim());
          for (const uuid of extractUuidsFromText(val)) mediaIds.add(uuid);
        }
      }
      for (const key of ['thumbnailStreamUrl', 'thumbnailUrl', 'posterUrl', 'thumb']) {
        const val = targetObj[key];
        if (typeof val === 'string' && isValidHttpsUrl(val)) {
          if (!thumbnailUrl) thumbnailUrl = val.trim();
          for (const uuid of extractUuidsFromText(val)) mediaIds.add(uuid);
        }
      }
    };

    const collectAuthorAvatar = (authorObj: unknown) => {
      if (!authorAvatarUrl && authorObj && typeof authorObj === 'object' && !Array.isArray(authorObj)) {
        const a = authorObj as Record<string, unknown>;
        for (const key of ['thumbnail', 'avatarUrl', 'avatar_url', 'avatar', 'profilePicture', 'profileImage', 'imageUrl', 'pfp']) {
          const val = a[key];
          if (typeof val === 'string' && isValidHttpsUrl(val)) {
            authorAvatarUrl = val.trim();
            break;
          }
        }
      }
    };

    if (idCandidates.includes(target)) {
      collectFromObject(obj);
      collectAuthorAvatar(obj.author || obj.creator || obj.user || obj.profile);
      // Also inspect nested media/video object attached strictly to this post
      for (const key of ['media', 'video', 'file', 'asset']) {
        const nested = obj[key];
        if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
          collectFromObject(nested as Record<string, unknown>);
          const text = JSON.stringify(nested);
          for (const uuid of extractUuidsFromText(text)) mediaIds.add(uuid);
        }
      }
      return;
    }

    for (const val of Object.values(obj)) {
      if (val && typeof val === 'object') walk(val);
    }
  };

  walk(parsedJson);
  return {
    mediaIds: Array.from(mediaIds),
    streamUrls: Array.from(streamUrls),
    thumbnailUrl,
    authorAvatarUrl,
  };
}

let cachedExecPath: string | null = null;

export function findChromiumExecutablePath(): string | undefined {
  if (cachedExecPath && fs.existsSync(cachedExecPath)) {
    return cachedExecPath;
  }

  const fixedCandidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ];
  for (const candidate of fixedCandidates) {
    if (candidate && fs.existsSync(candidate)) {
      cachedExecPath = candidate;
      return candidate;
    }
  }

  // Scan /ms-playwright for versioned Playwright Chromium installs
  const pwRoot = '/ms-playwright';
  try {
    if (fs.existsSync(pwRoot)) {
      const entries = fs.readdirSync(pwRoot);
      for (const entry of entries) {
        if (!entry.includes('chromium')) continue;
        const probes = [
          path.join(pwRoot, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
          path.join(pwRoot, entry, 'chrome-linux', 'chrome'),
        ];
        for (const p of probes) {
          if (fs.existsSync(p)) {
            cachedExecPath = p;
            return p;
          }
        }
      }
    }
  } catch {
    // ignore scan errors
  }

  return undefined;
}

// Single-concurrency semaphore to protect server RAM
let browserSniffChain: Promise<void> = Promise.resolve();
async function withBrowserSniffLock<T>(task: () => Promise<T>): Promise<T> {
  const previous = browserSniffChain;
  let release!: () => void;
  browserSniffChain = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await task();
  } finally {
    release();
  }
}

async function isHostPublicCached(
  hostname: string,
  cache: Map<string, boolean>
): Promise<boolean> {
  const key = hostname.toLowerCase();
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  if (isPrivateOrLoopbackHost(key)) {
    cache.set(key, false);
    return false;
  }
  if (net.isIP(key)) {
    cache.set(key, true);
    return true;
  }
  try {
    const records = await dns.lookup(key, { all: true });
    const ok = records.length > 0 && records.every((r) => !isPrivateOrLoopbackHost(r.address));
    cache.set(key, ok);
    return ok;
  } catch {
    cache.set(key, false);
    return false;
  }
}

/**
 * Loads a JS-rendered video page in a sandboxed, SSRF-guarded headless Chromium instance
 * to capture dynamically generated HLS (.m3u8) / MP4 / WebM streams and DOM metadata.
 */
export async function sniffMediaWithBrowser(
  targetUrl: string,
  options?: { expectedThumbnailUrl?: string }
): Promise<SniffedMediaResult | null> {
  if (!isValidHttpsUrl(targetUrl)) return null;
  const executablePath = findChromiumExecutablePath();
  if (!executablePath) return null;

  let targetHost = '';
  try {
    targetHost = new URL(targetUrl).hostname;
  } catch {
    return null;
  }
  const initialCache = new Map<string, boolean>();
  if (!(await isHostPublicCached(targetHost, initialCache))) {
    return null;
  }

  return withBrowserSniffLock(async () => {
    let browser: import('playwright-core').Browser | null = null;
    try {
      const { chromium } = await import('playwright-core');
      browser = await chromium.launch({
        executablePath,
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--mute-audio',
        ],
      });

      const context = await browser.newContext({
        userAgent: BROWSER_UA,
        viewport: { width: 1280, height: 800 },
        ignoreHTTPSErrors: false,
      });

      const page = await context.newPage();
      const dnsCache = new Map<string, boolean>(initialCache);

      interface CapturedMedia {
        url: string;
        kind: 'hls' | 'mp4';
        score: number;
        contentLength: number;
        order: number;
      }
      const captured = new Map<string, CapturedMedia>();
      const preferredMediaIds = new Set<string>(
        options?.expectedThumbnailUrl ? extractUuidsFromText(options.expectedThumbnailUrl) : []
      );
      let matchedPostThumbnail = options?.expectedThumbnailUrl || '';
      let matchedAuthorAvatar = '';
      let captureSeq = 0;

      // Extract numeric/UUID post ID from the target URL so feed APIs match the exact requested video
      const targetPostId = (() => {
        try {
          const p = new URL(targetUrl);
          const m = p.pathname.match(/\/(?:post|video|watch|v|reel|shorts?)\/([0-9]{4,}|[a-f0-9-]{8,})/i);
          return m?.[1] || '';
        } catch {
          return '';
        }
      })();

      const recordCandidate = (rawUrl: string, contentType = '', contentLength = 0) => {
        const normalized = resolveAbsoluteHttpsUrl(rawUrl, targetUrl);
        if (!normalized) return;
        const scored = classifySniffedMediaUrl(normalized, contentType, contentLength);
        if (!scored.match || !scored.kind) return;
        const prev = captured.get(normalized);
        if (!prev || scored.score > prev.score || contentLength > prev.contentLength) {
          captured.set(normalized, {
            url: normalized,
            kind: scored.kind,
            score: scored.score,
            contentLength,
            order: prev ? prev.order : (captureSeq += 1),
          });
        }
      };

      // Strictly block private/loopback/metadata hosts on EVERY sub-request inside Chromium
      await page.route('**/*', async (route) => {
        const req = route.request();
        const reqUrl = req.url();
        const resType = req.resourceType();

        if (resType === 'font' || resType === 'stylesheet') {
          await route.abort();
          return;
        }
        if (reqUrl.startsWith('http://') || reqUrl.startsWith('https://')) {
          try {
            const parsed = new URL(reqUrl);
            const ok = await isHostPublicCached(parsed.hostname, dnsCache);
            if (!ok) {
              await route.abort();
              return;
            }
          } catch {
            await route.abort();
            return;
          }
        } else if (!reqUrl.startsWith('blob:') && !reqUrl.startsWith('data:')) {
          await route.abort();
          return;
        }
        await route.continue();
      });

      page.on('request', (req) => {
        recordCandidate(req.url(), '', 0);
      });

      page.on('response', async (resp) => {
        try {
          if (resp.status() >= 400) return;
          const respUrl = resp.url();
          const ct = (resp.headers()['content-type'] || '').toLowerCase();
          const cl = parseInt(resp.headers()['content-length'] || '0', 10) || 0;
          recordCandidate(respUrl, ct, cl);

          // Inspect small JSON or text/plain JSON API payloads (e.g. SPA video feeds)
          const maybeJson = ct.includes('application/json') || (ct.includes('text/plain') && /api\.|\/posts|\/videos/i.test(respUrl));
          if (maybeJson && (cl === 0 || cl <= 512 * 1024)) {
            const text = await resp.text().catch(() => '');
            if (text && text.length <= 512 * 1024) {
              const trimmedText = text.trimStart();
              if (trimmedText.startsWith('{') || trimmedText.startsWith('[')) {
                let matchedFromPost = false;
                // First match exact post ID -> media UUID/stream URL so preloaded feed neighbors don't hijack this video
                if (targetPostId) {
                  try {
                    const parsedJson = JSON.parse(text) as unknown;
                    const found = matchMediaIdsFromJson(parsedJson, targetPostId);
                    if (found.mediaIds.length > 0 || found.streamUrls.length > 0) {
                      matchedFromPost = true;
                      for (const id of found.mediaIds) preferredMediaIds.add(id);
                      for (const su of found.streamUrls) recordCandidate(su, '', 0);
                      if (found.thumbnailUrl && !matchedPostThumbnail) {
                        matchedPostThumbnail = found.thumbnailUrl;
                      }
                      if (found.authorAvatarUrl && !matchedAuthorAvatar) {
                        matchedAuthorAvatar = found.authorAvatarUrl;
                      }
                    }
                  } catch {
                    // ignore non-standard JSON
                  }
                }
                if (!matchedFromPost) {
                  const urlMatches = text.match(/https?:\\?\/\\?\/[^\s"'<>\\]+/gi) || [];
                  for (const raw of urlMatches.slice(0, 40)) {
                    const cleaned = raw.replace(/\\\//g, '/').replace(/&amp;/g, '&');
                    // When we already know exact media UUIDs for this post, skip unrelated feed streams
                    if (preferredMediaIds.size > 0) {
                      const lower = cleaned.toLowerCase();
                      const matchesKnown = Array.from(preferredMediaIds).some((id) => lower.includes(id));
                      if (!matchesKnown) continue;
                    }
                    recordCandidate(cleaned, '', 0);
                  }
                }
              }
            }
          }
        } catch {
          // ignore individual response parsing errors
        }
      });

      await page
        .goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 14_000 })
        .catch(() => undefined);
      await page.waitForTimeout(2000);

      // Auto-dismiss common age verification & cookie consent gates before checking streams
      const gateSelectors = [
        'button:has-text("legal age")',
        'button:has-text("I am 18")',
        'button:has-text("over 18")',
        'button:has-text("18+")',
        'button:has-text("Yes, I am")',
        'button:has-text("Enter")',
        'button:has-text("Accept All")',
        'button:has-text("Accept")',
        'button:has-text("I Agree")',
      ];
      for (const sel of gateSelectors) {
        if (captured.size > 0) break;
        const loc = page.locator(sel).first();
        const visible = await loc.isVisible().catch(() => false);
        if (visible) {
          await loc.click({ timeout: 1500, force: true }).catch(() => undefined);
          await page.waitForTimeout(1800);
          break;
        }
      }

      // Tap common web player play buttons if no stream appeared automatically
      if (captured.size === 0) {
        const playSelectors = [
          'button[aria-label*="play" i]',
          'button:has-text("Play")',
          'button:has-text("Watch")',
          '.vjs-big-play-button',
          '.plyr__control--overlaid',
          '[class*="play" i] button',
          'video',
        ];
        for (const sel of playSelectors) {
          if (captured.size > 0) break;
          const loc = page.locator(sel).first();
          const visible = await loc.isVisible().catch(() => false);
          if (visible) {
            await loc.click({ timeout: 1500, force: true }).catch(() => undefined);
            await page.waitForTimeout(1800);
          }
        }
      }

      // Give SPA players up to 4s extra after age-gate / play click to emit HLS manifest
      for (let i = 0; i < 8 && captured.size === 0; i += 1) {
        await page.waitForTimeout(500);
      }
      // If we only saw a video URL before the master playlist arrived, wait briefly for master HLS
      if (captured.size > 0 && Array.from(captured.values()).every((c) => c.kind !== 'hls')) {
        await page.waitForTimeout(1200);
      }

      // Inspect main frame DOM + metadata
      const domMeta = await page
        .evaluate(() => {
          const mediaUrls: string[] = [];
          let duration = 0;
          document.querySelectorAll('video, video source').forEach((el) => {
            const mediaEl = el as HTMLVideoElement;
            const src = mediaEl.currentSrc || el.getAttribute('src') || '';
            if (src && /^https?:\/\//i.test(src)) mediaUrls.push(src);
            if (
              el.tagName.toLowerCase() === 'video' &&
              Number.isFinite(mediaEl.duration) &&
              mediaEl.duration > 0 &&
              !duration
            ) {
              duration = Math.round(mediaEl.duration);
            }
          });
          const ogTitle =
            document.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
            document.title ||
            '';
          const ogDesc =
            document.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
            document.querySelector('meta[name="description"]')?.getAttribute('content') ||
            '';
          const ogImage =
            document.querySelector('meta[property="og:image"]')?.getAttribute('content') ||
            document.querySelector('video')?.getAttribute('poster') ||
            '';
          const authors: string[] = [];
          document
            .querySelectorAll(
              'meta[name="author"], meta[property="video:actor"], a[rel="author"], [class*="model" i], [class*="channel-name" i]'
            )
            .forEach((el) => {
              const val = (el.getAttribute('content') || el.textContent || '').trim();
              if (val && val.length >= 2 && val.length <= 50) authors.push(val);
            });
          let domAvatar = '';
          const avatarImg = document.querySelector(
            'img[class*="avatar" i], img[class*="channel-logo" i], img[class*="uploader" i], img[class*="profile-pic" i], img[itemprop="image"]'
          ) as HTMLImageElement | null;
          if (avatarImg) {
            const rawSrc =
              avatarImg.getAttribute('data-src') ||
              avatarImg.getAttribute('data-original') ||
              avatarImg.currentSrc ||
              avatarImg.getAttribute('src') ||
              '';
            if (rawSrc && /^https?:\/\//i.test(rawSrc) && !/\.svg(?:\?|$)/i.test(rawSrc)) {
              domAvatar = rawSrc;
            }
          }
          return {
            mediaUrls,
            duration,
            title: ogTitle.trim(),
            description: ogDesc.trim(),
            thumb: ogImage.trim(),
            authors: authors.slice(0, 6),
            domAvatar,
          };
        })
        .catch(() => ({
          mediaUrls: [] as string[],
          duration: 0,
          title: '',
          description: '',
          thumb: '',
          authors: [] as string[],
          domAvatar: '',
        }));

      for (const domUrl of domMeta.mediaUrls) {
        recordCandidate(domUrl, '', 0);
      }

      // Inspect nested player iframes
      for (const frame of page.frames()) {
        if (frame === page.mainFrame()) continue;
        const frameUrls = await frame
          .evaluate(() => {
            const list: string[] = [];
            document.querySelectorAll('video, video source').forEach((el) => {
              const src = (el as HTMLVideoElement).currentSrc || el.getAttribute('src') || '';
              if (src && /^https?:\/\//i.test(src)) list.push(src);
            });
            return list;
          })
          .catch(() => [] as string[]);
        for (const fu of frameUrls) {
          recordCandidate(fu, '', 0);
        }
      }

      const allCandidates = Array.from(captured.values()).map((entry) => {
        const lower = entry.url.toLowerCase();
        const matchesPreferred =
          preferredMediaIds.size > 0 &&
          Array.from(preferredMediaIds).some((id) => lower.includes(id));
        return {
          ...entry,
          matchesPreferred,
          finalScore: entry.score + (matchesPreferred ? 500 : 0),
        };
      });

      const exactMatches = allCandidates.filter((c) => c.matchesPreferred);
      // If we know this post's exact media UUID(s), never fall back to a DIFFERENT video's stream UUID
      const candidatePool =
        preferredMediaIds.size > 0
          ? exactMatches.length > 0
            ? exactMatches
            : allCandidates.filter((c) => extractUuidsFromText(c.url).length === 0)
          : allCandidates;

      const sorted = candidatePool.sort((a, b) => {
        if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
        return a.order - b.order;
      });

      for (const best of sorted.slice(0, 4)) {
        let host = '';
        try {
          host = new URL(best.url).hostname;
        } catch {
          continue;
        }
        if (!(await isHostPublicCached(host, dnsCache))) continue;

        let referer = '';
        try {
          const p = new URL(targetUrl);
          referer = `${p.protocol}//${p.host}/`;
        } catch {
          referer = '';
        }

        const safeThumb = resolveAbsoluteHttpsUrl(matchedPostThumbnail || domMeta.thumb, targetUrl);
        const safeAuthorAvatar = resolveAbsoluteHttpsUrl(matchedAuthorAvatar || domMeta.domAvatar, targetUrl);
        return {
          stream_url: best.url,
          provider: best.kind,
          referer,
          title: domMeta.title.slice(0, 160),
          description: domMeta.description.slice(0, 800),
          thumbnail_url: safeThumb,
          duration_seconds: domMeta.duration,
          authors: domMeta.authors,
          author_avatar_url: safeAuthorAvatar || undefined,
        };
      }

      return null;
    } catch {
      return null;
    } finally {
      if (browser) {
        await Promise.race([
          browser.close().catch(() => {}),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      }
    }
  });
}
