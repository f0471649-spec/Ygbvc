import { isLikelySiteLogoOrPlaceholderAvatar } from './channelParser.ts';
import { inferDirectStreamKind, resolveAbsoluteHttpsUrl, slugify } from './logic.ts';
import type { Category, CreatorModel, VideoType } from './types.ts';

export interface ParsedHtmlMetadata {
  title: string;
  description: string;
  channel_description: string;
  channel_name: string;
  channel_avatar_url: string;
  channel_profile_url: string;
  model_avatar_urls: Record<string, string>;
  model_profile_urls: Record<string, string>;
  thumbnail_url: string;
  duration_seconds: number;
  authors: string[];
  tags: string[];
  genre: string;
  width: number;
  height: number;
  embed_url: string;
  direct_stream_url: string;
}

const GENERIC_AUTHOR_NAMES = new Set([
  'admin',
  'administrator',
  'anonymous',
  'author',
  'dailymotion',
  'facebook',
  'instagram',
  'internet archive',
  'streamable',
  'unknown',
  'user',
  'vimeo',
  'www',
  'youtube',
  'favorites',
  'favorite',
  'rank',
  'ranking',
  'pornstar',
  'pornstars',
  'models',
  'model',
  'share',
  'download',
  'report',
  'playlist',
  'comments',
  'subscribe',
  'follow',
  'login',
  'signup',
  'fikfap',
  'pornhat',
  'xhamster',
  'xhamstercom',
  'spankbang',
  'pornshorts',
  'pornhub',
  'xvideos',
  'xnxx',
  'redtube',
  'youporn',
  'eporner',
  'tube8',
  'reddit',
  'tiktok',
  'rumble',
  'tnaflix',
  'txxx',
  'hqporner',
  'beeg',
  'missav',
  'javhd',
  'onlyfans',
  'fansly',
  'patreon',
  'imgur',
  'archive',
  'loom',
  'bitchute',
  'odysee',
  'peertube',
]);

const GENERIC_CATEGORY_NOISE = new Set([
  'hd',
  '4k',
  'uhd',
  'fhd',
  '1080p',
  '720p',
  '480p',
  'free',
  'video',
  'videos',
  'porn',
  'porno',
  'xxx',
  'short',
  'shorts',
  'reel',
  'reels',
  'new',
  'best',
  'top',
  'hot',
  'watch',
  'full',
  'latest',
  'trending',
  'popular',
  'official',
  'home',
  'site',
  'tube',
  'clip',
  'clips',
  'movie',
  'movies',
  'download',
  'stream',
  'streaming',
  'online',
  'com',
  'net',
  'org',
  'tv',
  'io',
  'co',
  'adult',
  'nsfw',
  'sex',
]);

function compactAlphaNum(val: string): string {
  return val.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Returns true if a category candidate is actually a website/domain name or generic noise token.
 */
export function isSiteOrGenericCategoryName(
  candidate: string,
  sourceHost?: string,
  sourceName?: string
): boolean {
  const trimmed = (candidate || '').trim();
  if (!trimmed || trimmed.length < 3) return true;
  const lower = trimmed.toLowerCase();
  const compact = compactAlphaNum(lower);
  if (!compact || compact.length < 3) return true;

  if (GENERIC_AUTHOR_NAMES.has(lower) || GENERIC_CATEGORY_NOISE.has(lower)) return true;
  if (GENERIC_AUTHOR_NAMES.has(compact) || GENERIC_CATEGORY_NOISE.has(compact)) return true;

  if (sourceName) {
    const srcCompact = compactAlphaNum(sourceName);
    if (srcCompact.length >= 3 && (compact === srcCompact || compact.includes(srcCompact) || srcCompact.includes(compact))) {
      return true;
    }
  }

  if (sourceHost) {
    const cleanHost = sourceHost.toLowerCase().replace(/^(?:www|m|mobile)\./, '');
    const hostLabels = cleanHost.split('.').filter((l) => l.length >= 3);
    const sld = hostLabels[0] || '';
    const fullCompact = compactAlphaNum(cleanHost);
    if (fullCompact && compact === fullCompact) return true;
    if (sld && sld.length >= 3) {
      if (compact === sld) return true;
      // Catch "Porn Hat" vs "pornhat.com", "xHamster Videos" vs "xhamster.com", "pornhatcom"
      if (compact.includes(sld) && sld.length >= 4) return true;
      if (sld.includes(compact) && compact.length >= 4) return true;
    }
  }

  if (/\.(?:com|net|org|tv|io|co|xxx|me|cc|to|ru|de|uk|in)$/i.test(lower)) return true;
  return false;
}

const GENERIC_CHANNEL_NAV_RE =
  /^(?:(?:all|browse|more|view|view all|see all|top|best|popular|latest|newest|featured|official|trending|free|new)\s+)?(?:home|all|more|view|channels?|studios?|models?|pornstars?|performers?|categories|category|tags?|sponsors?|producers?|networks?|uploaders?|creators?|subscribe|follow|following|favorites?|playlist|trending|popular|latest|newest|top|best|search|login|sign ?in|sign ?up|upload|community|explore|discover|videos?|shorts?|reels?|clips?|movies?)$/i;

/**
 * Returns true if a channel candidate is actually the host website name, og:site_name,
 * a domain string, or generic navigation chrome instead of a real creator/studio channel.
 */
export function isSiteOrGenericChannelName(
  candidate: string,
  sourceHost?: string,
  sourceName?: string,
  siteName?: string
): boolean {
  const trimmed = (candidate || '').replace(/^@+/, '').replace(/\s+/g, ' ').trim();
  if (!trimmed || trimmed.length < 2) return true;
  if (GENERIC_CHANNEL_NAV_RE.test(trimmed)) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (isSiteOrGenericCategoryName(trimmed, sourceHost, sourceName)) return true;
  if (siteName) {
    const candCompact = compactAlphaNum(trimmed);
    const siteCompact = compactAlphaNum(siteName);
    if (siteCompact.length >= 3 && candCompact === siteCompact) return true;
    if (siteCompact.length >= 4 && (candCompact.includes(siteCompact) || siteCompact.includes(candCompact))) {
      return true;
    }
  }
  return false;
}

/**
 * Formats a clean tag string into consistent Title Case without breaking uppercase acronyms (e.g. POV, HD).
 */
const UPPERCASE_TAG_ACRONYMS = new Set(['pov', 'vr', 'hd', 'uhd', 'fhd', 'asmr', 'diy', 'sfx', 'bbw', 'milf', 'fps', 'hdr', 'tv', 'ai']);

export function formatTagName(raw: string): string {
  const cleaned = decodeHtmlEntities(raw || '')
    .replace(/^#+/, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((word) => {
      if (UPPERCASE_TAG_ACRONYMS.has(word.toLowerCase())) {
        return word.toUpperCase();
      }
      if (word.length <= 4 && word === word.toUpperCase() && /^[A-Z0-9]+$/.test(word)) {
        return word;
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ')
    .slice(0, 40);
}

const CATEGORY_KEYWORDS: Array<{ name: string; keywords: string[] }> = [
  {
    name: 'Motors & Drift',
    keywords: [
      'car', 'cars', 'drift', 'drifting', 'motor', 'motors', 'auto', 'automotive',
      'race', 'racing', 'rally', 'coupe', 'engine', 'exhaust', 'highway', 'supercar',
      'motorcycle', 'bike', 'track', 'speed', 'canyon run', 'drive', 'driving', 'salt flat',
    ],
  },
  {
    name: 'Wild Earth',
    keywords: [
      'nature', 'wildlife', 'ocean', 'sea', 'underwater', 'kelp', 'mountain', 'alpine',
      'forest', 'glacier', 'fog', 'lighthouse', 'coast', 'river', 'earth', 'desert',
      'snow', 'ridge', 'safari', 'landscape', 'hiking', 'outdoor', 'arctic', 'animal',
    ],
  },
  {
    name: 'Studio Craft',
    keywords: [
      'music', 'synth', 'synthesizer', 'modular', 'vinyl', 'turntable', 'audio',
      'sound', 'studio', 'recording', 'tape', 'session', 'live set', 'concert',
      'jazz', 'ambient', 'beat', 'drum', 'guitar', 'piano', 'producer', 'song', 'track',
    ],
  },
  {
    name: 'Urban Design',
    keywords: [
      'architecture', 'urban', 'building', 'brutalist', 'concrete', 'design',
      'interior', 'cityscape', 'skybridge', 'avenue', 'glass', 'minimalist',
      'structure', 'bridge', 'modernist', 'apartment', 'tower', 'blueprint',
    ],
  },
  {
    name: 'Night Cinema',
    keywords: [
      'cinema', 'film', 'movie', 'short film', 'noir', 'tokyo', 'shinjuku', 'neon',
      'midnight', 'night', 'rain', 'tram', 'subway', 'train', 'street', 'espresso',
      'documentary', 'cinematography', 'anamorphic', '35mm', 'trailer', 'reel',
    ],
  },
  {
    name: 'Travel',
    keywords: ['travel', 'trip', 'vlog', 'journey', 'explore', 'destination', 'tour', 'flight'],
  },
  {
    name: 'Sports',
    keywords: ['sport', 'sports', 'football', 'soccer', 'cricket', 'basketball', 'tennis', 'fitness', 'workout', 'gym'],
  },
  {
    name: 'Gaming',
    keywords: ['game', 'gaming', 'gameplay', 'esports', 'stream', 'ps5', 'xbox', 'walkthrough'],
  },
  {
    name: 'Tech',
    keywords: ['tech', 'technology', 'gadget', 'smartphone', 'laptop', 'camera', 'review', 'software', 'coding'],
  },
  {
    name: 'Food',
    keywords: ['food', 'recipe', 'cooking', 'chef', 'coffee', 'kitchen', 'street food', 'baking'],
  },
  {
    name: 'Fashion',
    keywords: ['fashion', 'style', 'lookbook', 'runway', 'model', 'editorial', 'beauty', 'makeup'],
  },
];

export function decodeHtmlEntities(input: string): string {
  if (!input) return '';
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseIsoDuration(iso: string | number): number {
  if (typeof iso === 'number') {
    return Number.isFinite(iso) && iso > 0 ? Math.round(iso) : 0;
  }
  if (!iso || typeof iso !== 'string') return 0;
  const trimmed = iso.trim();
  if (!trimmed) return 0;

  // Plain integer or decimal seconds (e.g. "185" or "185.4")
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = parseFloat(trimmed);
    return Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
  }

  // ISO-8601 duration (e.g. PT1H2M3S, PT15M, PT45S)
  const isoMatch = trimmed.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (isoMatch) {
    const days = parseInt(isoMatch[1] || '0', 10);
    const hours = parseInt(isoMatch[2] || '0', 10);
    const mins = parseInt(isoMatch[3] || '0', 10);
    const secs = parseFloat(isoMatch[4] || '0');
    const total = days * 86400 + hours * 3600 + mins * 60 + secs;
    return Number.isFinite(total) && total > 0 ? Math.round(total) : 0;
  }

  // Clock format HH:MM:SS or MM:SS (e.g. "12:34", "1:04:15", "04:12.5")
  const clockMatch = trimmed.match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:\.\d+)?$/);
  if (clockMatch) {
    const hours = parseInt(clockMatch[1] || '0', 10);
    const mins = parseInt(clockMatch[2] || '0', 10);
    const secs = parseInt(clockMatch[3] || '0', 10);
    if (mins < 60 && secs < 60) {
      return Math.max(0, hours * 3600 + mins * 60 + secs);
    }
  }

  // Human format like "1h 12m 5s" or "4m 30s" or "14 min"
  const humanMatch = trimmed.match(/^(?:(\d+)\s*h(?:ours?|rs?)?\s*)?(?:(\d+)\s*m(?:in(?:ute)?s?)?\s*)?(?:(\d+)\s*s(?:ec(?:ond)?s?)?)?$/i);
  if (humanMatch && (humanMatch[1] || humanMatch[2] || humanMatch[3])) {
    const hours = parseInt(humanMatch[1] || '0', 10);
    const mins = parseInt(humanMatch[2] || '0', 10);
    const secs = parseInt(humanMatch[3] || '0', 10);
    return Math.max(0, hours * 3600 + mins * 60 + secs);
  }

  return 0;
}

/**
 * Extract model / performer / creator / channel names mentioned inside video or channel descriptions.
 */
export function extractModelsFromDescription(text: string): string[] {
  if (!text || typeof text !== 'string') return [];
  const found: string[] = [];
  const cleanedText = decodeHtmlEntities(text);

  const labelRegex =
    /(?:^|[\n\r|•·,;.!?()])\s*(?:models?|performers?|starring|featuring|feat\.?|ft\.?|cast|pornstars?|actors?|creator|channel|uploaded\s+by|performed\s+by|directed\s+by|with)\s*[:\-–]\s*([A-Za-z][A-Za-z0-9._'\s&,-]{1,70}?)(?=[.\n\r|•·;()!?]|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = labelRegex.exec(cleanedText)) !== null) {
    const rawGroup = match[1]?.trim() || '';
    for (const part of rawGroup.split(/\s*(?:,|&|\band\b|\/)\s*/i)) {
      const candidate = part.trim();
      if (candidate.length >= 2 && candidate.length <= 45 && candidate.split(/\s+/).length <= 4) {
        found.push(candidate);
      }
    }
  }

  // @handles inside descriptions
  const handleRegex = /(?:^|\s)@([a-zA-Z0-9][a-zA-Z0-9._]{2,28})/g;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = handleRegex.exec(cleanedText)) !== null) {
    const formatted = hMatch[1]
      .replace(/[._-]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
    if (formatted.length >= 3) found.push(formatted);
  }

  return found;
}

/**
 * Extract model/creator names directly from URL path patterns such as
 * /@handle, /model/jane-doe, /models/jane-doe, /performer/..., /creator/..., /channel/..., /user/...
 */
export function extractModelsFromUrlPath(rawUrl: string): string[] {
  if (!rawUrl || typeof rawUrl !== 'string') return [];
  try {
    const parsed = new URL(rawUrl.trim());
    const segments = parsed.pathname.split('/').filter(Boolean);
    const results: string[] = [];

    const roleSegments = new Set([
      'model',
      'models',
      'performer',
      'performers',
      'pornstar',
      'pornstars',
      'creator',
      'creators',
      'channel',
      'channels',
      'user',
      'users',
      'profile',
      'profiles',
      'author',
      'artist',
      'actor',
      'actors',
      'c',
      'u',
    ]);

    for (let i = 0; i < segments.length; i++) {
      const seg = decodeURIComponent(segments[i]).trim();
      if (seg.startsWith('@') && seg.length >= 3) {
        const formatted = seg
          .slice(1)
          .replace(/[._-]+/g, ' ')
          .replace(/\b\w/g, (c) => c.toUpperCase())
          .trim();
        if (formatted.length >= 2) results.push(formatted);
        continue;
      }
      if (roleSegments.has(seg.toLowerCase()) && segments[i + 1]) {
        const next = decodeURIComponent(segments[i + 1]).trim();
        if (
          next.length >= 2 &&
          next.length <= 50 &&
          !/^\d+$/.test(next) &&
          !/^(reel|reels|video|videos|watch|shorts|posts|all|trending|popular|latest)$/i.test(next)
        ) {
          const formatted = next
            .replace(/[._-]+/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase())
            .trim();
          if (formatted.length >= 2) results.push(formatted);
        }
      }
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Extract channel / studio name directly from URL path patterns such as
 * /channel/..., /channels/..., /studio/..., /c/..., /network/...
 */
export function extractChannelFromUrlPath(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  try {
    const parsed = new URL(rawUrl.trim());
    const segments = parsed.pathname.split('/').filter(Boolean);
    const channelMarkers = new Set(['channel', 'channels', 'studio', 'studios', 'network', 'c']);
    for (let i = 0; i < segments.length; i++) {
      const seg = decodeURIComponent(segments[i]).toLowerCase();
      if (channelMarkers.has(seg) && segments[i + 1]) {
        const next = decodeURIComponent(segments[i + 1]).trim();
        if (
          next.length >= 2 &&
          next.length <= 60 &&
          !/^\d+$/.test(next) &&
          !/^(video|videos|shorts|watch|all|latest|popular|trending)$/i.test(next)
        ) {
          return next
            .replace(/[._-]+/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase())
            .trim();
        }
      }
    }
    return '';
  } catch {
    return '';
  }
}

/**
 * Extract category/tag hints from URL path segments such as /category/motors, /r/nature, /tags/music.
 */
export function extractCategoryHintsFromUrlPath(rawUrl: string): string[] {
  if (!rawUrl || typeof rawUrl !== 'string') return [];
  try {
    const parsed = new URL(rawUrl.trim());
    const segments = parsed.pathname.split('/').filter(Boolean);
    const hints: string[] = [];
    const catMarkers = new Set(['category', 'categories', 'cat', 'genre', 'genres', 'tag', 'tags', 'topic', 'topics', 'r']);

    for (let i = 0; i < segments.length; i++) {
      const seg = decodeURIComponent(segments[i]).toLowerCase();
      if (catMarkers.has(seg) && segments[i + 1]) {
        const next = decodeURIComponent(segments[i + 1])
          .replace(/[-_]+/g, ' ')
          .trim();
        if (next.length >= 2 && next.length <= 36 && !/^\d+$/.test(next)) {
          hints.push(next);
        }
      }
    }
    return hints;
  } catch {
    return [];
  }
}

function unescapeJsonUrl(raw: string): string {
  return decodeHtmlEntities(
    raw
      .replace(/\\\//g, '/')
      .replace(/\\u0026/gi, '&')
      .replace(/\\u003d/gi, '=')
      .replace(/\\u002f/gi, '/')
      .trim()
  );
}

function isLikelyPreviewMediaUrl(url: string): boolean {
  return /(?:preview|trailer|teaser|thumb|sprite|poster|storyboard|ad[-_]|preroll|bump|intro[-_]|sample[-_]?thumb)/i.test(
    url
  );
}

function pickBestDirectStreamUrl(candidates: string[], baseUrl?: string): string {
  const valid = Array.from(
    new Set(
      candidates
        .map((c) => {
          let cleaned = unescapeJsonUrl(c);
          if (/^https?%3A%2F%2F/i.test(cleaned)) {
            try {
              cleaned = decodeURIComponent(cleaned);
            } catch {
              // ignore bad encoding
            }
          }
          return resolveAbsoluteHttpsUrl(cleaned, baseUrl);
        })
        .filter((u) => Boolean(u) && inferDirectStreamKind(u) !== null)
    )
  );
  if (valid.length === 0) return '';

  const nonPreview = valid.filter((u) => !isLikelyPreviewMediaUrl(u));
  const pool = nonPreview.length > 0 ? nonPreview : valid;

  // Prefer higher quality MP4/HLS hints and broadly compatible H.264 over AV1/HEVC
  pool.sort((a, b) => {
    const score = (u: string) => {
      let s = 0;
      if (/1080p?|fhd/i.test(u)) s += 40;
      else if (/720p?|hd/i.test(u)) s += 30;
      else if (/480p?|sd/i.test(u)) s += 15;
      if (/\.m3u8(\?|$|&|#)/i.test(u)) s += 20;
      else if (/\.mp4(\?|$|&|#)/i.test(u)) s += 18;
      if (/h264|avc|h\.264/i.test(u)) s += 12;
      if (/av1|hevc|h265|h\.265/i.test(u)) s -= 10;
      return s;
    };
    return score(b) - score(a);
  });

  return pool[0];
}

function getMetaContents(html: string, keys: string[]): string[] {
  const results: string[] = [];
  const metaRegex = /<meta\b[^>]*>/gi;
  const keySet = new Set(keys.map((k) => k.toLowerCase()));
  let match: RegExpExecArray | null;

  while ((match = metaRegex.exec(html)) !== null) {
    const tag = match[0];
    const attrNameMatch = tag.match(/\b(?:property|name|itemprop)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const attrName = (attrNameMatch?.[1] ?? attrNameMatch?.[2] ?? attrNameMatch?.[3] ?? '').toLowerCase().trim();
    if (!keySet.has(attrName)) continue;

    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const content = contentMatch?.[1] ?? contentMatch?.[2] ?? contentMatch?.[3] ?? '';
    const cleaned = decodeHtmlEntities(content);
    if (cleaned) results.push(cleaned);
  }
  return results;
}

function collectJsonLdNodes(rawJson: unknown, out: Array<Record<string, unknown>>): void {
  if (!rawJson) return;
  if (Array.isArray(rawJson)) {
    for (const item of rawJson) collectJsonLdNodes(item, out);
    return;
  }
  if (typeof rawJson === 'object') {
    const obj = rawJson as Record<string, unknown>;
    out.push(obj);
    if (Array.isArray(obj['@graph'])) {
      collectJsonLdNodes(obj['@graph'], out);
    }
  }
}

function extractNamesFromLdField(val: unknown, out: string[]): void {
  if (!val) return;
  if (typeof val === 'string') {
    out.push(val);
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) extractNamesFromLdField(item, out);
    return;
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.name === 'string') out.push(obj.name);
  }
}

function extractLdPersonImage(obj: Record<string, unknown>, baseUrl?: string): string {
  for (const key of ['avatar', 'image', 'logo', 'thumbnailUrl']) {
    const val = obj[key];
    if (!val) continue;
    const raw =
      typeof val === 'string'
        ? val
        : Array.isArray(val)
          ? typeof val[0] === 'string'
            ? val[0]
            : val[0] && typeof val[0] === 'object'
              ? String((val[0] as Record<string, unknown>).url || (val[0] as Record<string, unknown>).contentUrl || '')
              : ''
          : typeof val === 'object'
            ? String((val as Record<string, unknown>).url || (val as Record<string, unknown>).contentUrl || '')
            : '';
    const resolved = raw ? resolveAbsoluteHttpsUrl(raw, baseUrl) : '';
    if (resolved && !isLikelySiteLogoOrPlaceholderAvatar(resolved)) {
      return resolved;
    }
  }
  return '';
}

export function extractMetadataFromHtml(html: string, baseUrl?: string): ParsedHtmlMetadata {
  const result: ParsedHtmlMetadata = {
    title: '',
    description: '',
    channel_description: '',
    channel_name: '',
    channel_avatar_url: '',
    channel_profile_url: '',
    model_avatar_urls: {},
    model_profile_urls: {},
    thumbnail_url: '',
    duration_seconds: 0,
    authors: [],
    tags: [],
    genre: '',
    width: 0,
    height: 0,
    embed_url: '',
    direct_stream_url: '',
  };

  if (!html || typeof html !== 'string') return result;
  const slice = html.slice(0, 750_000);
  const streamCandidates: string[] = [];

  const pageHost = (() => {
    try {
      return baseUrl ? new URL(baseUrl).hostname.toLowerCase().replace(/^(?:www|m)\./, '') : '';
    } catch {
      return '';
    }
  })();
  const ogSiteName = getMetaContents(slice, ['og:site_name', 'application-name'])[0] || '';
  const safeChannelCandidate = (raw: string): string => {
    const cleaned = decodeHtmlEntities(raw || '').replace(/^@+/, '').replace(/\s+/g, ' ').trim();
    if (!cleaned || isSiteOrGenericChannelName(cleaned, pageHost, ogSiteName, ogSiteName)) return '';
    return cleaned.slice(0, 60);
  };

  // Meta tags (OpenGraph, Twitter, standard)
  const ogTitle = getMetaContents(slice, ['og:title', 'twitter:title', 'name'])[0];
  const titleTagMatch = slice.match(/<title[^>]*>([\s\S]{1,300}?)<\/title>/i);
  result.title = (ogTitle || (titleTagMatch ? decodeHtmlEntities(titleTagMatch[1]) : '')).slice(0, 160);

  const desc = getMetaContents(slice, ['og:description', 'twitter:description', 'description'])[0];
  if (desc) result.description = desc.slice(0, 800);

  const thumb = getMetaContents(slice, ['og:image', 'og:image:secure_url', 'twitter:image', 'thumbnailurl'])[0];
  const resolvedThumb = thumb ? resolveAbsoluteHttpsUrl(thumb, baseUrl) : '';
  if (resolvedThumb) result.thumbnail_url = resolvedThumb;

  const videoMetaUrls = getMetaContents(slice, [
    'og:video:secure_url',
    'og:video:url',
    'og:video',
    'twitter:player:stream',
    'twitter:player',
    'embedurl',
    'contenturl',
  ]);
  for (const vm of videoMetaUrls) {
    const resolvedVm = resolveAbsoluteHttpsUrl(vm, baseUrl);
    if (!resolvedVm) continue;
    if (inferDirectStreamKind(resolvedVm)) {
      streamCandidates.push(resolvedVm);
    } else if (!result.embed_url) {
      result.embed_url = resolvedVm;
    }
  }

  const durRaw = getMetaContents(slice, ['video:duration', 'og:video:duration', 'duration', 'video_duration'])[0];
  if (durRaw) result.duration_seconds = parseIsoDuration(durRaw);

  const wRaw = getMetaContents(slice, ['og:video:width'])[0];
  const hRaw = getMetaContents(slice, ['og:video:height'])[0];
  if (wRaw) result.width = parseInt(wRaw, 10) || 0;
  if (hRaw) result.height = parseInt(hRaw, 10) || 0;

  const metaAuthors = getMetaContents(slice, [
    'author',
    'video:actor',
    'og:video:actor',
    'video:director',
    'twitter:creator',
    'article:author',
    'profile:username',
    'ya:ovs:upload_date',
  ]).filter((v) => !/^\d{4}-\d{2}-\d{2}/.test(v));
  result.authors.push(...metaAuthors);

  const metaTags = getMetaContents(slice, ['video:tag', 'og:video:tag', 'article:tag', 'keywords']);
  for (const entry of metaTags) {
    for (const part of entry.split(/[,|]+/)) {
      const cleaned = part.trim();
      if (cleaned && cleaned.length >= 2 && cleaned.length <= 40) {
        result.tags.push(cleaned);
      }
    }
  }

  // JSON-LD VideoObject / WebPage structured data
  const ldRegex = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let ldMatch: RegExpExecArray | null;
  const nodes: Array<Record<string, unknown>> = [];

  while ((ldMatch = ldRegex.exec(slice)) !== null) {
    const raw = ldMatch[1]?.trim();
    if (!raw || raw.length > 150_000) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      collectJsonLdNodes(parsed, nodes);
    } catch {
      // ignore malformed third-party JSON-LD
    }
  }

  for (const node of nodes) {
    const typeVal = String(node['@type'] || '').toLowerCase();
    const isVideoLike = typeVal.includes('video') || typeVal.includes('movie') || typeVal.includes('media');
    if (!isVideoLike && nodes.length > 1 && result.title) {
      // Still pull publisher/channel bio if present on WebPage/Organization nodes
      if (!result.channel_description && (typeVal.includes('organization') || typeVal.includes('person'))) {
        if (typeof node.description === 'string' && node.description.trim()) {
          result.channel_description = decodeHtmlEntities(node.description).slice(0, 600);
        }
      }
      continue;
    }

    if (!result.title && typeof node.name === 'string') {
      result.title = decodeHtmlEntities(node.name).slice(0, 160);
    }
    if (!result.description && typeof node.description === 'string') {
      result.description = decodeHtmlEntities(node.description).slice(0, 800);
    }
    if (!result.thumbnail_url) {
      const thumbField = Array.isArray(node.thumbnailUrl) ? node.thumbnailUrl[0] : node.thumbnailUrl;
      if (typeof thumbField === 'string') {
        const resolvedLdThumb = resolveAbsoluteHttpsUrl(thumbField, baseUrl);
        if (resolvedLdThumb) result.thumbnail_url = resolvedLdThumb;
      }
    }
    if (!result.duration_seconds && (typeof node.duration === 'string' || typeof node.duration === 'number')) {
      result.duration_seconds = parseIsoDuration(node.duration);
    }
    if (typeof node.contentUrl === 'string') {
      const resolvedContent = resolveAbsoluteHttpsUrl(node.contentUrl, baseUrl);
      if (resolvedContent) {
        if (inferDirectStreamKind(resolvedContent)) {
          streamCandidates.push(resolvedContent);
        } else if (!result.embed_url) {
          result.embed_url = resolvedContent;
        }
      }
    }
    if (!result.embed_url && typeof node.embedUrl === 'string') {
      const resolvedEmbed = resolveAbsoluteHttpsUrl(node.embedUrl, baseUrl);
      if (resolvedEmbed) {
        if (inferDirectStreamKind(resolvedEmbed)) {
          streamCandidates.push(resolvedEmbed);
        } else {
          result.embed_url = resolvedEmbed;
        }
      }
    }
    if (!result.genre) {
      const genreField = Array.isArray(node.genre) ? node.genre[0] : node.genre;
      if (typeof genreField === 'string' && genreField.trim()) {
        result.genre = decodeHtmlEntities(genreField).slice(0, 50);
      }
    }
    if (typeof node.keywords === 'string') {
      for (const kw of node.keywords.split(/[,|]+/)) {
        const cleaned = kw.trim();
        if (cleaned && cleaned.length >= 2 && cleaned.length <= 40) result.tags.push(cleaned);
      }
    } else if (Array.isArray(node.keywords)) {
      for (const kw of node.keywords) {
        if (typeof kw === 'string' && kw.trim().length >= 2) result.tags.push(kw.trim().slice(0, 40));
      }
    }
    const recordLdActors = (val: unknown) => {
      if (!val) return;
      if (Array.isArray(val)) {
        for (const item of val) recordLdActors(item);
        return;
      }
      if (typeof val === 'object') {
        const obj = val as Record<string, unknown>;
        const actorName = typeof obj.name === 'string' ? decodeHtmlEntities(obj.name).trim() : '';
        if (actorName) {
          const key = slugify(actorName);
          const img = extractLdPersonImage(obj, baseUrl);
          if (key && img && !result.model_avatar_urls[key]) {
            result.model_avatar_urls[key] = img;
          }
          const pUrl = typeof obj.url === 'string' ? resolveAbsoluteHttpsUrl(obj.url, baseUrl) : '';
          if (key && pUrl && !result.model_profile_urls[key]) {
            result.model_profile_urls[key] = pUrl;
          }
        }
      }
    };
    extractNamesFromLdField(node.actor, result.authors);
    extractNamesFromLdField(node.performer, result.authors);
    recordLdActors(node.actor);
    recordLdActors(node.performer);

    if (node.publisher && typeof node.publisher === 'object' && !Array.isArray(node.publisher)) {
      const pub = node.publisher as Record<string, unknown>;
      if (!result.channel_name && typeof pub.name === 'string' && pub.name.trim()) {
        const cleanPub = safeChannelCandidate(pub.name);
        if (cleanPub) result.channel_name = cleanPub;
      }
      if (!result.channel_description && typeof pub.description === 'string' && pub.description.trim()) {
        result.channel_description = decodeHtmlEntities(pub.description).slice(0, 600);
      }
      if (!result.channel_avatar_url && typeof pub.name === 'string' && safeChannelCandidate(pub.name)) {
        const pubImg = extractLdPersonImage(pub, baseUrl);
        if (pubImg) result.channel_avatar_url = pubImg;
      }
      if (!result.channel_profile_url && typeof pub.url === 'string' && typeof pub.name === 'string' && safeChannelCandidate(pub.name)) {
        const pubUrl = resolveAbsoluteHttpsUrl(pub.url, baseUrl);
        if (pubUrl) result.channel_profile_url = pubUrl;
      }
    }
    if (node.sourceOrganization && typeof node.sourceOrganization === 'object' && !Array.isArray(node.sourceOrganization)) {
      const org = node.sourceOrganization as Record<string, unknown>;
      if (!result.channel_name && typeof org.name === 'string' && org.name.trim()) {
        const cleanOrg = safeChannelCandidate(org.name);
        if (cleanOrg) result.channel_name = cleanOrg;
      }
      if (!result.channel_avatar_url && typeof org.name === 'string' && safeChannelCandidate(org.name)) {
        const orgImg = extractLdPersonImage(org, baseUrl);
        if (orgImg) result.channel_avatar_url = orgImg;
      }
      if (!result.channel_profile_url && typeof org.url === 'string' && typeof org.name === 'string' && safeChannelCandidate(org.name)) {
        const orgUrl = resolveAbsoluteHttpsUrl(org.url, baseUrl);
        if (orgUrl) result.channel_profile_url = orgUrl;
      }
    }
    for (const field of [node.author, node.creator]) {
      if (field && typeof field === 'object' && !Array.isArray(field)) {
        const obj = field as Record<string, unknown>;
        if (!result.channel_name && typeof obj.name === 'string' && obj.name.trim()) {
          const cleanObj = safeChannelCandidate(obj.name);
          if (cleanObj) result.channel_name = cleanObj;
        }
        if (!result.channel_description && typeof obj.description === 'string' && obj.description.trim()) {
          result.channel_description = decodeHtmlEntities(obj.description).slice(0, 600);
        }
        if (!result.channel_avatar_url && typeof obj.name === 'string' && safeChannelCandidate(obj.name)) {
          const objImg = extractLdPersonImage(obj, baseUrl);
          if (objImg) result.channel_avatar_url = objImg;
        }
        if (!result.channel_profile_url && typeof obj.url === 'string' && typeof obj.name === 'string' && safeChannelCandidate(obj.name)) {
          const objUrl = resolveAbsoluteHttpsUrl(obj.url, baseUrl);
          if (objUrl) result.channel_profile_url = objUrl;
        }
      } else if (typeof field === 'string' && field.trim() && !result.channel_name) {
        const cleanField = safeChannelCandidate(field);
        if (cleanField) result.channel_name = cleanField;
      }
    }

    if (!result.width && typeof node.width === 'number') result.width = node.width;
    if (!result.height && typeof node.height === 'number') result.height = node.height;
  }

  // HTML <video>/<source> direct media tags + data-* stream attributes
  const sourceSrcRegex =
    /<(?:video|source|div|a)\b[^>]*\b(?:src|data-src|data-hls|data-mp4|data-video-url|data-stream|data-file)\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
  let srcMatch: RegExpExecArray | null;
  while ((srcMatch = sourceSrcRegex.exec(slice)) !== null) {
    const candidate = srcMatch[1] ?? srcMatch[2] ?? '';
    const resolved = resolveAbsoluteHttpsUrl(decodeHtmlEntities(candidate), baseUrl);
    if (resolved && inferDirectStreamKind(resolved)) {
      streamCandidates.push(resolved);
    }
  }

  // Inline player config URLs (MP4/WebM/M3U8 inside JSON/script strings, preserving trailing slash!)
  const inlineMediaRegex =
    /(?:https?(?::\/\/|:\\\/\\\/)|\/\/)[a-zA-Z0-9._-]+(?:\/|\\\/)[^\s"'<>\\]*(?:\.(?:mp4|webm|m3u8)\/?(?:\?[^\s"'<>\\]*)?)/gi;
  let mediaMatch: RegExpExecArray | null;
  let mediaHits = 0;
  while ((mediaMatch = inlineMediaRegex.exec(slice)) !== null && mediaHits < 40) {
    mediaHits += 1;
    streamCandidates.push(mediaMatch[0]);
  }

  const encodedMediaRegex = /https?%3A%2F%2F[^\s"'<>]+?\.(?:mp4|webm|m3u8)(?:%3F[^\s"'<>]*)?/gi;
  let encMatch: RegExpExecArray | null;
  let encHits = 0;
  while ((encMatch = encodedMediaRegex.exec(slice)) !== null && encHits < 15) {
    encHits += 1;
    streamCandidates.push(encMatch[0]);
  }

  result.direct_stream_url = pickBestDirectStreamUrl(streamCandidates, baseUrl);

  // Embedded <iframe> player URL fallback when no direct stream exists
  if (!result.embed_url) {
    const iframeRegex = /<iframe\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>/gi;
    let ifrMatch: RegExpExecArray | null;
    while ((ifrMatch = iframeRegex.exec(slice)) !== null) {
      const candidate = resolveAbsoluteHttpsUrl(decodeHtmlEntities(ifrMatch[1] ?? ifrMatch[2] ?? ''), baseUrl);
      if (
        candidate &&
        /(?:\/embed|player\.|\/e\/|plugins\/video\.php|video\/embed|\/iframe)/i.test(candidate)
      ) {
        result.embed_url = candidate;
        break;
      }
    }
  }

  // Fallback duration extraction from data attributes, inline script JSON, or visible duration badges
  if (!result.duration_seconds) {
    const durationPatterns = [
      /\bdata-duration\s*=\s*["']([^"']{1,20})["']/i,
      /\bitemprop\s*=\s*["']duration["'][^>]*\bcontent\s*=\s*["']([^"']{1,25})["']/i,
      /"(?:duration|durationSeconds|lengthSeconds|video_duration|runtime)"\s*:\s*"?([0-9PT:.HMS]+)"?/i,
      /class\s*=\s*["'][^"']*\bduration\b[^"']*["'][^>]*>\s*([0-9:]{3,8})\s*</i,
    ];
    for (const pat of durationPatterns) {
      const m = slice.match(pat);
      if (m?.[1]) {
        const secs = parseIsoDuration(m[1]);
        if (secs > 0 && secs < 86400) {
          result.duration_seconds = secs;
          break;
        }
      }
    }
  }

  // Separate channel/studio/uploader attributes from performer/model attributes (rejecting site names!)
  const attrChannelRegex =
    /\bdata-(?:channel|studio|sponsor|producer|network|uploader|creator)(?:-name)?\s*=\s*["']([^"']{2,60})["']/gi;
  let acMatch: RegExpExecArray | null;
  while ((acMatch = attrChannelRegex.exec(slice)) !== null) {
    const val = safeChannelCandidate(acMatch[1]);
    if (val && !result.channel_name) {
      result.channel_name = val;
      break;
    }
  }

  const attrAuthorRegex =
    /\bdata-(?:model|performer|pornstar|actor)(?:-name)?\s*=\s*["']([^"']{2,60})["']/gi;
  let aaMatch: RegExpExecArray | null;
  while ((aaMatch = attrAuthorRegex.exec(slice)) !== null) {
    result.authors.push(aaMatch[1]);
  }

  const relChannelRegex =
    /<a\b([^>]*(?:\bclass\s*=\s*["'][^"']*\b(?:channel-name|uploader-name|studio-name|sponsor-name|producer-name|network-name|author-name|creator-name|channel-avatar|uploader-avatar)\b[^"']*["']|\bhref\s*=\s*["'][^"']*\/(?:channels?|studios?|networks?|sponsors?|content-partners?)\/[^"'/?#][^"']*["'])[^>]*)>([\s\S]{0,400}?)<\/a>/gi;
  let rcMatch: RegExpExecArray | null;
  while ((rcMatch = relChannelRegex.exec(slice)) !== null) {
    const attrs = rcMatch[1] || '';
    const inner = rcMatch[2] || '';
    const rawText = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const cleanedCh = safeChannelCandidate(rawText);
    if (cleanedCh && !result.channel_name) {
      result.channel_name = cleanedCh;
    }
    if (cleanedCh && !result.channel_profile_url) {
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
      const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? '';
      const resolvedHref = href ? resolveAbsoluteHttpsUrl(decodeHtmlEntities(href), baseUrl) : '';
      if (resolvedHref) result.channel_profile_url = resolvedHref;
    }
    if (!result.channel_avatar_url && (cleanedCh || /channel-avatar|uploader-avatar/i.test(attrs))) {
      const imgMatch = inner.match(/<img\b[^>]*>/i);
      if (imgMatch?.[0]) {
        const srcMatch = imgMatch[0].match(
          /\b(?:data-src|data-original|data-lazy-src|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/i
        );
        const imgSrc = srcMatch?.[1] ?? srcMatch?.[2] ?? '';
        const resolvedImg = imgSrc ? resolveAbsoluteHttpsUrl(decodeHtmlEntities(imgSrc), baseUrl) : '';
        if (resolvedImg && !isLikelySiteLogoOrPlaceholderAvatar(resolvedImg)) {
          result.channel_avatar_url = resolvedImg;
        }
      }
    }
  }

  // Fallback explicit channel/uploader avatar <img> tag on watch pages
  if (!result.channel_avatar_url) {
    const chImgRe = /<img\b[^>]*>/gi;
    let ciMatch: RegExpExecArray | null;
    while ((ciMatch = chImgRe.exec(slice)) !== null) {
      const tag = ciMatch[0];
      if (!/(?:channel[-_]?(?:avatar|logo|icon|pic)|uploader[-_]?(?:avatar|pic|icon)|studio[-_]?(?:avatar|logo)|creator[-_]?(?:avatar|pic)|author[-_]?(?:avatar|pic)|profile[-_]?avatar)/i.test(tag)) {
        continue;
      }
      const srcMatch = tag.match(
        /\b(?:data-src|data-original|data-lazy-src|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/i
      );
      const imgSrc = srcMatch?.[1] ?? srcMatch?.[2] ?? '';
      const resolvedImg = imgSrc ? resolveAbsoluteHttpsUrl(decodeHtmlEntities(imgSrc), baseUrl) : '';
      if (resolvedImg && !isLikelySiteLogoOrPlaceholderAvatar(resolvedImg)) {
        result.channel_avatar_url = resolvedImg;
        break;
      }
    }
  }

  const relAuthorRegex =
    /<a\b([^>]*(?:\brel\s*=\s*["'][^"']*author[^"']*["']|\bitemprop\s*=\s*["'](?:author|actor|performer)["']|\bclass\s*=\s*["'][^"']*\b(?:model|performer|pornstar|cast-name)\b[^"']*["'])[^>]*)>([\s\S]{0,400}?)<\/a>/gi;
  let raMatch: RegExpExecArray | null;
  let raHits = 0;
  while ((raMatch = relAuthorRegex.exec(slice)) !== null && raHits < 12) {
    raHits += 1;
    const attrs = raMatch[1] || '';
    const inner = raMatch[2] || '';
    const text = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const imgMatch = inner.match(/<img\b[^>]*>/i);
    const altMatch = imgMatch?.[0]?.match(/\balt\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    const candidateName = text || decodeHtmlEntities(altMatch?.[1] ?? altMatch?.[2] ?? '').trim();
    if (!candidateName || /^view|follow|subscribe|more|all$/i.test(candidateName)) continue;
    if (isSiteOrGenericChannelName(candidateName, pageHost, ogSiteName, ogSiteName)) continue;
    if (candidateName.length >= 2 && candidateName.length <= 50) {
      result.authors.push(candidateName);
      const key = slugify(candidateName);
      if (key) {
        const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
        const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? '';
        const resolvedHref = href ? resolveAbsoluteHttpsUrl(decodeHtmlEntities(href), baseUrl) : '';
        if (resolvedHref && !result.model_profile_urls[key]) {
          result.model_profile_urls[key] = resolvedHref;
        }
        if (imgMatch?.[0] && !result.model_avatar_urls[key]) {
          const srcMatch = imgMatch[0].match(
            /\b(?:data-src|data-original|data-lazy-src|src)\s*=\s*(?:"([^"]+)"|'([^']+)')/i
          );
          const imgSrc = srcMatch?.[1] ?? srcMatch?.[2] ?? '';
          const resolvedImg = imgSrc ? resolveAbsoluteHttpsUrl(decodeHtmlEntities(imgSrc), baseUrl) : '';
          if (resolvedImg && !isLikelySiteLogoOrPlaceholderAvatar(resolvedImg)) {
            result.model_avatar_urls[key] = resolvedImg;
          }
        }
      }
    }
  }

  // Extract explicit ALL video tags from tag/category links, data-* attributes, and inline JSON arrays
  const tagAnchorRe =
    /<a\b([^>]*(?:\brel\s*=\s*["'][^"']*\btag\b[^"']*["']|\bhref\s*=\s*["'][^"']*\/(?:tags?|categories?|category|genres?|topics?)\/[^"'/?#][^"']*["']|\bclass\s*=\s*["'][^"']*\b(?:tag[-_]?(?:item|link|btn|pill|name|label)|video[-_]?tags?|category[-_]?(?:tag|link|pill)|lbl[-_]?tag)\b[^"']*["'])[^>]*)>([^<]{2,40})<\/a>/gi;
  let taMatch: RegExpExecArray | null;
  let taHits = 0;
  while ((taMatch = tagAnchorRe.exec(slice)) !== null && taHits < 80) {
    taHits += 1;
    const rawTag = decodeHtmlEntities(taMatch[2] || '').replace(/^#+/, '').replace(/\s+/g, ' ').trim();
    if (
      rawTag.length >= 2 &&
      rawTag.length <= 36 &&
      !/^\d+$/.test(rawTag) &&
      !/^(?:more|all|view all|show more|suggest|add tag|tags?|categories?)$/i.test(rawTag) &&
      !isSiteOrGenericCategoryName(rawTag, pageHost, ogSiteName)
    ) {
      result.tags.push(rawTag);
    }
  }

  const dataTagsRe = /\bdata-(?:tags?|categories?|keywords)\s*=\s*["']([^"']{2,500})["']/gi;
  let dtMatch: RegExpExecArray | null;
  while ((dtMatch = dataTagsRe.exec(slice)) !== null) {
    const raw = decodeHtmlEntities(dtMatch[1] || '');
    for (const part of raw.split(/[,|;]+/)) {
      const cleaned = part.replace(/^#+/, '').trim();
      if (cleaned.length >= 2 && cleaned.length <= 36 && !isSiteOrGenericCategoryName(cleaned, pageHost, ogSiteName)) {
        result.tags.push(cleaned);
      }
    }
  }

  // Inline script JSON arrays: "tags": ["...", "..."] / "categories": ["..."]
  const inlineTagArrayRe = /"(?:tags|categories|video_tags|labels|hashtags)"\s*:\s*\[([^\]]{2,1500})\]/gi;
  let itMatch: RegExpExecArray | null;
  let itHits = 0;
  while ((itMatch = inlineTagArrayRe.exec(slice)) !== null && itHits < 6) {
    itHits += 1;
    const strRe = /"([^"\\]{2,36})"/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = strRe.exec(itMatch[1])) !== null) {
      const cand = decodeHtmlEntities(sMatch[1]).replace(/^#+/, '').trim();
      if (
        cand.length >= 2 &&
        cand.length <= 36 &&
        /^[a-zA-Z0-9\s&'-]+$/.test(cand) &&
        !isSiteOrGenericCategoryName(cand, pageHost, ogSiteName)
      ) {
        result.tags.push(cand);
      }
    }
  }

  // Extract explicit channel cue from description if missing
  if (!result.channel_name) {
    const chCue = `${result.description}\n${result.channel_description}`.match(
      /(?:^|[\n\r|•·,;.!?()])\s*(?:channel|studio|uploaded\s+by)\s*[:\-–]\s*([A-Za-z][A-Za-z0-9._'\s&-]{1,50}?)(?=[.\n\r|•·;()!?]|$)/i
    );
    if (chCue?.[1]) {
      const cleanCue = safeChannelCandidate(chCue[1]);
      if (cleanCue) result.channel_name = cleanCue;
    }
  }

  // Channel / uploader bio element fallback
  if (!result.channel_description) {
    const bioRegex =
      /<(?:div|p|section)\b[^>]*class\s*=\s*["'][^"']*\b(?:channel[-_]?desc|channel[-_]?bio|uploader[-_]?bio|creator[-_]?bio|author[-_]?bio|profile[-_]?bio)\b[^"']*["'][^>]*>([\s\S]{10,500}?)<\/(?:div|p|section)>/i;
    const bioMatch = slice.match(bioRegex);
    if (bioMatch?.[1]) {
      const stripped = decodeHtmlEntities(bioMatch[1].replace(/<[^>]+>/g, ' '));
      if (stripped.length >= 10) result.channel_description = stripped.slice(0, 600);
    }
  }

  // Extract model / performer cues directly from video & channel descriptions (kept separate from channel_name)
  result.authors.push(...extractModelsFromDescription(result.description));
  result.authors.push(...extractModelsFromDescription(result.channel_description));
  if (result.channel_name) {
    const chKey = slugify(result.channel_name);
    result.authors = result.authors.filter((a) => slugify(a) !== chKey);
  }

  // Include structured genre inside tags list too so every category tag is preserved
  if (result.genre && !isSiteOrGenericCategoryName(result.genre, pageHost, ogSiteName)) {
    result.tags.unshift(result.genre);
  }

  // Deduplicate tags cleanly (up to 30 video tags)
  const seenTags = new Set<string>();
  const chSlug = result.channel_name ? slugify(result.channel_name) : '';
  result.tags = result.tags
    .map((t) => formatTagName(t))
    .filter((t) => {
      if (!t || t.length < 2 || t.length > 36) return false;
      if (isSiteOrGenericCategoryName(t, pageHost, ogSiteName)) return false;
      const key = slugify(t);
      if (!key || (chSlug && key === chSlug)) return false;
      if (seenTags.has(key)) return false;
      seenTags.add(key);
      return true;
    })
    .slice(0, 30);

  return result;
}

export function cleanModelNames(rawNames: string[], max = 4): string[] {
  const seen = new Set<string>();
  const output: string[] = [];

  for (const raw of rawNames) {
    if (!raw || typeof raw !== 'string') continue;
    // Strip leading @ handles and collapse whitespace
    const parts = raw.split(/[,|]+/);
    for (const part of parts) {
      const cleaned = decodeHtmlEntities(part)
        .replace(/^@+/, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleaned.length < 2 || cleaned.length > 60) continue;
      const lower = cleaned.toLowerCase();
      if (GENERIC_AUTHOR_NAMES.has(lower)) continue;
      if (/^https?:\/\//i.test(cleaned)) continue;
      const key = slugify(cleaned);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      output.push(cleaned);
      if (output.length >= max) return output;
    }
  }
  return output;
}

export function inferCategoryName(input: {
  title: string;
  description: string;
  genre?: string;
  tags: string[];
  existingCategories: Pick<Category, 'id' | 'name' | 'slug'>[];
  sourceHost?: string;
  sourceName?: string;
}): { matchedCategoryId: string | null; categoryName: string } {
  const safeTags = input.tags.filter(
    (t) => !isSiteOrGenericCategoryName(t, input.sourceHost, input.sourceName)
  );
  const rawGenre = (input.genre || '').trim();
  const genreNorm =
    rawGenre && !isSiteOrGenericCategoryName(rawGenre, input.sourceHost, input.sourceName)
      ? rawGenre
      : '';
  const combinedText = `${genreNorm} ${safeTags.join(' ')} ${input.title} ${input.description}`.toLowerCase();

  const usableCategories = input.existingCategories.filter(
    (cat) => !isSiteOrGenericCategoryName(cat.name, input.sourceHost, input.sourceName)
  );

  // 1. Direct match against existing DB categories in genre or tags
  for (const cat of usableCategories) {
    const catLower = cat.name.toLowerCase();
    const tagMatch =
      (genreNorm && genreNorm.toLowerCase() === catLower) ||
      safeTags.some((t) => t.toLowerCase() === catLower || slugify(t) === cat.slug);
    if (tagMatch) {
      return { matchedCategoryId: cat.id, categoryName: cat.name };
    }
  }

  // 2. Match existing DB category words inside title/description/tags
  for (const cat of usableCategories) {
    const tokens = cat.name
      .toLowerCase()
      .split(/[\s&/-]+/)
      .filter((t) => t.length >= 4 && !isSiteOrGenericCategoryName(t, input.sourceHost, input.sourceName));
    if (tokens.some((tok) => new RegExp(`\\b${tok}\\b`, 'i').test(combinedText))) {
      return { matchedCategoryId: cat.id, categoryName: cat.name };
    }
  }

  // 3. Curated keyword classification
  let bestLabel = '';
  let bestHits = 0;
  for (const group of CATEGORY_KEYWORDS) {
    let hits = 0;
    for (const kw of group.keywords) {
      const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`\\b${escaped}\\b`, 'i').test(combinedText)) {
        hits += kw.includes(' ') ? 2 : 1;
      }
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestLabel = group.name;
    }
  }

  if (bestLabel) {
    const existing = usableCategories.find(
      (c) => slugify(c.name) === slugify(bestLabel) || c.name.toLowerCase() === bestLabel.toLowerCase()
    );
    return {
      matchedCategoryId: existing?.id ?? null,
      categoryName: existing?.name ?? bestLabel,
    };
  }

  // 4. Use structured genre if clean, short, and NOT the website name
  if (genreNorm && genreNorm.length >= 3 && genreNorm.length <= 36) {
    const existing = usableCategories.find(
      (c) => slugify(c.name) === slugify(genreNorm)
    );
    const titleCased = genreNorm.replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      matchedCategoryId: existing?.id ?? null,
      categoryName: existing?.name ?? titleCased,
    };
  }

  // 5. Derive directly from first descriptive tag (excluding website/domain names & noise)
  const firstCleanTag = safeTags
    .map((t) => t.trim())
    .find(
      (t) =>
        t.length >= 3 &&
        t.length <= 28 &&
        /^[a-zA-Z0-9\s&-]+$/.test(t) &&
        !isSiteOrGenericCategoryName(t, input.sourceHost, input.sourceName)
    );
  if (firstCleanTag) {
    const existing = usableCategories.find(
      (c) => slugify(c.name) === slugify(firstCleanTag)
    );
    const titleCased = firstCleanTag.replace(/\b\w/g, (c) => c.toUpperCase());
    return {
      matchedCategoryId: existing?.id ?? null,
      categoryName: existing?.name ?? titleCased,
    };
  }

  // 6. No non-site category cue found on this link — return empty instead of forcing site/seeded name
  return {
    matchedCategoryId: null,
    categoryName: '',
  };
}

export function matchExistingModels(
  detectedNames: string[],
  existingModels: Pick<CreatorModel, 'id' | 'name' | 'slug'>[]
): { matchedIds: string[]; missingNames: string[] } {
  const matchedIds: string[] = [];
  const missingNames: string[] = [];
  const seenIds = new Set<string>();

  for (const name of detectedNames) {
    const slug = slugify(name);
    const hit = existingModels.find(
      (m) => m.slug === slug || m.name.toLowerCase() === name.toLowerCase()
    );
    if (hit) {
      if (!seenIds.has(hit.id)) {
        seenIds.add(hit.id);
        matchedIds.push(hit.id);
      }
    } else {
      missingNames.push(name);
    }
  }

  return { matchedIds, missingNames };
}

export function inferContentType(
  rawUrl: string,
  width: number = 0,
  height: number = 0,
  durationSeconds: number = 0
): VideoType {
  const lower = rawUrl.toLowerCase();
  if (/\/(reel|reels|short|shorts)\//.test(lower)) {
    return 'short';
  }
  if (width > 0 && height > 0 && height > width) {
    return 'short';
  }
  if (durationSeconds > 0 && durationSeconds <= 59 && /\b(vertical|reel|short)\b/.test(lower)) {
    return 'short';
  }
  return 'video';
}
