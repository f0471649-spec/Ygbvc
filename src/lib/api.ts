import type {
  AdSettings,
  AuthStatus,
  BulkImportResponse,
  Category,
  Channel,
  ChannelFetchResult,
  CreatorModel,
  MetaFetchResult,
  PaginatedDirectoryResponse,
  PaginatedVideosResponse,
  ShortsVastResolved,
  Video,
  VideoSort,
  VideoType,
} from '../../shared/types.ts';

export type DirectoryQueryParams = {
  q?: string;
  letter?: string;
  page?: number;
  limit?: number;
};

function buildDirectorySuffix(input?: string | DirectoryQueryParams): string {
  if (!input) return '';
  const params: DirectoryQueryParams = typeof input === 'string' ? { q: input } : input;
  const qs = new URLSearchParams();
  if (params.q && params.q.trim()) qs.set('q', params.q.trim());
  if (params.letter && params.letter.trim()) qs.set('letter', params.letter.trim());
  if (params.page && params.page > 0) qs.set('page', String(params.page));
  if (params.limit && params.limit > 0) qs.set('limit', String(params.limit));
  return qs.toString() ? `?${qs.toString()}` : '';
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export function buildApiUrl(path: string): string {
  if (!path) return '';
  if (path.startsWith('https://') || path.startsWith('http://')) {
    return path;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE}${normalized}`;
}

export function resolveMediaUrl(path?: string | null): string {
  if (!path) return '';
  const trimmed = path.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/')) {
    return buildApiUrl(trimmed);
  }
  return trimmed;
}

export function isApiStreamUrl(src: string): boolean {
  if (!src) return false;
  if (src.startsWith('/api/videos/')) return true;
  if (API_BASE && src.startsWith(`${API_BASE}/api/videos/`)) return true;
  return false;
}

// Admin session token kept strictly in JS memory (never localStorage/sessionStorage).
let adminTokenMemory: string | null = null;

export function setAdminToken(token: string | null): void {
  adminTokenMemory = token;
}

export function getAdminToken(): string | null {
  return adminTokenMemory;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (adminTokenMemory && path.startsWith('/api/admin')) {
    headers.set('Authorization', `Bearer ${adminTokenMemory}`);
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: string };
      if (errBody?.error) message = errBody.error;
    } catch {
      // ignore non-JSON body
    }
    throw new Error(message);
  }

  return (await res.json()) as T;
}

export const api = {
  getVideos(params: {
    type?: VideoType | '';
    category?: string;
    model?: string;
    channel?: string;
    featured?: boolean;
    sort?: VideoSort;
    page?: number;
    limit?: number;
  } = {}): Promise<PaginatedVideosResponse> {
    const qs = new URLSearchParams();
    if (params.type) qs.set('type', params.type);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.model && params.model !== 'all') qs.set('model', params.model);
    if (params.channel && params.channel !== 'all') qs.set('channel', params.channel);
    if (params.featured) qs.set('featured', '1');
    if (params.sort) qs.set('sort', params.sort);
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<PaginatedVideosResponse>(`/api/videos${suffix}`);
  },

  getVideo(idOrSlug: string): Promise<Video> {
    return request<Video>(`/api/videos/${encodeURIComponent(idOrSlug)}`);
  },

  resolveStream(
    idOrSlug: string,
    refresh = false
  ): Promise<{
    id: string;
    provider: Video['provider'];
    playable_url: string;
    original_url: string;
    stream_url: string | null;
    direct_kind: 'mp4' | 'hls' | null;
    duration_seconds: number;
    refreshed: boolean;
    embed_status: 'playable_direct' | 'playable_embed' | 'embed_blocked' | 'unknown';
    stream_note: string;
  }> {
    const qs = refresh ? '?refresh=1' : '';
    return request(`/api/videos/${encodeURIComponent(idOrSlug)}/resolve-stream${qs}`);
  },

  getSuggestions(idOrSlug: string, limit = 60): Promise<{ items: Video[]; shorts?: Video[] }> {
    return request<{ items: Video[]; shorts?: Video[] }>(
      `/api/videos/${encodeURIComponent(idOrSlug)}/suggestions?limit=${limit}`
    );
  },

  trackView(id: string): Promise<{ id: string; views: number; likes: number }> {
    return request(`/api/videos/${encodeURIComponent(id)}/view`, { method: 'POST' });
  },

  toggleLike(
    id: string,
    action: 'like' | 'unlike'
  ): Promise<{ id: string; views: number; likes: number; liked: boolean }> {
    return request(`/api/videos/${encodeURIComponent(id)}/like`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  getCategories(
    params?: string | DirectoryQueryParams
  ): Promise<PaginatedDirectoryResponse<Category>> {
    return request(`/api/categories${buildDirectorySuffix(params)}`);
  },

  getModels(
    params?: string | DirectoryQueryParams
  ): Promise<PaginatedDirectoryResponse<CreatorModel>> {
    return request(`/api/models${buildDirectorySuffix(params)}`);
  },

  getModelProfile(slug: string): Promise<{
    model: CreatorModel;
    total_likes: number;
    videos: Video[];
  }> {
    return request(`/api/models/${encodeURIComponent(slug)}`);
  },

  getChannels(
    params?: string | DirectoryQueryParams
  ): Promise<PaginatedDirectoryResponse<Channel>> {
    return request(`/api/channels${buildDirectorySuffix(params)}`);
  },

  getChannelProfile(slug: string): Promise<{
    channel: Channel;
    total_likes: number;
    videos: Video[];
  }> {
    return request(`/api/channels/${encodeURIComponent(slug)}`);
  },

  search(params: {
    q?: string;
    type?: string;
    category?: string;
    model?: string;
    channel?: string;
    sort?: VideoSort;
  }): Promise<{
    query: string;
    videos: Video[];
    categories: Category[];
    models: CreatorModel[];
    channels: Channel[];
  }> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.type && params.type !== 'all') qs.set('type', params.type);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.model && params.model !== 'all') qs.set('model', params.model);
    if (params.channel && params.channel !== 'all') qs.set('channel', params.channel);
    if (params.sort) qs.set('sort', params.sort);
    return request(`/api/search?${qs.toString()}`);
  },

  getAdConfig(): Promise<AdSettings> {
    return request<AdSettings>('/api/ads/config');
  },

  getShortsVastAd(): Promise<ShortsVastResolved> {
    return request<ShortsVastResolved>('/api/ads/shorts-vast', { cache: 'no-store' });
  },

  getPrerollVastAd(): Promise<ShortsVastResolved> {
    return request<ShortsVastResolved>('/api/ads/preroll-vast', { cache: 'no-store' });
  },

  getInterstitialAd(): Promise<ShortsVastResolved> {
    return request<ShortsVastResolved>('/api/ads/interstitial', { cache: 'no-store' });
  },

  getOutstreamAd(): Promise<ShortsVastResolved> {
    return request<ShortsVastResolved>('/api/ads/outstream', { cache: 'no-store' });
  },

  getIbvAd(): Promise<ShortsVastResolved> {
    return request<ShortsVastResolved>('/api/ads/ibv', { cache: 'no-store' });
  },

  submitContact(payload: {
    topic: 'general' | 'dmca' | 'advertising' | 'bug';
    name: string;
    email: string;
    reference_url?: string;
    message: string;
  }): Promise<{ id: string; status: string; created_at: string }> {
    return request('/api/contact', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Admin auth
  getAuthStatus(): Promise<AuthStatus> {
    return request<AuthStatus>('/api/admin/auth/status');
  },

  setupAdmin(email: string, password: string): Promise<{ token: string; admin: { id: string; email: string; role: string } }> {
    return request('/api/admin/setup', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  loginAdmin(email: string, password: string): Promise<{ token: string; admin: { id: string; email: string; role: string } }> {
    return request('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  // Admin CRUD
  metaFetch(url: string, type?: VideoType, autoCreate: boolean = true): Promise<MetaFetchResult> {
    return request('/api/admin/meta-fetch', {
      method: 'POST',
      body: JSON.stringify({ url, type, auto_create: autoCreate }),
    });
  },

  fetchChannel(url: string, contentFilter: 'all' | 'video' | 'short' = 'all'): Promise<ChannelFetchResult> {
    return request('/api/admin/channel-fetch', {
      method: 'POST',
      body: JSON.stringify({ url, content_filter: contentFilter }),
    });
  },

  fetchProfileImage(payload: {
    target_url?: string;
    source_video_url?: string;
    name?: string;
    kind: 'channel' | 'model' | 'category';
  }): Promise<{ image_url: string; source: string }> {
    return request('/api/admin/fetch-profile-image', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  importChannel(payload: {
    import_kind?: 'channel' | 'model' | 'page';
    model: {
      name: string;
      avatar_url?: string;
      bio?: string;
      social_url?: string;
      existing_model_id?: string | null;
      existing_channel_id?: string | null;
    };
    category_id?: string;
    type_override?: 'auto' | 'video' | 'short';
    videos: Array<{
      url: string;
      title?: string;
      thumbnail_url?: string;
      duration_seconds?: number;
      type?: VideoType;
    }>;
  }): Promise<BulkImportResponse> {
    return request('/api/admin/channel-import', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  createVideo(payload: {
    title: string;
    description: string;
    type: VideoType;
    provider: Video['provider'];
    original_url: string;
    playable_url: string;
    thumbnail_url: string;
    duration_seconds: number;
    category_id?: string;
    channel_id?: string;
    model_ids: string[];
    tags?: string[];
    is_featured: boolean;
  }): Promise<Video> {
    return request('/api/admin/videos', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateVideo(id: string, payload: Partial<Video>): Promise<Video> {
    return request(`/api/admin/videos/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteVideo(id: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/api/admin/videos/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  createCategory(payload: {
    name: string;
    color?: string;
    icon?: string;
    slug?: string;
    thumbnail_url?: string;
  }): Promise<Category> {
    return request('/api/admin/categories', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateCategory(
    id: string,
    payload: Partial<{ name: string; slug: string; color: string; icon: string; thumbnail_url: string }>
  ): Promise<Category> {
    return request(`/api/admin/categories/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteCategory(id: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/api/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  createModel(payload: {
    name: string;
    slug?: string;
    avatar_url?: string;
    bio?: string;
    social_url?: string;
  }): Promise<CreatorModel> {
    return request('/api/admin/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateModel(
    id: string,
    payload: Partial<{ name: string; slug: string; avatar_url: string; bio: string; social_url: string }>
  ): Promise<CreatorModel> {
    return request(`/api/admin/models/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteModel(id: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/api/admin/models/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  createChannel(payload: {
    name: string;
    slug?: string;
    avatar_url?: string;
    bio?: string;
    social_url?: string;
  }): Promise<Channel> {
    return request('/api/admin/channels', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateChannel(
    id: string,
    payload: Partial<{ name: string; slug: string; avatar_url: string; bio: string; social_url: string }>
  ): Promise<Channel> {
    return request(`/api/admin/channels/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  deleteChannel(id: string): Promise<{ deleted: boolean; id: string }> {
    return request(`/api/admin/channels/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  updateAdConfig(payload: Omit<AdSettings, 'id' | 'updated_at'>): Promise<AdSettings> {
    return request('/api/admin/ads/config', {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },
};
