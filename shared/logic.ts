import type { AdSettings, GridFeedItem, Video, VideoProvider } from './types.ts';

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/['"`]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'untitled';
}

export function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatCount(value: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));
  if (safe >= 1_000_000) {
    return `${(safe / 1_000_000).toFixed(safe >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`;
  }
  if (safe >= 1_000) {
    return `${(safe / 1_000).toFixed(safe >= 100_000 ? 0 : 1).replace(/\.0$/, '')}K`;
  }
  return String(safe);
}

export function formatRelativeDate(isoDate: string, nowMs: number = Date.now()): string {
  const parsed = Date.parse(isoDate);
  if (Number.isNaN(parsed)) return '';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth}mo ago`;
  const diffYear = Math.floor(diffDay / 365);
  return `${diffYear}y ago`;
}

/**
 * Weighted trending score combining views, likes (weighted higher), and recency decay.
 */
export function computeTrendingScore(
  video: Pick<Video, 'views' | 'likes' | 'created_at'>,
  nowMs: number = Date.now()
): number {
  const views = Math.max(0, Number(video.views) || 0);
  const likes = Math.max(0, Number(video.likes) || 0);
  const createdMs = Date.parse(video.created_at);
  const ageHours = Number.isNaN(createdMs) ? 720 : Math.max(1, (nowMs - createdMs) / 3_600_000);
  const engagement = views + likes * 8;
  const score = engagement / Math.pow(ageHours + 6, 0.55);
  return Math.round(score * 100) / 100;
}

/**
 * Top 10 Hero Spotlight ranking combining views, likes, search hits, and recency hype burst.
 */
export function computeTopTenScore(
  video: Pick<Video, 'views' | 'likes' | 'search_hits' | 'is_featured' | 'created_at'>,
  nowMs: number = Date.now()
): number {
  const views = Math.max(0, Number(video.views) || 0);
  const likes = Math.max(0, Number(video.likes) || 0);
  const searches = Math.max(0, Number(video.search_hits) || 0);
  const createdMs = Date.parse(video.created_at);
  const ageHours = Number.isNaN(createdMs) ? 720 : Math.max(1, (nowMs - createdMs) / 3_600_000);
  // Hype: weighted engagement velocity + fresh-drop burst for recent uploads (<72h)
  const rawPower = views + likes * 10 + searches * 12;
  const velocity = rawPower / Math.pow(ageHours + 4, 0.5);
  const freshHype = ageHours <= 72 ? ((72 - ageHours) / 72) * 18 : 0;
  const editorialBoost = video.is_featured ? 15 : 0;
  return Math.round((velocity + freshHype + editorialBoost) * 100) / 100;
}

/**
 * Watch page recommendation algorithm (excludes current video, default 60 items):
 * Ranks candidates by combined relevance across:
 *   1. Same Channel (+45)
 *   2. Shared Model (+45, +10 per additional shared model)
 *   3. Shared Video Tags (+16 per matching normalized tag, up to 5 tags)
 *   4. Same Category (+12)
 * Tie-breaks within the same relevance score by views + trending velocity.
 */
export function rankSuggestions(
  currentVideo: Pick<Video, 'id' | 'category_id' | 'channel_id' | 'model_ids' | 'tags'>,
  candidates: Video[],
  limit: number = 60,
  nowMs: number = Date.now()
): Video[] {
  const currentModels = new Set(currentVideo.model_ids || []);
  const currentTags = new Set(
    (currentVideo.tags || [])
      .map((t) => slugify(String(t || '')))
      .filter((t) => t && t !== 'untitled')
  );
  const currentChannel = (currentVideo.channel_id || '').trim();
  const currentCategory = (currentVideo.category_id || '').trim();

  const scored = candidates
    .filter((v) => v.id !== currentVideo.id)
    .map((video) => {
      const sharesChannel = Boolean(currentChannel && video.channel_id === currentChannel);
      const sharedModelCount = (video.model_ids || []).reduce(
        (count, m) => count + (currentModels.has(m) ? 1 : 0),
        0
      );
      let sharedTagCount = 0;
      if (currentTags.size > 0 && Array.isArray(video.tags) && video.tags.length > 0) {
        const seen = new Set<string>();
        for (const rawTag of video.tags) {
          const tSlug = slugify(String(rawTag || ''));
          if (tSlug && tSlug !== 'untitled' && currentTags.has(tSlug) && !seen.has(tSlug)) {
            seen.add(tSlug);
            sharedTagCount += 1;
          }
        }
      }
      const sharesCategory = Boolean(currentCategory && video.category_id === currentCategory);

      const channelScore = sharesChannel ? 45 : 0;
      const modelScore = sharedModelCount > 0 ? 45 + Math.min(sharedModelCount - 1, 2) * 10 : 0;
      const tagScore = Math.min(sharedTagCount, 5) * 16;
      const categoryScore = sharesCategory ? 12 : 0;

      const relevance = channelScore + modelScore + tagScore + categoryScore;
      const trending = computeTrendingScore(video, nowMs);
      const views = Math.max(0, Number(video.views) || 0);
      return { video, relevance, views, trending };
    });

  scored.sort((a, b) => {
    if (b.relevance !== a.relevance) return b.relevance - a.relevance;
    if (b.views !== a.views) return b.views - a.views;
    return b.trending - a.trending;
  });

  return scored.slice(0, Math.max(0, limit)).map((entry) => entry.video);
}

/**
 * Interleave 1 native ad card after every N video cards (default N = 3 => after 3, 6, 9...).
 */
export function injectInFeedAds(
  videos: Video[],
  everyN: number = 3,
  enabled: boolean = true
): GridFeedItem[] {
  const safeN = Math.max(1, Math.floor(everyN));
  const result: GridFeedItem[] = [];
  let adCount = 0;

  for (let i = 0; i < videos.length; i++) {
    const video = videos[i];
    result.push({
      kind: 'video',
      video,
      key: `vid-${video.id}`,
    });
    const position = i + 1;
    if (enabled && position % safeN === 0) {
      adCount += 1;
      result.push({
        kind: 'ad',
        adIndex: adCount,
        afterVideoCount: position,
        key: `ad-after-${position}-${adCount}`,
      });
    }
  }

  return result;
}

/**
 * Strictly validate external media/link URLs (https:// only).
 * Optionally allow root-relative internal asset paths (/src/assets/, /api/posters/).
 */
export function isValidHttpsUrl(rawUrl: string, allowRelativeAssets: boolean = false): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  if (allowRelativeAssets) {
    if (
      (trimmed.startsWith('/src/assets/') || trimmed.startsWith('/api/posters/')) &&
      !trimmed.includes('..') &&
      !/[<>"'\s]/.test(trimmed)
    ) {
      return true;
    }
  }

  // Block dangerous schemes explicitly before parsing
  if (/^(javascript|data|vbscript|file|blob):/i.test(trimmed)) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return false;
    return true;
  } catch {
    return false;
  }
}

export function isYouTubeUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
    return (
      host === 'youtube.com' ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com' ||
      host.endsWith('.youtube.com')
    );
  } catch {
    return false;
  }
}

/**
 * Block private, loopback, link-local, and metadata hosts for SSRF defense.
 */
export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().trim().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::'
  ) {
    return true;
  }

  // IPv4 checks
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // multicast / reserved
  }

  // IPv6 private / link-local / mapped IPv4
  if (host.includes(':')) {
    if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80:')) return true;
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      return isPrivateOrLoopbackHost(mapped);
    }
  }

  return false;
}

/**
 * Detect whether a URL points directly to a browser-streamable media file (MP4/WebM or HLS).
 */
export function inferDirectStreamKind(rawUrl: string): 'mp4' | 'hls' | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    const target = `${parsed.pathname}${parsed.search}`;
    if (/\.m3u8\/?(\?|$|&|#)/i.test(target)) return 'hls';
    if (/\/hls\//i.test(parsed.pathname) && /\.mp4[,/]/i.test(parsed.pathname)) return 'hls';
    if (/\.(mp4|webm|m4v|ogv)\/?(\?|$|&|#)/i.test(parsed.pathname)) return 'mp4';
    return null;
  } catch {
    return null;
  }
}

const DUMMY_MEDIA_PATH_RE =
  /(?:^|\/)(?:blank|empty|dummy|silent|pixel|spacer|unlock|keepalive|muted|stub|placeholder|loading|intro-blank|m|a|s)\.(?:mp4|webm|m4v)(?:\?|$|&|#)/i;
const FRONTEND_ASSET_MP4_RE = /\/assets\/[^/]{1,20}\.(?:mp4|webm|m4v)(?:\?|$|&|#)/i;

/**
 * Flags tiny site-bundle dummy/unlock video files (e.g. /assets/m.mp4) that are NOT real video content.
 */
export function isDummyMediaUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (DUMMY_MEDIA_PATH_RE.test(parsed.pathname)) return true;
    if (FRONTEND_ASSET_MP4_RE.test(parsed.pathname) && !/video|media|content|upload|stream/i.test(parsed.pathname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Flags geo/token-locked CDN URLs (e.g. BunnyCDN bcdn_token / token_countries) that should play via
 * the server-side stream relay to avoid browser 403/CORS failures.
 */
export function requiresRelayByUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  return /(?:bcdn_token=|token_countries=|token_path=|\/bcdn_token=)/i.test(rawUrl);
}

/**
 * Checks whether a signed media URL has an expired Unix-epoch expiry query parameter.
 */
export function isExpiredSignedUrl(rawUrl: string, nowSec: number = Math.floor(Date.now() / 1000)): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    const candidates = [
      parsed.searchParams.get('exp_time'),
      parsed.searchParams.get('expires'),
      parsed.searchParams.get('exp'),
    ];
    for (const raw of candidates) {
      if (raw && /^\d{9,12}$/.test(raw)) {
        const exp = Number(raw);
        if (exp < nowSec + 15) return true;
      }
    }
    // BunnyCDN path token format: /bcdn_token=...&expires=1798197537/...
    const pathExp = parsed.pathname.match(/[?&]expires=(\d{9,12})(?:[&/]|$)/i);
    if (pathExp?.[1]) {
      const exp = Number(pathExp[1]);
      if (exp < nowSec + 15) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Safely resolve relative or protocol-relative URLs against a base https:// page URL.
 */
export function resolveAbsoluteHttpsUrl(candidate: string, baseUrl?: string): string {
  if (!candidate || typeof candidate !== 'string') return '';
  const trimmed = candidate.trim();
  if (!trimmed || /^(javascript|data|vbscript|file|blob):/i.test(trimmed)) return '';
  if (isValidHttpsUrl(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) {
    const withProto = `https:${trimmed}`;
    return isValidHttpsUrl(withProto) ? withProto : '';
  }
  if (baseUrl && isValidHttpsUrl(baseUrl)) {
    try {
      const resolved = new URL(trimmed, baseUrl).toString();
      return isValidHttpsUrl(resolved) ? resolved : '';
    } catch {
      return '';
    }
  }
  return '';
}

export interface DetectedEmbed {
  provider: VideoProvider;
  playable_url: string;
  source_name: string;
}

/**
 * Safely convert official video page URLs into clean https:// embed/stream URLs
 * without ever trusting raw third-party HTML snippets.
 */
export function detectProviderAndEmbed(rawUrl: string): DetectedEmbed {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const path = parsed.pathname;

  // Imgur .gifv -> direct .mp4
  if ((host === 'imgur.com' || host === 'i.imgur.com') && /\.gifv$/i.test(path)) {
    return {
      provider: 'mp4',
      playable_url: `https://i.imgur.com${path.replace(/\.gifv$/i, '.mp4')}`,
      source_name: 'Imgur',
    };
  }

  const directKind = inferDirectStreamKind(trimmed);
  if (directKind === 'hls') {
    return { provider: 'hls', playable_url: trimmed, source_name: 'HLS Stream' };
  }
  if (directKind === 'mp4') {
    return { provider: 'mp4', playable_url: trimmed, source_name: 'Direct Video' };
  }

  // Vimeo
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const match = path.match(/(?:\/video)?\/(\d+)/);
    if (match) {
      return {
        provider: 'vimeo',
        playable_url: `https://player.vimeo.com/video/${match[1]}?autoplay=1&dnt=1`,
        source_name: 'Vimeo',
      };
    }
  }

  // Dailymotion
  if (host === 'dailymotion.com' || host === 'dai.ly' || host === 'geo.dailymotion.com') {
    const shortMatch = host === 'dai.ly' ? path.match(/^\/([a-zA-Z0-9]+)/) : null;
    const stdMatch = path.match(/\/(?:video|embed\/video)\/([a-zA-Z0-9]+)/);
    const id = shortMatch?.[1] || stdMatch?.[1];
    if (id) {
      return {
        provider: 'dailymotion',
        playable_url: `https://www.dailymotion.com/embed/video/${id}?autoplay=1`,
        source_name: 'Dailymotion',
      };
    }
  }

  // Internet Archive
  if (host === 'archive.org') {
    const match = path.match(/\/(?:details|embed)\/([a-zA-Z0-9._-]+)/);
    if (match) {
      return {
        provider: 'archive',
        playable_url: `https://archive.org/embed/${encodeURIComponent(match[1])}?autoplay=1`,
        source_name: 'Internet Archive',
      };
    }
  }

  // Streamable
  if (host === 'streamable.com') {
    const match = path.match(/\/(?:e\/)?([a-zA-Z0-9]+)/);
    if (match) {
      return {
        provider: 'streamable',
        playable_url: `https://streamable.com/e/${match[1]}?autoplay=1`,
        source_name: 'Streamable',
      };
    }
  }

  // Instagram Reels / Posts
  if (host === 'instagram.com') {
    const match = path.match(/\/(reel|reels|p)\/([a-zA-Z0-9_-]+)/);
    if (match) {
      const kind = match[1] === 'p' ? 'p' : 'reel';
      return {
        provider: 'instagram',
        playable_url: `https://www.instagram.com/${kind}/${match[2]}/embed/`,
        source_name: 'Instagram',
      };
    }
  }

  // Facebook Reels / Video
  if (host === 'facebook.com' || host === 'fb.watch') {
    return {
      provider: 'facebook',
      playable_url: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(trimmed)}&show_text=false`,
      source_name: 'Facebook',
    };
  }

  // TikTok
  if (host === 'tiktok.com') {
    const match = path.match(/\/video\/(\d{8,})/);
    if (match) {
      return {
        provider: 'custom_embed',
        playable_url: `https://www.tiktok.com/embed/v2/${match[1]}`,
        source_name: 'TikTok',
      };
    }
  }

  // Loom
  if (host === 'loom.com') {
    const match = path.match(/\/(?:share|embed)\/([a-zA-Z0-9]+)/);
    if (match) {
      return {
        provider: 'custom_embed',
        playable_url: `https://www.loom.com/embed/${match[1]}`,
        source_name: 'Loom',
      };
    }
  }

  // PeerTube instances (/w/<shortId> or /videos/watch/<id>)
  const peerTubeMatch = path.match(/^\/(?:w|videos\/watch)\/([a-zA-Z0-9_-]{8,})/);
  if (peerTubeMatch) {
    return {
      provider: 'custom_embed',
      playable_url: `https://${parsed.hostname}/videos/embed/${peerTubeMatch[1]}`,
      source_name: host,
    };
  }

  // Standard YouTube videos (Shorts remain blocked by admin setting when type === 'short')
  if (host === 'youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    const ytId =
      (host === 'youtu.be' ? path.match(/^\/([a-zA-Z0-9_-]{6,})/)?.[1] : undefined) ||
      parsed.searchParams.get('v') ||
      path.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{6,})/)?.[1];
    if (ytId) {
      return {
        provider: 'custom_embed',
        playable_url: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?autoplay=1&rel=0`,
        source_name: 'YouTube',
      };
    }
  }

  return {
    provider: 'custom_embed',
    playable_url: trimmed,
    source_name: host,
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const POPUP_SESSION_KEY = 'kv_popup_fired_session';
const POPUP_VIDEO_PREFIX = 'kv_popup_fired_video_';

/**
 * Determine whether the click popunder should fire for this video click,
 * strictly enforcing once_per_session (default) or once_per_video.
 */
export function evaluatePopunderTrigger(
  config: Pick<AdSettings, 'popup_enabled' | 'popup_mode' | 'popup_url_or_code'>,
  videoId: string,
  storage: StorageLike
): { shouldFire: boolean; storageKey: string } {
  if (!config.popup_enabled) {
    return { shouldFire: false, storageKey: '' };
  }
  const key =
    config.popup_mode === 'once_per_video'
      ? `${POPUP_VIDEO_PREFIX}${videoId}`
      : POPUP_SESSION_KEY;

  if (storage.getItem(key) === '1') {
    return { shouldFire: false, storageKey: key };
  }
  return { shouldFire: true, storageKey: key };
}

export function markPopunderFired(storageKey: string, storage: StorageLike): void {
  if (storageKey) {
    storage.setItem(storageKey, '1');
  }
}

export function extractSafeHttpUrlFromCode(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (isValidHttpsUrl(trimmed)) return trimmed;
  const match = trimmed.match(/https:\/\/[^\s"'<>]+/i);
  if (match && isValidHttpsUrl(match[0])) return match[0];
  return null;
}

/**
 * Filters out scraped placeholder labels (e.g. "Search results for emma magnolia")
 * so they never clutter video cards or Watch page creator chips.
 */
export function isJunkCreatorName(name: string | null | undefined): boolean {
  const clean = String(name || '').trim();
  if (!clean) return true;
  return /^(?:search\s+(?:results?\s+)?for|results?\s+for)\b/i.test(clean);
}

