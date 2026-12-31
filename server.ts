import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import {
  computeTopTenScore,
  computeTrendingScore,
  isValidHttpsUrl,
  isYouTubeUrl,
  rankSuggestions,
  slugify,
} from './shared/logic.ts';
import type { BulkImportVideoResult, Category, Video, VideoSort } from './shared/types.ts';
import { formatTagName } from './shared/metaParser.ts';
import {
  extractBearerToken,
  hashPassword,
  isAdminAuthDisabled,
  requireAdminAuth,
  signToken,
  TESTING_ADMIN,
  verifyPassword,
  verifyToken,
  type AuthedRequest,
} from './server/auth.ts';
import {
  closeDatabase,
  db,
  flushDatabaseSync,
  getAdminCount,
  getAdSettings,
  getDatabaseStatus,
  hydrateVideos,
  initDatabase,
  mapCategoryRow,
  mapChannelRow,
  mapModelRow,
  mapVideoRow,
} from './server/db.ts';
import { normalizeCandidateUrl } from './shared/channelParser.ts';
import { extractUuidsFromText } from './server/browserSniffer.ts';
import { safeFetchChannelProfile, safeFetchProfileImage } from './server/channelFetch.ts';
import { safeFetchVideoMetadata } from './server/metaFetch.ts';
import { fetchOfficialPreviewBytes, resolveOfficialPreviewVideo } from './server/previewFetch.ts';
import { renderAvatarSvg, renderPosterSvg } from './server/posters.ts';
import {
  handleCatalogStreamRelay,
  resolveCatalogVideoStream,
  type StoredVideoStreamRow,
} from './server/streamEngine.ts';
import {
  resolveShortsVastPayload,
  resolveVastPayload,
  type VastRequestContext,
} from './server/vast.ts';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '512kb' }));

// Optional CORS allowlist for split deployments (e.g. Cloudflare Pages frontend + Vultr VPS backend).
// Leave CORS_ORIGIN empty when serving frontend and backend from the same origin.
const allowedCorsEntries = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);

function isAllowedCorsOrigin(origin: string): boolean {
  if (!origin || allowedCorsEntries.length === 0) return false;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const normalized = parsed.origin;

  for (const entry of allowedCorsEntries) {
    if (entry === normalized) return true;
    // Allow explicit wildcard subdomain patterns such as "https://*.pages.dev"
    const wildcardMatch = entry.match(/^(https?:\/\/)\*\.([a-z0-9.-]+)$/i);
    if (wildcardMatch) {
      const scheme = wildcardMatch[1].toLowerCase();
      const suffix = `.${wildcardMatch[2].toLowerCase()}`;
      if (
        `${parsed.protocol}//` === scheme &&
        parsed.hostname.toLowerCase().endsWith(suffix) &&
        !parsed.port
      ) {
        const sub = parsed.hostname.toLowerCase().slice(0, -suffix.length);
        if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(sub)) {
          return true;
        }
      }
    }
  }
  return false;
}

app.use('/api', (req, res, next) => {
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : '';
  if (originHeader && isAllowedCorsOrigin(originHeader)) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Range, Cache-Control, Pragma');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  } else if (req.method === 'OPTIONS' && allowedCorsEntries.length > 0) {
    res.status(403).end();
    return;
  }
  next();
});

// Security & HTTPS transport headers (never break local HTTP dev, Railway healthcheck, or AI Studio iframe embedding)
app.use((req, res, next) => {
  const isProdEnv = process.env.NODE_ENV === 'production';
  const fwdProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttps = req.secure || fwdProto === 'https';

  if (isProdEnv && fwdProto === 'http' && req.headers.host && req.path !== '/api/health') {
    res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
    return;
  }
  if (isProdEnv && isHttps) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

// Ensure MongoDB Atlas durably persists all writes before sending mutation responses
app.use('/api', (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    next();
    return;
  }
  const origJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    void flushDatabaseSync()
      .then(() => origJson(body))
      .catch((err) => {
        console.error('Database persistence flush failed:', err instanceof Error ? err.message : err);
        if (!res.headersSent) {
          res.status(503);
          origJson({ error: 'Database write failed. Please try again.' });
        }
      });
    return res;
  }) as typeof res.json;
  next();
});

app.get('/api/health', (_req, res) => {
  const dbStatus = getDatabaseStatus();
  res.json({
    status: dbStatus.connected ? 'ok' : 'degraded',
    database: dbStatus.engine,
    db_name: dbStatus.dbName,
    connected: dbStatus.connected,
  });
});

// Simple validation helpers
const safeMediaUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((u) => isValidHttpsUrl(u, true), 'Must be a valid https:// URL');

const strictHttpsUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .refine((u) => isValidHttpsUrl(u, false), 'Must be a valid https:// URL');

const videoWriteSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().max(2000).optional().default(''),
  type: z.enum(['video', 'short']).default('video'),
  provider: z
    .enum(['mp4', 'hls', 'vimeo', 'dailymotion', 'archive', 'streamable', 'instagram', 'facebook', 'custom_embed'])
    .default('mp4'),
  original_url: strictHttpsUrlSchema,
  playable_url: strictHttpsUrlSchema,
  thumbnail_url: safeMediaUrlSchema,
  duration_seconds: z.coerce.number().int().min(0).max(86400).default(0),
  category_id: z.string().trim().optional().default(''),
  channel_id: z.string().trim().optional().default(''),
  model_ids: z.array(z.string().trim().min(1)).max(12).default([]),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).optional().default([]),
  is_featured: z.boolean().optional().default(false),
});

const categoryWriteSchema = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z.string().trim().max(80).optional(),
  color: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .default('#E50914'),
  icon: z.string().trim().max(40).optional().default('Film'),
  thumbnail_url: safeMediaUrlSchema.optional().or(z.literal('')),
});

const modelWriteSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().max(80).optional(),
  avatar_url: safeMediaUrlSchema.optional(),
  bio: z.string().trim().max(800).optional().default(''),
  social_url: z
    .string()
    .trim()
    .max(500)
    .optional()
    .default('')
    .refine((u) => u === '' || isValidHttpsUrl(u, false), 'Social URL must start with https://'),
});

const adSettingsSchema = z.object({
  native_enabled: z.boolean(),
  native_every_n: z.coerce.number().int().min(1).max(12),
  native_ad_code: z.string().max(10000).default(''),
  popup_enabled: z.boolean(),
  popup_mode: z.enum(['once_per_session', 'once_per_video']),
  popup_url_or_code: z.string().max(10000).default(''),
  preroll_enabled: z.boolean(),
  preroll_skip_seconds: z.coerce.number().int().min(3).max(15),
  preroll_type: z.enum(['video', 'banner']),
  preroll_media_url: z
    .string()
    .trim()
    .max(2000)
    .default('')
    .refine((u) => u === '' || isValidHttpsUrl(u, true), 'Pre-roll media URL must use https://'),
  preroll_click_url: z
    .string()
    .trim()
    .max(2000)
    .default('')
    .refine((u) => u === '' || isValidHttpsUrl(u, false), 'Pre-roll click URL must use https://'),
  preroll_vast_code: z.string().max(20000).default(''),
  banner_under_player_enabled: z.boolean(),
  banner_under_player_code: z.string().max(10000).default(''),
  banner_footer_enabled: z.boolean(),
  banner_footer_code: z.string().max(10000).default(''),
  block_youtube_shorts: z.boolean(),
  shorts_vast_enabled: z.boolean().default(false),
  shorts_vast_every_n: z.coerce.number().int().min(1).max(20).default(4),
  shorts_vast_code: z.string().max(20000).default(''),
  interstitial_enabled: z.boolean().default(false),
  interstitial_skip_seconds: z.coerce.number().int().min(0).max(15).default(5),
  interstitial_code: z.string().max(20000).default(''),
  inpage_push_enabled: z.boolean().default(false),
  inpage_push_code: z.string().max(20000).default(''),
  outstream_enabled: z.boolean().default(false),
  outstream_code: z.string().max(20000).default(''),
  ibv_enabled: z.boolean().default(false),
  ibv_code: z.string().max(20000).default(''),
});

// Utility to sort hydrated videos consistently
function sortVideos(videos: Video[], sort: VideoSort): Video[] {
  const now = Date.now();
  const withScore = videos.map((v) => ({
    ...v,
    trending_score: computeTrendingScore(v, now),
    top_ten_score: computeTopTenScore(v, now),
  }));

  if (sort === 'random') {
    for (let i = withScore.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = withScore[i];
      withScore[i] = withScore[j];
      withScore[j] = tmp;
    }
    return withScore;
  }

  withScore.sort((a, b) => {
    if (sort === 'latest') return Date.parse(b.created_at) - Date.parse(a.created_at);
    if (sort === 'views') return b.views - a.views;
    if (sort === 'likes') return b.likes - a.likes;
    if (sort === 'top10') return (b.top_ten_score || 0) - (a.top_ten_score || 0);
    // Default: trending
    return (b.trending_score || 0) - (a.trending_score || 0);
  });

  return withScore;
}

// Throttle search_hits increments (30s per IP + query) so typing/refreshing stays fair
const searchHitThrottle = new Map<string, number>();
const SEARCH_HIT_COOLDOWN_MS = 30_000;

function recordSearchHits(ip: string, query: string, matchedVideoIds: string[]): void {
  if (!query || matchedVideoIds.length === 0) return;
  const now = Date.now();
  const key = `${ip || 'anon'}:${query.slice(0, 80)}`;
  const last = searchHitThrottle.get(key) || 0;
  if (now - last < SEARCH_HIT_COOLDOWN_MS) return;
  searchHitThrottle.set(key, now);
  if (searchHitThrottle.size > 1000) {
    for (const [k, ts] of searchHitThrottle) {
      if (now - ts > SEARCH_HIT_COOLDOWN_MS * 2) searchHitThrottle.delete(k);
    }
  }
  const stmt = db.prepare('UPDATE videos SET search_hits = COALESCE(search_hits, 0) + 1 WHERE id = ?');
  for (const id of matchedVideoIds.slice(0, 10)) {
    stmt.run(id);
  }
}

function getLetterBucket(name: string): string {
  const first = name.trim().charAt(0).toUpperCase();
  return /^[A-Z]$/.test(first) ? first : '#';
}

function pickRandomThumbnail(urls: string[]): string {
  if (urls.length === 0) return '';
  const realUrls = urls.filter((u) => /^https:\/\//i.test(u));
  const pool = realUrls.length > 0 ? realUrls : urls;
  return pool[Math.floor(Math.random() * pool.length)] || '';
}

function normalizeTagList(rawTags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags) {
    const formatted = formatTagName(String(raw || '').trim());
    if (!formatted || formatted.length < 2) continue;
    const slug = slugify(formatted);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push(formatted.slice(0, 50));
    if (out.length >= 30) break;
  }
  return out;
}

function syncVideoTagsToCategories(rawTags: string[]): {
  normalizedTags: string[];
  primaryCategoryId: string | null;
  createdCategories: Category[];
} {
  const normalizedTags = normalizeTagList(rawTags);
  const createdCategories: Category[] = [];
  let primaryCategoryId: string | null = null;
  const now = new Date().toISOString();

  for (const tagName of normalizedTags) {
    const tagSlug = slugify(tagName);
    if (!tagSlug) continue;
    const existing = db
      .prepare('SELECT id FROM categories WHERE slug = ? OR LOWER(name) = LOWER(?)')
      .get(tagSlug, tagName) as { id: string } | undefined;

    if (existing) {
      if (!primaryCategoryId) primaryCategoryId = existing.id;
      continue;
    }

    const id = `cat-${crypto.randomUUID().slice(0, 8)}`;
    const slug = uniqueSlug('categories', tagName);
    db.prepare(
      'INSERT INTO categories (id, name, slug, color, icon, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, tagName, slug, '#E50914', 'Tag', now);
    const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Record<string, unknown>;
    const mapped: Category = { ...mapCategoryRow(row), video_count: 0, total_views: 0 };
    createdCategories.push(mapped);
    if (!primaryCategoryId) primaryCategoryId = mapped.id;
  }

  return { normalizedTags, primaryCategoryId, createdCategories };
}

function parseDirectoryQuery(query: Record<string, unknown>, defaultLimit = 200) {
  const q = typeof query.q === 'string' ? query.q.trim().toLowerCase() : '';
  const letterRaw = typeof query.letter === 'string' ? query.letter.trim().toUpperCase() : '';
  const letter = letterRaw && (/^[A-Z]$/.test(letterRaw) || letterRaw === '#') ? letterRaw : '';
  const page = Math.max(1, parseInt(String(query.page || '1'), 10) || 1);
  const limit = Math.min(500, Math.max(1, parseInt(String(query.limit || String(defaultLimit)), 10) || defaultLimit));
  return { q, letter, page, limit };
}

function paginateDirectory<T extends { name: string }>(
  items: T[],
  opts: { q: string; letter: string; page: number; limit: number }
) {
  const sorted = [...items].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
  const letterSet = new Set<string>();
  for (const item of sorted) {
    letterSet.add(getLetterBucket(item.name));
  }
  const letters = Array.from(letterSet).sort((a, b) => {
    if (a === '#') return 1;
    if (b === '#') return -1;
    return a.localeCompare(b);
  });

  let filtered = sorted;
  if (opts.letter) {
    filtered = filtered.filter((item) => getLetterBucket(item.name) === opts.letter);
  }
  const total = filtered.length;
  const total_pages = Math.max(1, Math.ceil(total / opts.limit));
  const safePage = Math.min(opts.page, total_pages);
  const start = (safePage - 1) * opts.limit;
  return {
    items: filtered.slice(start, start + opts.limit),
    total,
    page: safePage,
    limit: opts.limit,
    total_pages,
    letters,
  };
}

function uniqueSlug(table: 'videos' | 'categories' | 'models' | 'channels', base: string, excludeId?: string): string {
  const root = slugify(base);
  let candidate = root;
  let counter = 2;
  while (true) {
    const existing = excludeId
      ? db.prepare(`SELECT id FROM ${table} WHERE slug = ? AND id != ?`).get(candidate, excludeId)
      : db.prepare(`SELECT id FROM ${table} WHERE slug = ?`).get(candidate);
    if (!existing) return candidate;
    candidate = `${root}-${counter}`;
    counter += 1;
  }
}

// ---------- Local SVG Assets (Zero External Broken Images) ----------

app.get('/api/posters/:file', (req, res) => {
  const file = String(req.params.file || '').replace(/\.svg$/i, '');
  const vertical = file.startsWith('short-');
  const svg = renderPosterSvg(file, vertical);
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(svg);
});

app.get('/api/avatars/:file', (req, res) => {
  const file = String(req.params.file || '').replace(/\.svg$/i, '');
  const ratio = req.query.ratio === '4x3' ? '4x3' : req.query.ratio === '16x9' ? '16x9' : '3x4';
  const svg = renderAvatarSvg(file, ratio);
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(svg);
});

// ---------- Public REST Endpoints ----------

app.get('/api/videos', (req, res) => {
  const typeParam = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const categoryParam = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const channelParam = typeof req.query.channel === 'string' ? req.query.channel.trim() : '';
  const modelParam = typeof req.query.model === 'string' ? req.query.model.trim() : '';
  const featuredParam = typeof req.query.featured === 'string' ? req.query.featured.trim() : '';
  const sortRaw = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'trending';
  const sort: VideoSort =
    sortRaw === 'latest' ||
    sortRaw === 'views' ||
    sortRaw === 'likes' ||
    sortRaw === 'random' ||
    sortRaw === 'top10'
      ? sortRaw
      : 'trending';
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query.limit || '12'), 10) || 12));

  const rows = db.prepare('SELECT * FROM videos').all() as Array<Record<string, unknown>>;
  let list = hydrateVideos(rows.map(mapVideoRow));

  if (typeParam === 'video' || typeParam === 'short') {
    list = list.filter((v) => v.type === typeParam);
  }
  if (featuredParam === '1' || featuredParam === 'true') {
    list = list.filter((v) => v.is_featured);
  }
  if (categoryParam && categoryParam !== 'all') {
    const targetSlug = slugify(categoryParam);
    list = list.filter(
      (v) =>
        v.category_id === categoryParam ||
        v.category?.slug === categoryParam ||
        (v.tags || []).some((t) => slugify(t) === targetSlug)
    );
  }
  if (channelParam && channelParam !== 'all') {
    list = list.filter(
      (v) => v.channel_id === channelParam || v.channel?.slug === channelParam
    );
  }
  if (modelParam && modelParam !== 'all') {
    list = list.filter(
      (v) =>
        v.model_ids.includes(modelParam) ||
        (v.models || []).some((m) => m.slug === modelParam || m.id === modelParam)
    );
  }

  list = sortVideos(list, sort);
  const total = list.length;
  const total_pages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, total_pages);
  const start = (safePage - 1) * limit;
  const items = list.slice(start, start + limit);

  res.json({
    items,
    total,
    page: safePage,
    limit,
    total_pages,
    has_more: start + items.length < total,
  });
});

app.get('/api/videos/:id', (req, res) => {
  const idOrSlug = String(req.params.id || '').trim();
  const row = db
    .prepare('SELECT * FROM videos WHERE id = ? OR slug = ?')
    .get(idOrSlug, idOrSlug) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }

  const [video] = hydrateVideos([mapVideoRow(row)]);
  video.trending_score = computeTrendingScore(video);
  res.json(video);
});

app.get('/api/videos/:id/resolve-stream', async (req, res) => {
  const idOrSlug = String(req.params.id || '').trim();
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const row = db
    .prepare(
      'SELECT id, slug, type, provider, original_url, playable_url, duration_seconds, thumbnail_url FROM videos WHERE id = ? OR slug = ?'
    )
    .get(idOrSlug, idOrSlug) as StoredVideoStreamRow | undefined;

  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }

  const resolved = await resolveCatalogVideoStream(row, { forceRefresh });
  res.setHeader('Cache-Control', 'no-store');
  res.json(resolved);
});

app.get('/api/videos/:id/preview', async (req, res) => {
  const idOrSlug = String(req.params.id || '').trim();
  const row = db
    .prepare('SELECT id, original_url, thumbnail_url FROM videos WHERE id = ? OR slug = ?')
    .get(idOrSlug, idOrSlug) as
    | { id: string; original_url: string | null; thumbnail_url: string | null }
    | undefined;

  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }

  const result = await resolveOfficialPreviewVideo(row.id, row.original_url, row.thumbnail_url);
  res.setHeader('Cache-Control', result.preview_url ? 'private, max-age=3600' : 'no-store');
  res.json(result);
});

app.get('/api/videos/:id/preview-media', async (req, res) => {
  const idOrSlug = String(req.params.id || '').trim();
  const row = db
    .prepare('SELECT id, original_url, thumbnail_url FROM videos WHERE id = ? OR slug = ?')
    .get(idOrSlug, idOrSlug) as
    | { id: string; original_url: string | null; thumbnail_url: string | null }
    | undefined;

  if (!row) {
    res.status(404).end();
    return;
  }

  const { preview_url } = await resolveOfficialPreviewVideo(row.id, row.original_url, row.thumbnail_url);
  if (!preview_url) {
    res.status(404).end();
    return;
  }

  const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
  const media = await fetchOfficialPreviewBytes(preview_url, rangeHeader);
  if (!media) {
    res.status(502).end();
    return;
  }

  res.status(media.status);
  res.setHeader('Content-Type', media.contentType);
  res.setHeader('Content-Length', String(media.body.byteLength));
  res.setHeader('Accept-Ranges', media.acceptRanges || 'bytes');
  if (media.contentRange) res.setHeader('Content-Range', media.contentRange);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.send(media.body);
});

app.all('/api/videos/:id/stream', async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  const idOrSlug = String(req.params.id || '').trim();
  const row = db
    .prepare(
      'SELECT id, slug, type, provider, original_url, playable_url, duration_seconds, thumbnail_url FROM videos WHERE id = ? OR slug = ?'
    )
    .get(idOrSlug, idOrSlug) as StoredVideoStreamRow | undefined;

  if (!row) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }

  await handleCatalogStreamRelay(req, res, row);
});

app.get('/api/videos/:id/suggestions', (req, res) => {
  const idOrSlug = String(req.params.id || '').trim();
  const limit = Math.min(80, Math.max(1, parseInt(String(req.query.limit || '60'), 10) || 60));

  const currentRow = db
    .prepare('SELECT * FROM videos WHERE id = ? OR slug = ?')
    .get(idOrSlug, idOrSlug) as Record<string, unknown> | undefined;

  if (!currentRow) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }

  const current = mapVideoRow(currentRow);
  const allRows = db.prepare('SELECT * FROM videos').all() as Array<Record<string, unknown>>;
  const candidates = allRows.map(mapVideoRow);
  const longCandidates = candidates.filter((v) => v.type !== 'short');
  const shortCandidates = candidates.filter((v) => v.type === 'short');

  const rankedLong = rankSuggestions(current, longCandidates, limit);
  const hydratedLong = hydrateVideos(rankedLong).map((v) => ({
    ...v,
    trending_score: computeTrendingScore(v),
  }));

  const rankedShorts = rankSuggestions(current, shortCandidates, 20);
  const hydratedShorts = hydrateVideos(rankedShorts).map((v) => ({
    ...v,
    trending_score: computeTrendingScore(v),
  }));

  res.json({ items: hydratedLong, shorts: hydratedShorts });
});

app.post('/api/videos/:id/view', (req, res) => {
  const id = String(req.params.id || '').trim();
  const result = db.prepare('UPDATE videos SET views = views + 1 WHERE id = ? OR slug = ?').run(id, id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  const updated = db
    .prepare('SELECT id, views, likes FROM videos WHERE id = ? OR slug = ?')
    .get(id, id) as { id: string; views: number; likes: number };
  res.json(updated);
});

app.post('/api/videos/:id/like', (req, res) => {
  const id = String(req.params.id || '').trim();
  const action = req.body?.action === 'unlike' ? 'unlike' : 'like';
  const result =
    action === 'unlike'
      ? db
          .prepare('UPDATE videos SET likes = MAX(0, likes - 1) WHERE id = ? OR slug = ?')
          .run(id, id)
      : db
          .prepare('UPDATE videos SET likes = likes + 1 WHERE id = ? OR slug = ?')
          .run(id, id);

  if (result.changes === 0) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  const updated = db
    .prepare('SELECT id, views, likes FROM videos WHERE id = ? OR slug = ?')
    .get(id, id) as { id: string; views: number; likes: number };
  res.json({ ...updated, liked: action === 'like' });
});

app.get('/api/categories', (req, res) => {
  const opts = parseDirectoryQuery(req.query as Record<string, unknown>, 200);
  const catRows = db.prepare('SELECT * FROM categories').all() as Array<Record<string, unknown>>;
  const vidRows = db
    .prepare('SELECT id, category_id, tags_json, thumbnail_url, views FROM videos')
    .all() as Array<{
    id: string;
    category_id: string;
    tags_json: string;
    thumbnail_url: string;
    views: number;
  }>;

  const entryBySlug = new Map<string, Category>();
  const idToSlug = new Map<string, string>();
  const stats = new Map<string, { count: number; views: number; thumbs: string[]; seenVideoIds: Set<string> }>();

  const ensureStats = (slug: string) => {
    let st = stats.get(slug);
    if (!st) {
      st = { count: 0, views: 0, thumbs: [], seenVideoIds: new Set<string>() };
      stats.set(slug, st);
    }
    return st;
  };

  for (const row of catRows) {
    const c = mapCategoryRow(row);
    entryBySlug.set(c.slug, c);
    idToSlug.set(c.id, c.slug);
    ensureStats(c.slug);
  }

  for (const v of vidRows) {
    const matchedSlugs = new Set<string>();
    if (v.category_id && idToSlug.has(v.category_id)) {
      matchedSlugs.add(idToSlug.get(v.category_id)!);
    }

    let tags: string[] = [];
    try {
      const parsed = JSON.parse(v.tags_json || '[]');
      if (Array.isArray(parsed)) tags = parsed.map(String);
    } catch {
      tags = [];
    }

    for (const rawTag of tags) {
      const formatted = formatTagName(rawTag.trim());
      if (!formatted || formatted.length < 2) continue;
      const tSlug = slugify(formatted);
      if (!tSlug) continue;
      matchedSlugs.add(tSlug);
      if (!entryBySlug.has(tSlug)) {
        entryBySlug.set(tSlug, {
          id: `tag-${tSlug}`,
          name: formatted,
          slug: tSlug,
          color: '#E50914',
          icon: 'Tag',
          created_at: new Date().toISOString(),
        });
      }
    }

    for (const slug of matchedSlugs) {
      const st = ensureStats(slug);
      if (st.seenVideoIds.has(v.id)) continue;
      st.seenVideoIds.add(v.id);
      st.count += 1;
      st.views += Number(v.views || 0);
      if (v.thumbnail_url && v.thumbnail_url.trim()) {
        st.thumbs.push(v.thumbnail_url.trim());
      }
    }
  }

  let items = Array.from(entryBySlug.values()).map((c) => {
    const st = stats.get(c.slug);
    const customThumb =
      c.thumbnail_url && isValidHttpsUrl(c.thumbnail_url, true) ? c.thumbnail_url.trim() : '';
    return {
      ...c,
      video_count: st?.count || 0,
      total_views: st?.views || 0,
      thumbnail_url: customThumb || (st ? pickRandomThumbnail(st.thumbs) : ''),
    };
  });

  if (opts.q) {
    items = items.filter(
      (c) => c.name.toLowerCase().includes(opts.q) || c.slug.includes(opts.q)
    );
  }

  res.json(paginateDirectory(items, opts));
});

app.get('/api/models', (req, res) => {
  const opts = parseDirectoryQuery(req.query as Record<string, unknown>, 200);
  const modRows = db.prepare('SELECT * FROM models').all() as Array<Record<string, unknown>>;
  const vidRows = db
    .prepare('SELECT id, model_ids_json, thumbnail_url, views FROM videos')
    .all() as Array<{
    id: string;
    model_ids_json: string;
    thumbnail_url: string;
    views: number;
  }>;

  const stats = new Map<string, { count: number; views: number; thumbs: string[] }>();
  for (const v of vidRows) {
    let ids: string[] = [];
    try {
      const parsed = JSON.parse(v.model_ids_json || '[]');
      if (Array.isArray(parsed)) ids = parsed.map(String);
    } catch {
      ids = [];
    }
    for (const id of ids) {
      const cur = stats.get(id) || { count: 0, views: 0, thumbs: [] };
      cur.count += 1;
      cur.views += Number(v.views || 0);
      if (v.thumbnail_url && v.thumbnail_url.trim()) {
        cur.thumbs.push(v.thumbnail_url.trim());
      }
      stats.set(id, cur);
    }
  }

  let items = modRows.map((row) => {
    const m = mapModelRow(row);
    const st = stats.get(m.id) || { count: 0, views: 0, thumbs: [] };
    const fallbackThumb = pickRandomThumbnail(st.thumbs);
    const hasRealAvatar = /^https:\/\//i.test(m.avatar_url || '');
    return {
      ...m,
      avatar_url: hasRealAvatar ? m.avatar_url : fallbackThumb || m.avatar_url,
      ...(fallbackThumb ? { fallback_thumbnail_url: fallbackThumb } : {}),
      video_count: st.count,
      total_views: st.views,
    };
  });

  if (opts.q) {
    items = items.filter(
      (m) =>
        m.name.toLowerCase().includes(opts.q) ||
        m.bio.toLowerCase().includes(opts.q) ||
        m.slug.includes(opts.q)
    );
  }

  res.json(paginateDirectory(items, opts));
});

app.get('/api/models/:slug', (req, res) => {
  const slugOrId = String(req.params.slug || '').trim();
  const row = db
    .prepare('SELECT * FROM models WHERE slug = ? OR id = ?')
    .get(slugOrId, slugOrId) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Model not found.' });
    return;
  }

  const model = mapModelRow(row);
  const allVideos = hydrateVideos(
    (db.prepare('SELECT * FROM videos').all() as Array<Record<string, unknown>>).map(mapVideoRow)
  );
  const videos = allVideos
    .filter((v) => v.model_ids.includes(model.id))
    .map((v) => ({ ...v, trending_score: computeTrendingScore(v) }))
    .sort((a, b) => (b.trending_score || 0) - (a.trending_score || 0));

  const totalViews = videos.reduce((sum, v) => sum + v.views, 0);
  const totalLikes = videos.reduce((sum, v) => sum + v.likes, 0);
  const fallbackThumb = pickRandomThumbnail(videos.map((v) => v.thumbnail_url).filter(Boolean));
  const hasRealAvatar = /^https:\/\//i.test(model.avatar_url || '');

  res.json({
    model: {
      ...model,
      avatar_url: hasRealAvatar ? model.avatar_url : fallbackThumb || model.avatar_url,
      ...(fallbackThumb ? { fallback_thumbnail_url: fallbackThumb } : {}),
      video_count: videos.length,
      total_views: totalViews,
    },
    total_likes: totalLikes,
    videos,
  });
});

app.get('/api/channels', (req, res) => {
  const opts = parseDirectoryQuery(req.query as Record<string, unknown>, 200);
  const chRows = db.prepare('SELECT * FROM channels').all() as Array<Record<string, unknown>>;
  const vidRows = db
    .prepare('SELECT channel_id, thumbnail_url, views FROM videos')
    .all() as Array<{
    channel_id: string;
    thumbnail_url: string;
    views: number;
  }>;

  const stats = new Map<string, { count: number; views: number; thumbs: string[] }>();
  for (const v of vidRows) {
    if (!v.channel_id) continue;
    const cur = stats.get(v.channel_id) || { count: 0, views: 0, thumbs: [] };
    cur.count += 1;
    cur.views += Number(v.views || 0);
    if (v.thumbnail_url && v.thumbnail_url.trim()) {
      cur.thumbs.push(v.thumbnail_url.trim());
    }
    stats.set(v.channel_id, cur);
  }

  let items = chRows.map((row) => {
    const c = mapChannelRow(row);
    const st = stats.get(c.id) || { count: 0, views: 0, thumbs: [] };
    const fallbackThumb = pickRandomThumbnail(st.thumbs);
    const hasRealAvatar = /^https:\/\//i.test(c.avatar_url || '');
    return {
      ...c,
      avatar_url: hasRealAvatar ? c.avatar_url : fallbackThumb || c.avatar_url,
      ...(fallbackThumb ? { fallback_thumbnail_url: fallbackThumb } : {}),
      video_count: st.count,
      total_views: st.views,
    };
  });

  if (opts.q) {
    items = items.filter(
      (c) =>
        c.name.toLowerCase().includes(opts.q) ||
        c.bio.toLowerCase().includes(opts.q) ||
        c.slug.includes(opts.q)
    );
  }

  res.json(paginateDirectory(items, opts));
});

app.get('/api/channels/:slug', (req, res) => {
  const slugOrId = String(req.params.slug || '').trim();
  const row = db
    .prepare('SELECT * FROM channels WHERE slug = ? OR id = ?')
    .get(slugOrId, slugOrId) as Record<string, unknown> | undefined;

  if (!row) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }

  const channel = mapChannelRow(row);
  const allVideos = hydrateVideos(
    (db.prepare('SELECT * FROM videos').all() as Array<Record<string, unknown>>).map(mapVideoRow)
  );
  const videos = allVideos
    .filter((v) => v.channel_id === channel.id)
    .map((v) => ({ ...v, trending_score: computeTrendingScore(v) }))
    .sort((a, b) => (b.trending_score || 0) - (a.trending_score || 0));

  const totalViews = videos.reduce((sum, v) => sum + v.views, 0);
  const totalLikes = videos.reduce((sum, v) => sum + v.likes, 0);
  const fallbackThumb = pickRandomThumbnail(videos.map((v) => v.thumbnail_url).filter(Boolean));
  const hasRealAvatar = /^https:\/\//i.test(channel.avatar_url || '');

  res.json({
    channel: {
      ...channel,
      avatar_url: hasRealAvatar ? channel.avatar_url : fallbackThumb || channel.avatar_url,
      ...(fallbackThumb ? { fallback_thumbnail_url: fallbackThumb } : {}),
      video_count: videos.length,
      total_views: totalViews,
    },
    total_likes: totalLikes,
    videos,
  });
});

app.get('/api/search', (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const typeParam = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const categoryParam = typeof req.query.category === 'string' ? req.query.category.trim() : '';
  const channelParam = typeof req.query.channel === 'string' ? req.query.channel.trim() : '';
  const modelParam = typeof req.query.model === 'string' ? req.query.model.trim() : '';
  const sortRaw = typeof req.query.sort === 'string' ? req.query.sort.trim() : 'trending';
  const sort: VideoSort =
    sortRaw === 'latest' ||
    sortRaw === 'views' ||
    sortRaw === 'likes' ||
    sortRaw === 'random' ||
    sortRaw === 'top10'
      ? sortRaw
      : 'trending';

  const allVideos = hydrateVideos(
    (db.prepare('SELECT * FROM videos').all() as Array<Record<string, unknown>>).map(mapVideoRow)
  );
  const allCategories = (
    db.prepare('SELECT * FROM categories').all() as Array<Record<string, unknown>>
  ).map(mapCategoryRow);
  const allModels = (
    db.prepare('SELECT * FROM models').all() as Array<Record<string, unknown>>
  ).map(mapModelRow);
  const allChannels = (
    db.prepare('SELECT * FROM channels').all() as Array<Record<string, unknown>>
  ).map(mapChannelRow);

  let matchedVideos = allVideos;
  if (typeParam === 'video' || typeParam === 'short') {
    matchedVideos = matchedVideos.filter((v) => v.type === typeParam);
  }
  if (categoryParam && categoryParam !== 'all') {
    const targetSlug = slugify(categoryParam);
    matchedVideos = matchedVideos.filter(
      (v) =>
        v.category_id === categoryParam ||
        v.category?.slug === categoryParam ||
        (v.tags || []).some((t) => slugify(t) === targetSlug)
    );
  }
  if (channelParam && channelParam !== 'all') {
    matchedVideos = matchedVideos.filter(
      (v) => v.channel_id === channelParam || v.channel?.slug === channelParam
    );
  }
  if (modelParam && modelParam !== 'all') {
    matchedVideos = matchedVideos.filter(
      (v) =>
        v.model_ids.includes(modelParam) ||
        (v.models || []).some((m) => m.slug === modelParam || m.id === modelParam)
    );
  }
  if (q) {
    matchedVideos = matchedVideos.filter((v) => {
      const catMatch = v.category?.name.toLowerCase().includes(q) || false;
      const tagMatch = (v.tags || []).some((t) => t.toLowerCase().includes(q));
      const chMatch = v.channel?.name.toLowerCase().includes(q) || false;
      const modelMatch = (v.models || []).some((m) => m.name.toLowerCase().includes(q));
      return (
        v.title.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        catMatch ||
        tagMatch ||
        chMatch ||
        modelMatch
      );
    });
  }

  matchedVideos = sortVideos(matchedVideos, sort);
  if (q && matchedVideos.length > 0) {
    recordSearchHits(
      req.ip || 'anon',
      q,
      matchedVideos.map((v) => v.id)
    );
  }

  const matchedCategories = q
    ? allCategories.filter((c) => c.name.toLowerCase().includes(q) || c.slug.includes(q))
    : [];
  const matchedModels = q
    ? allModels.filter((m) => m.name.toLowerCase().includes(q) || m.slug.includes(q))
    : [];
  const matchedChannels = q
    ? allChannels.filter((c) => c.name.toLowerCase().includes(q) || c.slug.includes(q))
    : [];

  res.json({
    query: q,
    videos: matchedVideos,
    categories: matchedCategories,
    models: matchedModels,
    channels: matchedChannels,
  });
});

app.get('/api/ads/config', (_req, res) => {
  res.json(getAdSettings());
});

function extractVastContext(req: express.Request): VastRequestContext {
  const rawUa = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].trim() : '';
  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const rawReferer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
  const rawLang =
    typeof req.headers['accept-language'] === 'string' ? req.headers['accept-language'].trim() : '';

  let referer = '';
  if (rawReferer && isValidHttpsUrl(rawReferer, false)) {
    referer = rawReferer;
  } else if (rawOrigin && isValidHttpsUrl(rawOrigin, false)) {
    referer = `${rawOrigin.replace(/\/+$/, '')}/`;
  }

  return {
    userAgent: rawUa || undefined,
    referer: referer || undefined,
    acceptLanguage: rawLang || undefined,
  };
}

app.get('/api/ads/shorts-vast', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ads = getAdSettings();
  if (!ads.shorts_vast_enabled || !ads.shorts_vast_code.trim()) {
    res.json({ kind: 'empty', reason: 'Shorts VAST ads are disabled.' });
    return;
  }
  try {
    const resolved = await resolveShortsVastPayload(ads.shorts_vast_code, extractVastContext(req));
    res.json(resolved);
  } catch (err) {
    res.json({
      kind: 'empty',
      reason: err instanceof Error ? err.message : 'Unable to load VAST ad.',
    });
  }
});

app.get('/api/ads/preroll-vast', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ads = getAdSettings();
  if (!ads.preroll_enabled || !ads.preroll_vast_code.trim()) {
    res.json({ kind: 'empty', reason: 'Pre-roll VAST ads are disabled.' });
    return;
  }
  try {
    const resolved = await resolveVastPayload(
      ads.preroll_vast_code,
      'landscape',
      extractVastContext(req)
    );
    res.json(resolved);
  } catch (err) {
    res.json({
      kind: 'empty',
      reason: err instanceof Error ? err.message : 'Unable to load pre-roll VAST ad.',
    });
  }
});

app.get('/api/ads/interstitial', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ads = getAdSettings();
  const raw = ads.interstitial_code.trim();
  if (!ads.interstitial_enabled || !raw) {
    res.json({ kind: 'empty', reason: 'Interstitial ads are disabled.' });
    return;
  }
  try {
    const resolved = await resolveVastPayload(raw, 'landscape', extractVastContext(req));
    if (resolved.kind === 'empty' && isValidHttpsUrl(raw, false) && !/\s/.test(raw)) {
      res.json({ kind: 'link', click_url: raw, title: 'Sponsored Partner' });
      return;
    }
    res.json(resolved);
  } catch {
    if (isValidHttpsUrl(raw, false) && !/\s/.test(raw)) {
      res.json({ kind: 'link', click_url: raw, title: 'Sponsored Partner' });
      return;
    }
    res.json({ kind: 'empty', reason: 'Unable to load interstitial ad.' });
  }
});

app.get('/api/ads/outstream', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ads = getAdSettings();
  const raw = ads.outstream_code.trim();
  if (!ads.outstream_enabled || !raw) {
    res.json({ kind: 'empty', reason: 'Out-stream video slider ads are disabled.' });
    return;
  }
  try {
    const resolved = await resolveVastPayload(raw, 'landscape', extractVastContext(req));
    if (resolved.kind === 'empty' && isValidHttpsUrl(raw, false) && !/\s/.test(raw)) {
      res.json({ kind: 'link', click_url: raw, title: 'Sponsored Partner' });
      return;
    }
    res.json(resolved);
  } catch {
    if (isValidHttpsUrl(raw, false) && !/\s/.test(raw)) {
      res.json({ kind: 'link', click_url: raw, title: 'Sponsored Partner' });
      return;
    }
    res.json({ kind: 'empty', reason: 'Unable to load out-stream video ad.' });
  }
});

app.get('/api/ads/ibv', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ads = getAdSettings();
  const raw = ads.ibv_code.trim();
  if (!ads.ibv_enabled || !raw) {
    res.json({ kind: 'empty', reason: 'In-banner video ads are disabled.' });
    return;
  }
  try {
    const resolved = await resolveVastPayload(raw, 'landscape', extractVastContext(req));
    if (resolved.kind === 'empty' && isValidHttpsUrl(raw, false) && !/\s/.test(raw)) {
      res.json({ kind: 'link', click_url: raw, title: 'Sponsored Partner' });
      return;
    }
    res.json(resolved);
  } catch {
    if (isValidHttpsUrl(raw, false) && !/\s/.test(raw)) {
      res.json({ kind: 'link', click_url: raw, title: 'Sponsored Partner' });
      return;
    }
    res.json({ kind: 'empty', reason: 'Unable to load in-banner video ad.' });
  }
});

// ---------- Admin Auth Endpoints ----------

app.get('/api/admin/auth/status', (req, res) => {
  if (isAdminAuthDisabled()) {
    res.json({
      authenticated: true,
      setup_required: false,
      auth_bypassed: true,
      admin: TESTING_ADMIN,
    });
    return;
  }

  const adminCount = getAdminCount();
  const envConfigured = Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
  const setupRequired = adminCount === 0 && !envConfigured;
  const token = extractBearerToken(req);
  const payload = token ? verifyToken(token) : null;

  res.json({
    authenticated: Boolean(payload),
    setup_required: setupRequired,
    auth_bypassed: false,
    admin: payload ? { id: payload.sub, email: payload.email, role: payload.role } : null,
  });
});

// One-time first-run setup when no admin exists and ADMIN_EMAIL/ADMIN_PASSWORD are unset.
app.post('/api/admin/setup', (req, res) => {
  const envConfigured = Boolean(process.env.ADMIN_EMAIL?.trim() && process.env.ADMIN_PASSWORD?.trim());
  if (envConfigured || getAdminCount() > 0) {
    res.status(409).json({ error: 'Admin account is already configured. Please sign in.' });
    return;
  }

  const parsed = z
    .object({
      email: z.string().trim().email().max(160),
      password: z.string().min(8).max(128),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid email and a password of at least 8 characters.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const id = `admin-${crypto.randomUUID().slice(0, 8)}`;
  const hash = hashPassword(parsed.data.password);
  db.prepare(
    'INSERT INTO admins (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(id, email, hash, 'admin', new Date().toISOString());

  const admin = { id, email, role: 'admin' };
  const token = signToken(admin);
  res.status(201).json({ token, admin });
});

app.post('/api/admin/login', (req, res) => {
  const parsed = z
    .object({
      email: z.string().trim().email().max(160),
      password: z.string().min(1).max(128),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and password.' });
    return;
  }

  const email = parsed.data.email.toLowerCase();
  const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const envPass = process.env.ADMIN_PASSWORD?.trim();

  // Configured env credentials always take precedence if provided.
  if (envEmail && envPass && email === envEmail) {
    const a = Buffer.from(parsed.data.password);
    const b = Buffer.from(envPass);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      const admin = { id: 'admin-env', email: envEmail, role: 'admin' };
      res.json({ token: signToken(admin), admin });
      return;
    }
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  const row = db
    .prepare('SELECT id, email, password_hash, role FROM admins WHERE email = ?')
    .get(email) as { id: string; email: string; password_hash: string; role: string } | undefined;

  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  const admin = { id: row.id, email: row.email, role: row.role };
  res.json({ token: signToken(admin), admin });
});

// ---------- Protected Admin Write Routes ----------

app.post('/api/admin/meta-fetch', requireAdminAuth, async (req, res) => {
  const parsed = z
    .object({
      url: z.string().trim().min(1).max(2000),
      type: z.enum(['video', 'short']).optional(),
      auto_create: z.boolean().optional().default(true),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid https:// video URL.' });
    return;
  }

  try {
    const ads = getAdSettings();
    const existingCategories = (
      db.prepare('SELECT id, name, slug FROM categories').all() as Array<{
        id: string;
        name: string;
        slug: string;
      }>
    );
    const existingModels = (
      db.prepare('SELECT id, name, slug FROM models').all() as Array<{
        id: string;
        name: string;
        slug: string;
      }>
    );
    const existingChannels = (
      db.prepare('SELECT id, name, slug FROM channels').all() as Array<{
        id: string;
        name: string;
        slug: string;
      }>
    );

    const meta = await safeFetchVideoMetadata(parsed.data.url, {
      contentType: parsed.data.type,
      blockYouTubeShorts: ads.block_youtube_shorts,
      existingCategories,
      existingModels,
      existingChannels,
    });

    let suggestedCategoryId = meta.suggested_category_id || null;
    let createdCategory = null;
    let createdCategories: Category[] = [];
    const normalizedTags = normalizeTagList(
      meta.tags && meta.tags.length > 0
        ? meta.tags
        : meta.missing_category_name
          ? [meta.missing_category_name]
          : []
    );

    if (parsed.data.auto_create && normalizedTags.length > 0) {
      const synced = syncVideoTagsToCategories(normalizedTags);
      createdCategories = synced.createdCategories;
      createdCategory = createdCategories[0] || null;
      if (!suggestedCategoryId && synced.primaryCategoryId) {
        suggestedCategoryId = synced.primaryCategoryId;
      }
    } else if (parsed.data.auto_create && !suggestedCategoryId && meta.missing_category_name) {
      const synced = syncVideoTagsToCategories([meta.missing_category_name]);
      createdCategories = synced.createdCategories;
      createdCategory = createdCategories[0] || null;
      suggestedCategoryId = synced.primaryCategoryId;
    }

    let suggestedChannelId = meta.suggested_channel_id || null;
    let createdChannel = null;
    const fetchedChannelAvatar =
      meta.channel_avatar_url && isValidHttpsUrl(meta.channel_avatar_url, true)
        ? meta.channel_avatar_url
        : '';

    if (parsed.data.auto_create && !suggestedChannelId && meta.missing_channel_name) {
      const id = `ch-${crypto.randomUUID().slice(0, 8)}`;
      const slug = uniqueSlug('channels', meta.missing_channel_name);
      const avatarUrl = fetchedChannelAvatar || `/api/avatars/${slug}.svg`;
      const now = new Date().toISOString();
      db.prepare(
        'INSERT INTO channels (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, meta.missing_channel_name, slug, avatarUrl, '', '', now);
      const row = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as Record<string, unknown>;
      createdChannel = { ...mapChannelRow(row), video_count: 0, total_views: 0 };
      suggestedChannelId = createdChannel.id;
    } else if (parsed.data.auto_create && suggestedChannelId && fetchedChannelAvatar) {
      const existingCh = db
        .prepare('SELECT avatar_url FROM channels WHERE id = ?')
        .get(suggestedChannelId) as { avatar_url: string } | undefined;
      if (existingCh && (!existingCh.avatar_url || existingCh.avatar_url.startsWith('/api/avatars/'))) {
        db.prepare('UPDATE channels SET avatar_url = ? WHERE id = ?').run(
          fetchedChannelAvatar,
          suggestedChannelId
        );
      }
    }

    const suggestedModelIds = [...(meta.suggested_model_ids || [])];
    const createdModels = [];
    const modelAvatars = meta.model_avatar_urls || {};

    if (parsed.data.auto_create && meta.suggested_model_ids && meta.suggested_model_ids.length > 0) {
      for (const existingModelId of meta.suggested_model_ids) {
        const mRow = db
          .prepare('SELECT name, slug, avatar_url FROM models WHERE id = ?')
          .get(existingModelId) as { name: string; slug: string; avatar_url: string } | undefined;
        if (!mRow || (mRow.avatar_url && !mRow.avatar_url.startsWith('/api/avatars/'))) continue;
        const candidateAvatar = modelAvatars[slugify(mRow.name)] || modelAvatars[mRow.slug] || '';
        if (candidateAvatar && isValidHttpsUrl(candidateAvatar, true)) {
          db.prepare('UPDATE models SET avatar_url = ? WHERE id = ?').run(
            candidateAvatar,
            existingModelId
          );
        }
      }
    }

    if (parsed.data.auto_create && meta.missing_model_names.length > 0) {
      const now = new Date().toISOString();
      for (const modelName of meta.missing_model_names) {
        const id = `mod-${crypto.randomUUID().slice(0, 8)}`;
        const slug = uniqueSlug('models', modelName);
        const candidateAvatar = modelAvatars[slugify(modelName)] || '';
        const avatarUrl =
          candidateAvatar && isValidHttpsUrl(candidateAvatar, true)
            ? candidateAvatar
            : `/api/avatars/${slug}.svg`;
        db.prepare(
          'INSERT INTO models (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(id, modelName, slug, avatarUrl, '', '', now);
        const row = db.prepare('SELECT * FROM models WHERE id = ?').get(id) as Record<string, unknown>;
        const mapped = { ...mapModelRow(row), video_count: 0, total_views: 0 };
        createdModels.push(mapped);
        suggestedModelIds.push(mapped.id);
      }
    }

    res.json({
      title: meta.title,
      description: meta.description,
      thumbnail_url: meta.thumbnail_url,
      playable_url: meta.playable_url,
      provider: meta.provider,
      duration_seconds: meta.duration_seconds,
      source_name: meta.source_name,
      detected_type: meta.detected_type,
      suggested_category_id: suggestedCategoryId,
      suggested_category_name: normalizedTags[0] || meta.suggested_category_name,
      created_category: createdCategory,
      created_categories: createdCategories,
      suggested_channel_id: suggestedChannelId,
      channel_name: meta.channel_name,
      channel_avatar_url: fetchedChannelAvatar || undefined,
      created_channel: createdChannel,
      suggested_model_ids: suggestedModelIds,
      suggested_model_names: meta.suggested_model_names,
      model_avatar_urls: modelAvatars,
      created_models: createdModels,
      embed_status: meta.embed_status,
      stream_note: meta.stream_note,
      tags: normalizedTags,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch video metadata.';
    res.status(400).json({ error: message });
  }
});

const channelImportSchema = z
  .object({
    import_kind: z.enum(['channel', 'model', 'page']).optional().default('channel'),
    model: z.object({
      name: z.string().trim().max(80).optional().default(''),
      avatar_url: safeMediaUrlSchema.optional().or(z.literal('')),
      bio: z.string().trim().max(800).optional().default(''),
      social_url: z
        .string()
        .trim()
        .max(500)
        .optional()
        .default('')
        .refine((u) => u === '' || isValidHttpsUrl(u, false), 'Social URL must start with https://'),
      existing_model_id: z.string().trim().optional().nullable(),
      existing_channel_id: z.string().trim().optional().nullable(),
    }),
    category_id: z.string().trim().optional().default(''),
  type_override: z.enum(['auto', 'video', 'short']).optional().default('auto'),
  videos: z
    .array(
      z.object({
        url: strictHttpsUrlSchema,
        title: z.string().trim().max(160).optional().default(''),
        thumbnail_url: z
          .string()
          .trim()
          .max(2000)
          .optional()
          .default('')
          .refine((u) => u === '' || isValidHttpsUrl(u, true), 'Thumbnail URL must use https://'),
        duration_seconds: z.coerce.number().int().min(0).max(86400).optional().default(0),
        type: z.enum(['video', 'short']).optional(),
      })
    )
    .min(1)
    .max(200),
})
  .refine(
    (data) => data.import_kind === 'page' || (data.model.name && data.model.name.trim().length >= 2),
    {
      message: 'Profile name must be at least 2 characters.',
      path: ['model', 'name'],
    }
  );

app.post('/api/admin/fetch-profile-image', requireAdminAuth, async (req, res) => {
  const parsed = z
    .object({
      target_url: z.string().trim().max(2000).optional().default(''),
      source_video_url: z.string().trim().max(2000).optional().default(''),
      name: z.string().trim().max(120).optional().default(''),
      kind: z.enum(['channel', 'model', 'category']).default('channel'),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid URL or name to fetch an image.' });
    return;
  }
  if (!parsed.data.target_url && !parsed.data.source_video_url) {
    res.status(400).json({ error: 'Paste a profile/page URL (or fetch the video link first) to look up an image.' });
    return;
  }

  try {
    const found = await safeFetchProfileImage({
      target_url: parsed.data.target_url || undefined,
      source_video_url: parsed.data.source_video_url || undefined,
      name: parsed.data.name || undefined,
      kind: parsed.data.kind,
    });
    res.json(found);
  } catch (err) {
    res.status(404).json({
      error: err instanceof Error ? err.message : 'Unable to fetch a profile image from that URL.',
    });
  }
});

app.post('/api/admin/channel-fetch', requireAdminAuth, async (req, res) => {
  const parsed = z
    .object({
      url: strictHttpsUrlSchema,
      content_filter: z.enum(['all', 'video', 'short']).optional().default('all'),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid https:// channel or model profile URL.' });
    return;
  }

  try {
    const channel = await safeFetchChannelProfile(parsed.data.url, parsed.data.content_filter);

    const targetSlug = slugify(channel.channel_name);
    const existingModels = db.prepare('SELECT id, name, slug FROM models').all() as Array<{
      id: string;
      name: string;
      slug: string;
    }>;
    const matchedModel =
      existingModels.find(
        (m) =>
          m.slug === targetSlug ||
          m.name.trim().toLowerCase() === channel.channel_name.trim().toLowerCase()
      ) || null;

    const existingChannels = db.prepare('SELECT id, name, slug FROM channels').all() as Array<{
      id: string;
      name: string;
      slug: string;
    }>;
    const matchedChannel =
      existingChannels.find(
        (c) =>
          c.slug === targetSlug ||
          c.name.trim().toLowerCase() === channel.channel_name.trim().toLowerCase()
      ) || null;

    // Flag videos that already exist in the catalog by normalized original_url
    const existingRows = db.prepare('SELECT original_url FROM videos').all() as Array<{
      original_url: string;
    }>;
    const existingSet = new Set(existingRows.map((r) => normalizeCandidateUrl(r.original_url)));

    const videos = channel.videos.map((v) => ({
      ...v,
      already_imported: existingSet.has(normalizeCandidateUrl(v.url)),
    }));

    res.json({
      ...channel,
      existing_model_id: matchedModel?.id || null,
      existing_model_name: matchedModel?.name || null,
      existing_channel_id: matchedChannel?.id || null,
      existing_channel_name: matchedChannel?.name || null,
      videos,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to fetch channel profile.';
    res.status(400).json({ error: message });
  }
});

app.post('/api/admin/channel-import', requireAdminAuth, async (req, res) => {
  const parsed = channelImportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid channel import payload.' });
    return;
  }

  const { import_kind, model: profileInput, category_id, type_override, videos } = parsed.data;
  if (category_id) {
    const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(category_id);
    if (!catExists) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
  }

  const now = new Date().toISOString();
  const ads = getAdSettings();

  // 1. Reuse or create strictly a CHANNEL or a MODEL based on import_kind (skip for universal 'page' mode)
  let savedModel: ReturnType<typeof mapModelRow> | null = null;
  let savedChannel: ReturnType<typeof mapChannelRow> | null = null;

  if (import_kind === 'channel') {
    let chRow: Record<string, unknown> | undefined;
    if (profileInput.existing_channel_id) {
      chRow = db
        .prepare('SELECT * FROM channels WHERE id = ?')
        .get(profileInput.existing_channel_id) as Record<string, unknown> | undefined;
    }
    if (!chRow) {
      const slug = slugify(profileInput.name);
      chRow = db
        .prepare('SELECT * FROM channels WHERE slug = ? OR LOWER(name) = LOWER(?)')
        .get(slug, profileInput.name) as Record<string, unknown> | undefined;
    }
    if (chRow) {
      const current = mapChannelRow(chRow);
      const nextAvatar =
        profileInput.avatar_url && profileInput.avatar_url.startsWith('https://')
          ? profileInput.avatar_url
          : current.avatar_url;
      const nextBio = !current.bio && profileInput.bio ? profileInput.bio : current.bio;
      const nextSocial =
        !current.social_url && profileInput.social_url ? profileInput.social_url : (current.social_url || '');
      if (nextAvatar !== current.avatar_url || nextBio !== current.bio || nextSocial !== (current.social_url || '')) {
        db.prepare('UPDATE channels SET avatar_url = ?, bio = ?, social_url = ? WHERE id = ?').run(
          nextAvatar,
          nextBio,
          nextSocial,
          current.id
        );
        chRow = db.prepare('SELECT * FROM channels WHERE id = ?').get(current.id) as Record<string, unknown>;
      }
    } else {
      const id = `ch-${crypto.randomUUID().slice(0, 8)}`;
      const slug = uniqueSlug('channels', profileInput.name);
      const avatarUrl =
        profileInput.avatar_url && profileInput.avatar_url.length > 0
          ? profileInput.avatar_url
          : `/api/avatars/${slug}.svg`;
      db.prepare(
        'INSERT INTO channels (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, profileInput.name, slug, avatarUrl, profileInput.bio || '', profileInput.social_url || '', now);
      chRow = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as Record<string, unknown>;
    }
    savedChannel = mapChannelRow(chRow);
  } else if (import_kind === 'model') {
    let modelRow: Record<string, unknown> | undefined;
    if (profileInput.existing_model_id) {
      modelRow = db
        .prepare('SELECT * FROM models WHERE id = ?')
        .get(profileInput.existing_model_id) as Record<string, unknown> | undefined;
    }
    if (!modelRow) {
      const slug = slugify(profileInput.name);
      modelRow = db
        .prepare('SELECT * FROM models WHERE slug = ? OR LOWER(name) = LOWER(?)')
        .get(slug, profileInput.name) as Record<string, unknown> | undefined;
    }
    if (modelRow) {
      const current = mapModelRow(modelRow);
      const nextAvatar =
        profileInput.avatar_url && profileInput.avatar_url.startsWith('https://')
          ? profileInput.avatar_url
          : current.avatar_url;
      const nextBio = !current.bio && profileInput.bio ? profileInput.bio : current.bio;
      const nextSocial =
        !current.social_url && profileInput.social_url ? profileInput.social_url : (current.social_url || '');
      if (nextAvatar !== current.avatar_url || nextBio !== current.bio || nextSocial !== (current.social_url || '')) {
        db.prepare('UPDATE models SET avatar_url = ?, bio = ?, social_url = ? WHERE id = ?').run(
          nextAvatar,
          nextBio,
          nextSocial,
          current.id
        );
        modelRow = db.prepare('SELECT * FROM models WHERE id = ?').get(current.id) as Record<string, unknown>;
      }
    } else {
      const id = `mod-${crypto.randomUUID().slice(0, 8)}`;
      const slug = uniqueSlug('models', profileInput.name);
      const avatarUrl =
        profileInput.avatar_url && profileInput.avatar_url.length > 0
          ? profileInput.avatar_url
          : `/api/avatars/${slug}.svg`;
      db.prepare(
        'INSERT INTO models (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      ).run(id, profileInput.name, slug, avatarUrl, profileInput.bio || '', profileInput.social_url || '', now);
      modelRow = db.prepare('SELECT * FROM models WHERE id = ?').get(id) as Record<string, unknown>;
    }
    savedModel = mapModelRow(modelRow);
  }

  // 2. Bulk import selected videos (skipping duplicates, resolving streams & auto-fetching category)
  const existingUrls = new Set(
    (db.prepare('SELECT original_url FROM videos').all() as Array<{ original_url: string }>).map((r) =>
      normalizeCandidateUrl(r.original_url)
    )
  );
  const existingCategories = db.prepare('SELECT id, name, slug FROM categories').all() as Array<{
    id: string;
    name: string;
    slug: string;
  }>;
  const existingModels = db.prepare('SELECT id, name, slug FROM models').all() as Array<{
    id: string;
    name: string;
    slug: string;
  }>;
  const existingChannels = db.prepare('SELECT id, name, slug FROM channels').all() as Array<{
    id: string;
    name: string;
    slug: string;
  }>;

  const results: BulkImportVideoResult[] = [];
  let importedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;

  for (const item of videos) {
    const cleanUrl = item.url.trim();
    const normUrl = normalizeCandidateUrl(cleanUrl);
    const fallbackTitle = (item.title || 'Untitled Video').slice(0, 160);

    if (existingUrls.has(normUrl)) {
      skippedCount += 1;
      results.push({ url: cleanUrl, title: fallbackTitle, status: 'skipped', error: 'Already in catalog.' });
      continue;
    }

    try {
      const targetType =
        type_override === 'video' || type_override === 'short' ? type_override : item.type;

      if (targetType === 'short' && ads.block_youtube_shorts && isYouTubeUrl(cleanUrl)) {
        skippedCount += 1;
        results.push({
          url: cleanUrl,
          title: fallbackTitle,
          status: 'skipped',
          error: 'YouTube URLs are blocked for Shorts.',
        });
        continue;
      }

      let finalTitle = fallbackTitle;
      let description = '';
      let provider: Video['provider'] = 'custom_embed';
      let playableUrl = cleanUrl;
      let thumbnailUrl = item.thumbnail_url || '';
      let durationSeconds = item.duration_seconds || 0;
      let finalType: Video['type'] = targetType || 'video';
      let resolvedCategoryId = category_id || '';
      let resolvedChannelId = savedChannel?.id || '';
      let resolvedTags: string[] = [];
      const resolvedModelIds = new Set<string>(savedModel ? [savedModel.id] : []);

      try {
        const meta = await safeFetchVideoMetadata(cleanUrl, {
          contentType: targetType,
          blockYouTubeShorts: ads.block_youtube_shorts,
          existingCategories,
          existingModels,
          existingChannels,
          expectedThumbnailUrl: item.thumbnail_url || undefined,
        });
        if (meta.title && meta.title.trim()) finalTitle = meta.title.trim().slice(0, 160);
        description = meta.description || '';

        const candidateThumbUuids = item.thumbnail_url ? extractUuidsFromText(item.thumbnail_url) : [];
        const metaPlayableUuids = extractUuidsFromText(meta.playable_url);
        const streamUuidMismatch =
          candidateThumbUuids.length > 0 &&
          metaPlayableUuids.length > 0 &&
          !metaPlayableUuids.some((u) => candidateThumbUuids.includes(u));

        if (streamUuidMismatch) {
          // Never store another video's stream URL — let the player resolve live on play.
          playableUrl = cleanUrl;
          provider = 'custom_embed';
        } else {
          provider = meta.provider;
          playableUrl = isValidHttpsUrl(meta.playable_url) ? meta.playable_url : cleanUrl;
        }

        if (meta.thumbnail_url && isValidHttpsUrl(meta.thumbnail_url, true)) {
          const metaThumbUuids = extractUuidsFromText(meta.thumbnail_url);
          const thumbMismatch =
            candidateThumbUuids.length > 0 &&
            metaThumbUuids.length > 0 &&
            !metaThumbUuids.some((u) => candidateThumbUuids.includes(u));
          if (!thumbMismatch) {
            thumbnailUrl = meta.thumbnail_url;
          }
        }
        if (meta.duration_seconds > 0) durationSeconds = meta.duration_seconds;
        if (type_override === 'auto' && meta.detected_type) {
          finalType = item.type || meta.detected_type;
        }

        // Sync ALL fetched video tags into categories table (and save on video)
        const tagSeed =
          meta.tags && meta.tags.length > 0
            ? meta.tags
            : meta.missing_category_name
              ? [meta.missing_category_name]
              : [];
        if (tagSeed.length > 0) {
          const synced = syncVideoTagsToCategories(tagSeed);
          resolvedTags = synced.normalizedTags;
          for (const created of synced.createdCategories) {
            existingCategories.push({ id: created.id, name: created.name, slug: created.slug });
          }
          if (!resolvedCategoryId && synced.primaryCategoryId) {
            resolvedCategoryId = synced.primaryCategoryId;
          }
        } else if (!resolvedCategoryId && meta.suggested_category_id) {
          resolvedCategoryId = meta.suggested_category_id;
        }

        // Auto-link detected channel separately (if any), with video thumbnail fallback when real avatar is missing
        const fallbackCreatorThumb =
          thumbnailUrl && isValidHttpsUrl(thumbnailUrl, true) ? thumbnailUrl : '';
        const metaChAvatar =
          meta.channel_avatar_url && isValidHttpsUrl(meta.channel_avatar_url, true)
            ? meta.channel_avatar_url
            : '';
        if (!resolvedChannelId) {
          if (meta.suggested_channel_id) {
            resolvedChannelId = meta.suggested_channel_id;
            if (metaChAvatar) {
              const exCh = db
                .prepare('SELECT avatar_url FROM channels WHERE id = ?')
                .get(resolvedChannelId) as { avatar_url: string } | undefined;
              if (exCh && (!exCh.avatar_url || exCh.avatar_url.startsWith('/api/avatars/'))) {
                db.prepare('UPDATE channels SET avatar_url = ? WHERE id = ?').run(
                  metaChAvatar,
                  resolvedChannelId
                );
              }
            }
          } else if (meta.missing_channel_name) {
            const chId = `ch-${crypto.randomUUID().slice(0, 8)}`;
            const chSlug = uniqueSlug('channels', meta.missing_channel_name);
            const chAvatar =
              metaChAvatar ||
              (import_kind === 'page' && fallbackCreatorThumb ? fallbackCreatorThumb : `/api/avatars/${chSlug}.svg`);
            db.prepare(
              'INSERT INTO channels (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
            ).run(chId, meta.missing_channel_name, chSlug, chAvatar, '', '', new Date().toISOString());
            existingChannels.push({ id: chId, name: meta.missing_channel_name, slug: chSlug });
            resolvedChannelId = chId;
          }
        }

        // Auto-attach detected performers/models separately, with video thumbnail fallback in page mode
        const metaModelAvatars = meta.model_avatar_urls || {};
        for (const mid of meta.suggested_model_ids || []) {
          resolvedModelIds.add(mid);
          const exMod = db
            .prepare('SELECT name, slug, avatar_url FROM models WHERE id = ?')
            .get(mid) as { name: string; slug: string; avatar_url: string } | undefined;
          if (exMod && (!exMod.avatar_url || exMod.avatar_url.startsWith('/api/avatars/'))) {
            const cand = metaModelAvatars[slugify(exMod.name)] || metaModelAvatars[exMod.slug] || '';
            if (cand && isValidHttpsUrl(cand, true)) {
              db.prepare('UPDATE models SET avatar_url = ? WHERE id = ?').run(cand, mid);
            }
          }
        }
        for (const mName of meta.missing_model_names || []) {
          const mId = `mod-${crypto.randomUUID().slice(0, 8)}`;
          const mSlug = uniqueSlug('models', mName);
          const cand = metaModelAvatars[slugify(mName)] || '';
          const mAvatar =
            cand && isValidHttpsUrl(cand, true)
              ? cand
              : import_kind === 'page' && fallbackCreatorThumb
                ? fallbackCreatorThumb
                : `/api/avatars/${mSlug}.svg`;
          db.prepare(
            'INSERT INTO models (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(mId, mName, mSlug, mAvatar, '', '', new Date().toISOString());
          existingModels.push({ id: mId, name: mName, slug: mSlug });
          resolvedModelIds.add(mId);
        }
      } catch {
        // Save with candidate metadata so admin can still play/refresh later
      }

      const id = `${finalType === 'short' ? 'sht' : 'vid'}-${crypto.randomUUID().slice(0, 8)}`;
      const slug = uniqueSlug('videos', finalTitle);
      const safeThumb =
        thumbnailUrl && isValidHttpsUrl(thumbnailUrl, true)
          ? thumbnailUrl
          : `/api/posters/${finalType === 'short' ? 'short-' : ''}${slug}.svg`;
      const createdAt = new Date().toISOString();

      db.prepare(`
        INSERT INTO videos (
          id, title, slug, description, type, provider, original_url, playable_url,
          thumbnail_url, duration_seconds, category_id, channel_id, model_ids_json, tags_json,
          views, likes, is_featured, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?)
      `).run(
        id,
        finalTitle,
        slug,
        description,
        finalType,
        provider,
        cleanUrl,
        playableUrl,
        safeThumb,
        durationSeconds,
        resolvedCategoryId,
        resolvedChannelId,
        JSON.stringify(Array.from(resolvedModelIds)),
        JSON.stringify(resolvedTags),
        createdAt,
        createdAt
      );

      existingUrls.add(normUrl);
      importedCount += 1;
      results.push({ url: cleanUrl, title: finalTitle, status: 'imported', video_id: id });
    } catch (err) {
      failedCount += 1;
      results.push({
        url: cleanUrl,
        title: fallbackTitle,
        status: 'failed',
        error: err instanceof Error ? err.message : 'Failed to import video.',
      });
    }
  }

  res.status(200).json({
    import_kind,
    model: savedModel,
    channel: savedChannel,
    imported_count: importedCount,
    skipped_count: skippedCount,
    failed_count: failedCount,
    results,
  });
});

app.post('/api/admin/videos', requireAdminAuth, (req: AuthedRequest, res) => {
  const parsed = videoWriteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video payload.' });
    return;
  }

  const data = parsed.data;
  const ads = getAdSettings();
  if (
    data.type === 'short' &&
    ads.block_youtube_shorts &&
    (isYouTubeUrl(data.original_url) || isYouTubeUrl(data.playable_url))
  ) {
    res.status(400).json({
      error: 'YouTube URLs are currently blocked for vertical Shorts. Disable the restriction in Ad & Platform Settings if needed.',
    });
    return;
  }

  if (data.category_id) {
    const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(data.category_id);
    if (!catExists) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
  }

  const id = `${data.type === 'short' ? 'sht' : 'vid'}-${crypto.randomUUID().slice(0, 8)}`;
  const slug = uniqueSlug('videos', data.title);
  const now = new Date().toISOString();

  let finalCategoryId = data.category_id || '';
  let finalTags = normalizeTagList(data.tags || []);
  if (finalTags.length > 0) {
    const synced = syncVideoTagsToCategories(finalTags);
    finalTags = synced.normalizedTags;
    if (!finalCategoryId && synced.primaryCategoryId) {
      finalCategoryId = synced.primaryCategoryId;
    }
  } else if (finalCategoryId) {
    const catRow = db.prepare('SELECT name FROM categories WHERE id = ?').get(finalCategoryId) as
      | { name: string }
      | undefined;
    if (catRow?.name) finalTags = [catRow.name];
  }

  db.prepare(`
    INSERT INTO videos (
      id, title, slug, description, type, provider, original_url, playable_url,
      thumbnail_url, duration_seconds, category_id, channel_id, model_ids_json, tags_json,
      views, likes, is_featured, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)
  `).run(
    id,
    data.title,
    slug,
    data.description,
    data.type,
    data.provider,
    data.original_url,
    data.playable_url,
    data.thumbnail_url,
    data.duration_seconds,
    finalCategoryId,
    data.channel_id || '',
    JSON.stringify(data.model_ids),
    JSON.stringify(finalTags),
    data.is_featured ? 1 : 0,
    now,
    now
  );

  const createdRow = db.prepare('SELECT * FROM videos WHERE id = ?').get(id) as Record<string, unknown>;
  const [hydrated] = hydrateVideos([mapVideoRow(createdRow)]);
  res.status(201).json(hydrated);
});

app.put('/api/admin/videos/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const existing = db.prepare('SELECT * FROM videos WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }

  const parsed = videoWriteSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid video update.' });
    return;
  }

  const current = mapVideoRow(existing);
  const patch = parsed.data;
  const nextType = patch.type ?? current.type;
  const nextOriginal = patch.original_url ?? current.original_url;
  const nextPlayable = patch.playable_url ?? current.playable_url;

  const ads = getAdSettings();
  if (
    nextType === 'short' &&
    ads.block_youtube_shorts &&
    (isYouTubeUrl(nextOriginal) || isYouTubeUrl(nextPlayable))
  ) {
    res.status(400).json({
      error: 'YouTube URLs are blocked for Shorts in Ad & Platform Settings.',
    });
    return;
  }

  const nextTitle = patch.title ?? current.title;
  const nextSlug = patch.title ? uniqueSlug('videos', patch.title, id) : current.slug;
  const nextCategoryId = patch.category_id !== undefined ? patch.category_id : current.category_id;
  const nextChannelId = patch.channel_id !== undefined ? patch.channel_id : (current.channel_id || '');

  if (nextCategoryId) {
    const catExists = db.prepare('SELECT id FROM categories WHERE id = ?').get(nextCategoryId);
    if (!catExists) {
      res.status(400).json({ error: 'Selected category does not exist.' });
      return;
    }
  }

  let nextTags = patch.tags !== undefined ? normalizeTagList(patch.tags) : (current.tags || []);
  let resolvedCategoryId = nextCategoryId;
  if (patch.tags !== undefined && nextTags.length > 0) {
    const synced = syncVideoTagsToCategories(nextTags);
    nextTags = synced.normalizedTags;
    if (!resolvedCategoryId && synced.primaryCategoryId) {
      resolvedCategoryId = synced.primaryCategoryId;
    }
  }

  db.prepare(`
    UPDATE videos SET
      title = ?, slug = ?, description = ?, type = ?, provider = ?,
      original_url = ?, playable_url = ?, thumbnail_url = ?,
      duration_seconds = ?, category_id = ?, channel_id = ?, model_ids_json = ?, tags_json = ?,
      is_featured = ?, updated_at = ?
    WHERE id = ?
  `).run(
    nextTitle,
    nextSlug,
    patch.description ?? current.description,
    nextType,
    patch.provider ?? current.provider,
    nextOriginal,
    nextPlayable,
    patch.thumbnail_url ?? current.thumbnail_url,
    patch.duration_seconds ?? current.duration_seconds,
    resolvedCategoryId,
    nextChannelId,
    JSON.stringify(patch.model_ids ?? current.model_ids),
    JSON.stringify(nextTags),
    (patch.is_featured ?? current.is_featured) ? 1 : 0,
    new Date().toISOString(),
    id
  );

  const updatedRow = db.prepare('SELECT * FROM videos WHERE id = ?').get(id) as Record<string, unknown>;
  const [hydrated] = hydrateVideos([mapVideoRow(updatedRow)]);
  res.json(hydrated);
});

app.delete('/api/admin/videos/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const result = db.prepare('DELETE FROM videos WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Video not found.' });
    return;
  }
  res.json({ deleted: true, id });
});

app.post('/api/admin/categories', requireAdminAuth, (req, res) => {
  const parsed = categoryWriteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category.' });
    return;
  }
  const id = `cat-${crypto.randomUUID().slice(0, 8)}`;
  const slug = uniqueSlug('categories', parsed.data.slug || parsed.data.name);
  const now = new Date().toISOString();
  const thumbUrl = parsed.data.thumbnail_url || '';
  db.prepare(
    'INSERT INTO categories (id, name, slug, color, icon, thumbnail_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, parsed.data.name, slug, parsed.data.color, parsed.data.icon, thumbUrl, now);

  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({ ...mapCategoryRow(row), video_count: 0, total_views: 0 });
});

app.put('/api/admin/categories/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }
  const parsed = categoryWriteSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category update.' });
    return;
  }
  const nextName = parsed.data.name ?? String(existing.name);
  const nextSlug = uniqueSlug('categories', parsed.data.slug || nextName, id);
  const nextThumb =
    parsed.data.thumbnail_url !== undefined
      ? parsed.data.thumbnail_url
      : String(existing.thumbnail_url || '');
  db.prepare('UPDATE categories SET name = ?, slug = ?, color = ?, icon = ?, thumbnail_url = ? WHERE id = ?').run(
    nextName,
    nextSlug,
    parsed.data.color ?? String(existing.color),
    parsed.data.icon ?? String(existing.icon),
    nextThumb,
    id
  );
  const updated = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapCategoryRow(updated));
});

app.delete('/api/admin/categories/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const inUse = db.prepare('SELECT COUNT(*) AS count FROM videos WHERE category_id = ?').get(id) as {
    count: number;
  };
  if (inUse.count > 0) {
    res.status(409).json({
      error: `Cannot delete category while ${inUse.count} video(s) still reference it.`,
    });
    return;
  }
  const result = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }
  res.json({ deleted: true, id });
});

app.post('/api/admin/models', requireAdminAuth, (req, res) => {
  const parsed = modelWriteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid model profile.' });
    return;
  }
  const id = `mod-${crypto.randomUUID().slice(0, 8)}`;
  const slug = uniqueSlug('models', parsed.data.slug || parsed.data.name);
  const avatarUrl = parsed.data.avatar_url || `/api/avatars/${slug}.svg`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO models (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, parsed.data.name, slug, avatarUrl, parsed.data.bio, parsed.data.social_url, now);

  const row = db.prepare('SELECT * FROM models WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({ ...mapModelRow(row), video_count: 0, total_views: 0 });
});

app.post('/api/admin/channels', requireAdminAuth, (req, res) => {
  const parsed = modelWriteSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid channel profile.' });
    return;
  }
  const id = `ch-${crypto.randomUUID().slice(0, 8)}`;
  const slug = uniqueSlug('channels', parsed.data.slug || parsed.data.name);
  const avatarUrl = parsed.data.avatar_url || `/api/avatars/${slug}.svg`;
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO channels (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(id, parsed.data.name, slug, avatarUrl, parsed.data.bio, parsed.data.social_url, now);

  const row = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as Record<string, unknown>;
  res.status(201).json({ ...mapChannelRow(row), video_count: 0, total_views: 0 });
});

app.put('/api/admin/channels/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const existing = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  const parsed = modelWriteSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid channel update.' });
    return;
  }
  const nextName = parsed.data.name ?? String(existing.name);
  const nextSlug = uniqueSlug('channels', parsed.data.slug || nextName, id);
  db.prepare(
    'UPDATE channels SET name = ?, slug = ?, avatar_url = ?, bio = ?, social_url = ? WHERE id = ?'
  ).run(
    nextName,
    nextSlug,
    parsed.data.avatar_url ?? String(existing.avatar_url),
    parsed.data.bio ?? String(existing.bio),
    parsed.data.social_url ?? String(existing.social_url || ''),
    id
  );
  const updated = db.prepare('SELECT * FROM channels WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapChannelRow(updated));
});

app.delete('/api/admin/channels/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const result = db.prepare('DELETE FROM channels WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Channel not found.' });
    return;
  }
  db.prepare("UPDATE videos SET channel_id = '' WHERE channel_id = ?").run(id);
  res.json({ deleted: true, id });
});

app.put('/api/admin/models/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const existing = db.prepare('SELECT * FROM models WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Model not found.' });
    return;
  }
  const parsed = modelWriteSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid model update.' });
    return;
  }
  const nextName = parsed.data.name ?? String(existing.name);
  const nextSlug = uniqueSlug('models', parsed.data.slug || nextName, id);
  db.prepare(
    'UPDATE models SET name = ?, slug = ?, avatar_url = ?, bio = ?, social_url = ? WHERE id = ?'
  ).run(
    nextName,
    nextSlug,
    parsed.data.avatar_url ?? String(existing.avatar_url),
    parsed.data.bio ?? String(existing.bio),
    parsed.data.social_url ?? String(existing.social_url || ''),
    id
  );
  const updated = db.prepare('SELECT * FROM models WHERE id = ?').get(id) as Record<string, unknown>;
  res.json(mapModelRow(updated));
});

app.delete('/api/admin/models/:id', requireAdminAuth, (req, res) => {
  const id = String(req.params.id || '').trim();
  const result = db.prepare('DELETE FROM models WHERE id = ?').run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Model not found.' });
    return;
  }
  // Remove deleted model id from any videos' model_ids_json arrays
  const rows = db.prepare('SELECT id, model_ids_json FROM videos').all() as Array<{
    id: string;
    model_ids_json: string;
  }>;
  const updateStmt = db.prepare('UPDATE videos SET model_ids_json = ? WHERE id = ?');
  for (const row of rows) {
    try {
      const ids = JSON.parse(row.model_ids_json || '[]') as string[];
      if (ids.includes(id)) {
        updateStmt.run(JSON.stringify(ids.filter((x) => x !== id)), row.id);
      }
    } catch {
      // ignore malformed JSON
    }
  }
  res.json({ deleted: true, id });
});

app.put('/api/admin/ads/config', requireAdminAuth, (req, res) => {
  const parsed = adSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid ad configuration.' });
    return;
  }
  const d = parsed.data;
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE ad_settings SET
      native_enabled = ?,
      native_every_n = ?,
      native_ad_code = ?,
      popup_enabled = ?,
      popup_mode = ?,
      popup_url_or_code = ?,
      preroll_enabled = ?,
      preroll_skip_seconds = ?,
      preroll_type = ?,
      preroll_media_url = ?,
      preroll_click_url = ?,
      preroll_vast_code = ?,
      banner_under_player_enabled = ?,
      banner_under_player_code = ?,
      banner_footer_enabled = ?,
      banner_footer_code = ?,
      block_youtube_shorts = ?,
      shorts_vast_enabled = ?,
      shorts_vast_every_n = ?,
      shorts_vast_code = ?,
      interstitial_enabled = ?,
      interstitial_skip_seconds = ?,
      interstitial_code = ?,
      inpage_push_enabled = ?,
      inpage_push_code = ?,
      outstream_enabled = ?,
      outstream_code = ?,
      ibv_enabled = ?,
      ibv_code = ?,
      updated_at = ?
    WHERE id = 1
  `).run(
    d.native_enabled ? 1 : 0,
    d.native_every_n,
    d.native_ad_code,
    d.popup_enabled ? 1 : 0,
    d.popup_mode,
    d.popup_url_or_code,
    d.preroll_enabled ? 1 : 0,
    d.preroll_skip_seconds,
    d.preroll_type,
    d.preroll_media_url,
    d.preroll_click_url,
    d.preroll_vast_code,
    d.banner_under_player_enabled ? 1 : 0,
    d.banner_under_player_code,
    d.banner_footer_enabled ? 1 : 0,
    d.banner_footer_code,
    d.block_youtube_shorts ? 1 : 0,
    d.shorts_vast_enabled ? 1 : 0,
    d.shorts_vast_every_n,
    d.shorts_vast_code,
    d.interstitial_enabled ? 1 : 0,
    d.interstitial_skip_seconds,
    d.interstitial_code,
    d.inpage_push_enabled ? 1 : 0,
    d.inpage_push_code,
    d.outstream_enabled ? 1 : 0,
    d.outstream_code,
    d.ibv_enabled ? 1 : 0,
    d.ibv_code,
    now
  );

  res.json(getAdSettings());
});

// ---------- Public Contact & DMCA Inquiry Endpoint ----------
const contactSubmissionSchema = z.object({
  topic: z.enum(['general', 'dmca', 'advertising', 'bug']).default('general'),
  name: z.string().trim().min(2, 'Please enter your name (at least 2 characters).').max(100),
  email: z.string().trim().email('Please enter a valid email address.').max(160),
  reference_url: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .default('')
    .refine((u) => u === '' || isValidHttpsUrl(u, false), 'Reference URL must start with https://'),
  message: z
    .string()
    .trim()
    .min(10, 'Please provide at least 10 characters in your message.')
    .max(4000),
});

const contactRateMap = new Map<string, number[]>();
const CONTACT_RATE_WINDOW_MS = 10 * 60 * 1000;
const CONTACT_RATE_MAX = 5;

app.post('/api/contact', (req, res) => {
  const fwd = req.headers['x-forwarded-for'];
  const clientIp = (typeof fwd === 'string' ? fwd.split(',')[0]?.trim() : '') || req.ip || 'unknown';
  const nowMs = Date.now();

  const recent = (contactRateMap.get(clientIp) || []).filter((ts) => nowMs - ts < CONTACT_RATE_WINDOW_MS);
  if (recent.length >= CONTACT_RATE_MAX) {
    res.setHeader('Retry-After', '60');
    res.status(429).json({ error: 'Too many messages sent recently. Please try again in a few minutes.' });
    return;
  }

  const parsed = contactSubmissionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid form input.' });
    return;
  }

  const id = `msg-${crypto.randomUUID().slice(0, 12)}`;
  const d = parsed.data;
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO contact_messages (id, topic, name, email, reference_url, message, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
  ).run(id, d.topic, d.name, d.email, d.reference_url, d.message, createdAt);

  recent.push(nowMs);
  contactRateMap.set(clientIp, recent);
  if (contactRateMap.size > 500) {
    for (const [key, stamps] of contactRateMap) {
      const alive = stamps.filter((ts) => nowMs - ts < CONTACT_RATE_WINDOW_MS);
      if (alive.length === 0) contactRateMap.delete(key);
      else contactRateMap.set(key, alive);
    }
  }

  res.status(201).json({ id, status: 'received', created_at: createdAt });
});

// Unknown API routes return clean JSON 404
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

// ---------- Frontend Serving (Vite Dev Middleware or Static Dist) ----------

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';
const isApiOnly = process.env.API_ONLY === 'true';

async function startServer(): Promise<void> {
  await initDatabase();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (!isApiOnly && fs.existsSync(distDir)) {
      app.use(
        '/assets',
        express.static(path.join(distDir, 'assets'), {
          maxAge: '30d',
          immutable: true,
        })
      );
      app.use(
        express.static(distDir, {
          maxAge: '1h',
          setHeaders: (res, filePath) => {
            if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      app.get('/', (_req, res) => {
        res.json({
          service: 'KinoVault API',
          mode: 'api-only',
          status: 'ok',
          health: '/api/health',
        });
      });
      app.use((_req, res) => {
        res.status(404).json({ error: 'Not found. Frontend is hosted separately.' });
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    const status = getDatabaseStatus();
    console.log(`KinoVault server listening on http://localhost:${PORT} (db=${status.engine})`);
  });

  const shutdown = async () => {
    server.close();
    await closeDatabase();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown());
  process.once('SIGINT', () => void shutdown());
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
