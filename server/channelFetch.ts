import {
  extractChannelFromHtml,
  extractFikfapProfileFromJson,
  extractFikfapUsername,
  extractPaginationUrlsFromHtml,
  extractProfilePhotoFromHtml,
  extractUsernameFromProfileUrl,
  isGalleryOrPhotoItem,
  isLikelySiteLogoOrPlaceholderAvatar,
  isLikelyVideoItemUrl,
  normalizeCandidateUrl,
} from '../shared/channelParser.ts';
import { decodeHtmlEntities, parseIsoDuration } from '../shared/metaParser.ts';
import { isPrivateOrLoopbackHost, isValidHttpsUrl, resolveAbsoluteHttpsUrl } from '../shared/logic.ts';
import type { ChannelFetchResult, ChannelVideoCandidate } from '../shared/types.ts';
import { findChromiumExecutablePath } from './browserSniffer.ts';
import { assertPublicDns, readTextCapped, safeFetchWithRedirects } from './metaFetch.ts';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MAX_CHANNEL_VIDEOS = 300;
const MAX_EXTRA_STATIC_PAGES = 12;

function extractLastFikfapPostId(parsed: unknown): string {
  const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  const postsArr = Array.isArray(parsed)
    ? parsed
    : obj && Array.isArray(obj.posts)
      ? (obj.posts as unknown[])
      : [];
  const lastPost = postsArr[postsArr.length - 1] as Record<string, unknown> | undefined;
  return String(lastPost?.postId ?? lastPost?.id ?? '').trim();
}

async function tryFetchFikfapProfile(
  profileUrl: string,
  username: string
): Promise<Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'> | null> {
  try {
    const baseEndpoint = `https://api.fikfap.com/profile/username/${encodeURIComponent(username)}/posts`;
    const headers = {
      'User-Agent': BROWSER_UA,
      Accept: 'application/json, text/plain, */*',
      Referer: 'https://fikfap.com/',
    };
    const { response } = await safeFetchWithRedirects(
      `${baseEndpoint}?amount=21`,
      headers,
      2,
      8000
    );
    if (!response.ok) return null;
    const text = await readTextCapped(response, 2_000_000);
    const parsed = JSON.parse(text) as unknown;
    const result = extractFikfapProfileFromJson(parsed, username, MAX_CHANNEL_VIDEOS);
    if (result.videos.length === 0) return null;

    // Paginate through all pages using cursor (amount=21 matches Fikfap API limits)
    const seenPostUrls = new Set(result.videos.map((v) => v.url));
    let cursor = extractLastFikfapPostId(parsed);
    let cursorParam: 'afterId' | 'beforeId' | null = null;
    const usedCursors = new Set<string>();
    const MAX_FIKFAP_PAGES = 20;

    for (let pageIdx = 0; pageIdx < MAX_FIKFAP_PAGES; pageIdx += 1) {
      if (!cursor || usedCursors.has(cursor) || result.videos.length >= MAX_CHANNEL_VIDEOS) break;
      usedCursors.add(cursor);

      const paramCandidates: Array<'afterId' | 'beforeId'> = cursorParam
        ? [cursorParam]
        : ['afterId', 'beforeId'];
      let addedOnPage = 0;
      let nextCursor = '';

      for (const paramName of paramCandidates) {
        try {
          const nextUrl = `${baseEndpoint}?amount=21&${paramName}=${encodeURIComponent(cursor)}`;
          const { response: nextRes } = await safeFetchWithRedirects(nextUrl, headers, 2, 6000);
          if (!nextRes.ok) continue;
          const nextText = await readTextCapped(nextRes, 2_000_000);
          const nextParsed = JSON.parse(nextText) as unknown;
          const nextResult = extractFikfapProfileFromJson(nextParsed, username, MAX_CHANNEL_VIDEOS);
          for (const item of nextResult.videos) {
            if (result.videos.length >= MAX_CHANNEL_VIDEOS) break;
            if (!seenPostUrls.has(item.url)) {
              seenPostUrls.add(item.url);
              result.videos.push(item);
              addedOnPage += 1;
            }
          }
          if (addedOnPage > 0) {
            cursorParam = paramName;
            nextCursor = extractLastFikfapPostId(nextParsed);
            break;
          }
        } catch {
          // try alternate cursor param or stop
        }
      }

      if (addedOnPage === 0) break;
      cursor = nextCursor;
    }

    // Fetch dedicated profile endpoint if posts payload didn't include avatar/bio
    let avatarUrl = result.avatar_url;
    let bio = result.bio;
    if (!avatarUrl || !bio) {
      try {
        const profileApiUrl = `https://api.fikfap.com/profile/username/${encodeURIComponent(username)}`;
        const { response: profRes } = await safeFetchWithRedirects(
          profileApiUrl,
          {
            'User-Agent': BROWSER_UA,
            Accept: 'application/json, text/plain, */*',
            Referer: 'https://fikfap.com/',
          },
          2,
          5000
        );
        if (profRes.ok) {
          const profText = await readTextCapped(profRes, 200_000);
          const profData = JSON.parse(profText) as Record<string, unknown>;
          const prof = (profData.profile || profData.user || profData) as Record<string, unknown>;
          if (!avatarUrl) {
            for (const key of ['thumbnail', 'avatarUrl', 'avatar', 'profilePicture', 'profileImage', 'imageUrl', 'pfp']) {
              const v = prof[key];
              if (typeof v === 'string' && isValidHttpsUrl(v) && !isLikelySiteLogoOrPlaceholderAvatar(v)) {
                avatarUrl = v.trim();
                break;
              }
            }
          }
          if (!bio && typeof prof.description === 'string' && prof.description.trim()) {
            bio = prof.description.trim().slice(0, 400);
          }
        }
      } catch {
        // keep posts-derived metadata
      }
    }

    return {
      source_url: profileUrl,
      source_name: 'FIKFAP',
      channel_name: result.channel_name,
      avatar_url: avatarUrl,
      bio,
      videos: result.videos,
      notes: `Found ${result.videos.length} public Shorts from ${result.channel_name}.`,
      truncated: result.videos.length >= MAX_CHANNEL_VIDEOS,
    };
  } catch {
    return null;
  }
}

async function tryFetchRedditProfile(
  profileUrl: string,
  parsedUrl: URL
): Promise<Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'> | null> {
  const pathMatch = parsedUrl.pathname.match(/^\/(?:user|u|r)\/([a-zA-Z0-9_-]+)/i);
  if (!pathMatch?.[1]) return null;
  const isUser = /^\/(?:user|u)\//i.test(parsedUrl.pathname);
  const name = pathMatch[1];
  const endpoint = isUser
    ? `https://www.reddit.com/user/${encodeURIComponent(name)}/submitted.json?limit=50&raw_json=1`
    : `https://www.reddit.com/r/${encodeURIComponent(name)}.json?limit=50&raw_json=1`;

  try {
    const { response } = await safeFetchWithRedirects(
      endpoint,
      { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      2,
      8000
    );
    if (!response.ok) return null;
    const text = await readTextCapped(response, 1_500_000);
    const json = JSON.parse(text) as {
      data?: { children?: Array<{ data?: Record<string, unknown> }> };
    };
    const children = json?.data?.children || [];
    const videos: ChannelVideoCandidate[] = [];
    for (const child of children) {
      if (videos.length >= MAX_CHANNEL_VIDEOS) break;
      const d = child?.data;
      if (!d) continue;
      const isVideo = Boolean(d.is_video) || Boolean((d.secure_media as { reddit_video?: unknown } | undefined)?.reddit_video);
      if (!isVideo) continue;
      const permalink = typeof d.permalink === 'string' ? d.permalink : '';
      if (!permalink) continue;
      const url = `https://www.reddit.com${permalink}`;
      const rv = (d.secure_media as { reddit_video?: Record<string, unknown> } | undefined)?.reddit_video;
      const dur = typeof rv?.duration === 'number' ? Math.round(rv.duration) : 0;
      const thumb = typeof d.thumbnail === 'string' && isValidHttpsUrl(d.thumbnail) ? d.thumbnail : '';
      videos.push({
        url,
        title: typeof d.title === 'string' ? d.title.slice(0, 160) : 'Reddit Video',
        thumbnail_url: thumb,
        duration_seconds: dur,
        type: dur > 0 && dur <= 65 ? 'short' : 'video',
      });
    }
    if (videos.length === 0) return null;

    // Fetch real Reddit user/subreddit profile photo & bio via public about.json
    let avatarUrl = '';
    let bio = '';
    try {
      const aboutEndpoint = isUser
        ? `https://www.reddit.com/user/${encodeURIComponent(name)}/about.json?raw_json=1`
        : `https://www.reddit.com/r/${encodeURIComponent(name)}/about.json?raw_json=1`;
      const { response: aboutRes } = await safeFetchWithRedirects(
        aboutEndpoint,
        { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
        2,
        5000
      );
      if (aboutRes.ok) {
        const aboutText = await readTextCapped(aboutRes, 250_000);
        const aboutJson = JSON.parse(aboutText) as { data?: Record<string, unknown> };
        const info = aboutJson?.data;
        if (info) {
          const subredditObj = (info.subreddit && typeof info.subreddit === 'object'
            ? info.subreddit
            : null) as Record<string, unknown> | null;
          const imgCandidates = [
            info.community_icon,
            info.icon_img,
            info.snoovatar_img,
            subredditObj?.icon_img,
          ];
          for (const rawImg of imgCandidates) {
            if (typeof rawImg !== 'string' || !rawImg.trim()) continue;
            const cleaned = decodeHtmlEntities(rawImg.trim());
            if (isValidHttpsUrl(cleaned) && !isLikelySiteLogoOrPlaceholderAvatar(cleaned)) {
              avatarUrl = cleaned;
              break;
            }
          }
          const rawBio = info.public_description || subredditObj?.public_description;
          if (typeof rawBio === 'string' && rawBio.trim()) {
            bio = rawBio.trim().slice(0, 400);
          }
        }
      }
    } catch {
      // keep empty avatar if about.json is blocked
    }

    return {
      source_url: profileUrl,
      source_name: 'Reddit',
      channel_name: isUser ? name : `r/${name}`,
      avatar_url: avatarUrl,
      bio,
      videos,
      notes: `Found ${videos.length} public video posts from ${isUser ? `u/${name}` : `r/${name}`}.`,
      truncated: videos.length >= MAX_CHANNEL_VIDEOS,
    };
  } catch {
    return null;
  }
}

async function tryFetchArchiveProfile(
  profileUrl: string,
  parsedUrl: URL
): Promise<Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'> | null> {
  let query = '';
  let label = '';

  const atMatch = parsedUrl.pathname.match(/^\/details\/@([a-zA-Z0-9._-]+)/);
  if (atMatch?.[1]) {
    query = `creator:${atMatch[1]} AND mediatype:movies`;
    label = atMatch[1];
  } else {
    const qParam = parsedUrl.searchParams.get('query');
    if (qParam) {
      query = `${qParam} AND mediatype:movies`;
      label = qParam.replace(/^[a-z]+:/i, '').replace(/['"]/g, '').trim();
    } else {
      const colMatch = parsedUrl.pathname.match(/^\/details\/([a-zA-Z0-9._-]+)/);
      if (colMatch?.[1]) {
        query = `collection:${colMatch[1]} AND mediatype:movies`;
        label = colMatch[1];
      }
    }
  }
  if (!query) return null;

  try {
    const apiUrl = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(query)}&fl[]=identifier,title,creator,runtime&rows=40&output=json`;
    const { response } = await safeFetchWithRedirects(
      apiUrl,
      { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
      2,
      8000
    );
    if (!response.ok) return null;
    const text = await readTextCapped(response, 1_000_000);
    const json = JSON.parse(text) as {
      response?: { docs?: Array<Record<string, unknown>> };
    };
    const docs = json?.response?.docs || [];
    const videos: ChannelVideoCandidate[] = [];
    for (const doc of docs) {
      if (videos.length >= MAX_CHANNEL_VIDEOS) break;
      const id = typeof doc.identifier === 'string' ? doc.identifier : '';
      if (!id) continue;
      const title =
        typeof doc.title === 'string' && doc.title.trim() ? doc.title.trim().slice(0, 160) : id;
      videos.push({
        url: `https://archive.org/details/${encodeURIComponent(id)}`,
        title,
        thumbnail_url: `https://archive.org/services/img/${encodeURIComponent(id)}`,
        duration_seconds: 0,
        type: 'video',
      });
    }
    if (videos.length === 0) return null;
    const firstCreator = docs[0]?.creator;
    const channelName =
      typeof firstCreator === 'string' && firstCreator.trim()
        ? firstCreator.trim().slice(0, 80)
        : label || 'Archive Collection';
    return {
      source_url: profileUrl,
      source_name: 'Internet Archive',
      channel_name: channelName,
      avatar_url: videos[0]?.thumbnail_url || '',
      bio: '',
      videos,
      notes: `Found ${videos.length} public videos on Internet Archive.`,
      truncated: videos.length >= MAX_CHANNEL_VIDEOS,
    };
  } catch {
    return null;
  }
}

async function tryFetchChannelWithBrowser(
  profileUrl: string
): Promise<Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'> | null> {
  const execPath = findChromiumExecutablePath();
  if (!execPath) return null;

  let pw: typeof import('playwright-core');
  try {
    pw = await import('playwright-core');
  } catch {
    return null;
  }

  let browser: import('playwright-core').Browser | null = null;
  const hostCache = new Map<string, boolean>();
  const fikfapUser = extractFikfapUsername(profileUrl);
  let capturedFikfap: ReturnType<typeof extractFikfapProfileFromJson> | null = null;

  try {
    browser = await pw.chromium.launch({
      executablePath: execPath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
      ],
    });
    const context = await browser.newContext({
      userAgent: BROWSER_UA,
      viewport: { width: 1280, height: 900 },
      ignoreHTTPSErrors: false,
    });
    const page = await context.newPage();

    // Enforce strict SSRF guard inside headless browser requests
    await page.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      const rType = route.request().resourceType();
      if (rType === 'media' || rType === 'font') {
        await route.abort();
        return;
      }
      try {
        const parsed = new URL(reqUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          await route.continue();
          return;
        }
        const host = parsed.hostname.toLowerCase();
        const cached = hostCache.get(host);
        if (cached === false) {
          await route.abort();
          return;
        }
        if (cached === undefined) {
          if (isPrivateOrLoopbackHost(host)) {
            hostCache.set(host, false);
            await route.abort();
            return;
          }
          try {
            await assertPublicDns(host);
            hostCache.set(host, true);
          } catch {
            hostCache.set(host, false);
            await route.abort();
            return;
          }
        }
        await route.continue();
      } catch {
        await route.abort();
      }
    });

    let capturedFikfapAvatar = '';
    let capturedFikfapBio = '';
    let capturedFikfapName = fikfapUser || '';
    const capturedFikfapVideos = new Map<string, ChannelVideoCandidate>();
    let capturedFikfapPostsUrl = '';
    let capturedFikfapAuthHeaders: Record<string, string> = {};
    let lastFikfapCursor = '';

    page.on('response', async (res) => {
      if (!fikfapUser) return;
      const u = res.url();
      if (res.status() !== 200) return;
      // Merge ALL paginated /posts responses triggered during page load & scrolling (never stop after batch #1!)
      if (/api\.fikfap\.com\/profile\/.*\/posts/i.test(u)) {
        try {
          if (!capturedFikfapPostsUrl) {
            capturedFikfapPostsUrl = u;
            const reqHeaders = res.request().headers();
            const safeHeaders: Record<string, string> = { Accept: 'application/json, text/plain, */*' };
            for (const k of Object.keys(reqHeaders)) {
              const lower = k.toLowerCase();
              if (
                lower.startsWith('authorization') ||
                lower.startsWith('x-client-') ||
                lower === 'x-requested-with' ||
                lower === 'referer' ||
                lower === 'user-agent'
              ) {
                safeHeaders[k] = reqHeaders[k];
              }
            }
            capturedFikfapAuthHeaders = safeHeaders;
          }
          const text = await res.text();
          const data = JSON.parse(text) as unknown;
          const parsed = extractFikfapProfileFromJson(data, fikfapUser, MAX_CHANNEL_VIDEOS);
          if (parsed.channel_name) capturedFikfapName = parsed.channel_name;
          if (!capturedFikfapAvatar && parsed.avatar_url) capturedFikfapAvatar = parsed.avatar_url;
          if (!capturedFikfapBio && parsed.bio) capturedFikfapBio = parsed.bio;
          for (const v of parsed.videos) {
            if (capturedFikfapVideos.size >= MAX_CHANNEL_VIDEOS) break;
            if (!capturedFikfapVideos.has(v.url)) {
              capturedFikfapVideos.set(v.url, v);
            }
          }
          const c = extractLastFikfapPostId(data);
          if (c) lastFikfapCursor = c;
          if (!capturedFikfap && capturedFikfapVideos.size > 0) {
            capturedFikfap = parsed;
          }
        } catch {
          // ignore
        }
      } else if (/api\.fikfap\.com\/profile\/username\/[^/?#]+(?:\?|$)/i.test(u)) {
        try {
          const text = await res.text();
          const data = JSON.parse(text) as Record<string, unknown>;
          const prof = (data.profile || data.user || data) as Record<string, unknown>;
          if (!capturedFikfapAvatar) {
            for (const key of ['thumbnail', 'avatarUrl', 'avatar', 'profilePicture', 'profileImage', 'imageUrl', 'pfp']) {
              const v = prof[key];
              if (typeof v === 'string' && isValidHttpsUrl(v) && !isLikelySiteLogoOrPlaceholderAvatar(v)) {
                capturedFikfapAvatar = v.trim();
                break;
              }
            }
          }
          if (!capturedFikfapBio && typeof prof.description === 'string' && prof.description.trim()) {
            capturedFikfapBio = prof.description.trim().slice(0, 400);
          }
        } catch {
          // ignore
        }
      }
    });

    await page.goto(profileUrl, { waitUntil: 'domcontentloaded', timeout: 16_000 }).catch(() => {});
    await page.waitForTimeout(1600);

    // Dismiss common age-verification / cookie gates so real profile links render
    await page
      .evaluate(() => {
        const buttons = Array.from(document.querySelectorAll('button, a, [role="button"]'));
        const re = /^(?:enter|i am (?:18|over 18|of legal age)|yes,? i am|18\+|accept(?: all)?|i agree|continue)/i;
        for (const btn of buttons) {
          const text = (btn.textContent || '').replace(/\s+/g, ' ').trim();
          if (text.length > 0 && text.length <= 50 && re.test(text)) {
            (btn as HTMLElement).click();
            break;
          }
        }
      })
      .catch(() => {});

    await page.waitForTimeout(1800);
    // If very few links exist initially, try clicking a "Videos" / "Shorts" tab on the profile
    const initialAnchorCount = await page
      .evaluate(() => document.querySelectorAll('a[href]').length)
      .catch(() => 0);
    if (initialAnchorCount < 25) {
      await page
        .evaluate(() => {
          const tabs = Array.from(document.querySelectorAll('a, button, [role="tab"]'));
          for (const el of tabs) {
            const label = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (/^(?:videos?|all videos|shorts?|uploads|clips)$/i.test(label)) {
              (el as HTMLElement).click();
              break;
            }
          }
        })
        .catch(() => {});
      await page.waitForTimeout(1400);
    }

    // If Fikfap intercepted an authenticated /posts endpoint, paginate directly using its exact headers & amount (21)
    let didCompleteFikfapApiPagination = false;
    if (fikfapUser && capturedFikfapPostsUrl && lastFikfapCursor && capturedFikfapVideos.size < MAX_CHANNEL_VIDEOS) {
      try {
        const baseApiUrl = new URL(capturedFikfapPostsUrl);
        baseApiUrl.searchParams.delete('afterId');
        baseApiUrl.searchParams.delete('beforeId');
        // Keep the site's own amount (e.g. 21) because amount=100 returns HTTP 400 on Fikfap!
        if (!baseApiUrl.searchParams.get('amount')) {
          baseApiUrl.searchParams.set('amount', '21');
        }
        let cursor = lastFikfapCursor;
        let activeParam: 'afterId' | 'beforeId' | null = null;
        let extraPagesFetched = 0;
        const usedCursors = new Set<string>();

        for (let p = 0; p < 20; p += 1) {
          if (!cursor || usedCursors.has(cursor) || capturedFikfapVideos.size >= MAX_CHANNEL_VIDEOS) break;
          usedCursors.add(cursor);

          const paramsToTry: Array<'afterId' | 'beforeId'> = activeParam
            ? [activeParam]
            : ['afterId', 'beforeId'];
          let addedThisPage = 0;
          let nextCursor = '';

          for (const pName of paramsToTry) {
            const nextUrl = new URL(baseApiUrl.toString());
            nextUrl.searchParams.set(pName, cursor);
            let rawResp: string | null = null;
            try {
              const { response: apiRes } = await safeFetchWithRedirects(
                nextUrl.toString(),
                capturedFikfapAuthHeaders,
                2,
                7000
              );
              if (apiRes.ok) {
                rawResp = await readTextCapped(apiRes, 2_000_000);
              }
            } catch {
              rawResp = null;
            }
            if (!rawResp) {
              rawResp = await page
                .evaluate(
                  async ({ targetUrl, hdrs }) => {
                    try {
                      const r = await fetch(targetUrl, { headers: hdrs, credentials: 'include' });
                      if (!r.ok) return null;
                      return await r.text();
                    } catch {
                      return null;
                    }
                  },
                  { targetUrl: nextUrl.toString(), hdrs: capturedFikfapAuthHeaders }
                )
                .catch(() => null);
            }
            if (!rawResp) continue;
            try {
              const parsedJson = JSON.parse(rawResp) as unknown;
              const pageParsed = extractFikfapProfileFromJson(parsedJson, fikfapUser, MAX_CHANNEL_VIDEOS);
              for (const v of pageParsed.videos) {
                if (capturedFikfapVideos.size >= MAX_CHANNEL_VIDEOS) break;
                if (!capturedFikfapVideos.has(v.url)) {
                  capturedFikfapVideos.set(v.url, v);
                  addedThisPage += 1;
                }
              }
              if (addedThisPage > 0) {
                activeParam = pName;
                nextCursor = extractLastFikfapPostId(parsedJson);
                break;
              }
            } catch {
              // continue
            }
          }
          if (addedThisPage === 0) {
            if (extraPagesFetched > 0) didCompleteFikfapApiPagination = true;
            break;
          }
          extraPagesFetched += 1;
          cursor = nextCursor;
        }
        if (capturedFikfapVideos.size >= MAX_CHANNEL_VIDEOS) {
          didCompleteFikfapApiPagination = true;
        }
      } catch {
        // fall through to scroll collection below
      }
    }

    // Helper to snapshot anchors currently in DOM (prevents losing items in virtualized Shorts grids)
    const accumulatedAnchors = new Map<
      string,
      { href: string; title: string; thumb: string; metaText: string }
    >();
    const collectDomAnchors = async () => {
      const batch = await page
        .evaluate(() =>
          Array.from(document.querySelectorAll('a[href]')).map((a) => {
            const img = a.querySelector('img');
            const card = a.closest('article, li, [class*="card"], [class*="item"], [class*="thumb"]');
            const metaParts = [
              a.className || '',
              a.getAttribute('data-type') || '',
              a.getAttribute('data-media-type') || '',
              a.hasAttribute('data-gallery') ? 'data-gallery' : '',
              card?.className || '',
              card?.getAttribute('data-type') || '',
              card?.hasAttribute('data-gallery') ? 'data-gallery' : '',
              (a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200),
            ];
            return {
              href: (a as HTMLAnchorElement).href || a.getAttribute('href') || '',
              title:
                a.getAttribute('title') ||
                a.getAttribute('aria-label') ||
                img?.getAttribute('alt') ||
                (a.textContent || '').trim(),
              thumb:
                img?.getAttribute('data-src') ||
                img?.getAttribute('data-original') ||
                img?.getAttribute('data-lazy-src') ||
                img?.getAttribute('src') ||
                '',
              metaText: metaParts.join(' '),
            };
          })
        )
        .catch(() => [] as Array<{ href: string; title: string; thumb: string; metaText: string }>);

      let added = 0;
      for (const a of batch) {
        if (!a.href) continue;
        if (!accumulatedAnchors.has(a.href)) {
          accumulatedAnchors.set(a.href, a);
          added += 1;
        }
      }
      return added;
    };

    // Only skip extended scroll loop if Fikfap API pagination already exhausted all pages or hit cap
    if (!fikfapUser || !didCompleteFikfapApiPagination) {
      await collectDomAnchors();
      let prevHeight = 0;
      let prevFikfapCount = capturedFikfapVideos.size;
      let staleRounds = 0;
      for (let s = 0; s < 16; s += 1) {
        if (capturedFikfapVideos.size >= MAX_CHANNEL_VIDEOS) break;
        const curHeight = await page
          .evaluate(() => {
            window.scrollTo(0, document.body.scrollHeight);
            // Also scroll the largest scrollable container (for SPA Shorts feeds)
            let maxScroll = document.body.scrollHeight;
            const els = Array.from(document.querySelectorAll('main, section, div'));
            for (const el of els) {
              if (el.scrollHeight > el.clientHeight + 120) {
                const style = window.getComputedStyle(el);
                if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
                  el.scrollTop = el.scrollHeight;
                  if (el.scrollHeight > maxScroll) maxScroll = el.scrollHeight;
                }
              }
            }
            return maxScroll;
          })
          .catch(() => 0);
        await page.waitForTimeout(1050);
        const addedDom = await collectDomAnchors();
        const addedApi = capturedFikfapVideos.size - prevFikfapCount;
        prevFikfapCount = capturedFikfapVideos.size;
        if (addedDom === 0 && addedApi === 0 && curHeight === prevHeight) {
          staleRounds += 1;
          if (staleRounds >= 2) break;
        } else {
          staleRounds = 0;
        }
        prevHeight = curHeight;
      }
    }

    if (capturedFikfapVideos.size > 0) {
      const mergedFikfap = Array.from(capturedFikfapVideos.values());
      return {
        source_url: profileUrl,
        source_name: 'FIKFAP',
        channel_name: capturedFikfapName || fikfapUser || 'FIKFAP Creator',
        avatar_url: capturedFikfapAvatar,
        bio: capturedFikfapBio,
        videos: mergedFikfap,
        notes: `Found ${mergedFikfap.length} public Shorts from ${capturedFikfapName || fikfapUser}.`,
        truncated: mergedFikfap.length >= MAX_CHANNEL_VIDEOS,
      };
    }

    const domData = await page.evaluate(() => {
      const ogTitle =
        document.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
        document.querySelector('h1')?.textContent ||
        document.title ||
        '';
      const ogImg =
        document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
      const ogDesc =
        document.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
        document.querySelector('meta[name="description"]')?.getAttribute('content') ||
        '';
      const avatarCandidates: Array<{ url: string; score: number }> = [];
      document.querySelectorAll('img').forEach((img) => {
        const meta = `${img.className} ${img.id} ${img.alt} ${img.getAttribute('itemprop') || ''} ${img.getAttribute('data-testid') || ''}`;
        const parentMeta = img.parentElement ? `${img.parentElement.className} ${img.parentElement.id}` : '';
        const combined = `${meta} ${parentMeta}`.toLowerCase();
        if (!/(?:avatar|profile[-_]?(?:pic|photo|img|avatar)|channel[-_]?(?:avatar|logo|icon)|model[-_]?(?:avatar|pic|photo)|creator[-_]?(?:avatar|pic)|performer[-_]?(?:avatar|photo)|user[-_]?pic|pfp|headshot)/.test(combined)) {
          return;
        }
        const src =
          img.getAttribute('data-src') ||
          img.getAttribute('data-original') ||
          img.getAttribute('data-lazy-src') ||
          img.currentSrc ||
          img.getAttribute('src') ||
          '';
        if (!src || /^data:/i.test(src)) return;
        let score = 70;
        if (/(?:avatar|profile[-_]?(?:pic|photo|img)|pfp|headshot)/.test(meta.toLowerCase())) score = 100;
        else if (/(?:avatar|profile[-_]?(?:pic|photo|img)|channel[-_]?(?:avatar|logo))/.test(parentMeta.toLowerCase())) score = 92;
        if (img.naturalWidth >= 80 && img.naturalHeight >= 80) {
          const ratio = img.naturalWidth / Math.max(1, img.naturalHeight);
          if (ratio >= 0.7 && ratio <= 1.45) score += 12; // square-ish profile photo bonus
        }
        avatarCandidates.push({ url: src, score });
      });
      document
        .querySelectorAll('[class*="avatar" i], [class*="profile-pic" i], [class*="profile-photo" i], [class*="channel-icon" i], [class*="channel-logo" i]')
        .forEach((el) => {
          const bg = window.getComputedStyle(el).backgroundImage || '';
          const m = bg.match(/url\(\s*["']?([^"')]+)["']?\s*\)/i);
          if (m?.[1] && !/^data:/i.test(m[1])) {
            avatarCandidates.push({ url: m[1], score: 85 });
          }
        });
      avatarCandidates.sort((a, b) => b.score - a.score);
      const bestDomAvatar = avatarCandidates[0]?.url || '';

      return {
        ogTitle,
        ogImg,
        ogDesc,
        bestDomAvatar,
        html: document.documentElement.outerHTML.slice(0, 600_000),
      };
    });

    const parsedHtml = extractChannelFromHtml(domData.html, profileUrl, MAX_CHANNEL_VIDEOS);
    const seen = new Set(parsedHtml.videos.map((v) => normalizeCandidateUrl(v.url)));
    for (const a of accumulatedAnchors.values()) {
      if (parsedHtml.videos.length >= MAX_CHANNEL_VIDEOS) break;
      const absUrl = resolveAbsoluteHttpsUrl(a.href, profileUrl);
      if (!absUrl || !isLikelyVideoItemUrl(absUrl, profileUrl)) continue;
      if (isGalleryOrPhotoItem(absUrl, `${a.metaText} ${a.title}`)) continue;
      const norm = normalizeCandidateUrl(absUrl);
      if (seen.has(norm)) continue;
      seen.add(norm);
      const durMatch = a.metaText.match(/\b(\d{1,2}:\d{2}(?::\d{2})?)\b/);
      const durationSeconds = durMatch?.[1] ? parseIsoDuration(durMatch[1]) : 0;
      const cleanTitle = a.title.replace(/\s+/g, ' ').trim().slice(0, 160);
      parsedHtml.videos.push({
        url: absUrl,
        title: cleanTitle || 'Untitled Video',
        thumbnail_url: a.thumb ? resolveAbsoluteHttpsUrl(a.thumb, profileUrl) : '',
        duration_seconds: durationSeconds,
        type:
          /\/(?:shorts?|reel|reels|post)\//i.test(absUrl) || (durationSeconds > 0 && durationSeconds <= 65)
            ? 'short'
            : 'video',
      });
    }

    if (parsedHtml.videos.length === 0) return null;
    const resolvedDomAvatar = domData.bestDomAvatar
      ? resolveAbsoluteHttpsUrl(domData.bestDomAvatar, profileUrl)
      : '';
    const safeDomAvatar =
      resolvedDomAvatar && !isLikelySiteLogoOrPlaceholderAvatar(resolvedDomAvatar) ? resolvedDomAvatar : '';
    const resolvedOgAvatar = domData.ogImg ? resolveAbsoluteHttpsUrl(domData.ogImg, profileUrl) : '';
    const safeOgAvatar =
      resolvedOgAvatar && !isLikelySiteLogoOrPlaceholderAvatar(resolvedOgAvatar) ? resolvedOgAvatar : '';

    const host = new URL(profileUrl).hostname.replace(/^www\./, '');
    return {
      source_url: profileUrl,
      source_name: host,
      channel_name: parsedHtml.channel_name || extractUsernameFromProfileUrl(profileUrl) || host,
      avatar_url: safeDomAvatar || parsedHtml.avatar_url || safeOgAvatar,
      bio: parsedHtml.bio || domData.ogDesc.trim().slice(0, 400),
      videos: parsedHtml.videos,
      notes: `Found ${parsedHtml.videos.length} publicly visible videos on ${host}.`,
      truncated: parsedHtml.videos.length >= MAX_CHANNEL_VIDEOS,
    };
  } catch {
    return null;
  } finally {
    await browser?.close().catch(() => {});
  }
}

export type ChannelContentFilter = 'all' | 'video' | 'short';

function applyContentFilter(
  raw: Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'>,
  contentFilter: ChannelContentFilter
): Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'> {
  const videoCount = raw.videos.filter((v) => v.type === 'video').length;
  const shortCount = raw.videos.filter((v) => v.type === 'short').length;
  const filtered =
    contentFilter === 'all' ? raw.videos : raw.videos.filter((v) => v.type === contentFilter);

  let notes = raw.notes;
  if (contentFilter === 'video') {
    notes =
      shortCount > 0
        ? `Found ${filtered.length} long video${filtered.length === 1 ? '' : 's'} (filtered out ${shortCount} Short${shortCount === 1 ? '' : 's'}).`
        : `Found ${filtered.length} long video${filtered.length === 1 ? '' : 's'}.`;
  } else if (contentFilter === 'short') {
    notes =
      videoCount > 0
        ? `Found ${filtered.length} Short${filtered.length === 1 ? '' : 's'} (filtered out ${videoCount} long video${videoCount === 1 ? '' : 's'}).`
        : `Found ${filtered.length} Short${filtered.length === 1 ? '' : 's'}.`;
  } else {
    notes = `Found ${videoCount} video${videoCount === 1 ? '' : 's'} and ${shortCount} Short${shortCount === 1 ? '' : 's'}.`;
  }

  return {
    ...raw,
    videos: filtered,
    notes,
    content_filter: contentFilter,
    video_count: videoCount,
    short_count: shortCount,
  };
}

function assertFilteredNonEmpty(
  result: Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'>,
  contentFilter: ChannelContentFilter
): Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'> {
  if (result.videos.length > 0) return result;
  const vCount = result.video_count || 0;
  const sCount = result.short_count || 0;
  if (contentFilter === 'video' && sCount > 0) {
    throw new Error(
      `No long videos found on this profile (only ${sCount} Short${sCount === 1 ? '' : 's'} were found). Switch to "Shorts Only" to fetch them.`
    );
  }
  if (contentFilter === 'short' && vCount > 0) {
    throw new Error(
      `No Shorts found on this profile (only ${vCount} long video${vCount === 1 ? '' : 's'} were found). Switch to "Videos Only" to fetch them.`
    );
  }
  throw new Error(
    'No public video links could be extracted from this profile URL. The site may require login, captcha, or use private pagination.'
  );
}

export async function safeFetchChannelProfile(
  rawUrl: string,
  contentFilter: ChannelContentFilter = 'all'
): Promise<Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'>> {
  if (!isValidHttpsUrl(rawUrl)) {
    throw new Error('Only valid https:// channel or profile URLs are allowed.');
  }

  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  await assertPublicDns(parsed.hostname);
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');

  // 1. Dedicated fast API handlers
  const fikfapUser = extractFikfapUsername(trimmed);
  if (fikfapUser) {
    const res = await tryFetchFikfapProfile(trimmed, fikfapUser);
    if (res) {
      const filtered = applyContentFilter(res, contentFilter);
      if (filtered.videos.length > 0 || contentFilter === 'video') {
        return assertFilteredNonEmpty(filtered, contentFilter);
      }
    }
  }

  if (host === 'reddit.com' || host === 'old.reddit.com') {
    const res = await tryFetchRedditProfile(trimmed, parsed);
    if (res) {
      return assertFilteredNonEmpty(applyContentFilter(res, contentFilter), contentFilter);
    }
  }

  if (host === 'archive.org') {
    const res = await tryFetchArchiveProfile(trimmed, parsed);
    if (res) {
      return assertFilteredNonEmpty(applyContentFilter(res, contentFilter), contentFilter);
    }
  }

  // 2. Fast SSRF-safe HTML extraction (with multi-page pagination up to MAX_EXTRA_STATIC_PAGES)
  let htmlResult: Omit<ChannelFetchResult, 'existing_model_id' | 'existing_model_name'> | null = null;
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
      8000
    );
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (response.ok && (ct.includes('text/html') || ct.includes('application/xhtml+xml'))) {
      const html = await readTextCapped(response, 1_500_000);
      const parsedHtml = extractChannelFromHtml(html, finalUrl, MAX_CHANNEL_VIDEOS);
      const mergedVideos = [...parsedHtml.videos];
      const seenUrls = new Set(mergedVideos.map((v) => normalizeCandidateUrl(v.url)));
      let avatarUrl = parsedHtml.avatar_url;

      // Follow static pagination links when page 1 already yielded videos and hasn't hit the cap
      if (mergedVideos.length > 0 && mergedVideos.length < MAX_CHANNEL_VIDEOS) {
        const nextPages = extractPaginationUrlsFromHtml(html, finalUrl, MAX_EXTRA_STATIC_PAGES);
        for (const nextUrl of nextPages) {
          if (mergedVideos.length >= MAX_CHANNEL_VIDEOS) break;
          try {
            const { response: nextRes, finalUrl: nextFinal } = await safeFetchWithRedirects(
              nextUrl,
              {
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                'User-Agent': BROWSER_UA,
                Referer: finalUrl,
              },
              3,
              6000
            );
            const nextCt = (nextRes.headers.get('content-type') || '').toLowerCase();
            if (!nextRes.ok || (!nextCt.includes('text/html') && !nextCt.includes('application/xhtml+xml'))) {
              continue;
            }
            const nextHtml = await readTextCapped(nextRes, 1_500_000);
            const nextParsed = extractChannelFromHtml(nextHtml, nextFinal, MAX_CHANNEL_VIDEOS);
            let addedOnPage = 0;
            for (const v of nextParsed.videos) {
              if (mergedVideos.length >= MAX_CHANNEL_VIDEOS) break;
              const norm = normalizeCandidateUrl(v.url);
              if (!seenUrls.has(norm)) {
                seenUrls.add(norm);
                mergedVideos.push(v);
                addedOnPage += 1;
              }
            }
            if (!avatarUrl && nextParsed.avatar_url) avatarUrl = nextParsed.avatar_url;
            if (addedOnPage === 0) break;
          } catch {
            break;
          }
        }
      }

      if (mergedVideos.length > 0) {
        htmlResult = {
          source_url: finalUrl,
          source_name: host,
          channel_name: parsedHtml.channel_name,
          avatar_url: avatarUrl,
          bio: parsedHtml.bio,
          videos: mergedVideos,
          notes: `Found ${mergedVideos.length} publicly visible videos on ${host}.`,
          truncated: mergedVideos.length >= MAX_CHANNEL_VIDEOS,
        };
      }
    }
  } catch {
    // Fall through to browser layer
  }

  const htmlFiltered = htmlResult ? applyContentFilter(htmlResult, contentFilter) : null;
  if (htmlFiltered && htmlFiltered.videos.length >= 2) {
    return htmlFiltered;
  }

  // 3. Headless Chromium fallback for JS-rendered channels / age gates
  const browserResult = await tryFetchChannelWithBrowser(trimmed);
  const browserFiltered = browserResult ? applyContentFilter(browserResult, contentFilter) : null;
  if (browserFiltered && browserFiltered.videos.length > 0) {
    if (!htmlFiltered || browserFiltered.videos.length >= htmlFiltered.videos.length) {
      return browserFiltered;
    }
  }

  if (htmlFiltered && htmlFiltered.videos.length > 0) return htmlFiltered;
  if (browserFiltered) return assertFilteredNonEmpty(browserFiltered, contentFilter);
  if (htmlFiltered) return assertFilteredNonEmpty(htmlFiltered, contentFilter);

  throw new Error(
    'No public video links could be extracted from this profile URL. The site may require login, captcha, or use private pagination.'
  );
}

/**
 * Fetches the best profile/category image from a target URL (channel, model, or category page)
 * or probes common profile URL patterns from a source video URL + entity name.
 */
export async function safeFetchProfileImage(opts: {
  target_url?: string;
  source_video_url?: string;
  name?: string;
  kind: 'channel' | 'model' | 'category';
}): Promise<{ image_url: string; source: string }> {
  const candidates: string[] = [];
  const name = (opts.name || '').trim();
  const nameSlug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  if (opts.target_url && isValidHttpsUrl(opts.target_url)) {
    candidates.push(opts.target_url.trim());
  }

  if (opts.source_video_url && isValidHttpsUrl(opts.source_video_url) && nameSlug) {
    try {
      const origin = new URL(opts.source_video_url.trim()).origin;
      if (opts.kind === 'model') {
        candidates.push(`${origin}/model/${nameSlug}`, `${origin}/models/${nameSlug}`, `${origin}/pornstar/${nameSlug}`);
      } else if (opts.kind === 'channel') {
        candidates.push(`${origin}/channels/${nameSlug}`, `${origin}/channel/${nameSlug}`, `${origin}/user/${nameSlug}`);
      } else {
        candidates.push(`${origin}/categories/${nameSlug}`, `${origin}/tag/${nameSlug}`, `${origin}/tags/${nameSlug}`);
      }
      candidates.push(opts.source_video_url.trim());
    } catch {
      // ignore invalid source video URL
    }
  } else if (opts.source_video_url && isValidHttpsUrl(opts.source_video_url)) {
    candidates.push(opts.source_video_url.trim());
  }

  const seen = new Set<string>();
  for (const url of candidates) {
    if (seen.has(url)) continue;
    seen.add(url);
    try {
      const parsed = new URL(url);
      await assertPublicDns(parsed.hostname);

      // Direct image URL pasted by user
      if (/\.(?:jpe?g|png|webp|avif|gif)(?:$|\?)/i.test(parsed.pathname)) {
        return { image_url: url, source: 'direct' };
      }

      // Reddit JSON check
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (host === 'reddit.com' || host === 'old.reddit.com') {
        const m = parsed.pathname.match(/^\/(?:user|u|r)\/([a-zA-Z0-9_-]+)/i);
        if (m?.[1]) {
          const isUser = /^\/(?:user|u)\//i.test(parsed.pathname);
          const aboutUrl = isUser
            ? `https://www.reddit.com/user/${encodeURIComponent(m[1])}/about.json?raw_json=1`
            : `https://www.reddit.com/r/${encodeURIComponent(m[1])}/about.json?raw_json=1`;
          const { response: aboutRes } = await safeFetchWithRedirects(
            aboutUrl,
            { 'User-Agent': BROWSER_UA, Accept: 'application/json' },
            2,
            5000
          );
          if (aboutRes.ok) {
            const j = JSON.parse(await readTextCapped(aboutRes, 200_000)) as { data?: Record<string, unknown> };
            const info = j?.data;
            for (const rawImg of [info?.community_icon, info?.icon_img, info?.snoovatar_img]) {
              if (typeof rawImg === 'string' && isValidHttpsUrl(decodeHtmlEntities(rawImg))) {
                const cleaned = decodeHtmlEntities(rawImg);
                if (!isLikelySiteLogoOrPlaceholderAvatar(cleaned)) {
                  return { image_url: cleaned, source: 'reddit' };
                }
              }
            }
          }
        }
      }

      // Fikfap API check
      const fikfapUser = extractFikfapUsername(url);
      if (fikfapUser) {
        const profUrl = `https://api.fikfap.com/profile/username/${encodeURIComponent(fikfapUser)}`;
        const { response: fRes } = await safeFetchWithRedirects(
          profUrl,
          { 'User-Agent': BROWSER_UA, Accept: 'application/json', Referer: 'https://fikfap.com/' },
          2,
          5000
        );
        if (fRes.ok) {
          const fJson = JSON.parse(await readTextCapped(fRes, 200_000)) as Record<string, unknown>;
          const prof = (fJson.profile || fJson.user || fJson) as Record<string, unknown>;
          for (const key of ['thumbnail', 'avatarUrl', 'avatar', 'profilePicture', 'profileImage', 'imageUrl', 'pfp']) {
            const v = prof[key];
            if (typeof v === 'string' && isValidHttpsUrl(v) && !isLikelySiteLogoOrPlaceholderAvatar(v)) {
              return { image_url: v.trim(), source: 'fikfap' };
            }
          }
        }
      }

      // General HTML extraction
      const { response, finalUrl } = await safeFetchWithRedirects(
        url,
        {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': BROWSER_UA,
          Referer: `${parsed.origin}/`,
        },
        3,
        7000
      );
      if (!response.ok) continue;
      const ct = (response.headers.get('content-type') || '').toLowerCase();
      if (ct.startsWith('image/')) {
        return { image_url: finalUrl, source: 'direct' };
      }
      if (!ct.includes('text/html') && !ct.includes('application/xhtml+xml')) continue;
      const html = await readTextCapped(response, 1_200_000);
      const photo = extractProfilePhotoFromHtml(html, finalUrl, name);
      if (photo && !isLikelySiteLogoOrPlaceholderAvatar(photo)) {
        return { image_url: photo, source: new URL(finalUrl).hostname.replace(/^www\./, '') };
      }
    } catch {
      // try next candidate
    }
  }

  throw new Error('Could not find a profile image from that URL. Try pasting the direct image link.');
}
