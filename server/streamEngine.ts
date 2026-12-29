import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import { Readable } from 'node:stream';
import type { Request, Response } from 'express';
import {
  inferDirectStreamKind,
  isDummyMediaUrl,
  isExpiredSignedUrl,
  isPrivateOrLoopbackHost,
  isValidHttpsUrl,
  requiresRelayByUrl,
  resolveAbsoluteHttpsUrl,
} from '../shared/logic.ts';
import type { VideoProvider } from '../shared/types.ts';
import { db } from './db.ts';
import { extractUuidsFromText } from './browserSniffer.ts';
import { extractFikfapPostId, fastRefreshFikfapPost } from './fikfapFast.ts';
import { fastRefreshPornhatVideo, isPornhatVideoUrl } from './pornhatFast.ts';
import { safeFetchVideoMetadata } from './metaFetch.ts';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Ephemeral HMAC key kept strictly in process memory (never written to disk or client).
const STREAM_HMAC_KEY = crypto.randomBytes(32);
const STREAM_TOKEN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const MAX_PLAYLIST_BYTES = 2 * 1024 * 1024; // 2 MB cap on HLS playlists

function parsePositiveIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

const STREAM_MAX_CONCURRENT = parsePositiveIntEnv(process.env.STREAM_MAX_CONCURRENT, 64, 2, 500);
const STREAM_MAX_PER_IP = parsePositiveIntEnv(process.env.STREAM_MAX_PER_IP, 18, 1, 50);
const STREAM_RELAY_CHUNK_BYTES =
  parsePositiveIntEnv(process.env.STREAM_RELAY_CHUNK_MB, 4, 1, 32) * 1024 * 1024;
const STREAM_IDLE_TIMEOUT_MS = parsePositiveIntEnv(process.env.STREAM_IDLE_TIMEOUT_MS, 25_000, 5_000, 120_000);
const STREAM_PLAYLIST_CACHE_MAX = parsePositiveIntEnv(process.env.STREAM_PLAYLIST_CACHE_MAX, 120, 10, 1000);
const STREAM_REDIRECT_PUBLIC_SEGMENTS =
  String(process.env.STREAM_REDIRECT_PUBLIC_SEGMENTS || '').toLowerCase() === 'true';
const VOD_PLAYLIST_CACHE_TTL_MS = 45_000;
const LIVE_PLAYLIST_CACHE_TTL_MS = 4_000;

const ALLOWED_BINARY_EXT_RE = /\.(?:mp4|m4v|m4a|fmp4|cmfv|cmfa|webm|ts|m4s|m2ts|aac|mp3|ogg|ogv|m3u8)(?:\?|$|&|#)/i;

// Pure relay protection helpers (exported for unit tests)
export function capOpenEndedRangeHeader(
  rangeHeader: string | undefined,
  maxChunkBytes: number = STREAM_RELAY_CHUNK_BYTES
): string | undefined {
  if (!rangeHeader || typeof rangeHeader !== 'string') return undefined;
  const trimmed = rangeHeader.trim();
  const match = /^bytes=(\d*)-(\d*)$/.exec(trimmed);
  if (!match) return undefined;
  const [, startStr, endStr] = match;
  // Pass through explicit closed ranges and suffix ranges untouched
  if (endStr) return trimmed;
  if (!startStr) return undefined;
  const start = Number.parseInt(startStr, 10);
  if (!Number.isFinite(start) || start < 0) return undefined;
  const safeChunk = Math.max(64 * 1024, Math.floor(maxChunkBytes));
  const end = start + safeChunk - 1;
  return `bytes=${start}-${end}`;
}

export function detectVodPlaylist(manifestText: string): boolean {
  return /#EXT-X-ENDLIST\b|#EXT-X-PLAYLIST-TYPE\s*:\s*VOD\b/i.test(manifestText);
}

export function buildPlaylistCacheHeaders(isVod: boolean): string {
  return isVod ? 'private, max-age=30' : 'private, max-age=2';
}

export function buildSegmentCacheHeaders(isSignedToken: boolean): string {
  return isSignedToken ? 'private, max-age=300, immutable' : 'private, max-age=60';
}

export interface RelayAcquireResult {
  allowed: boolean;
  reason?: 'global' | 'client';
  release: () => void;
}

export function createRelayLimiter(maxGlobal: number, maxPerClient: number) {
  const safeGlobal = Math.max(1, Math.floor(maxGlobal));
  const safePerClient = Math.max(1, Math.floor(maxPerClient));
  let activeGlobal = 0;
  const activeByClient = new Map<string, number>();

  return {
    acquire(clientKey: string): RelayAcquireResult {
      const key = clientKey || 'unknown';
      const currentClient = activeByClient.get(key) || 0;
      if (activeGlobal >= safeGlobal) {
        return { allowed: false, reason: 'global', release: () => {} };
      }
      if (currentClient >= safePerClient) {
        return { allowed: false, reason: 'client', release: () => {} };
      }

      activeGlobal += 1;
      activeByClient.set(key, currentClient + 1);

      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        activeGlobal = Math.max(0, activeGlobal - 1);
        const next = (activeByClient.get(key) || 1) - 1;
        if (next <= 0) {
          activeByClient.delete(key);
        } else {
          activeByClient.set(key, next);
        }
      };

      return { allowed: true, release };
    },
    getStats() {
      return {
        activeGlobal,
        activeClients: activeByClient.size,
        maxGlobal: safeGlobal,
        maxPerClient: safePerClient,
      };
    },
  };
}

export interface CachedPlaylistEntry {
  body: string;
  isVod: boolean;
  expiresAt: number;
}

export function createPlaylistCache(maxEntries: number) {
  const safeMax = Math.max(1, Math.floor(maxEntries));
  const entries = new Map<string, CachedPlaylistEntry>();

  return {
    get(key: string, nowMs: number = Date.now()): CachedPlaylistEntry | null {
      const hit = entries.get(key);
      if (!hit) return null;
      if (nowMs >= hit.expiresAt) {
        entries.delete(key);
        return null;
      }
      // Refresh LRU position
      entries.delete(key);
      entries.set(key, hit);
      return hit;
    },
    set(key: string, body: string, isVod: boolean, ttlMs: number, nowMs: number = Date.now()): void {
      if (ttlMs <= 0) return;
      if (entries.has(key)) entries.delete(key);
      while (entries.size >= safeMax) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }
      entries.set(key, {
        body,
        isVod,
        expiresAt: nowMs + ttlMs,
      });
    },
    get size(): number {
      return entries.size;
    },
    clear(): void {
      entries.clear();
    },
  };
}

const relayLimiter = createRelayLimiter(STREAM_MAX_CONCURRENT, STREAM_MAX_PER_IP);
const playlistCache = createPlaylistCache(STREAM_PLAYLIST_CACHE_MAX);
const inFlightPlaylists = new Map<
  string,
  Promise<{ rewritten: string; isVod: boolean; finalUrl: string; cacheable: boolean }>
>();
const inFlightResolves = new Map<string, Promise<ResolvedStreamInfo>>();
const recentResolveResults = new Map<string, { info: ResolvedStreamInfo; expiresAt: number }>();
const RECENT_RESOLVE_TTL_MS = 15_000;
let playlistCacheHits = 0;
let playlistCacheMisses = 0;
let rejectedGlobalCount = 0;
let rejectedClientCount = 0;

export function getStreamRelayStats() {
  return {
    ...relayLimiter.getStats(),
    cachedPlaylists: playlistCache.size,
    inFlightPlaylists: inFlightPlaylists.size,
    playlistCacheHits,
    playlistCacheMisses,
    rejectedGlobalCount,
    rejectedClientCount,
    chunkBytes: STREAM_RELAY_CHUNK_BYTES,
    idleTimeoutMs: STREAM_IDLE_TIMEOUT_MS,
  };
}

function getClientKey(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  const firstFwd = typeof fwd === 'string' ? fwd.split(',')[0]?.trim() : '';
  return firstFwd || req.ip || req.socket?.remoteAddress || 'unknown';
}

interface StreamTokenPayload {
  vid: string;
  url: string;
  ref: string;
  exp: number;
}

export interface StoredVideoStreamRow {
  id: string;
  slug: string;
  type: 'video' | 'short';
  provider: VideoProvider;
  original_url: string;
  playable_url: string;
  duration_seconds: number;
  thumbnail_url: string;
}

export interface ResolvedStreamInfo {
  id: string;
  provider: VideoProvider;
  playable_url: string;
  original_url: string;
  stream_url: string | null;
  direct_kind: 'mp4' | 'hls' | null;
  duration_seconds: number;
  refreshed: boolean;
  embed_status: 'playable_direct' | 'playable_embed' | 'embed_blocked' | 'unknown';
  stream_note: string;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export function signStreamToken(payload: StreamTokenPayload): string {
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', STREAM_HMAC_KEY).update(body).digest());
  return `${body}.${sig}`;
}

export function verifyStreamToken(token: string, expectedVideoId: string): StreamTokenPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', STREAM_HMAC_KEY).update(body).digest()
  );
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(base64UrlDecode(body).toString('utf8')) as StreamTokenPayload;
    if (
      !parsed ||
      typeof parsed.vid !== 'string' ||
      typeof parsed.url !== 'string' ||
      typeof parsed.ref !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (parsed.vid !== expectedVideoId) return null;
    if (Date.now() > parsed.exp) return null;
    if (!isValidHttpsUrl(parsed.url)) return null;
    return parsed;
  } catch {
    return null;
  }
}

const publicDnsCache = new Map<string, number>();
const PUBLIC_DNS_CACHE_TTL_MS = 60_000;
const PUBLIC_DNS_CACHE_MAX = 200;

async function assertPublicDnsStrict(hostname: string): Promise<void> {
  if (isPrivateOrLoopbackHost(hostname)) {
    throw new Error('Blocked private or loopback host.');
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrLoopbackHost(hostname)) {
      throw new Error('Blocked non-public IP address.');
    }
    return;
  }
  const key = hostname.toLowerCase();
  const cachedExp = publicDnsCache.get(key);
  if (cachedExp && Date.now() < cachedExp) {
    return;
  }
  const records = await dns.lookup(hostname, { all: true });
  if (!records.length) {
    throw new Error('Unable to resolve remote media host.');
  }
  for (const rec of records) {
    if (isPrivateOrLoopbackHost(rec.address)) {
      throw new Error('Host resolves to a restricted network address.');
    }
  }
  if (publicDnsCache.size >= PUBLIC_DNS_CACHE_MAX) {
    const oldest = publicDnsCache.keys().next().value;
    if (oldest !== undefined) publicDnsCache.delete(oldest);
  }
  publicDnsCache.set(key, Date.now() + PUBLIC_DNS_CACHE_TTL_MS);
}

async function safeFetchMediaWithRedirects(
  initialUrl: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  method: 'GET' | 'HEAD' = 'GET',
  maxRedirects: number = 4
): Promise<{ response: globalThis.Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isValidHttpsUrl(currentUrl)) {
      throw new Error('Media target must use https://.');
    }
    const parsed = new URL(currentUrl);
    await assertPublicDnsStrict(parsed.hostname);

    const response = await fetch(currentUrl, {
      method,
      redirect: 'manual',
      signal,
      headers,
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location || hop === maxRedirects) {
        throw new Error('Too many redirects from media origin.');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      if (!isValidHttpsUrl(nextUrl)) {
        throw new Error('Redirect target must use https://.');
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Exceeded redirect limit.');
}

function getOriginReferer(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    return `${parsed.protocol}//${parsed.host}/`;
  } catch {
    return '';
  }
}

export function isLikelyHlsManifest(contentType: string, targetUrl: string, headText?: string): boolean {
  const ct = contentType.toLowerCase();
  if (ct.includes('application/vnd.apple.mpegurl') || ct.includes('application/x-mpegurl') || ct.includes('audio/mpegurl')) {
    return true;
  }
  if (/\.m3u8(?:\?|$|&|#)/i.test(targetUrl)) {
    return true;
  }
  if (headText && headText.trimStart().startsWith('#EXTM3U')) {
    return true;
  }
  return false;
}

export function isAllowedMediaContentType(contentType: string, targetUrl: string): boolean {
  const ct = contentType.toLowerCase().split(';')[0].trim();
  if (!ct) return ALLOWED_BINARY_EXT_RE.test(targetUrl);
  if (ct.startsWith('video/') || ct.startsWith('audio/')) return true;
  if (
    ct === 'application/vnd.apple.mpegurl' ||
    ct === 'application/x-mpegurl' ||
    ct === 'audio/mpegurl'
  ) {
    return true;
  }
  if (ct === 'application/octet-stream' || ct === 'binary/octet-stream') {
    return ALLOWED_BINARY_EXT_RE.test(targetUrl);
  }
  return false;
}

function buildTokenizedProxyUrl(videoId: string, absoluteUrl: string, referer: string): string {
  const token = signStreamToken({
    vid: videoId,
    url: absoluteUrl,
    ref: referer,
    exp: Date.now() + STREAM_TOKEN_TTL_MS,
  });
  return `/api/videos/${encodeURIComponent(videoId)}/stream?token=${encodeURIComponent(token)}`;
}

/**
 * Rewrites relative/absolute segment, variant playlist, and URI="..." entries inside an HLS playlist
 * into HMAC-signed URLs bound strictly to this catalog video ID.
 * When redirectPublicSegments is enabled, non-token public binary segments bypass the Node.js relay.
 */
export function rewriteHlsPlaylist(
  manifestText: string,
  baseUrl: string,
  videoId: string,
  referer: string,
  options: { redirectPublicSegments?: boolean } = {}
): string {
  const redirectPublic = options.redirectPublicSegments ?? false;
  const shouldKeepDirect = (absUrl: string) =>
    redirectPublic && !/\.m3u8(?:\?|$|&|#)/i.test(absUrl) && !requiresRelayByUrl(absUrl);

  const lines = manifestText.split(/\r?\n/);
  const out: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push(rawLine);
      continue;
    }

    if (trimmed.startsWith('#')) {
      // Rewrite URI="..." inside #EXT-X-KEY, #EXT-X-MAP, #EXT-X-MEDIA, #EXT-X-I-FRAME-STREAM-INF, etc.
      const rewrittenTag = rawLine.replace(/URI=(["'])([^"']+)\1/gi, (full, quote, rawUri) => {
        const abs = resolveAbsoluteHttpsUrl(rawUri, baseUrl);
        if (!abs) return full;
        if (shouldKeepDirect(abs)) return `URI=${quote}${abs}${quote}`;
        return `URI=${quote}${buildTokenizedProxyUrl(videoId, abs, referer)}${quote}`;
      });
      out.push(rewrittenTag);
      continue;
    }

    // Non-comment line is a segment or variant playlist URI
    const abs = resolveAbsoluteHttpsUrl(trimmed, baseUrl);
    if (abs) {
      out.push(shouldKeepDirect(abs) ? abs : buildTokenizedProxyUrl(videoId, abs, referer));
    } else {
      out.push(rawLine);
    }
  }

  return out.join('\n');
}

export async function resolveCatalogVideoStream(
  row: StoredVideoStreamRow,
  options: { forceRefresh?: boolean } = {}
): Promise<ResolvedStreamInfo> {
  const currentKind =
    row.provider === 'mp4' || row.provider === 'hls'
      ? row.provider
      : inferDirectStreamKind(row.playable_url);

  const looksLikeStaleHtmlUrl =
    !inferDirectStreamKind(row.playable_url) &&
    (row.playable_url === row.original_url ||
      row.provider === 'hls' ||
      row.provider === 'mp4' ||
      row.provider === 'streamable');

  const isStaleOrDummy =
    isDummyMediaUrl(row.playable_url) || isExpiredSignedUrl(row.playable_url);

  const needsFetch =
    Boolean(options.forceRefresh) ||
    looksLikeStaleHtmlUrl ||
    isStaleOrDummy ||
    !isValidHttpsUrl(row.playable_url);

  if (!needsFetch) {
    return {
      id: row.id,
      provider: row.provider,
      playable_url: row.playable_url,
      original_url: row.original_url,
      stream_url: currentKind ? `/api/videos/${encodeURIComponent(row.id)}/stream` : null,
      direct_kind: currentKind,
      duration_seconds: row.duration_seconds,
      refreshed: false,
      embed_status: currentKind ? 'playable_direct' : 'playable_embed',
      stream_note: currentKind
        ? `Direct ${currentKind.toUpperCase()} stream ready.`
        : 'Using official embed player.',
    };
  }

  // Coalesce concurrent resolutions for the same video and avoid hammering origin within a short window
  const recent = recentResolveResults.get(row.id);
  if (recent && Date.now() < recent.expiresAt) {
    return recent.info;
  }
  const existingPromise = inFlightResolves.get(row.id);
  if (existingPromise) {
    return existingPromise;
  }

  const resolveTask = (async (): Promise<ResolvedStreamInfo> => {
  try {
    // Fast path: refresh expired Fikfap Shorts in ~300ms using cached anonymous session headers
    if (extractFikfapPostId(row.original_url)) {
      const fast = await fastRefreshFikfapPost(row.original_url);
      if (fast && isValidHttpsUrl(fast.playable_url)) {
        const fastDuration =
          row.duration_seconds > 0 ? row.duration_seconds : Math.max(0, fast.duration_seconds || 0);
        const fastKind = inferDirectStreamKind(fast.playable_url) || 'hls';
        if (
          fast.playable_url !== row.playable_url ||
          row.provider !== fastKind ||
          fastDuration !== row.duration_seconds
        ) {
          db.prepare(
            'UPDATE videos SET playable_url = ?, provider = ?, duration_seconds = ?, updated_at = ? WHERE id = ?'
          ).run(fast.playable_url, fastKind, fastDuration, new Date().toISOString(), row.id);
        }
        return {
          id: row.id,
          provider: fastKind,
          playable_url: fast.playable_url,
          original_url: row.original_url,
          stream_url: `/api/videos/${encodeURIComponent(row.id)}/stream`,
          direct_kind: fastKind,
          duration_seconds: fastDuration,
          refreshed: true,
          embed_status: 'playable_direct',
          stream_note: 'Direct HLS stream refreshed quickly.',
        };
      }
    }

    // Fast path: refresh expired Pornhat long videos in ~180-950ms (zero Chromium, zero avatar lookups)
    if (isPornhatVideoUrl(row.original_url)) {
      const fastPh = await fastRefreshPornhatVideo(row.id, row.original_url, row.thumbnail_url);
      if (fastPh && isValidHttpsUrl(fastPh.playable_url)) {
        if (fastPh.playable_url !== row.playable_url || row.provider !== fastPh.kind) {
          db.prepare(
            'UPDATE videos SET playable_url = ?, provider = ?, updated_at = ? WHERE id = ?'
          ).run(fastPh.playable_url, fastPh.kind, new Date().toISOString(), row.id);
        }
        return {
          id: row.id,
          provider: fastPh.kind,
          playable_url: fastPh.playable_url,
          original_url: row.original_url,
          stream_url: `/api/videos/${encodeURIComponent(row.id)}/stream`,
          direct_kind: fastPh.kind,
          duration_seconds: row.duration_seconds,
          refreshed: true,
          embed_status: 'playable_direct',
          stream_note: `Direct ${fastPh.kind.toUpperCase()} stream refreshed quickly.`,
        };
      }
    }

    const meta = await safeFetchVideoMetadata(row.original_url, {
      contentType: row.type,
      blockYouTubeShorts: false,
      expectedThumbnailUrl: row.thumbnail_url,
    });

    const thumbUuids = extractUuidsFromText(row.thumbnail_url);
    const streamUuids = extractUuidsFromText(meta.playable_url);
    const hasUuidConflict =
      thumbUuids.length > 0 &&
      streamUuids.length > 0 &&
      !streamUuids.some((u) => thumbUuids.includes(u));

    if (hasUuidConflict) {
      return {
        id: row.id,
        provider: row.provider,
        playable_url: row.original_url,
        original_url: row.original_url,
        stream_url: null,
        direct_kind: null,
        duration_seconds: row.duration_seconds,
        refreshed: false,
        embed_status: 'unknown',
        stream_note: 'Could not verify an exact stream matching this video thumbnail. Please retry or paste the direct stream link.',
      };
    }

    const newKind =
      meta.provider === 'mp4' || meta.provider === 'hls'
        ? meta.provider
        : inferDirectStreamKind(meta.playable_url);

    const newPlayableUrl = meta.playable_url;
    const newDuration =
      row.duration_seconds > 0 ? row.duration_seconds : Math.max(0, meta.duration_seconds || 0);
    const shouldPersist =
      isValidHttpsUrl(newPlayableUrl) &&
      (newPlayableUrl !== row.playable_url ||
        meta.provider !== row.provider ||
        newDuration !== row.duration_seconds);

    if (shouldPersist) {
      db.prepare(
        'UPDATE videos SET playable_url = ?, provider = ?, duration_seconds = ?, updated_at = ? WHERE id = ?'
      ).run(newPlayableUrl, meta.provider, newDuration, new Date().toISOString(), row.id);
    }

    return {
      id: row.id,
      provider: meta.provider,
      playable_url: newPlayableUrl,
      original_url: row.original_url,
      stream_url: newKind ? `/api/videos/${encodeURIComponent(row.id)}/stream` : null,
      direct_kind: newKind,
      duration_seconds: newDuration,
      refreshed: true,
      embed_status: meta.embed_status || 'unknown',
      stream_note: meta.stream_note || '',
    };
  } catch (err) {
    return {
      id: row.id,
      provider: row.provider,
      playable_url: row.playable_url,
      original_url: row.original_url,
      stream_url: currentKind && inferDirectStreamKind(row.playable_url)
        ? `/api/videos/${encodeURIComponent(row.id)}/stream`
        : null,
      direct_kind: inferDirectStreamKind(row.playable_url),
      duration_seconds: row.duration_seconds,
      refreshed: false,
      embed_status: 'unknown',
      stream_note: err instanceof Error ? err.message : 'Unable to refresh stream from origin.',
    };
  }
  })();

  inFlightResolves.set(row.id, resolveTask);
  try {
    const info = await resolveTask;
    // Briefly cache the result so parallel /resolve-stream + /stream requests never re-scrape origin
    if (recentResolveResults.size >= 300) {
      const oldest = recentResolveResults.keys().next().value;
      if (oldest !== undefined) recentResolveResults.delete(oldest);
    }
    recentResolveResults.set(row.id, {
      info,
      expiresAt: Date.now() + RECENT_RESOLVE_TTL_MS,
    });
    return info;
  } finally {
    inFlightResolves.delete(row.id);
  }
}

async function readBytesCapped(response: globalThis.Response, maxBytes: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) {
    const ab = await response.arrayBuffer();
    return Buffer.from(ab.slice(0, maxBytes));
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
          await reader.cancel();
          throw new Error('Upstream playlist exceeds allowed size limit.');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export async function handleCatalogStreamRelay(
  req: Request,
  res: Response,
  row: StoredVideoStreamRow
): Promise<void> {
  const tokenParam = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const wantDirectRedirect =
    req.query.redirect === '1' || req.query.redirect === 'true' || req.query.direct === '1';
  let targetUrl = '';
  let referer = getOriginReferer(row.original_url);

  if (tokenParam) {
    const verified = verifyStreamToken(tokenParam, row.id);
    if (!verified) {
      res.status(403).json({ error: 'Invalid or expired stream segment token.' });
      return;
    }
    targetUrl = verified.url;
    referer = verified.ref || referer;
  } else {
    // Auto-resolve stale HTML URLs, dummy assets, or expired signed links right before relaying
    const directKind = inferDirectStreamKind(row.playable_url);
    const shouldRefresh =
      !directKind || isDummyMediaUrl(row.playable_url) || isExpiredSignedUrl(row.playable_url);
    if (shouldRefresh) {
      const resolved = await resolveCatalogVideoStream(row, { forceRefresh: true });
      if (!resolved.direct_kind || !isValidHttpsUrl(resolved.playable_url)) {
        res.status(422).json({
          error:
            resolved.stream_note ||
            'Origin website did not expose a direct playable stream (may require login or block automated access).',
        });
        return;
      }
      targetUrl = resolved.playable_url;
    } else {
      targetUrl = row.playable_url;
    }
  }

  if (!isValidHttpsUrl(targetUrl)) {
    res.status(400).json({ error: 'Invalid stream URL.' });
    return;
  }

  // Optional direct CDN redirect fast path so heavy bytes never touch Node.js
  if (wantDirectRedirect && !tokenParam && !requiresRelayByUrl(targetUrl)) {
    res.setHeader('Cache-Control', 'private, max-age=30');
    res.redirect(302, targetUrl);
    return;
  }

  const method = req.method === 'HEAD' ? 'HEAD' : 'GET';
  const playlistCacheKey = `${row.id}|${targetUrl}|${referer}`;

  // Fast path: serve cached rewritten HLS manifest without consuming a relay slot or hitting origin
  if (method === 'GET' && /\.m3u8(?:\?|$|&|#)/i.test(targetUrl)) {
    const cached = playlistCache.get(playlistCacheKey);
    if (cached) {
      playlistCacheHits += 1;
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', buildPlaylistCacheHeaders(cached.isVod));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Relay-Cache', 'HIT');
      res.status(200).send(cached.body);
      return;
    }
    const pending = inFlightPlaylists.get(playlistCacheKey);
    if (pending) {
      playlistCacheHits += 1;
      try {
        const shared = await pending;
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', buildPlaylistCacheHeaders(shared.isVod));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Relay-Cache', 'COALESCED');
        res.status(200).send(shared.rewritten);
        return;
      } catch (err) {
        if (!res.headersSent) {
          res.status(502).json({
            error: err instanceof Error ? err.message : 'Failed to fetch HLS playlist.',
          });
        }
        return;
      }
    }
  }

  // Enforce global & per-client relay concurrency caps to prevent bandwidth/memory exhaustion
  const lease = relayLimiter.acquire(getClientKey(req));
  if (!lease.allowed) {
    if (lease.reason === 'global') rejectedGlobalCount += 1;
    else rejectedClientCount += 1;
    res.setHeader('Retry-After', '2');
    res.setHeader('Cache-Control', 'no-store');
    res.status(lease.reason === 'global' ? 503 : 429).json({
      error:
        lease.reason === 'global'
          ? 'Stream relay is temporarily at capacity. Please retry in a moment.'
          : 'Too many simultaneous stream connections from this device. Please retry shortly.',
    });
    return;
  }

  const controller = new AbortController();
  let idleTimer: ReturnType<typeof setTimeout> | null = setTimeout(
    () => controller.abort(),
    30_000
  );
  const resetIdleTimer = (ms: number = STREAM_IDLE_TIMEOUT_MS) => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), ms);
  };
  const clearIdleTimer = () => {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  let activeNodeStream: Readable | null = null;
  let released = false;
  const finishRelay = () => {
    if (released) return;
    released = true;
    clearIdleTimer();
    if (activeNodeStream && !activeNodeStream.destroyed) {
      activeNodeStream.destroy();
    }
    lease.release();
  };

  const onResClose = () => {
    if (!res.writableEnded) {
      controller.abort();
    }
    finishRelay();
  };
  res.once('close', onResClose);

  try {
    const upstreamHeaders: Record<string, string> = {
      'User-Agent': BROWSER_UA,
      Accept: '*/*',
    };
    if (referer && isValidHttpsUrl(referer)) {
      upstreamHeaders.Referer = referer;
      try {
        upstreamHeaders.Origin = new URL(referer).origin;
      } catch {
        // ignore bad origin
      }
    }
    const rawRange = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const boundedRange = capOpenEndedRangeHeader(rawRange, STREAM_RELAY_CHUNK_BYTES);
    if (boundedRange) {
      upstreamHeaders.Range = boundedRange;
    }

    let { response, finalUrl } = await safeFetchMediaWithRedirects(
      targetUrl,
      upstreamHeaders,
      controller.signal,
      method
    );

    // Some CDNs reject mismatched Origin/Referer headers with 401/403/500; retry once without Origin/Referer
    if (
      (response.status === 403 || response.status === 401 || response.status === 500) &&
      (upstreamHeaders.Referer || upstreamHeaders.Origin)
    ) {
      await response.body?.cancel().catch(() => {});
      const retryHeaders: Record<string, string> = {
        'User-Agent': BROWSER_UA,
        Accept: '*/*',
      };
      if (upstreamHeaders.Range) retryHeaders.Range = upstreamHeaders.Range;
      const retryRes = await safeFetchMediaWithRedirects(finalUrl, retryHeaders, controller.signal, method);
      response = retryRes.response;
      finalUrl = retryRes.finalUrl;
    }

    // If root video URL returned 404/410/403 (e.g. missing trailing slash or expired signed token), auto-heal once!
    if (!tokenParam && (response.status === 404 || response.status === 410 || response.status === 403)) {
      await response.body?.cancel().catch(() => {});
      const healed = await resolveCatalogVideoStream(row, { forceRefresh: true });
      if (healed.direct_kind && isValidHttpsUrl(healed.playable_url) && healed.playable_url !== targetUrl) {
        const healHeaders: Record<string, string> = {
          'User-Agent': BROWSER_UA,
          Accept: '*/*',
        };
        if (referer && isValidHttpsUrl(referer)) healHeaders.Referer = referer;
        if (upstreamHeaders.Range) healHeaders.Range = upstreamHeaders.Range;
        const healRes = await safeFetchMediaWithRedirects(
          healed.playable_url,
          healHeaders,
          controller.signal,
          method
        );
        response = healRes.response;
        finalUrl = healRes.finalUrl;
      }
    }

    if (!response.ok && response.status !== 206) {
      await response.body?.cancel().catch(() => {});
      res.status(response.status === 404 ? 404 : 502).json({
        error: `Upstream media host returned HTTP ${response.status}.`,
      });
      return;
    }

    const contentType = response.headers.get('content-type') || '';
    const isHls = isLikelyHlsManifest(contentType, finalUrl);

    if (isHls) {
      if (method === 'HEAD') {
        await response.body?.cancel().catch(() => {});
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'private, max-age=5');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.status(200).end();
        return;
      }

      playlistCacheMisses += 1;
      const manifestPromise = (async () => {
        const rawBuf = await readBytesCapped(response, MAX_PLAYLIST_BYTES);
        const text = rawBuf.toString('utf8');
        if (!text.trimStart().startsWith('#EXTM3U')) {
          throw new Error('Upstream URL did not return a valid HLS playlist.');
        }
        const isVod = detectVodPlaylist(text);
        const rewritten = rewriteHlsPlaylist(text, finalUrl, row.id, referer || getOriginReferer(finalUrl), {
          redirectPublicSegments: STREAM_REDIRECT_PUBLIC_SEGMENTS,
        });
        const nearExpiry = isExpiredSignedUrl(finalUrl, Math.floor(Date.now() / 1000) + 60);
        const cacheable = !nearExpiry;
        if (cacheable) {
          playlistCache.set(
            playlistCacheKey,
            rewritten,
            isVod,
            isVod ? VOD_PLAYLIST_CACHE_TTL_MS : LIVE_PLAYLIST_CACHE_TTL_MS
          );
        }
        return { rewritten, isVod, finalUrl, cacheable };
      })();

      inFlightPlaylists.set(playlistCacheKey, manifestPromise);
      try {
        const result = await manifestPromise;
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', buildPlaylistCacheHeaders(result.isVod));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Relay-Cache', 'MISS');
        res.status(200).send(result.rewritten);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Invalid HLS playlist.';
        res.status(msg.includes('valid HLS') ? 415 : 502).json({ error: msg });
      } finally {
        inFlightPlaylists.delete(playlistCacheKey);
      }
      return;
    }

    if (!isAllowedMediaContentType(contentType, finalUrl)) {
      await response.body?.cancel().catch(() => {});
      res.status(415).json({
        error: 'Upstream resource is not a playable video/audio stream.',
      });
      return;
    }

    // Stream binary video/audio/segment directly without buffering to disk or RAM
    const safeCt = contentType.split(';')[0].trim() ||
      (/\.ts(?:\?|$)/i.test(finalUrl) ? 'video/mp2t' : 'video/mp4');
    res.setHeader('Content-Type', safeCt);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', buildSegmentCacheHeaders(Boolean(tokenParam)));
    res.setHeader('Accept-Ranges', 'bytes');

    const contentLength = response.headers.get('content-length');
    if (contentLength && /^\d+$/.test(contentLength)) {
      res.setHeader('Content-Length', contentLength);
    }
    const contentRange = response.headers.get('content-range');
    if (contentRange) {
      res.setHeader('Content-Range', contentRange);
    }

    res.status(response.status === 206 ? 206 : 200);

    if (method === 'HEAD' || !response.body) {
      res.end();
      return;
    }

    // Rolling idle timeout protects relay slots against stalled upstream sockets
    resetIdleTimer(STREAM_IDLE_TIMEOUT_MS);
    const nodeStream = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
    activeNodeStream = nodeStream;

    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      nodeStream.on('data', () => resetIdleTimer(STREAM_IDLE_TIMEOUT_MS));
      nodeStream.once('end', done);
      nodeStream.once('close', done);
      nodeStream.once('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.destroy();
        }
        done();
      });
      res.once('finish', done);
      res.once('error', () => {
        nodeStream.destroy();
        done();
      });
      nodeStream.pipe(res);
    });
  } catch (err) {
    if (res.destroyed || controller.signal.aborted) {
      if (!res.headersSent) res.end();
      return;
    }
    if (!res.headersSent) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to relay video stream.',
      });
    } else {
      res.destroy();
    }
  } finally {
    res.off('close', onResClose);
    finishRelay();
  }
}
