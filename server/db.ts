import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { hashPassword } from './auth.ts';
import { extractMutatedTable, MongoMirror } from './mongoMirror.ts';
import { isJunkCreatorName } from '../shared/logic.ts';
import type { AdSettings, Category, Channel, CreatorModel, Video, VideoProvider, VideoType } from '../shared/types.ts';

const DB_PATH = path.resolve(process.cwd(), process.env.DATABASE_URL || './data/kinovault.db');
const MONGODB_URI = (process.env.MONGODB_URI || '').trim();
const MONGODB_DB_NAME = (process.env.MONGODB_DB_NAME || 'kinovault').trim() || 'kinovault';
const USE_MONGODB = MONGODB_URI.length > 0;

if (!USE_MONGODB) {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
}

const rawDb = new DatabaseSync(USE_MONGODB ? ':memory:' : DB_PATH);
let mongoMirror: MongoMirror | null = USE_MONGODB ? new MongoMirror(MONGODB_URI, MONGODB_DB_NAME) : null;
let mongoHydrated = false;
let mongoFallbackActive = false;

/**
 * Proxied DatabaseSync export: keeps all existing synchronous query code intact
 * while automatically persisting every INSERT/UPDATE/DELETE to MongoDB Atlas
 * whenever MONGODB_URI is configured.
 */
export const db: DatabaseSync = new Proxy(rawDb, {
  get(target, prop, receiver) {
    if (prop === 'prepare') {
      return (sql: string): StatementSync => {
        const stmt = target.prepare(sql);
        if (!mongoMirror) return stmt;
        const mutatedTable = extractMutatedTable(sql);
        if (!mutatedTable) return stmt;
        return new Proxy(stmt, {
          get(sTarget, sProp, sReceiver) {
            if (sProp === 'run') {
              return (...args: unknown[]) => {
                const res = (sTarget.run as (...a: unknown[]) => ReturnType<StatementSync['run']>)(
                  ...args
                );
                if (mongoHydrated && mongoMirror) {
                  mongoMirror.scheduleTableSync(mutatedTable);
                }
                return res;
              };
            }
            const val = Reflect.get(sTarget, sProp, sReceiver);
            return typeof val === 'function' ? val.bind(sTarget) : val;
          },
        });
      };
    }
    const val = Reflect.get(target, prop, receiver);
    return typeof val === 'function' ? val.bind(target) : val;
  },
});

// Pragmas for single-file snapshot safety & relational integrity
if (!USE_MONGODB) {
  rawDb.exec('PRAGMA journal_mode = DELETE;');
}
rawDb.exec('PRAGMA foreign_keys = ON;');

// Ensure existing databases have videos.channel_id before schema.sql creates its index
const existingVideosTable = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'videos'")
  .get() as { name: string } | undefined;
if (existingVideosTable) {
  const existingCols = db.prepare('PRAGMA table_info(videos)').all() as Array<{ name: string }>;
  if (!existingCols.some((c) => c.name === 'channel_id')) {
    db.exec("ALTER TABLE videos ADD COLUMN channel_id TEXT NOT NULL DEFAULT '';");
  }
  if (!existingCols.some((c) => c.name === 'tags_json')) {
    db.exec("ALTER TABLE videos ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';");
  }
  if (!existingCols.some((c) => c.name === 'search_hits')) {
    db.exec('ALTER TABLE videos ADD COLUMN search_hits INTEGER NOT NULL DEFAULT 0;');
  }
}
const existingCatTable = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'categories'")
  .get() as { name: string } | undefined;
if (existingCatTable) {
  const catCols = db.prepare('PRAGMA table_info(categories)').all() as Array<{ name: string }>;
  if (!catCols.some((c) => c.name === 'thumbnail_url')) {
    db.exec("ALTER TABLE categories ADD COLUMN thumbnail_url TEXT NOT NULL DEFAULT '';");
  }
}
const existingAdSettingsTable = db
  .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'ad_settings'")
  .get() as { name: string } | undefined;
if (existingAdSettingsTable) {
  const adCols = db.prepare('PRAGMA table_info(ad_settings)').all() as Array<{ name: string }>;
  if (!adCols.some((c) => c.name === 'shorts_vast_enabled')) {
    db.exec('ALTER TABLE ad_settings ADD COLUMN shorts_vast_enabled INTEGER NOT NULL DEFAULT 0;');
  }
  if (!adCols.some((c) => c.name === 'shorts_vast_every_n')) {
    db.exec('ALTER TABLE ad_settings ADD COLUMN shorts_vast_every_n INTEGER NOT NULL DEFAULT 4;');
  }
  if (!adCols.some((c) => c.name === 'shorts_vast_code')) {
    db.exec("ALTER TABLE ad_settings ADD COLUMN shorts_vast_code TEXT NOT NULL DEFAULT '';");
  }
  if (!adCols.some((c) => c.name === 'preroll_vast_code')) {
    db.exec("ALTER TABLE ad_settings ADD COLUMN preroll_vast_code TEXT NOT NULL DEFAULT '';");
  }
  if (!adCols.some((c) => c.name === 'interstitial_enabled')) {
    db.exec('ALTER TABLE ad_settings ADD COLUMN interstitial_enabled INTEGER NOT NULL DEFAULT 0;');
  }
  if (!adCols.some((c) => c.name === 'interstitial_skip_seconds')) {
    db.exec('ALTER TABLE ad_settings ADD COLUMN interstitial_skip_seconds INTEGER NOT NULL DEFAULT 5;');
  }
  if (!adCols.some((c) => c.name === 'interstitial_code')) {
    db.exec("ALTER TABLE ad_settings ADD COLUMN interstitial_code TEXT NOT NULL DEFAULT '';");
  }
  if (!adCols.some((c) => c.name === 'inpage_push_enabled')) {
    db.exec('ALTER TABLE ad_settings ADD COLUMN inpage_push_enabled INTEGER NOT NULL DEFAULT 0;');
  }
  if (!adCols.some((c) => c.name === 'inpage_push_code')) {
    db.exec("ALTER TABLE ad_settings ADD COLUMN inpage_push_code TEXT NOT NULL DEFAULT '';");
  }
  if (!adCols.some((c) => c.name === 'outstream_enabled')) {
    db.exec('ALTER TABLE ad_settings ADD COLUMN outstream_enabled INTEGER NOT NULL DEFAULT 0;');
  }
  if (!adCols.some((c) => c.name === 'outstream_code')) {
    db.exec("ALTER TABLE ad_settings ADD COLUMN outstream_code TEXT NOT NULL DEFAULT '';");
  }
  if (!adCols.some((c) => c.name === 'ibv_enabled')) {
    db.exec('ALTER TABLE ad_settings ADD COLUMN ibv_enabled INTEGER NOT NULL DEFAULT 0;');
  }
  if (!adCols.some((c) => c.name === 'ibv_code')) {
    db.exec("ALTER TABLE ad_settings ADD COLUMN ibv_code TEXT NOT NULL DEFAULT '';");
  }
}

// Load schema from db/schema.sql
const schemaPath = path.resolve(process.cwd(), 'db/schema.sql');
if (fs.existsSync(schemaPath)) {
  db.exec(fs.readFileSync(schemaPath, 'utf8'));
}

// One-time safe schema migration for existing SQLite databases:
// 1. Ensure channels table & videos.channel_id exist
// 2. Relax restrictive FK on videos.category_id so pre-seeded categories can be removed safely
// 3. Remove pre-seeded sample categories (categories are now auto-fetched from video links)
function migrateDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      avatar_url TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      social_url TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const cols = db.prepare('PRAGMA table_info(videos)').all() as Array<{ name: string }>;
  const hasChannelId = cols.some((c) => c.name === 'channel_id');
  const hasTagsJson = cols.some((c) => c.name === 'tags_json');
  const fks = db.prepare('PRAGMA foreign_key_list(videos)').all() as Array<{ table: string }>;
  const hasCategoryFk = fks.some((fk) => fk.table === 'categories');

  if (!hasChannelId || !hasTagsJson || hasCategoryFk) {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN TRANSACTION;');
    try {
      db.exec(`
        CREATE TABLE videos_new (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          description TEXT NOT NULL DEFAULT '',
          type TEXT NOT NULL CHECK (type IN ('video', 'short')) DEFAULT 'video',
          provider TEXT NOT NULL CHECK (
            provider IN ('mp4', 'hls', 'vimeo', 'dailymotion', 'archive', 'streamable', 'instagram', 'facebook', 'custom_embed')
          ) DEFAULT 'mp4',
          original_url TEXT NOT NULL,
          playable_url TEXT NOT NULL,
          thumbnail_url TEXT NOT NULL,
          duration_seconds INTEGER NOT NULL DEFAULT 0,
          category_id TEXT NOT NULL DEFAULT '',
          channel_id TEXT NOT NULL DEFAULT '',
          model_ids_json TEXT NOT NULL DEFAULT '[]',
          tags_json TEXT NOT NULL DEFAULT '[]',
          views INTEGER NOT NULL DEFAULT 0,
          likes INTEGER NOT NULL DEFAULT 0,
          is_featured INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      const channelExpr = hasChannelId ? "COALESCE(channel_id, '')" : "''";
      const tagsExpr = hasTagsJson ? "COALESCE(tags_json, '[]')" : "'[]'";
      db.exec(`
        INSERT INTO videos_new (
          id, title, slug, description, type, provider, original_url, playable_url,
          thumbnail_url, duration_seconds, category_id, channel_id, model_ids_json, tags_json,
          views, likes, is_featured, created_at, updated_at
        )
        SELECT
          id, title, slug, description, type, provider, original_url, playable_url,
          thumbnail_url, duration_seconds, COALESCE(category_id, ''), ${channelExpr}, model_ids_json, ${tagsExpr},
          views, likes, is_featured, created_at, updated_at
        FROM videos;
      `);
      db.exec('DROP TABLE videos;');
      db.exec('ALTER TABLE videos_new RENAME TO videos;');
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_videos_category_id ON videos(category_id);
        CREATE INDEX IF NOT EXISTS idx_videos_channel_id ON videos(channel_id);
        CREATE INDEX IF NOT EXISTS idx_videos_type ON videos(type);
        CREATE INDEX IF NOT EXISTS idx_videos_created_at ON videos(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_videos_views ON videos(views DESC);
        CREATE INDEX IF NOT EXISTS idx_videos_featured ON videos(is_featured);
        CREATE INDEX IF NOT EXISTS idx_videos_title ON videos(title);
      `);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }
  } else {
    db.exec('CREATE INDEX IF NOT EXISTS idx_videos_channel_id ON videos(channel_id);');
  }

  // Delete pre-seeded sample categories and detach any videos pointing to them
  const seededCategoryIds = ['cat-cinema', 'cat-auto', 'cat-nature', 'cat-sound', 'cat-arch'];
  const placeholders = seededCategoryIds.map(() => '?').join(',');
  db.prepare(`UPDATE videos SET category_id = '' WHERE category_id IN (${placeholders})`).run(
    ...seededCategoryIds
  );
  db.prepare(`DELETE FROM categories WHERE id IN (${placeholders})`).run(...seededCategoryIds);

  // Track one-time data migrations safely
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const migrationId = 'convert_categories_to_channels_v1';
  const alreadyApplied = db
    .prepare('SELECT id FROM app_migrations WHERE id = ?')
    .get(migrationId) as { id: string } | undefined;

  if (!alreadyApplied) {
    const now = new Date().toISOString();
    const oldCategories = db
      .prepare('SELECT id, name, slug FROM categories')
      .all() as Array<{ id: string; name: string; slug: string }>;

    db.exec('BEGIN TRANSACTION;');
    try {
      for (const cat of oldCategories) {
        const cleanName = String(cat.name || '').trim();
        const cleanSlug = String(cat.slug || '').trim().toLowerCase();
        if (!cleanName || !cleanSlug) continue;

        let chRow = db
          .prepare('SELECT id FROM channels WHERE slug = ? OR LOWER(name) = LOWER(?)')
          .get(cleanSlug, cleanName) as { id: string } | undefined;

        if (!chRow) {
          let candidateSlug = cleanSlug;
          let counter = 2;
          while (db.prepare('SELECT id FROM channels WHERE slug = ?').get(candidateSlug)) {
            candidateSlug = `${cleanSlug}-${counter}`;
            counter += 1;
          }
          const newChId = `ch-mig-${cat.id.replace(/^cat-/, '').slice(0, 12)}`;
          const finalChId = db.prepare('SELECT id FROM channels WHERE id = ?').get(newChId)
            ? `ch-mig-${Math.random().toString(36).slice(2, 10)}`
            : newChId;
          db.prepare(
            'INSERT INTO channels (id, name, slug, avatar_url, bio, social_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
          ).run(finalChId, cleanName, candidateSlug, `/api/avatars/${candidateSlug}.svg`, '', '', now);
          chRow = { id: finalChId };
        }

        // Link videos that used this mistaken category into the channel (without overwriting existing channel_id)
        db.prepare(
          "UPDATE videos SET channel_id = ? WHERE category_id = ? AND (channel_id IS NULL OR channel_id = '')"
        ).run(chRow.id, cat.id);
        db.prepare("UPDATE videos SET category_id = '' WHERE category_id = ?").run(cat.id);
        db.prepare('DELETE FROM categories WHERE id = ?').run(cat.id);
      }

      db.prepare('INSERT INTO app_migrations (id, applied_at) VALUES (?, ?)').run(migrationId, now);
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }
  }
}

migrateDatabase();

// Seed default ad_settings and optional env admin only.
// Sample categories, models, and videos are intentionally NOT seeded.
function seedDatabase(): void {
  const adRow = db.prepare('SELECT id FROM ad_settings WHERE id = 1').get();
  if (!adRow) {
    db.prepare(`
      INSERT INTO ad_settings (
        id, native_enabled, native_every_n, native_ad_code,
        popup_enabled, popup_mode, popup_url_or_code,
        preroll_enabled, preroll_skip_seconds, preroll_type, preroll_media_url, preroll_click_url, preroll_vast_code,
        banner_under_player_enabled, banner_under_player_code,
        banner_footer_enabled, banner_footer_code,
        block_youtube_shorts, shorts_vast_enabled, shorts_vast_every_n, shorts_vast_code,
        interstitial_enabled, interstitial_skip_seconds, interstitial_code,
        inpage_push_enabled, inpage_push_code,
        outstream_enabled, outstream_code,
        ibv_enabled, ibv_code, updated_at
      ) VALUES (1, 1, 3, ?, 1, 'once_per_session', ?, 0, 8, 'banner', ?, ?, '', 1, ?, 0, ?, 1, 0, 4, '', 0, 5, '', 0, '', 0, '', 0, '', ?)
    `).run(
      process.env.ADSTERRA_NATIVE_AD_CODE || '',
      process.env.ADSTERRA_POPUP_URL || '',
      process.env.ADSTERRA_PREROLL_MEDIA_URL || '',
      process.env.ADSTERRA_PREROLL_CLICK_URL || '',
      process.env.ADSTERRA_UNDER_PLAYER_BANNER_CODE || '',
      process.env.ADSTERRA_FOOTER_BANNER_CODE || '',
      new Date().toISOString()
    );
  }

  // Optional env-driven admin bootstrap (no hardcoded default password!)
  const envEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envEmail && envPass) {
    const existing = db.prepare('SELECT id FROM admins WHERE email = ?').get(envEmail);
    if (!existing) {
      db.prepare(
        'INSERT INTO admins (id, email, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)'
      ).run('admin-env', envEmail, hashPassword(envPass), 'admin', new Date().toISOString());
    }
  }
}

seedDatabase();

let initPromise: Promise<void> | null = null;

/**
 * Connects to MongoDB Atlas (when MONGODB_URI is set), runs a one-time migration
 * from local SQLite if Atlas is empty, and hydrates the in-memory query engine
 * from Atlas as the authoritative source of truth.
 */
export async function initDatabase(): Promise<{
  engine: 'mongodb' | 'sqlite';
  connected: boolean;
  dbName: string;
  migratedFromSqlite?: boolean;
  totalDocuments?: number;
}> {
  if (!mongoMirror) {
    return { engine: 'sqlite', connected: true, dbName: DB_PATH };
  }
  if (!initPromise) {
    initPromise = (async () => {
      const mirror = mongoMirror;
      if (!mirror) return;
      try {
        const result = await mirror.connectAndHydrate(rawDb, DB_PATH);
        mongoHydrated = true;
        // Ensure defaults exist even after hydration from an empty Atlas database
        seedDatabase();
        await mirror.flush();
        console.log(
          `MongoDB Atlas connected (db=${MONGODB_DB_NAME}, docs=${result.totalDocuments}, migratedFromSqlite=${result.migratedFromSqlite})`
        );
      } catch (err) {
        if (process.env.NODE_ENV === 'production') {
          throw err;
        }
        const message = err instanceof Error ? err.message : String(err);
        console.error(
          `MongoDB Atlas connection failed in development (${message}). Falling back to local in-memory SQLite so the dev server can start. Update MONGODB_URI to reconnect Atlas.`
        );
        await mirror.close().catch(() => {});
        mongoMirror = null;
        mongoHydrated = false;
        mongoFallbackActive = true;
        seedDatabase();
      }
    })();
  }
  await initPromise;
  if (mongoMirror) {
    return mongoMirror.getStatus();
  }
  return { engine: 'sqlite', connected: true, dbName: 'kinovault.db (dev fallback)' };
}

export async function flushDatabaseSync(): Promise<void> {
  if (mongoMirror && mongoHydrated) {
    await mongoMirror.flush();
  }
}

export async function closeDatabase(): Promise<void> {
  if (mongoMirror) {
    await mongoMirror.close();
  }
  rawDb.close();
}

export function getDatabaseStatus(): {
  engine: 'mongodb' | 'sqlite';
  connected: boolean;
  dbName: string;
} {
  if (mongoMirror) {
    return mongoMirror.getStatus();
  }
  return {
    engine: 'sqlite',
    connected: true,
    dbName: mongoFallbackActive ? 'kinovault.db (dev fallback)' : 'kinovault.db',
  };
}

// Row mapping helpers
export function mapCategoryRow(row: Record<string, unknown>): Category {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    color: String(row.color || '#E50914'),
    icon: String(row.icon || 'Film'),
    created_at: String(row.created_at),
    ...(row.thumbnail_url ? { thumbnail_url: String(row.thumbnail_url) } : {}),
    ...(row.video_count !== undefined ? { video_count: Number(row.video_count) } : {}),
    ...(row.total_views !== undefined ? { total_views: Number(row.total_views) } : {}),
  };
}

export function mapModelRow(row: Record<string, unknown>): CreatorModel {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    avatar_url: String(row.avatar_url),
    bio: String(row.bio || ''),
    social_url: row.social_url ? String(row.social_url) : '',
    created_at: String(row.created_at),
    ...(row.video_count !== undefined ? { video_count: Number(row.video_count) } : {}),
    ...(row.total_views !== undefined ? { total_views: Number(row.total_views) } : {}),
  };
}

export function mapChannelRow(row: Record<string, unknown>): Channel {
  return {
    id: String(row.id),
    name: String(row.name),
    slug: String(row.slug),
    avatar_url: String(row.avatar_url),
    bio: String(row.bio || ''),
    social_url: row.social_url ? String(row.social_url) : '',
    created_at: String(row.created_at),
    ...(row.video_count !== undefined ? { video_count: Number(row.video_count) } : {}),
    ...(row.total_views !== undefined ? { total_views: Number(row.total_views) } : {}),
  };
}

export function mapVideoRow(row: Record<string, unknown>): Video {
  let modelIds: string[] = [];
  try {
    const parsed = JSON.parse(String(row.model_ids_json || '[]'));
    if (Array.isArray(parsed)) {
      modelIds = parsed.map((x) => String(x));
    }
  } catch {
    modelIds = [];
  }

  let tags: string[] = [];
  try {
    const parsed = JSON.parse(String(row.tags_json || '[]'));
    if (Array.isArray(parsed)) {
      tags = parsed.map((x) => String(x).trim()).filter(Boolean);
    }
  } catch {
    tags = [];
  }

  return {
    id: String(row.id),
    title: String(row.title),
    slug: String(row.slug),
    description: String(row.description || ''),
    type: (row.type === 'short' ? 'short' : 'video') as VideoType,
    provider: String(row.provider) as VideoProvider,
    original_url: String(row.original_url),
    playable_url: String(row.playable_url),
    thumbnail_url: String(row.thumbnail_url),
    duration_seconds: Number(row.duration_seconds || 0),
    category_id: String(row.category_id || ''),
    channel_id: String(row.channel_id || ''),
    model_ids: modelIds,
    tags,
    views: Number(row.views || 0),
    likes: Number(row.likes || 0),
    search_hits: Number(row.search_hits || 0),
    is_featured: Boolean(row.is_featured),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function hydrateVideos(videos: Video[]): Video[] {
  const catRows = db.prepare('SELECT * FROM categories').all() as Array<Record<string, unknown>>;
  const modRows = db.prepare('SELECT * FROM models').all() as Array<Record<string, unknown>>;
  const chRows = db.prepare('SELECT * FROM channels').all() as Array<Record<string, unknown>>;
  const catMap = new Map(catRows.map((r) => [String(r.id), mapCategoryRow(r)]));
  const modMap = new Map(modRows.map((r) => [String(r.id), mapModelRow(r)]));
  const chMap = new Map(chRows.map((r) => [String(r.id), mapChannelRow(r)]));

  return videos.map((v) => {
    const category = v.category_id ? catMap.get(v.category_id) || null : null;
    const tags =
      v.tags && v.tags.length > 0
        ? v.tags
        : category?.name
          ? [category.name]
          : [];
    const videoThumb = /^https:\/\//i.test(v.thumbnail_url || '') ? v.thumbnail_url : '';
    const rawChannel = v.channel_id ? chMap.get(v.channel_id) || null : null;
    const channel =
      rawChannel && !isJunkCreatorName(rawChannel.name)
        ? {
            ...rawChannel,
            avatar_url:
              /^https:\/\//i.test(rawChannel.avatar_url || '')
                ? rawChannel.avatar_url
                : videoThumb || rawChannel.avatar_url,
            ...(videoThumb ? { fallback_thumbnail_url: videoThumb } : {}),
          }
        : null;
    const models = v.model_ids
      .map((id) => modMap.get(id))
      .filter((m): m is CreatorModel => Boolean(m))
      .filter((m) => !isJunkCreatorName(m.name))
      .map((m) => ({
        ...m,
        avatar_url:
          /^https:\/\//i.test(m.avatar_url || '')
            ? m.avatar_url
            : videoThumb || m.avatar_url,
        ...(videoThumb ? { fallback_thumbnail_url: videoThumb } : {}),
      }));
    return {
      ...v,
      tags,
      category,
      channel,
      models,
    };
  });
}

export function getAdSettings(): AdSettings {
  const row = db.prepare('SELECT * FROM ad_settings WHERE id = 1').get() as Record<string, unknown>;
  return {
    id: 1,
    native_enabled: Boolean(row.native_enabled),
    native_every_n: Math.max(1, Number(row.native_every_n || 3)),
    native_ad_code: String(row.native_ad_code || process.env.ADSTERRA_NATIVE_AD_CODE || ''),
    popup_enabled: Boolean(row.popup_enabled),
    popup_mode: row.popup_mode === 'once_per_video' ? 'once_per_video' : 'once_per_session',
    popup_url_or_code: String(row.popup_url_or_code || process.env.ADSTERRA_POPUP_URL || ''),
    preroll_enabled: Boolean(row.preroll_enabled),
    preroll_skip_seconds: Math.min(15, Math.max(3, Number(row.preroll_skip_seconds || 8))),
    preroll_type: row.preroll_type === 'video' ? 'video' : 'banner',
    preroll_media_url: String(row.preroll_media_url || process.env.ADSTERRA_PREROLL_MEDIA_URL || ''),
    preroll_click_url: String(row.preroll_click_url || process.env.ADSTERRA_PREROLL_CLICK_URL || ''),
    preroll_vast_code: String(row.preroll_vast_code || ''),
    banner_under_player_enabled: Boolean(row.banner_under_player_enabled),
    banner_under_player_code: String(
      row.banner_under_player_code || process.env.ADSTERRA_UNDER_PLAYER_BANNER_CODE || ''
    ),
    banner_footer_enabled: Boolean(row.banner_footer_enabled),
    banner_footer_code: String(row.banner_footer_code || process.env.ADSTERRA_FOOTER_BANNER_CODE || ''),
    block_youtube_shorts: Boolean(row.block_youtube_shorts),
    shorts_vast_enabled: Boolean(row.shorts_vast_enabled),
    shorts_vast_every_n: Math.min(20, Math.max(1, Number(row.shorts_vast_every_n || 4))),
    shorts_vast_code: String(row.shorts_vast_code || ''),
    interstitial_enabled: Boolean(row.interstitial_enabled),
    interstitial_skip_seconds: Math.min(15, Math.max(0, Number(row.interstitial_skip_seconds ?? 5))),
    interstitial_code: String(row.interstitial_code || ''),
    inpage_push_enabled: Boolean(row.inpage_push_enabled),
    inpage_push_code: String(row.inpage_push_code || ''),
    outstream_enabled: Boolean(row.outstream_enabled),
    outstream_code: String(row.outstream_code || ''),
    ibv_enabled: Boolean(row.ibv_enabled),
    ibv_code: String(row.ibv_code || ''),
    updated_at: String(row.updated_at || new Date().toISOString()),
  };
}

export function getAdminCount(): number {
  const row = db.prepare('SELECT COUNT(*) AS count FROM admins').get() as { count: number };
  return Number(row.count || 0);
}
