import { isValidHttpsUrl, resolveAbsoluteHttpsUrl } from './logic.ts';
import { decodeHtmlEntities, parseIsoDuration } from './metaParser.ts';
import type { ChannelVideoCandidate, VideoType } from './types.ts';

export interface ParsedChannelProfile {
  channel_name: string;
  avatar_url: string;
  bio: string;
  videos: ChannelVideoCandidate[];
}

const SKIP_PATH_RE =
  /\/(?:login|signin|sign-in|signup|sign-up|register|logout|account|settings|privacy|terms|dmca|2257|contact|support|help|faq|about|pricing|premium|upgrade|billing|search|tags?|categories?|category|genres?|playlists?|collections?|feed|explore|trending|popular|newest|latest|top-rated|random|history|likes?|favorites?|favourites?|subscriptions?|followers?|following|messages?|notifications?|comments?|upload|api|static|assets|rss|sitemap|gallery|galleries|photos?|pics?|pictures?|images?|albums?|gifs?|slideshows?|sets?|stories|story|blogs?|news|articles?|wallpapers?|screenshots?)(?:\/|$)/i;

const PROFILE_LIST_ONLY_RE =
  /^\/(?:channels?|models?|performers?|pornstars?|actors?|studio|studios|users?|profiles?|creators?)\/?$/i;

const GALLERY_URL_RE =
  /(?:^|\/|-|_)(?:gallery|galleries|photo|photos|photoshoot|photoset|pic|pics|picture|pictures|image|images|album|albums|slideshow|gif|gifs|wallpaper|wallpapers|screenshot|screenshots|picset|imgset)(?:\/|-|_|\d|$)/i;

const GALLERY_QUERY_RE = /(?:^|[?&])(?:type|media|tab|filter|view|kind)=(?:photos?|pics?|pictures?|images?|galleries|gallery|albums?|gifs?)(?:&|$)/i;

const GALLERY_TEXT_RE =
  /\b(?:\d+\s+(?:photos?|pics?|pictures?|images?)|photo\s*(?:gallery|album|set)|image\s*(?:gallery|set)|pic\s*set|picture\s*set|open\s+gallery|view\s+album)\b/i;

const VIDEO_ITEM_PATH_RE =
  /(?:\/videos?\/[^/]+|\/movies?\/[^/]+|\/scenes?\/[^/]+|\/media\/[^/]+|\/films?\/[^/]+|\/episodes?\/[^/]+|\/ep\/[^/]+|\/vid\/[^/]+|\/play\/[^/]+|\/stream\/[^/]+|\/content\/[^/]+|\/item\/[^/]+|\/watch(?:\/|\?.*v=)|\/post\/[^/]+|\/reels?\/[^/]+|\/shorts?\/[^/]+|\/clips?\/[^/]+|\/viewkey=[a-z0-9]+|\/view_video\.php|\/v\/[a-zA-Z0-9_-]{3,}|\/details\/[a-zA-Z0-9._-]+|\/video[-_]?\d+|\/video-[a-z0-9_-]+)/i;

/**
 * Returns true if a URL or surrounding anchor metadata clearly points to a photo gallery/image
 * rather than an original playable video.
 */
export function isGalleryOrPhotoItem(url: string, metaText: string = ''): boolean {
  if (url) {
    try {
      const parsed = new URL(url.trim());
      const pathLower = parsed.pathname.toLowerCase();
      if (/\.(?:jpg|jpeg|png|webp|gif|avif|bmp|svg|ico)(?:$|\?)/i.test(pathLower)) {
        return true;
      }
      if (GALLERY_URL_RE.test(pathLower)) {
        return true;
      }
      if (GALLERY_QUERY_RE.test(parsed.search.toLowerCase())) {
        return true;
      }
    } catch {
      if (GALLERY_URL_RE.test(url.toLowerCase())) return true;
    }
  }
  if (metaText) {
    const clean = metaText.toLowerCase();
    if (
      /data-(?:type|media-type|kind|content-type)=["']?(?:photo|image|gallery|pic|album|gif)/i.test(clean) ||
      /\bdata-gallery(?:=|\b)/i.test(clean) ||
      /\bclass=["'][^"']*\b(?:gallery[-_]?item|photo[-_]?item|image[-_]?card|album[-_]?card|pic[-_]?thumb|photo[-_]?card|gallery[-_]?thumb)\b/i.test(clean) ||
      GALLERY_TEXT_RE.test(clean)
    ) {
      return true;
    }
  }
  return false;
}

export function normalizeCandidateUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    parsed.hostname = parsed.hostname.toLowerCase().replace(/^(?:www|m)\./, '');
    parsed.hash = '';
    // Remove common tracking query params while keeping essential IDs (v, viewkey, id, video_id)
    const keepParams = new URLSearchParams();
    for (const key of ['v', 'viewkey', 'id', 'video_id']) {
      const val = parsed.searchParams.get(key);
      if (val) keepParams.set(key, val);
    }
    parsed.search = keepParams.toString();
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return parsed.toString();
  } catch {
    return rawUrl.trim().replace(/\/+$/, '');
  }
}

export function cleanChannelTitle(rawTitle: string, fallbackHost: string = ''): string {
  let clean = decodeHtmlEntities(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';

  // Strip common site suffix patterns ("SwayWinkz - FIKFAP", "Jane Doe Videos | SiteName")
  const splitParts = clean.split(/\s+(?:\||-|–|—|·|•)\s+/);
  if (splitParts.length >= 2) {
    clean = splitParts[0].trim();
  }
  clean = clean
    .replace(/\s*\(@[^)]+\)\s*/g, ' ')
    .replace(/\s+(?:free\s+)?(?:hd\s+)?(?:videos?|porn\s+videos?|channel|profile|official|movies?|clips?)\s*$/i, '')
    .replace(/^watch\s+/i, '')
    .replace(/^@/, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (fallbackHost) {
    const hostRoot = fallbackHost.replace(/^www\./, '').split('.')[0].toLowerCase();
    if (clean.toLowerCase() === hostRoot) return '';
  }
  return clean.slice(0, 80);
}

export function extractUsernameFromProfileUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.trim());
    const segs = parsed.pathname.split('/').filter(Boolean);
    const patterns = [
      /^\/(?:user|users|u|profile|profiles|channel|channels|model|models|creator|creators|performer|pornstar|actor|author|@)\/?([^/?#]+)/i,
      /^\/@([^/?#]+)/i,
    ];
    for (const re of patterns) {
      const m = parsed.pathname.match(re);
      if (m?.[1]) {
        const cleaned = decodeURIComponent(m[1])
          .replace(/^@/, '')
          .replace(/[-_]+/g, ' ')
          .trim();
        if (cleaned.length >= 2 && cleaned.length <= 60) return cleaned;
      }
    }
    if (segs.length === 1 && segs[0].startsWith('@')) {
      return decodeURIComponent(segs[0].slice(1)).replace(/[-_]+/g, ' ').trim();
    }
    return '';
  } catch {
    return '';
  }
}

export function extractFikfapUsername(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    if (host !== 'fikfap.com') return null;
    const match = parsed.pathname.match(/^\/(?:user|profile)\/([a-zA-Z0-9._-]+)/i);
    return match?.[1] || null;
  } catch {
    return null;
  }
}

export function isLikelyVideoItemUrl(candidateUrl: string, baseUrl: string): boolean {
  if (!candidateUrl || !isValidHttpsUrl(candidateUrl)) return false;
  try {
    const cand = new URL(candidateUrl);
    const base = new URL(baseUrl);
    const candHost = cand.hostname.toLowerCase().replace(/^www\./, '');
    const baseHost = base.hostname.toLowerCase().replace(/^www\./, '');

    // Must stay on the same origin site (or subdomain)
    if (candHost !== baseHost && !candHost.endsWith(`.${baseHost}`) && !baseHost.endsWith(`.${candHost}`)) {
      return false;
    }

    // Never match the profile page itself
    if (normalizeCandidateUrl(candidateUrl) === normalizeCandidateUrl(baseUrl)) {
      return false;
    }

    const fullPath = `${cand.pathname}${cand.search}`;
    if (cand.pathname === '/' || cand.pathname.length < 4) return false;
    if (/\.(?:jpg|jpeg|png|webp|gif|avif|bmp|svg|css|js|ico|woff2?|json|xml|pdf|zip)$/i.test(cand.pathname)) {
      return false;
    }
    if (isGalleryOrPhotoItem(candidateUrl)) {
      return false;
    }
    if (PROFILE_LIST_ONLY_RE.test(cand.pathname)) {
      return false;
    }
    if (SKIP_PATH_RE.test(cand.pathname) && !VIDEO_ITEM_PATH_RE.test(fullPath)) {
      return false;
    }
    if (VIDEO_ITEM_PATH_RE.test(fullPath)) return true;

    // Also accept tube-style slugs ending with a numeric id ONLY when not a gallery/photo path
    if (/\/[a-z0-9][a-z0-9_-]{3,}-\d{2,}\/?$/i.test(cand.pathname) && !SKIP_PATH_RE.test(cand.pathname)) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function isSameOriginNonSkipCardUrl(candidateUrl: string, baseUrl: string): boolean {
  if (!candidateUrl || !isValidHttpsUrl(candidateUrl)) return false;
  try {
    const cand = new URL(candidateUrl);
    const base = new URL(baseUrl);
    const candHost = cand.hostname.toLowerCase().replace(/^www\./, '');
    const baseHost = base.hostname.toLowerCase().replace(/^www\./, '');
    if (candHost !== baseHost && !candHost.endsWith(`.${baseHost}`) && !baseHost.endsWith(`.${candHost}`)) {
      return false;
    }
    if (normalizeCandidateUrl(candidateUrl) === normalizeCandidateUrl(baseUrl)) return false;
    if (cand.pathname === '/' || cand.pathname.length < 4) return false;
    if (PROFILE_LIST_ONLY_RE.test(cand.pathname)) return false;
    if (SKIP_PATH_RE.test(cand.pathname)) return false;
    if (isGalleryOrPhotoItem(candidateUrl)) return false;
    if (/\.(?:jpg|jpeg|png|webp|gif|avif|bmp|svg|css|js|ico|woff2?|json|xml|pdf|zip)$/i.test(cand.pathname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function inferItemType(url: string, durationSeconds: number, pageUrl: string): VideoType {
  if (/\/(?:shorts?|reel|reels|post)\//i.test(url)) return 'short';
  if (/fikfap\.com/i.test(pageUrl)) return 'short';
  if (durationSeconds > 0 && durationSeconds <= 65) return 'short';
  return 'video';
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function getMetaContent(html: string, key: string): string {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re1 = new RegExp(
    `<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
    'i'
  );
  const re2 = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`,
    'i'
  );
  const m = html.match(re1) || html.match(re2);
  return m?.[1] ? decodeHtmlEntities(m[1]).trim() : '';
}

function getAttr(tag: string, name: string): string {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  const raw = m?.[1] ?? m?.[2] ?? m?.[3] ?? '';
  return decodeHtmlEntities(raw).trim();
}

const AVATAR_PLACEHOLDER_RE =
  /(?:\/api\/avatars\/|default[-_]?(?:avatar|profile|user|pic|photo|img)|no[-_]?(?:avatar|photo|image|pic)|placeholder|blank\.(?:png|jpg|gif)|spacer\.|pixel\.|1x1\.|favicon|apple-touch-icon|site[-_]?logo|brand[-_]?logo|og[-_]?default|share[-_]?default|watermark|sprite)/i;

const AVATAR_ATTR_RE =
  /(?:avatar|profile[-_]?(?:pic|photo|img|image|avatar|thumb|icon)|channel[-_]?(?:avatar|icon|logo|pic|photo|img)|model[-_]?(?:avatar|pic|photo|img|image|thumb|icon)|creator[-_]?(?:avatar|pic|photo|img|icon)|performer[-_]?(?:avatar|pic|photo|img|icon)|studio[-_]?(?:avatar|logo|icon|pic)|user[-_]?(?:avatar|pic|photo|img|icon)|author[-_]?(?:avatar|pic|photo|img)|pfp|headshot|portrait)/i;

const AVATAR_STRONG_ATTR_RE =
  /(?:avatar|profile[-_]?(?:pic|photo|img|image|avatar)|channel[-_]?(?:avatar|logo)|model[-_]?(?:avatar|photo|pic)|creator[-_]?avatar|performer[-_]?photo|user[-_]?avatar|pfp|headshot)/i;

/**
 * Returns true if an image URL or metadata clearly looks like a site logo, favicon,
 * default/blank avatar, SVG icon, or tracking pixel rather than a creator profile photo.
 */
export function isLikelySiteLogoOrPlaceholderAvatar(url: string, metaText: string = ''): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (!trimmed || /^data:/i.test(trimmed)) return true;
  if (/\.(?:svg|ico)(?:$|\?|#)/i.test(trimmed)) return true;
  if (AVATAR_PLACEHOLDER_RE.test(trimmed)) return true;
  if (metaText) {
    const clean = metaText.toLowerCase();
    if (/(?:default[-_]?avatar|no[-_]?avatar|placeholder|site[-_]?logo|brand[-_]?logo|favicon)/i.test(clean)) {
      return true;
    }
  }
  return false;
}

function extractFirstUrlFromSrcset(srcset: string): string {
  if (!srcset) return '';
  const entries = srcset
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (entries.length === 0) return '';
  // Prefer the last/largest entry when widths are specified
  let bestUrl = '';
  let bestScore = -1;
  for (const entry of entries) {
    const pieces = entry.split(/\s+/);
    const candidate = pieces[0] || '';
    if (!candidate) continue;
    const descriptor = pieces[1] || '';
    const wMatch = descriptor.match(/^(\d+)w$/i);
    const xMatch = descriptor.match(/^(\d+(?:\.\d+)?)x$/i);
    const score = wMatch ? Number(wMatch[1]) : xMatch ? Number(xMatch[1]) * 500 : 100;
    if (score >= bestScore) {
      bestScore = score;
      bestUrl = candidate;
    }
  }
  return bestUrl;
}

function extractUrlFromLdImageField(val: unknown, pageUrl: string): string {
  if (!val) return '';
  if (typeof val === 'string') {
    const resolved = resolveAbsoluteHttpsUrl(val, pageUrl);
    return resolved && !isLikelySiteLogoOrPlaceholderAvatar(resolved) ? resolved : '';
  }
  if (Array.isArray(val)) {
    for (const item of val) {
      const hit = extractUrlFromLdImageField(item, pageUrl);
      if (hit) return hit;
    }
    return '';
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const raw = obj.url || obj.contentUrl || obj['@id'];
    if (typeof raw === 'string') {
      const resolved = resolveAbsoluteHttpsUrl(raw, pageUrl);
      return resolved && !isLikelySiteLogoOrPlaceholderAvatar(resolved) ? resolved : '';
    }
  }
  return '';
}

/**
 * Extracts the best profile photo / avatar HTTPS URL from a channel or model HTML page,
 * prioritizing structured JSON-LD & explicit avatar <img> elements over generic og:image.
 */
export function extractProfilePhotoFromHtml(html: string, pageUrl: string, profileName: string = ''): string {
  if (!html) return '';
  const candidates: Array<{ url: string; score: number }> = [];
  const normalizedName = profileName.trim().toLowerCase();
  const push = (rawUrl: string, score: number, metaText = '') => {
    const resolved = resolveAbsoluteHttpsUrl(decodeHtmlEntities(rawUrl), pageUrl);
    if (!resolved) return;
    if (isLikelySiteLogoOrPlaceholderAvatar(resolved, metaText)) return;
    candidates.push({ url: resolved, score });
  };

  // 1. JSON-LD Person / ProfilePage / Organization / CollectionPage
  const ldRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = ldRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(ldMatch[1].trim()) as unknown;
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const item of node) walk(item);
          return;
        }
        const obj = node as Record<string, unknown>;
        const typeStr = String(obj['@type'] || '');
        if (/ProfilePage|Person|Organization|CollectionPage/i.test(typeStr)) {
          for (const key of ['image', 'avatar', 'logo', 'thumbnailUrl']) {
            const hit = extractUrlFromLdImageField(obj[key], pageUrl);
            if (hit) push(hit, key === 'avatar' || key === 'image' ? 95 : 85);
          }
        }
        for (const nestedKey of ['mainEntity', 'author', 'creator', 'publisher']) {
          const nested = obj[nestedKey];
          if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
            const nObj = nested as Record<string, unknown>;
            for (const key of ['image', 'avatar', 'logo']) {
              const hit = extractUrlFromLdImageField(nObj[key], pageUrl);
              if (hit) push(hit, 90);
            }
          }
        }
        if (obj['@graph']) walk(obj['@graph']);
      };
      walk(parsed);
    } catch {
      // ignore invalid JSON-LD blocks
    }
  }

  // 2. Explicit profile / avatar <img> tags (also inspects surrounding parent wrapper attributes & alt matching profile name)
  const imgRe = /<img\b[^>]*>/gi;
  let imgMatch: RegExpExecArray | null;
  while ((imgMatch = imgRe.exec(html)) !== null) {
    const tag = imgMatch[0];
    const cls = getAttr(tag, 'class');
    const id = getAttr(tag, 'id');
    const alt = getAttr(tag, 'alt');
    const itemprop = getAttr(tag, 'itemprop');
    const testId = getAttr(tag, 'data-testid');
    const selfMeta = `${cls} ${id} ${alt} ${itemprop} ${testId}`;

    // Inspect nearest preceding opening tags (~240 chars before <img>) for wrapper hints like <div class="model-photo"> or <figure class="avatar">
    const beforeSlice = html.slice(Math.max(0, imgMatch.index - 240), imgMatch.index);
    const parentTags = beforeSlice.match(/<(?:div|figure|picture|a|span|header|section)\b[^>]*>/gi) || [];
    const parentMeta = parentTags
      .slice(-2)
      .map((pt) => `${getAttr(pt, 'class')} ${getAttr(pt, 'id')} ${getAttr(pt, 'data-testid')}`)
      .join(' ');
    const combinedMeta = `${selfMeta} ${parentMeta}`;

    const isItempropImage = /^image$/i.test(itemprop);
    const altMatchesName =
      normalizedName.length >= 2 &&
      alt.trim().toLowerCase().includes(normalizedName) &&
      !/(?:video[-_]?thumb|card[-_]?thumb|grid[-_]?thumb|poster[-_]?img)/i.test(combinedMeta);
    const hasAvatarHint = AVATAR_ATTR_RE.test(combinedMeta) || isItempropImage || altMatchesName;
    if (!hasAvatarHint) continue;

    // Skip video thumbnail images that happen to have alt text containing "model"
    if (/(?:video[-_]?thumb|card[-_]?thumb|grid[-_]?thumb|poster[-_]?img)/i.test(selfMeta)) continue;

    const src =
      getAttr(tag, 'data-src') ||
      getAttr(tag, 'data-original') ||
      getAttr(tag, 'data-lazy-src') ||
      extractFirstUrlFromSrcset(getAttr(tag, 'data-srcset')) ||
      extractFirstUrlFromSrcset(getAttr(tag, 'srcset')) ||
      getAttr(tag, 'src');
    if (!src) continue;

    let score = 70;
    if (AVATAR_STRONG_ATTR_RE.test(`${cls} ${id} ${testId}`)) score = 102;
    else if (AVATAR_STRONG_ATTR_RE.test(parentMeta)) score = 94;
    else if (isItempropImage) score = 88;
    else if (AVATAR_ATTR_RE.test(parentMeta)) score = 84;
    else if (altMatchesName) score = 80;
    else if (AVATAR_ATTR_RE.test(alt)) score = 74;
    if (/avatar|profile|pfp|model|channel|performer/i.test(src)) score += 6;
    push(src, score, combinedMeta);
  }

  // 3. CSS background-image: url(...) and data-bg/data-background on avatar/profile elements
  const bgTagRe = /<(?:div|span|a|figure|section|header)\b[^>]*>/gi;
  let bgMatch: RegExpExecArray | null;
  while ((bgMatch = bgTagRe.exec(html)) !== null) {
    const tag = bgMatch[0];
    const meta = `${getAttr(tag, 'class')} ${getAttr(tag, 'id')} ${getAttr(tag, 'data-testid')}`;
    if (!AVATAR_ATTR_RE.test(meta)) continue;
    const dataBg =
      getAttr(tag, 'data-bg') ||
      getAttr(tag, 'data-background') ||
      getAttr(tag, 'data-background-image');
    if (dataBg) {
      push(dataBg, 83, meta);
    }
    const style = getAttr(tag, 'style');
    if (style && /background(?:-image)?\s*:/i.test(style)) {
      const uMatch = style.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
      if (uMatch?.[1]) {
        push(uMatch[1], 82, meta);
      }
    }
  }

  // 4. <link rel="image_src" href="..."> fallback
  const imageSrcMatch = html.match(/<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i)
    || html.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']image_src["']/i);
  if (imageSrcMatch?.[1]) {
    push(imageSrcMatch[1], 62);
  }

  // 5. OpenGraph / Twitter image fallback (lower priority than explicit avatar <img>)
  const metaImg =
    getMetaContent(html, 'og:image:secure_url') ||
    getMetaContent(html, 'og:image') ||
    getMetaContent(html, 'twitter:image:src') ||
    getMetaContent(html, 'twitter:image');
  if (metaImg) {
    push(metaImg, 55);
  }

  if (candidates.length === 0) return '';
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].url;
}

/**
 * Extracts same-origin pagination links (rel="next", ?page=N, /page/N/) from HTML.
 */
export function extractPaginationUrlsFromHtml(html: string, pageUrl: string, maxPages: number = 4): string[] {
  if (!html) return [];
  const results: string[] = [];
  const seen = new Set<string>([normalizeCandidateUrl(pageUrl)]);
  let baseParsed: URL;
  try {
    baseParsed = new URL(pageUrl);
  } catch {
    return [];
  }
  const baseHost = baseParsed.hostname.toLowerCase().replace(/^www\./, '');

  const addCandidate = (rawHref: string) => {
    if (results.length >= maxPages) return;
    const abs = resolveAbsoluteHttpsUrl(decodeHtmlEntities(rawHref), pageUrl);
    if (!abs || !isValidHttpsUrl(abs)) return;
    try {
      const cand = new URL(abs);
      const candHost = cand.hostname.toLowerCase().replace(/^www\./, '');
      if (candHost !== baseHost && !candHost.endsWith(`.${baseHost}`) && !baseHost.endsWith(`.${candHost}`)) {
        return;
      }
      // Preserve ?page= param in dedupe key since normalizeCandidateUrl strips page
      const pageNum = cand.searchParams.get('page') || cand.searchParams.get('p') || '';
      const pathPage = cand.pathname.match(/\/page\/(\d+)\/?$/i)?.[1] || '';
      const curPageNum = Number(
        baseParsed.searchParams.get('page') ||
          baseParsed.searchParams.get('p') ||
          baseParsed.pathname.match(/\/page\/(\d+)\/?$/i)?.[1] ||
          '1'
      );
      const nextNum = Number(pageNum || pathPage || '0');
      const dedupeKey = `${cand.origin}${cand.pathname.replace(/\/+$/, '')}|${pageNum || pathPage}`;
      if (seen.has(dedupeKey)) return;
      if (!pageNum && !pathPage && seen.has(normalizeCandidateUrl(abs))) return;
      if (nextNum > 0 && nextNum <= curPageNum) return;
      seen.add(dedupeKey);
      results.push(abs);
    } catch {
      // ignore invalid
    }
  };

  // 1. <link rel="next" href="...">
  const linkNextRe = /<link\b[^>]*rel=["']next["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkNextRe.exec(html)) !== null) {
    const href = getAttr(m[0], 'href');
    if (href) addCandidate(href);
  }

  // 2. <a rel="next" ...>, class="next", aria-label="Next", or ?page=2..5 / /page/2..5/
  const aRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  while ((m = aRe.exec(html)) !== null && results.length < maxPages) {
    const attrs = m[1] || '';
    const inner = stripTags(m[2] || '').toLowerCase();
    const href = getAttr(attrs, 'href');
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) continue;
    const rel = getAttr(attrs, 'rel').toLowerCase();
    const cls = getAttr(attrs, 'class').toLowerCase();
    const aria = getAttr(attrs, 'aria-label').toLowerCase();
    const isNextLink =
      rel.includes('next') ||
      /\bnext(?:[-_]?page)?\b/.test(cls) ||
      /\bnext\b/.test(aria) ||
      inner === 'next' ||
      inner === 'next page' ||
      inner === '›' ||
      inner === '»';
    const isPageParam = /[?&](?:page|p)=([2-9])\b/i.test(href) || /\/page\/([2-9])(?:\/|$)/i.test(href);
    if (isNextLink || isPageParam) {
      addCandidate(href);
    }
  }

  return results;
}

/**
 * Pure parser that extracts channel/model profile metadata and publicly visible video links
 * from a channel/profile HTML page.
 */
export function extractChannelFromHtml(html: string, pageUrl: string, maxVideos: number = 60): ParsedChannelProfile {
  const baseHost = (() => {
    try {
      return new URL(pageUrl).hostname.toLowerCase();
    } catch {
      return '';
    }
  })();

  let channelName = '';
  let avatarUrl = '';
  let bio = '';

  const seenUrls = new Set<string>();
  const videos: ChannelVideoCandidate[] = [];

  const pushVideo = (
    item: {
      url: string;
      title?: string;
      thumbnail_url?: string;
      duration_seconds?: number;
    },
    allowDurationCard: boolean = false
  ) => {
    if (videos.length >= maxVideos) return;
    const absUrl = resolveAbsoluteHttpsUrl(item.url, pageUrl);
    if (!absUrl) return;
    const urlOk =
      isLikelyVideoItemUrl(absUrl, pageUrl) ||
      (allowDurationCard && isSameOriginNonSkipCardUrl(absUrl, pageUrl));
    if (!urlOk) return;
    const norm = normalizeCandidateUrl(absUrl);
    if (seenUrls.has(norm)) return;
    seenUrls.add(norm);

    const dur = item.duration_seconds && item.duration_seconds > 0 ? Math.round(item.duration_seconds) : 0;
    let title = decodeHtmlEntities(item.title || '').replace(/\s+/g, ' ').trim();
    // Strip trailing duration tokens like "12:34" when scraped from inner text
    title = title.replace(/\s+\b\d{1,2}:\d{2}(?::\d{2})?\b\s*$/, '').trim();
    if (!title || title.length < 2) {
      try {
        const last = new URL(absUrl).pathname.split('/').filter(Boolean).pop() || 'Video';
        title = decodeURIComponent(last).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
      } catch {
        title = 'Untitled Video';
      }
    }

    const thumb = item.thumbnail_url ? resolveAbsoluteHttpsUrl(item.thumbnail_url, pageUrl) : '';
    videos.push({
      url: absUrl,
      title: title.slice(0, 160),
      thumbnail_url: thumb,
      duration_seconds: dur,
      type: inferItemType(absUrl, dur, pageUrl),
    });
  };

  // 1. JSON-LD structured data (Person / ProfilePage / ItemList / VideoObject)
  const ldRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  while ((ldMatch = ldRe.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(ldMatch[1].trim()) as unknown;
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
          for (const item of node) walk(item);
          return;
        }
        const obj = node as Record<string, unknown>;
        const typeStr = String(obj['@type'] || '');
        if (/ProfilePage|Person|Organization|CollectionPage/i.test(typeStr)) {
          if (!channelName && typeof obj.name === 'string') {
            channelName = cleanChannelTitle(obj.name, baseHost);
          }
          if (!bio && typeof obj.description === 'string') {
            bio = decodeHtmlEntities(obj.description).replace(/\s+/g, ' ').trim().slice(0, 400);
          }
          if (!avatarUrl) {
            for (const key of ['avatar', 'image', 'logo', 'thumbnailUrl']) {
              const hit = extractUrlFromLdImageField(obj[key], pageUrl);
              if (hit) {
                avatarUrl = hit;
                break;
              }
            }
          }
        }
        if (/ImageObject|ImageGallery|Photograph|MediaGallery/i.test(typeStr)) {
          return;
        }
        if (/VideoObject/i.test(typeStr)) {
          const vUrl = String(obj.url || obj['@id'] || obj.contentUrl || '');
          const vThumb = Array.isArray(obj.thumbnailUrl)
            ? String(obj.thumbnailUrl[0] || '')
            : String(obj.thumbnailUrl || '');
          if (vUrl) {
            pushVideo({
              url: vUrl,
              title: typeof obj.name === 'string' ? obj.name : '',
              thumbnail_url: vThumb,
              duration_seconds:
                typeof obj.duration === 'string' || typeof obj.duration === 'number'
                  ? parseIsoDuration(obj.duration)
                  : 0,
            });
          }
        }
        if (Array.isArray(obj.itemListElement)) {
          for (const el of obj.itemListElement) {
            if (el && typeof el === 'object') {
              const rec = el as Record<string, unknown>;
              if (rec.item) walk(rec.item);
              else if (typeof rec.url === 'string' && !isGalleryOrPhotoItem(rec.url, String(rec.name || ''))) {
                pushVideo({
                  url: rec.url,
                  title: typeof rec.name === 'string' ? rec.name : '',
                });
              }
            }
          }
        }
        if (obj['@graph']) walk(obj['@graph']);
        if (obj.mainEntity) walk(obj.mainEntity);
      };
      walk(parsed);
    } catch {
      // ignore invalid JSON-LD blocks
    }
  }

  // 2. Meta tags & heading fallbacks for profile identity
  if (!channelName) {
    const ogTitle = getMetaContent(html, 'og:title') || getMetaContent(html, 'twitter:title');
    if (ogTitle) channelName = cleanChannelTitle(ogTitle, baseHost);
  }
  if (!channelName) {
    const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    if (h1Match?.[1]) {
      const h1Clean = cleanChannelTitle(stripTags(h1Match[1]), baseHost);
      if (h1Clean.length >= 2) channelName = h1Clean;
    }
  }
  if (!channelName) {
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch?.[1]) channelName = cleanChannelTitle(stripTags(titleMatch[1]), baseHost);
  }
  if (!channelName) {
    channelName = extractUsernameFromProfileUrl(pageUrl);
  }

  if (!bio) {
    bio = (getMetaContent(html, 'og:description') || getMetaContent(html, 'description')).slice(0, 400);
  }

  if (!avatarUrl) {
    avatarUrl = extractProfilePhotoFromHtml(html, pageUrl, channelName);
  }

  // 3. Extract anchor tags pointing to individual video pages (including duration-backed thumbnail cards)
  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let aMatch: RegExpExecArray | null;
  while ((aMatch = anchorRe.exec(html)) !== null && videos.length < maxVideos) {
    const attrs = aMatch[1] || '';
    const inner = aMatch[2] || '';
    const href = getAttr(attrs, 'href');
    if (!href || href.startsWith('#') || /^(javascript|mailto|tel):/i.test(href)) continue;

    const absUrl = resolveAbsoluteHttpsUrl(href, pageUrl);
    if (!absUrl) continue;

    // Extract duration badge & text inside anchor
    const innerText = stripTags(inner);
    const durMatch = innerText.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
    const duration = durMatch?.[1] ? parseIsoDuration(durMatch[1]) : 0;

    // Extract thumbnail from nested <img>
    let thumb = '';
    const imgInside = inner.match(/<img\b[^>]*>/i);
    if (imgInside?.[0]) {
      const imgTag = imgInside[0];
      thumb =
        getAttr(imgTag, 'data-src') ||
        getAttr(imgTag, 'data-original') ||
        getAttr(imgTag, 'data-lazy-src') ||
        extractFirstUrlFromSrcset(getAttr(imgTag, 'data-srcset')) ||
        extractFirstUrlFromSrcset(getAttr(imgTag, 'srcset')) ||
        getAttr(imgTag, 'src');
    }

    const allowDurationCard = Boolean(thumb && duration > 0);
    if (!isLikelyVideoItemUrl(absUrl, pageUrl) && !(allowDurationCard && isSameOriginNonSkipCardUrl(absUrl, pageUrl))) {
      continue;
    }

    // Pick best title: title attr -> aria-label -> img alt -> inner text
    const title =
      getAttr(attrs, 'title') ||
      getAttr(attrs, 'aria-label') ||
      (imgInside?.[0] ? getAttr(imgInside[0], 'alt') : '') ||
      innerText;

    // Skip photo galleries, image sets, and albums even if URL looks like a content slug
    if (isGalleryOrPhotoItem(absUrl, `${attrs} ${innerText} ${title}`)) {
      continue;
    }

    // Skip empty duplicate image-only anchors if we already saw the URL
    const existingIdx = videos.findIndex((v) => normalizeCandidateUrl(v.url) === normalizeCandidateUrl(absUrl));
    if (existingIdx >= 0) {
      if (!videos[existingIdx].thumbnail_url && thumb) {
        videos[existingIdx].thumbnail_url = resolveAbsoluteHttpsUrl(thumb, pageUrl);
      }
      if (!videos[existingIdx].duration_seconds && duration > 0) {
        videos[existingIdx].duration_seconds = duration;
      }
      if (videos[existingIdx].title.length < title.length && title.length >= 4 && title.length <= 160) {
        videos[existingIdx].title = decodeHtmlEntities(title).replace(/\s+/g, ' ').trim();
      }
      continue;
    }

    pushVideo(
      {
        url: absUrl,
        title,
        thumbnail_url: thumb,
        duration_seconds: duration,
      },
      allowDurationCard
    );
  }

  return {
    channel_name: channelName || 'Imported Channel',
    avatar_url: avatarUrl,
    bio,
    videos,
  };
}

/**
 * Extracts channel metadata and video candidates from FIKFAP profile API JSON.
 */
export function extractFikfapProfileFromJson(
  data: unknown,
  username: string,
  maxVideos: number = 60
): ParsedChannelProfile {
  const posts = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as Record<string, unknown>).posts)
      ? ((data as Record<string, unknown>).posts as unknown[])
      : [];

  let channelName = username;
  let avatarUrl = '';
  let bio = '';
  const videos: ChannelVideoCandidate[] = [];
  const seen = new Set<string>();

  const pickAvatarFromObj = (obj: Record<string, unknown> | null): string => {
    if (!obj) return '';
    for (const key of [
      'thumbnail',
      'avatarUrl',
      'avatar_url',
      'avatar',
      'profilePicture',
      'profileImage',
      'profilePhoto',
      'imageUrl',
      'photoUrl',
      'pfp',
      'thumbnailUrl',
      'thumbnailStreamUrl',
    ]) {
      const val = obj[key];
      if (typeof val === 'string' && isValidHttpsUrl(val) && !isLikelySiteLogoOrPlaceholderAvatar(val)) {
        return val.trim();
      }
    }
    return '';
  };

  // Seed profile metadata from top-level profile/user/author object if present
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    const root = data as Record<string, unknown>;
    const rootProfile = (root.profile || root.user || root.author || root) as Record<string, unknown>;
    if (rootProfile && typeof rootProfile === 'object') {
      if (typeof rootProfile.username === 'string' && rootProfile.username.trim()) {
        channelName = rootProfile.username.trim();
      }
      if (!bio && typeof rootProfile.description === 'string' && rootProfile.description.trim()) {
        bio = rootProfile.description.trim().slice(0, 400);
      }
      if (!avatarUrl) {
        avatarUrl = pickAvatarFromObj(rootProfile);
      }
    }
  }

  for (const raw of posts) {
    if (!raw || typeof raw !== 'object') continue;
    if (videos.length >= maxVideos) break;
    const p = raw as Record<string, unknown>;
    const postId = p.postId ?? p.id;
    if (!postId) continue;

    // Skip image/photo-only posts if media type explicitly signals a non-video item
    const mediaType = String(p.mediaType || p.type || p.kind || '').toLowerCase();
    if (/^(?:image|photo|gallery|picture|pic|album|gif)$/.test(mediaType)) continue;
    if (p.isVideo === false) continue;

    const author = p.author && typeof p.author === 'object' ? (p.author as Record<string, unknown>) : null;
    if (author) {
      if (typeof author.username === 'string' && author.username.trim()) {
        channelName = author.username.trim();
      }
      if (!bio && typeof author.description === 'string' && author.description.trim()) {
        bio = author.description.trim().slice(0, 400);
      }
      if (!avatarUrl) {
        avatarUrl = pickAvatarFromObj(author);
      }
    }

    const postUrl = `https://fikfap.com/user/${encodeURIComponent(channelName)}/post/${encodeURIComponent(String(postId))}`;
    if (seen.has(postUrl)) continue;
    seen.add(postUrl);

    const rawLabel = typeof p.label === 'string' && p.label.trim() ? p.label.trim() : `${channelName} Post ${postId}`;
    const thumb =
      typeof p.thumbnailStreamUrl === 'string' && isValidHttpsUrl(p.thumbnailStreamUrl)
        ? p.thumbnailStreamUrl
        : typeof p.thumbnailUrl === 'string' && isValidHttpsUrl(p.thumbnailUrl)
          ? p.thumbnailUrl
          : '';
    const dur = typeof p.duration === 'number' && p.duration > 0 ? Math.round(p.duration) : 0;

    videos.push({
      url: postUrl,
      title: rawLabel.slice(0, 160),
      thumbnail_url: thumb,
      duration_seconds: dur,
      type: 'short',
    });
  }

  return {
    channel_name: channelName,
    avatar_url: avatarUrl,
    bio,
    videos,
  };
}
