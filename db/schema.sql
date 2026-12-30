-- KinoVault Schema (SQLite / Cloudflare D1 compatible)
-- All video media stays hosted externally; only metadata & links are stored here.

CREATE TABLE IF NOT EXISTS categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  color TEXT NOT NULL DEFAULT '#E50914',
  icon TEXT NOT NULL DEFAULT 'Film',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS models (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  avatar_url TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  social_url TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  avatar_url TEXT NOT NULL,
  bio TEXT NOT NULL DEFAULT '',
  social_url TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS videos (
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
  search_hits INTEGER NOT NULL DEFAULT 0,
  is_featured INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_videos_category_id ON videos(category_id);
CREATE INDEX IF NOT EXISTS idx_videos_channel_id ON videos(channel_id);
CREATE INDEX IF NOT EXISTS idx_videos_type ON videos(type);
CREATE INDEX IF NOT EXISTS idx_videos_created_at ON videos(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_views ON videos(views DESC);
CREATE INDEX IF NOT EXISTS idx_videos_featured ON videos(is_featured);
CREATE INDEX IF NOT EXISTS idx_videos_title ON videos(title);

CREATE TABLE IF NOT EXISTS ad_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  native_enabled INTEGER NOT NULL DEFAULT 1,
  native_every_n INTEGER NOT NULL DEFAULT 3,
  native_ad_code TEXT NOT NULL DEFAULT '',
  popup_enabled INTEGER NOT NULL DEFAULT 1,
  popup_mode TEXT NOT NULL CHECK (popup_mode IN ('once_per_session', 'once_per_video')) DEFAULT 'once_per_session',
  popup_url_or_code TEXT NOT NULL DEFAULT '',
  preroll_enabled INTEGER NOT NULL DEFAULT 0,
  preroll_skip_seconds INTEGER NOT NULL DEFAULT 8,
  preroll_type TEXT NOT NULL CHECK (preroll_type IN ('video', 'banner')) DEFAULT 'banner',
  preroll_media_url TEXT NOT NULL DEFAULT '',
  preroll_click_url TEXT NOT NULL DEFAULT '',
  preroll_vast_code TEXT NOT NULL DEFAULT '',
  banner_under_player_enabled INTEGER NOT NULL DEFAULT 1,
  banner_under_player_code TEXT NOT NULL DEFAULT '',
  banner_footer_enabled INTEGER NOT NULL DEFAULT 0,
  banner_footer_code TEXT NOT NULL DEFAULT '',
  block_youtube_shorts INTEGER NOT NULL DEFAULT 1,
  shorts_vast_enabled INTEGER NOT NULL DEFAULT 0,
  shorts_vast_every_n INTEGER NOT NULL DEFAULT 4,
  shorts_vast_code TEXT NOT NULL DEFAULT '',
  interstitial_enabled INTEGER NOT NULL DEFAULT 0,
  interstitial_skip_seconds INTEGER NOT NULL DEFAULT 5,
  interstitial_code TEXT NOT NULL DEFAULT '',
  inpage_push_enabled INTEGER NOT NULL DEFAULT 0,
  inpage_push_code TEXT NOT NULL DEFAULT '',
  outstream_enabled INTEGER NOT NULL DEFAULT 0,
  outstream_code TEXT NOT NULL DEFAULT '',
  ibv_enabled INTEGER NOT NULL DEFAULT 0,
  ibv_code TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contact_messages (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL CHECK (topic IN ('general', 'dmca', 'advertising', 'bug')) DEFAULT 'general',
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  reference_url TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open', 'reviewed')) DEFAULT 'open',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_contact_messages_created_at ON contact_messages(created_at DESC);
