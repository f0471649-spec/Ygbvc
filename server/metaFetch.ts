import dns from 'node:dns/promises';
import net from 'node:net';
import {
  detectProviderAndEmbed,
  inferDirectStreamKind,
  isDummyMediaUrl,
  isPrivateOrLoopbackHost,
  isValidHttpsUrl,
  isYouTubeUrl,
  resolveAbsoluteHttpsUrl,
} from '../shared/logic.ts';
import {
  extractProfilePhotoFromHtml,
  isLikelySiteLogoOrPlaceholderAvatar,
} from '../shared/channelParser.ts';
import {
  cleanModelNames,
  extractCategoryHintsFromUrlPath,
  extractChannelFromUrlPath,
  extractMetadataFromHtml,
  extractModelsFromDescription,
  extractModelsFromUrlPath,
  formatTagName,
  inferCategoryName,
  inferContentType,
  isSiteOrGenericCategoryName,
  isSiteOrGenericChannelName,
  matchExistingModels,
  parseIsoDuration,
} from '../shared/metaParser.ts';
import { slugify } from '../shared/logic.ts';
import type { Category, Channel, CreatorModel, MetaFetchResult, VideoProvider } from '../shared/types.ts';
import { extractUuidsFromText, sniffMediaWithBrowser } from './browserSniffer.ts';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const OEMBED_HOST_MAP = new Map<string, (url: string) => string>([
  ['vimeo.com', (u) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`],
  ['player.vimeo.com', (u) => `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(u)}`],
  ['dailymotion.com', (u) => `https://www.dailymotion.com/services/oembed?format=json&url=${encodeURIComponent(u)}`],
  ['dai.ly', (u) => `https://www.dailymotion.com/services/oembed?format=json&url=${encodeURIComponent(u)}`],
  ['streamable.com', (u) => `https://api.streamable.com/oembed.json?url=${encodeURIComponent(u)}`],
  ['youtube.com', (u) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`],
  ['youtu.be', (u) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`],
  ['tiktok.com', (u) => `https://www.tiktok.com/oembed?url=${encodeURIComponent(u)}`],
  ['rumble.com', (u) => `https://rumble.com/api/Media/oembed.json?url=${encodeURIComponent(u)}`],
]);

const KNOWN_EMBED_PROVIDERS = new Set<VideoProvider>([
  'vimeo',
  'dailymotion',
  'archive',
  'streamable',
  'instagram',
  'facebook',
]);

export async function assertPublicDns(hostname: string): Promise<void> {
  if (isPrivateOrLoopbackHost(hostname)) {
    throw new Error('Blocked private or loopback host.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrLoopbackHost(hostname)) {
      throw new Error('Blocked non-public IP address.');
    }
    return;
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (!records.length) return;
    for (const rec of records) {
      if (isPrivateOrLoopbackHost(rec.address)) {
        throw new Error('Host resolves to a restricted network address.');
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Host resolves')) {
      throw err;
    }
    // Keep URL-only fallback if DNS lookup fails in offline environments.
  }
}

export async function readTextCapped(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          const allowed = value.byteLength - (total - maxBytes);
          if (allowed > 0) chunks.push(value.subarray(0, allowed));
          await reader.cancel();
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * SSRF-safe HTTPS fetch that validates every redirect hop against https:// and public DNS rules.
 */
export async function safeFetchWithRedirects(
  initialUrl: string,
  headers: Record<string, string>,
  maxRedirects: number = 4,
  timeoutMs: number = 7000
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isValidHttpsUrl(currentUrl)) {
      throw new Error('Redirect target is not a valid https:// URL.');
    }
    const parsed = new URL(currentUrl);
    await assertPublicDns(parsed.hostname);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers,
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === maxRedirects) {
        throw new Error('Too many redirects or missing redirect target.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isValidHttpsUrl(nextUrl)) {
        throw new Error('Redirect target is not an allowed https:// URL.');
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Exceeded maximum redirect hops.');
}

function isEmbeddingBlockedByHeaders(headers: Headers): boolean {
  const xfo = (headers.get('x-frame-options') || '').toLowerCase();
  if (xfo.includes('deny') || xfo.includes('sameorigin')) {
    return true;
  }
  const csp = (headers.get('content-security-policy') || '').toLowerCase();
  if (csp.includes('frame-ancestors')) {
    const match = csp.match(/frame-ancestors\s+([^;]+)/);
    const value = (match?.[1] || '').trim();
    if (value === "'none'" || value === "'self'" || value === 'none' || value === 'self') {
      return true;
    }
  }
  return false;
}

/**
 * Lightweight SSRF-safe Range probe to verify that a candidate direct stream URL
 * actually responds with playable media (not 404, 403, or an HTML error page).
 */
async function probeDirectStreamReachable(
  streamUrl: string,
  refererUrl: string
): Promise<{ ok: boolean; finalUrl: string; provider?: 'mp4' | 'hls' }> {
  if (isDummyMediaUrl(streamUrl)) {
    return { ok: false, finalUrl: streamUrl };
  }
  try {
    const refererOrigin = (() => {
      try {
        const p = new URL(refererUrl);
        return `${p.protocol}//${p.host}/`;
      } catch {
        return '';
      }
    })();

    const headers: Record<string, string> = {
      'User-Agent': BROWSER_UA,
      Accept: '*/*',
      Range: 'bytes=0-1023',
    };
    if (refererOrigin) headers.Referer = refererOrigin;

    const { response, finalUrl } = await safeFetchWithRedirects(streamUrl, headers, 4, 4500);
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    const contentRange = response.headers.get('content-range') || '';
    const contentLength = response.headers.get('content-length') || '';
    await response.body?.cancel().catch(() => {});

    if (response.status >= 400) {
      return { ok: false, finalUrl };
    }
    if (isDummyMediaUrl(finalUrl)) {
      return { ok: false, finalUrl };
    }
    if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
      return { ok: false, finalUrl };
    }
    if (ct.includes('application/vnd.apple.mpegurl') || ct.includes('application/x-mpegurl')) {
      return { ok: true, finalUrl, provider: 'hls' };
    }

    // Parse true total size from Content-Range (bytes 0-1023/TOTAL) or non-206 Content-Length
    let totalSize = 0;
    const rangeMatch = contentRange.match(/\/(\d+)\s*$/);
    if (rangeMatch?.[1]) {
      totalSize = Number(rangeMatch[1]);
    } else if (response.status === 200 && /^\d+$/.test(contentLength)) {
      totalSize = Number(contentLength);
    }

    // Reject tiny dummy/unlock MP4 files (e.g. 1.4 KB silent keep-alive assets)
    if (totalSize > 0 && totalSize < 45_000) {
      return { ok: false, finalUrl };
    }

    if (ct.startsWith('video/') || ct.startsWith('audio/')) {
      return { ok: true, finalUrl, provider: 'mp4' };
    }
    return {
      ok: response.ok || response.status === 206,
      finalUrl,
      provider: inferDirectStreamKind(finalUrl) || undefined,
    };
  } catch {
    return { ok: false, finalUrl: streamUrl };
  }
}

export interface ExtendedMetaFetchResult extends MetaFetchResult {
  missing_category_name: string | null;
  missing_model_names: string[];
  missing_channel_name: string | null;
}

export async function safeFetchVideoMetadata(
  rawUrl: string,
  options: {
    contentType?: 'video' | 'short';
    blockYouTubeShorts?: boolean;
    existingCategories?: Pick<Category, 'id' | 'name' | 'slug'>[];
    existingModels?: Pick<CreatorModel, 'id' | 'name' | 'slug'>[];
    existingChannels?: Pick<Channel, 'id' | 'name' | 'slug'>[];
    expectedThumbnailUrl?: string;
  } = {}
): Promise<ExtendedMetaFetchResult> {
  if (!isValidHttpsUrl(rawUrl)) {
    throw new Error('Only valid https:// URLs are allowed.');
  }

  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);

  if (options.contentType === 'short' && options.blockYouTubeShorts !== false && isYouTubeUrl(trimmed)) {
    throw new Error('YouTube and YouTube Shorts URLs are blocked for Shorts in Admin Settings.');
  }

  await assertPublicDns(parsed.hostname);

  const detected = detectProviderAndEmbed(trimmed);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');

  const fallbackTitle = (() => {
    const lastSeg = parsed.pathname.split('/').filter(Boolean).pop() || 'Untitled Video';
    return decodeURIComponent(lastSeg)
      .replace(/\.(mp4|webm|m3u8|m4v|ogv|gifv)$/i, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .slice(0, 120);
  })();

  let title = fallbackTitle;
  let description = '';
  let channelDescription = '';
  let channelName = extractChannelFromUrlPath(trimmed);
  let channelAvatarUrl = '';
  let channelProfileUrl = '';
  const modelAvatarUrls: Record<string, string> = {};
  const modelProfileUrls: Record<string, string> = {};
  let thumbnailUrl = '';
  let playableUrl = detected.playable_url;
  let finalProvider: VideoProvider = detected.provider;
  let durationSeconds = 0;
  let width = 0;
  let height = 0;
  let genre = '';
  let foundDirectStream = detected.provider === 'mp4' || detected.provider === 'hls';
  let foundExplicitEmbed = KNOWN_EMBED_PROVIDERS.has(detected.provider) || playableUrl !== trimmed;
  let pageBlocksIframe = false;
  const rawAuthors: string[] = [...extractModelsFromUrlPath(trimmed)];
  const rawTags: string[] = [...extractCategoryHintsFromUrlPath(trimmed)];

  // 1. Official allowlisted oEmbed JSON endpoints
  const oembedBuilder = OEMBED_HOST_MAP.get(host);
  if (oembedBuilder) {
    try {
      const { response } = await safeFetchWithRedirects(
        oembedBuilder(trimmed),
        {
          Accept: 'application/json',
          'User-Agent': BROWSER_UA,
        },
        2,
        6000
      );
      if (response.ok) {
        const text = await readTextCapped(response, 250_000);
        const data = JSON.parse(text) as Record<string, unknown>;
        if (typeof data.title === 'string' && data.title.trim()) {
          title = data.title.trim().slice(0, 160);
        }
        if (typeof data.description === 'string' && data.description.trim()) {
          description = data.description.trim().slice(0, 800);
        }
        if (typeof data.thumbnail_url === 'string' && isValidHttpsUrl(data.thumbnail_url)) {
          thumbnailUrl = data.thumbnail_url.trim();
        }
        if (typeof data.duration === 'number' || typeof data.duration === 'string') {
          durationSeconds = parseIsoDuration(data.duration);
        }
        if (typeof data.author_name === 'string' && data.author_name.trim()) {
          channelName = data.author_name.trim().slice(0, 60);
        }
        if (typeof data.width === 'number') width = data.width;
        if (typeof data.height === 'number') height = data.height;
        // Extract iframe src from official oEmbed HTML (e.g., Rumble) safely
        if (typeof data.html === 'string' && !foundExplicitEmbed) {
          const srcMatch = data.html.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
          const embedSrc = srcMatch?.[1] ? resolveAbsoluteHttpsUrl(srcMatch[1], trimmed) : '';
          if (embedSrc) {
            playableUrl = embedSrc;
            foundExplicitEmbed = true;
          }
        }
      }
    } catch {
      // Fallback to specialized API / HTML extraction below.
    }
  }

  // 2. Streamable public video API (direct MP4 + exact duration!)
  if (host === 'streamable.com') {
    const match = parsed.pathname.match(/\/(?:e\/)?([a-zA-Z0-9]+)/);
    if (match) {
      const code = match[1];
      try {
        const { response } = await safeFetchWithRedirects(
          `https://api.streamable.com/videos/${encodeURIComponent(code)}`,
          { Accept: 'application/json', 'User-Agent': BROWSER_UA },
          2,
          6000
        );
        if (response.ok) {
          const text = await readTextCapped(response, 250_000);
          const data = JSON.parse(text) as {
            title?: string;
            thumbnail_url?: string;
            files?: Record<string, { url?: string; duration?: number; width?: number; height?: number }>;
          };
          if (typeof data.title === 'string' && data.title.trim()) {
            title = data.title.trim().slice(0, 160);
          }
          if (typeof data.thumbnail_url === 'string') {
            const thumb = resolveAbsoluteHttpsUrl(data.thumbnail_url, 'https://streamable.com');
            if (thumb) thumbnailUrl = thumb;
          }
          const mp4Entry = data.files?.mp4 || data.files?.['mp4-mobile'];
          if (mp4Entry?.url) {
            const direct = resolveAbsoluteHttpsUrl(mp4Entry.url, 'https://streamable.com');
            if (direct) {
              playableUrl = direct;
              finalProvider = 'mp4';
              foundDirectStream = true;
            }
          }
          if (mp4Entry?.duration && !durationSeconds) {
            durationSeconds = parseIsoDuration(mp4Entry.duration);
          }
          if (mp4Entry?.width && !width) width = mp4Entry.width;
          if (mp4Entry?.height && !height) height = mp4Entry.height;
        }
      } catch {
        // Keep Streamable iframe embed fallback.
      }
    }
  }

  // 3. Reddit public JSON API (direct MP4 + duration + author/model + subreddit/category!)
  if (host === 'reddit.com' || host === 'old.reddit.com') {
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (cleanPath.includes('/comments/')) {
      try {
        const { response } = await safeFetchWithRedirects(
          `https://www.reddit.com${cleanPath}.json?raw_json=1`,
          { Accept: 'application/json', 'User-Agent': BROWSER_UA },
          2,
          6000
        );
        if (response.ok) {
          const text = await readTextCapped(response, 350_000);
          const json = JSON.parse(text) as Array<{
            data?: { children?: Array<{ data?: Record<string, unknown> }> };
          }>;
          const post = json?.[0]?.data?.children?.[0]?.data;
          if (post) {
            if (typeof post.title === 'string' && post.title.trim()) title = post.title.trim().slice(0, 160);
            if (typeof post.selftext === 'string' && post.selftext.trim()) {
              description = post.selftext.trim().slice(0, 800);
            }
            if (typeof post.author === 'string' && post.author !== '[deleted]') {
              rawAuthors.push(post.author);
            }
            if (typeof post.subreddit === 'string' && post.subreddit.trim()) {
              genre = post.subreddit.trim();
              rawTags.push(post.subreddit.trim());
            }
            const secureMedia = post.secure_media as { reddit_video?: Record<string, unknown> } | undefined;
            const rv = secureMedia?.reddit_video;
            if (rv && typeof rv.fallback_url === 'string' && isValidHttpsUrl(rv.fallback_url)) {
              playableUrl = rv.fallback_url;
              finalProvider = 'mp4';
              foundDirectStream = true;
              if (typeof rv.duration === 'number') durationSeconds = parseIsoDuration(rv.duration);
              if (typeof rv.width === 'number') width = rv.width;
              if (typeof rv.height === 'number') height = rv.height;
            }
            if (typeof post.thumbnail === 'string' && isValidHttpsUrl(post.thumbnail)) {
              thumbnailUrl = post.thumbnail;
            }
          }
        }
      } catch {
        // Fallback to HTML extraction below.
      }
    }
  }

  // 4. Internet Archive official JSON metadata API (direct MP4 stream + exact duration!)
  if (host === 'archive.org') {
    const match = parsed.pathname.match(/\/(?:details|embed)\/([a-zA-Z0-9._-]+)/);
    if (match) {
      const itemId = match[1];
      thumbnailUrl = `https://archive.org/services/img/${encodeURIComponent(itemId)}`;
      try {
        const { response } = await safeFetchWithRedirects(
          `https://archive.org/metadata/${encodeURIComponent(itemId)}`,
          { Accept: 'application/json', 'User-Agent': BROWSER_UA },
          2,
          6000
        );
        if (response.ok) {
          const text = await readTextCapped(response, 350_000);
          const data = JSON.parse(text) as {
            metadata?: Record<string, unknown>;
            files?: Array<Record<string, unknown>>;
          };
          const md = data.metadata || {};
          if (typeof md.title === 'string' && md.title.trim()) title = md.title.trim().slice(0, 160);
          if (typeof md.description === 'string') {
            description = md.description.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 800);
          }
          if (typeof md.runtime === 'string' || typeof md.runtime === 'number') {
            durationSeconds = parseIsoDuration(md.runtime);
          }
          if (typeof md.creator === 'string') rawAuthors.push(md.creator);
          else if (Array.isArray(md.creator)) {
            for (const c of md.creator) if (typeof c === 'string') rawAuthors.push(c);
          }
          if (typeof md.subject === 'string') {
            rawTags.push(...md.subject.split(/[,;]+/).map((s) => s.trim()).filter(Boolean));
          } else if (Array.isArray(md.subject)) {
            for (const s of md.subject) if (typeof s === 'string') rawTags.push(s.trim());
          }

          // Pick the best direct MP4 / WebM file for native inline playback
          const files = Array.isArray(data.files) ? data.files : [];
          const playableFiles = files.filter((f) => {
            const name = typeof f.name === 'string' ? f.name : '';
            return /\.(mp4|webm)$/i.test(name) && !/thumbs/i.test(name);
          });
          if (playableFiles.length > 0) {
            playableFiles.sort((a, b) => {
              const sizeA = Number(a.size || 0);
              const sizeB = Number(b.size || 0);
              const mp4A = /\.mp4$/i.test(String(a.name || '')) ? 1 : 0;
              const mp4B = /\.mp4$/i.test(String(b.name || '')) ? 1 : 0;
              if (mp4B !== mp4A) return mp4B - mp4A;
              return sizeA - sizeB;
            });
            const picked = playableFiles[0];
            const pickedName = String(picked.name || '');
            const encodedPath = pickedName
              .split('/')
              .map((seg) => encodeURIComponent(seg))
              .join('/');
            const directUrl = `https://archive.org/download/${encodeURIComponent(itemId)}/${encodedPath}`;
            if (isValidHttpsUrl(directUrl)) {
              playableUrl = directUrl;
              finalProvider = 'mp4';
              foundDirectStream = true;
            }
            if (!durationSeconds && (typeof picked.length === 'string' || typeof picked.length === 'number')) {
              durationSeconds = parseIsoDuration(picked.length);
            }
          }
        }
      } catch {
        // Keep Archive iframe embed fallback if metadata endpoint is unreachable.
      }
    }
  }

  // 5. SSRF-safe HTML inspection + HTTP Content-Type detection (extensionless MP4/HLS support!)
  const isDirectMedia = detected.provider === 'mp4' || detected.provider === 'hls';
  const needsMoreInfo =
    !foundDirectStream ||
    !durationSeconds ||
    !description ||
    !thumbnailUrl ||
    rawAuthors.length === 0 ||
    rawTags.length === 0;

  if (!isDirectMedia && host !== 'archive.org' && needsMoreInfo) {
    try {
      const { response, finalUrl } = await safeFetchWithRedirects(
        trimmed,
        {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': BROWSER_UA,
          Referer: `https://${parsed.hostname}/`,
        },
        4,
        7000
      );

      const contentType = (response.headers.get('content-type') || '').toLowerCase();

      // Auto-detect extensionless direct video / HLS responses from Content-Type!
      if (contentType.includes('application/vnd.apple.mpegurl') || contentType.includes('application/x-mpegurl')) {
        playableUrl = finalUrl;
        finalProvider = 'hls';
        foundDirectStream = true;
        pageBlocksIframe = false;
        await response.body?.cancel();
      } else if (contentType.startsWith('video/')) {
        playableUrl = finalUrl;
        finalProvider = 'mp4';
        foundDirectStream = true;
        pageBlocksIframe = false;
        await response.body?.cancel();
      } else {
        if (detected.provider === 'custom_embed' && !foundExplicitEmbed) {
          pageBlocksIframe = isEmbeddingBlockedByHeaders(response.headers);
        }

        if (response.ok && (contentType.includes('text/html') || contentType.includes('application/xhtml+xml'))) {
          const html = await readTextCapped(response, 750_000);
          const parsedHtml = extractMetadataFromHtml(html, finalUrl);

          const genericTitles = new Set([
            'instagram',
            'facebook',
            'vimeo',
            'dailymotion',
            'streamable',
            'internet archive',
            'tiktok',
            'reddit',
            'rumble',
            'log in',
            'sign in',
            'home',
            'watch',
          ]);
          const htmlTitleClean = parsedHtml.title?.trim() || '';
          if (
            htmlTitleClean &&
            !genericTitles.has(htmlTitleClean.toLowerCase()) &&
            (title === fallbackTitle || !title)
          ) {
            title = htmlTitleClean;
          }
          if (parsedHtml.description && !description) {
            description = parsedHtml.description;
          }
          if (parsedHtml.channel_description && !channelDescription) {
            channelDescription = parsedHtml.channel_description;
          }
          if (parsedHtml.channel_name && !channelName) {
            channelName = parsedHtml.channel_name;
          }
          if (parsedHtml.channel_avatar_url && !channelAvatarUrl) {
            channelAvatarUrl = parsedHtml.channel_avatar_url;
          }
          if (parsedHtml.channel_profile_url && !channelProfileUrl) {
            channelProfileUrl = parsedHtml.channel_profile_url;
          }
          for (const [k, v] of Object.entries(parsedHtml.model_avatar_urls || {})) {
            if (v && !modelAvatarUrls[k]) modelAvatarUrls[k] = v;
          }
          for (const [k, v] of Object.entries(parsedHtml.model_profile_urls || {})) {
            if (v && !modelProfileUrls[k]) modelProfileUrls[k] = v;
          }
          if (parsedHtml.thumbnail_url && !thumbnailUrl) {
            thumbnailUrl = parsedHtml.thumbnail_url;
          }
          if (parsedHtml.duration_seconds > 0 && !durationSeconds) {
            durationSeconds = parsedHtml.duration_seconds;
          }

          // Upgrade to native direct stream (.mp4 / .webm / .m3u8) whenever the official page exposes a real one!
          if (parsedHtml.direct_stream_url && !foundDirectStream && !isDummyMediaUrl(parsedHtml.direct_stream_url)) {
            const directKind = inferDirectStreamKind(parsedHtml.direct_stream_url);
            if (directKind) {
              playableUrl = parsedHtml.direct_stream_url;
              finalProvider = directKind;
              foundDirectStream = true;
              pageBlocksIframe = false;
            }
          } else if (parsedHtml.embed_url && !foundExplicitEmbed && !foundDirectStream) {
            const directKind = inferDirectStreamKind(parsedHtml.embed_url);
            if (directKind) {
              playableUrl = parsedHtml.embed_url;
              finalProvider = directKind;
              foundDirectStream = true;
              pageBlocksIframe = false;
            } else {
              playableUrl = parsedHtml.embed_url;
              foundExplicitEmbed = true;
              pageBlocksIframe = false;
            }
          }

          if (parsedHtml.genre && !genre) genre = parsedHtml.genre;
          if (parsedHtml.width && !width) width = parsedHtml.width;
          if (parsedHtml.height && !height) height = parsedHtml.height;
          rawAuthors.push(...parsedHtml.authors);
          rawTags.push(...parsedHtml.tags);
        }
      }
    } catch {
      // Gracefully keep already-extracted metadata if remote page blocks automated requests.
    }
  }

  // 5b. Verify Layer 1 direct stream URL actually responds with media; if 404/403/HTML, fall back to headless sniffer!
  if (foundDirectStream && !isDirectMedia) {
    const probe = await probeDirectStreamReachable(playableUrl, trimmed);
    if (probe.ok) {
      if (probe.finalUrl && isValidHttpsUrl(probe.finalUrl)) {
        // Keep trailing slash URL or upgraded HLS/MP4 final URL cleanly
        const finalKind = probe.provider || inferDirectStreamKind(probe.finalUrl);
        if (finalKind) {
          playableUrl = probe.finalUrl;
          finalProvider = finalKind;
        }
      }
    } else {
      foundDirectStream = false;
      playableUrl = detected.playable_url;
      finalProvider = detected.provider;
    }
  }

  // 5c. Reject any direct stream whose UUID conflicts with the expected thumbnail UUID
  const expectedThumbUuids = options.expectedThumbnailUrl
    ? extractUuidsFromText(options.expectedThumbnailUrl)
    : [];
  if (foundDirectStream && expectedThumbUuids.length > 0) {
    const streamUuids = extractUuidsFromText(playableUrl);
    if (streamUuids.length > 0 && !streamUuids.some((u) => expectedThumbUuids.includes(u))) {
      foundDirectStream = false;
      playableUrl = detected.playable_url;
      finalProvider = detected.provider;
    }
  }

  // 6. Layer 2: SSRF-guarded headless Chromium stream sniffer for JS-rendered players / SPAs
  const isKnownDirectEmbedHost =
    KNOWN_EMBED_PROVIDERS.has(detected.provider) ||
    isYouTubeUrl(trimmed) ||
    host === 'tiktok.com' ||
    host === 'rumble.com' ||
    host === 'loom.com';
  if (!isDirectMedia && !foundDirectStream && !isKnownDirectEmbedHost) {
    const sniffed = await sniffMediaWithBrowser(trimmed, {
      expectedThumbnailUrl: options.expectedThumbnailUrl,
    });
    if (sniffed) {
      const sniffedUuids = extractUuidsFromText(sniffed.stream_url);
      const conflictsWithExpected =
        expectedThumbUuids.length > 0 &&
        sniffedUuids.length > 0 &&
        !sniffedUuids.some((u) => expectedThumbUuids.includes(u));

      if (!conflictsWithExpected) {
        playableUrl = sniffed.stream_url;
        finalProvider = sniffed.provider;
        foundDirectStream = true;
        pageBlocksIframe = false;
        if (sniffed.title && (title === fallbackTitle || !title)) {
          title = sniffed.title;
        }
        if (sniffed.description && !description) {
          description = sniffed.description;
        }
        if (sniffed.thumbnail_url && !thumbnailUrl && !options.expectedThumbnailUrl) {
          thumbnailUrl = sniffed.thumbnail_url;
        }
        if (sniffed.duration_seconds > 0 && !durationSeconds) {
          durationSeconds = sniffed.duration_seconds;
        }
        if (sniffed.authors.length > 0) {
          rawAuthors.push(...sniffed.authors);
        }
        if (sniffed.author_avatar_url && !channelAvatarUrl && !isLikelySiteLogoOrPlaceholderAvatar(sniffed.author_avatar_url)) {
          channelAvatarUrl = sniffed.author_avatar_url;
        }
      }
    }
  }

  // Merge channel description if video description is empty or very brief
  if (!description && channelDescription) {
    description = channelDescription;
  } else if (description.length < 36 && channelDescription && !description.includes(channelDescription.slice(0, 20))) {
    description = `${description}\n${channelDescription}`.slice(0, 800);
  }

  // Pull any model/creator names mentioned inside the final description / channel description
  if (description) {
    rawAuthors.push(...extractModelsFromDescription(description));
  }

  // Fallback Instagram handle creator detection if no author found in meta tags
  if (rawAuthors.length === 0 && host === 'instagram.com') {
    const profileSeg = parsed.pathname.match(/^\/([a-zA-Z0-9._]+)\/(?:reel|reels|p)\//);
    if (profileSeg?.[1]) {
      const formatted = profileSeg[1]
        .replace(/[._-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
      if (formatted) rawAuthors.push(formatted);
    }
  }

  // Clean channel name (strictly reject official site names, domains & nav labels)
  const cleanChannelName = (() => {
    const c = channelName.replace(/^@+/, '').replace(/\s+/g, ' ').trim();
    if (!c || isSiteOrGenericChannelName(c, host, detected.source_name, detected.source_name)) {
      return '';
    }
    return c.slice(0, 60);
  })();

  const channelSlug = cleanChannelName ? slugify(cleanChannelName) : '';
  const modelNames = cleanModelNames(rawAuthors, 8).filter(
    (m) =>
      (!channelSlug || slugify(m) !== channelSlug) &&
      !isSiteOrGenericChannelName(m, host, detected.source_name, detected.source_name)
  );

  // Deduplicate ALL video tags (up to 30) while stripping site/domain names & channel duplicates
  const seenTagSlugs = new Set<string>();
  const dedupTags = rawTags
    .map((t) => formatTagName(t))
    .filter((t) => {
      if (!t || t.length < 2 || t.length > 36) return false;
      if (isSiteOrGenericCategoryName(t, host, detected.source_name)) return false;
      const key = slugify(t);
      if (!key || (channelSlug && key === channelSlug)) return false;
      if (seenTagSlugs.has(key)) return false;
      seenTagSlugs.add(key);
      return true;
    })
    .slice(0, 30);
  const safeGenre =
    genre && !isSiteOrGenericCategoryName(genre, host, detected.source_name) ? formatTagName(genre) : '';
  if (safeGenre && !seenTagSlugs.has(slugify(safeGenre))) {
    dedupTags.unshift(safeGenre);
  }

  const detectedType = inferContentType(trimmed, width, height, durationSeconds);

  const existingCategories = options.existingCategories || [];
  const catDecision = inferCategoryName({
    title,
    description,
    genre: safeGenre,
    tags: dedupTags,
    existingCategories,
    sourceHost: host,
    sourceName: detected.source_name,
  });

  const existingModels = options.existingModels || [];
  const modelMatch = matchExistingModels(modelNames, existingModels);

  const existingChannels = options.existingChannels || [];
  const matchedChannel = channelSlug
    ? existingChannels.find(
        (c) => c.slug === channelSlug || c.name.toLowerCase() === cleanChannelName.toLowerCase()
      ) || null
    : null;

  // Build likely same-origin profile URL candidates when the watch page didn't expose a direct <a href>
  const buildCandidateProfileUrls = (name: string, kind: 'model' | 'channel'): string[] => {
    const slug = slugify(name);
    if (!slug) return [];
    const skipHosts = new Set([
      'reddit.com',
      'old.reddit.com',
      'youtube.com',
      'youtu.be',
      'vimeo.com',
      'dailymotion.com',
      'dai.ly',
      'streamable.com',
      'archive.org',
      'tiktok.com',
      'instagram.com',
      'facebook.com',
    ]);
    if (skipHosts.has(host)) return [];
    const origin = `${parsed.protocol}//${parsed.host}`;
    const paths =
      kind === 'model'
        ? [`/model/${slug}`, `/models/${slug}`, `/pornstar/${slug}`, `/pornstars/${slug}`, `/creator/${slug}`]
        : [`/channel/${slug}`, `/channels/${slug}`, `/studio/${slug}`, `/studios/${slug}`];
    return paths.map((p) => `${origin}${p}`);
  };

  // SSRF-safe profile-page avatar fetcher (works on same-site HTML profile pages + Reddit user JSON)
  const peekProfileAvatar = async (profileUrl: string): Promise<string> => {
    if (!profileUrl || !isValidHttpsUrl(profileUrl)) return '';
    try {
      const pUrl = new URL(profileUrl);
      const pHost = pUrl.hostname.toLowerCase().replace(/^www\./, '');
      const baseClean = host.replace(/^www\./, '');
      if (pHost !== baseClean && !pHost.endsWith(`.${baseClean}`) && !baseClean.endsWith(`.${pHost}`)) {
        return '';
      }
      const { response, finalUrl } = await safeFetchWithRedirects(
        profileUrl,
        {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'User-Agent': BROWSER_UA,
          Referer: `https://${parsed.hostname}/`,
        },
        2,
        4500
      );
      if (!response.ok) return '';
      const ct = (response.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('application/xhtml+xml')) {
        await response.body?.cancel().catch(() => {});
        return '';
      }
      const html = await readTextCapped(response, 400_000);
      const found = extractProfilePhotoFromHtml(html, finalUrl);
      if (found && isValidHttpsUrl(found) && !isLikelySiteLogoOrPlaceholderAvatar(found)) {
        return found;
      }
      return '';
    } catch {
      return '';
    }
  };

  const peekRedditUserAvatar = async (username: string): Promise<string> => {
    const cleanUser = username.replace(/^u\//i, '').replace(/\s+/g, '').trim();
    if (!cleanUser || !/^[a-zA-Z0-9_-]+$/.test(cleanUser)) return '';
    try {
      const { response } = await safeFetchWithRedirects(
        `https://www.reddit.com/user/${encodeURIComponent(cleanUser)}/about.json?raw_json=1`,
        { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
        2,
        4000
      );
      if (!response.ok) return '';
      const text = await readTextCapped(response, 150_000);
      const json = JSON.parse(text) as { data?: Record<string, unknown> };
      const info = json?.data;
      if (!info) return '';
      const sub = (info.subreddit && typeof info.subreddit === 'object' ? info.subreddit : null) as
        | Record<string, unknown>
        | null;
      for (const rawImg of [info.icon_img, info.snoovatar_img, sub?.icon_img]) {
        if (typeof rawImg === 'string' && isValidHttpsUrl(rawImg) && !isLikelySiteLogoOrPlaceholderAvatar(rawImg)) {
          return rawImg.trim();
        }
      }
      return '';
    } catch {
      return '';
    }
  };

  const resolveEntityAvatar = async (
    name: string,
    kind: 'model' | 'channel',
    directProfileUrl: string
  ): Promise<string> => {
    if (host === 'reddit.com' || host === 'old.reddit.com') {
      if (kind === 'model') {
        const hit = await peekRedditUserAvatar(name);
        if (hit) return hit;
      }
    }
    const candidates: string[] = [];
    if (directProfileUrl) candidates.push(directProfileUrl);
    if (!isDirectMedia) {
      for (const c of buildCandidateProfileUrls(name, kind)) {
        if (!candidates.includes(c)) candidates.push(c);
      }
    }
    // Check explicit profile link first, then up to 3 likely same-site profile routes
    for (const candidateUrl of candidates.slice(0, directProfileUrl ? 4 : 3)) {
      const hit = await peekProfileAvatar(candidateUrl);
      if (hit) return hit;
    }
    return '';
  };

  // Run cross-profile avatar lookups in parallel for channel + ALL detected models (capped to 6 models)
  const avatarTasks: Array<Promise<void>> = [];
  if (!channelAvatarUrl && cleanChannelName) {
    avatarTasks.push(
      resolveEntityAvatar(cleanChannelName, 'channel', channelProfileUrl).then((hit) => {
        if (hit && !channelAvatarUrl) channelAvatarUrl = hit;
      })
    );
  }
  for (const mName of modelNames.slice(0, 6)) {
    const key = slugify(mName);
    if (!key || modelAvatarUrls[key]) continue;
    avatarTasks.push(
      resolveEntityAvatar(mName, 'model', modelProfileUrls[key] || '').then((hit) => {
        if (hit && !modelAvatarUrls[key]) modelAvatarUrls[key] = hit;
      })
    );
  }
  if (avatarTasks.length > 0) {
    await Promise.allSettled(avatarTasks);
  }

  // When a video has a single detected model and no channel, reuse sniffed author avatar for that model
  if (modelNames.length === 1 && !cleanChannelName && channelAvatarUrl) {
    const soloKey = slugify(modelNames[0]);
    if (soloKey && !modelAvatarUrls[soloKey]) {
      modelAvatarUrls[soloKey] = channelAvatarUrl;
    }
  }

  // Determine clear playability status for the admin UI
  let embedStatus: MetaFetchResult['embed_status'] = 'unknown';
  let streamNote = '';

  if (foundDirectStream) {
    embedStatus = 'playable_direct';
    streamNote = `Direct ${finalProvider.toUpperCase()} stream ready — plays natively inside this site.`;
  } else if (foundExplicitEmbed) {
    embedStatus = 'playable_embed';
    streamNote = 'Official embed player URL resolved — plays inside this site.';
  } else if (pageBlocksIframe) {
    embedStatus = 'embed_blocked';
    streamNote =
      'This official site blocks iframe embedding (login/anti-embed protection). Paste a direct .mp4/.m3u8 stream link or an official embed URL to stream inline.';
  } else {
    embedStatus = 'unknown';
    streamNote =
      'No direct .mp4/.m3u8 or embed URL was exposed publicly by this page. Use the Preview Player button to test, or paste the direct stream/embed URL.';
  }

  return {
    title,
    description,
    thumbnail_url: thumbnailUrl,
    playable_url: playableUrl,
    provider: finalProvider,
    duration_seconds: durationSeconds,
    source_name: detected.source_name,
    detected_type: detectedType,
    suggested_category_id: catDecision.matchedCategoryId,
    suggested_category_name: catDecision.categoryName || undefined,
    missing_category_name:
      !catDecision.matchedCategoryId && catDecision.categoryName ? catDecision.categoryName : null,
    suggested_model_ids: modelMatch.matchedIds,
    suggested_model_names: modelNames,
    model_avatar_urls: modelAvatarUrls,
    missing_model_names: modelMatch.missingNames,
    suggested_channel_id: matchedChannel?.id || null,
    channel_name: cleanChannelName || undefined,
    channel_avatar_url: channelAvatarUrl || undefined,
    missing_channel_name: !matchedChannel && cleanChannelName ? cleanChannelName : null,
    embed_status: embedStatus,
    stream_note: streamNote,
    tags: dedupTags,
  };
}
