export type VideoType = 'video' | 'short';

export type VideoProvider =
  | 'mp4'
  | 'hls'
  | 'vimeo'
  | 'dailymotion'
  | 'archive'
  | 'streamable'
  | 'instagram'
  | 'facebook'
  | 'custom_embed';

export type VideoSort = 'trending' | 'top10' | 'latest' | 'views' | 'likes' | 'random';

export type PopupMode = 'once_per_session' | 'once_per_video';

export type PrerollType = 'video' | 'banner';

export interface Category {
  id: string;
  name: string;
  slug: string;
  color: string;
  icon: string;
  created_at: string;
  video_count?: number;
  total_views?: number;
  thumbnail_url?: string;
}

export interface CreatorModel {
  id: string;
  name: string;
  slug: string;
  avatar_url: string;
  fallback_thumbnail_url?: string;
  bio: string;
  social_url?: string;
  created_at: string;
  video_count?: number;
  total_views?: number;
}

export interface Channel {
  id: string;
  name: string;
  slug: string;
  avatar_url: string;
  fallback_thumbnail_url?: string;
  bio: string;
  social_url?: string;
  created_at: string;
  video_count?: number;
  total_views?: number;
}

export interface Video {
  id: string;
  title: string;
  slug: string;
  description: string;
  type: VideoType;
  provider: VideoProvider;
  original_url: string;
  playable_url: string;
  thumbnail_url: string;
  duration_seconds: number;
  category_id: string;
  channel_id?: string;
  model_ids: string[];
  views: number;
  likes: number;
  search_hits?: number;
  is_featured: boolean;
  created_at: string;
  updated_at: string;
  // Hydrated fields returned by API
  category?: Category | null;
  channel?: Channel | null;
  models?: CreatorModel[];
  tags?: string[];
  trending_score?: number;
  top_ten_score?: number;
}

export interface AdSettings {
  id: number;
  native_enabled: boolean;
  native_every_n: number;
  native_ad_code: string;
  popup_enabled: boolean;
  popup_mode: PopupMode;
  popup_url_or_code: string;
  preroll_enabled: boolean;
  preroll_skip_seconds: number;
  preroll_type: PrerollType;
  preroll_media_url: string;
  preroll_click_url: string;
  preroll_vast_code: string;
  banner_under_player_enabled: boolean;
  banner_under_player_code: string;
  banner_footer_enabled: boolean;
  banner_footer_code: string;
  block_youtube_shorts: boolean;
  shorts_vast_enabled: boolean;
  shorts_vast_every_n: number;
  shorts_vast_code: string;
  interstitial_enabled: boolean;
  interstitial_skip_seconds: number;
  interstitial_code: string;
  inpage_push_enabled: boolean;
  inpage_push_code: string;
  outstream_enabled: boolean;
  outstream_code: string;
  ibv_enabled: boolean;
  ibv_code: string;
  updated_at: string;
}

export interface ShortsVastResolved {
  kind: 'video' | 'html' | 'link' | 'empty';
  media_url?: string;
  media_kind?: 'mp4' | 'hls';
  click_url?: string;
  title?: string;
  duration_seconds?: number;
  skip_after_seconds?: number;
  impression_urls?: string[];
  html_code?: string;
  reason?: string;
}

export interface MetaFetchResult {
  title: string;
  description: string;
  thumbnail_url: string;
  playable_url: string;
  provider: VideoProvider;
  duration_seconds: number;
  source_name: string;
  detected_type?: VideoType;
  suggested_category_id?: string | null;
  suggested_category_name?: string;
  created_category?: Category | null;
  created_categories?: Category[];
  suggested_model_ids?: string[];
  suggested_model_names?: string[];
  model_avatar_urls?: Record<string, string>;
  created_models?: CreatorModel[];
  suggested_channel_id?: string | null;
  channel_name?: string;
  channel_avatar_url?: string;
  created_channel?: Channel | null;
  embed_status?: 'playable_direct' | 'playable_embed' | 'embed_blocked' | 'unknown';
  stream_note?: string;
  tags?: string[];
}

export interface PaginatedVideosResponse {
  items: Video[];
  total: number;
  page: number;
  limit: number;
  has_more: boolean;
  total_pages?: number;
}

export interface PaginatedDirectoryResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  total_pages: number;
  letters?: string[];
}

export interface AuthStatus {
  authenticated: boolean;
  setup_required: boolean;
  auth_bypassed?: boolean;
  admin: { id: string; email: string; role: string } | null;
}

export type GridFeedItem =
  | { kind: 'video'; video: Video; key: string }
  | { kind: 'ad'; adIndex: number; afterVideoCount: number; key: string };

export interface ChannelVideoCandidate {
  url: string;
  title: string;
  thumbnail_url: string;
  duration_seconds: number;
  type: VideoType;
  already_imported?: boolean;
}

export interface ChannelFetchResult {
  source_url: string;
  source_name: string;
  channel_name: string;
  avatar_url: string;
  bio: string;
  existing_model_id: string | null;
  existing_model_name: string | null;
  existing_channel_id?: string | null;
  existing_channel_name?: string | null;
  videos: ChannelVideoCandidate[];
  notes: string;
  truncated: boolean;
  content_filter?: 'all' | 'video' | 'short';
  video_count?: number;
  short_count?: number;
}

export interface BulkImportVideoResult {
  url: string;
  title: string;
  status: 'imported' | 'skipped' | 'failed';
  video_id?: string;
  error?: string;
}

export interface BulkImportResponse {
  import_kind?: 'channel' | 'model' | 'page';
  model: CreatorModel | null;
  channel?: Channel | null;
  imported_count: number;
  skipped_count: number;
  failed_count: number;
  results: BulkImportVideoResult[];
}

