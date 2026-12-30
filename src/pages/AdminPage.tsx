import { useCallback, useEffect, useMemo, useState } from 'react';
import { LogOut, Pencil, Plus, Search, Star, Trash2, X } from 'lucide-react';
import { formatCount, formatDuration } from '../../shared/logic.ts';
import type { Category, Channel, CreatorModel, Video } from '../../shared/types.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { api, resolveMediaUrl, setAdminToken } from '../lib/api.ts';
import { AdminAuthGate } from './admin/AdminAuthGate.tsx';
import { AdsSettingsTab } from './admin/AdsSettingsTab.tsx';
import { ChannelImportTab } from './admin/ChannelImportTab.tsx';
import { VideoForm } from './admin/VideoForm.tsx';

type AdminTab = 'videos' | 'form' | 'channel' | 'categories' | 'models' | 'channels' | 'ads';

export function AdminPage() {
  const { adConfig, refreshAdConfig } = useAdConfig();

  const [checkingAuth, setCheckingAuth] = useState(true);
  const [setupRequired, setSetupRequired] = useState(false);
  const [authBypassed, setAuthBypassed] = useState(false);
  const [admin, setAdmin] = useState<{ id: string; email: string; role: string } | null>(null);

  const [tab, setTab] = useState<AdminTab>('videos');
  const [videos, setVideos] = useState<Video[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [models, setModels] = useState<CreatorModel[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [editingVideo, setEditingVideo] = useState<Video | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  const [deletingBulk, setDeletingBulk] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [videoSearch, setVideoSearch] = useState('');
  const [remoteSearchResults, setRemoteSearchResults] = useState<Video[] | null>(null);
  const [searchingVideos, setSearchingVideos] = useState(false);

  // Category CRUD form
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('#E50914');

  // Model CRUD form
  const [newModelName, setNewModelName] = useState('');
  const [newModelBio, setNewModelBio] = useState('');
  const [newModelAvatar, setNewModelAvatar] = useState('');

  // Channel CRUD form
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelBio, setNewChannelBio] = useState('');
  const [newChannelAvatar, setNewChannelAvatar] = useState('');

  useEffect(() => {
    api
      .getAuthStatus()
      .then((res) => {
        setSetupRequired(res.setup_required);
        setAuthBypassed(Boolean(res.auth_bypassed));
        setAdmin(res.authenticated ? res.admin : null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  const loadAll = useCallback(async () => {
    setStatusError(null);
    try {
      const [vRes, cRes, mRes, chRes] = await Promise.all([
        api.getVideos({ limit: 100, sort: 'latest' }),
        api.getCategories(),
        api.getModels(),
        api.getChannels(),
      ]);
      setVideos(vRes.items);
      setCategories(cRes.items);
      setModels(mRes.items);
      setChannels(chRes.items);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to load catalog.');
    }
  }, []);

  useEffect(() => {
    if (admin) {
      void loadAll();
    }
  }, [admin, loadAll]);

  // Debounced server-side search so older videos beyond the initial 100 are also discoverable
  useEffect(() => {
    const q = videoSearch.trim();
    if (!q || !admin) {
      setRemoteSearchResults(null);
      setSearchingVideos(false);
      return;
    }
    let active = true;
    setSearchingVideos(true);
    const timer = window.setTimeout(() => {
      api
        .search({ q })
        .then((res) => {
          if (!active) return;
          setRemoteSearchResults(res.videos || []);
        })
        .catch(() => {
          if (!active) return;
          setRemoteSearchResults(null);
        })
        .finally(() => {
          if (active) setSearchingVideos(false);
        });
    }, 220);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [videoSearch, admin]);

  const displayedVideos = useMemo(() => {
    const q = videoSearch.trim().toLowerCase();
    if (!q) return videos;
    const localMatches = videos.filter((v) => {
      const haystack = [
        v.title,
        v.description,
        v.provider,
        v.type,
        v.original_url,
        v.playable_url,
        v.category?.name || '',
        v.channel?.name || '',
        ...(v.models || []).map((m) => m.name),
        ...(v.tags || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
    if (!remoteSearchResults || remoteSearchResults.length === 0) return localMatches;
    const seen = new Set(localMatches.map((v) => v.id));
    const merged = [...localMatches];
    for (const rv of remoteSearchResults) {
      if (!seen.has(rv.id)) {
        seen.add(rv.id);
        merged.push(rv);
      }
    }
    return merged;
  }, [videos, videoSearch, remoteSearchResults]);

  const handleLogout = () => {
    setAdminToken(null);
    setAdmin(null);
  };

  if (checkingAuth) {
    return (
      <div className="mx-auto max-w-md px-4 py-20">
        <div className="h-64 rounded-2xl kv-skeleton" />
      </div>
    );
  }

  if (!admin) {
    return (
      <AdminAuthGate
        setupRequired={setupRequired}
        onAuthenticated={(a) => {
          setAdmin(a);
          setSetupRequired(false);
        }}
      />
    );
  }

  const handleDeleteVideo = async (v: Video) => {
    setStatusError(null);
    try {
      await api.deleteVideo(v.id);
      setVideos((prev) => prev.filter((item) => item.id !== v.id));
      setSelectedIds((prev) => prev.filter((id) => id !== v.id));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not delete video.');
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    setStatusError(null);
    setDeletingBulk(true);
    try {
      const results = await Promise.allSettled(selectedIds.map((id) => api.deleteVideo(id)));
      const deleted = selectedIds.filter((_id, idx) => results[idx].status === 'fulfilled');
      const failedCount = selectedIds.length - deleted.length;
      if (deleted.length > 0) {
        const deletedSet = new Set(deleted);
        setVideos((prev) => prev.filter((item) => !deletedSet.has(item.id)));
        setSelectedIds([]);
      }
      setConfirmBulkDelete(false);
      if (failedCount > 0) {
        setStatusError(`${failedCount} link(s) could not be deleted.`);
      }
    } finally {
      setDeletingBulk(false);
    }
  };

  const toggleSelectAll = () => {
    setConfirmBulkDelete(false);
    const visibleIds = displayedVideos.map((v) => v.id);
    const allVisibleSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  };

  const toggleSelectRow = (id: string) => {
    setConfirmBulkDelete(false);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleToggleFeatured = async (v: Video) => {
    try {
      const updated = await api.updateVideo(v.id, { is_featured: !v.is_featured });
      setVideos((prev) => prev.map((item) => (item.id === v.id ? updated : item)));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not update video.');
    }
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setStatusError(null);
    try {
      const created = await api.createCategory({ name: newCatName.trim(), color: newCatColor });
      setCategories((prev) => [...prev, created]);
      setNewCatName('');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not create category.');
    }
  };

  const handleDeleteCategory = async (cat: Category) => {
    setStatusError(null);
    try {
      await api.deleteCategory(cat.id);
      setCategories((prev) => prev.filter((c) => c.id !== cat.id));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not delete category.');
    }
  };

  const handleCreateModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newModelName.trim()) return;
    setStatusError(null);
    try {
      const created = await api.createModel({
        name: newModelName.trim(),
        bio: newModelBio.trim(),
        avatar_url: newModelAvatar.trim() || undefined,
      });
      setModels((prev) => [...prev, created]);
      setNewModelName('');
      setNewModelBio('');
      setNewModelAvatar('');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not create model.');
    }
  };

  const handleDeleteModel = async (mod: CreatorModel) => {
    setStatusError(null);
    try {
      await api.deleteModel(mod.id);
      setModels((prev) => prev.filter((m) => m.id !== mod.id));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not delete model.');
    }
  };

  const handleCreateChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChannelName.trim()) return;
    setStatusError(null);
    try {
      const created = await api.createChannel({
        name: newChannelName.trim(),
        bio: newChannelBio.trim(),
        avatar_url: newChannelAvatar.trim() || undefined,
      });
      setChannels((prev) => [...prev, created]);
      setNewChannelName('');
      setNewChannelBio('');
      setNewChannelAvatar('');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not create channel.');
    }
  };

  const handleDeleteChannel = async (ch: Channel) => {
    setStatusError(null);
    try {
      await api.deleteChannel(ch.id);
      setChannels((prev) => prev.filter((c) => c.id !== ch.id));
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Could not delete channel.');
    }
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#1F1F2E] pb-5">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#F8FAFC]">
            Admin Console
          </h1>
          {authBypassed ? (
            <p className="text-xs text-amber-300 mt-1">
              Testing mode — admin sign-in temporarily disabled. Re-enable before publishing.
            </p>
          ) : (
            <p className="text-xs text-[#94A3B8] mt-1">Signed in as {admin.email}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingVideo(null);
              setTab('form');
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#E50914] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F40612] transition-colors cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>Add Video</span>
          </button>
          {!authBypassed && (
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3.5 py-2 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto kv-no-scrollbar rounded-lg border border-[#1F1F2E] bg-[#12121A] p-1 w-fit max-w-full">
        {(
          [
            ['videos', `Videos (${videos.length})`],
            ['form', editingVideo ? 'Edit Video' : 'Add Link'],
            ['channel', 'Bulk Import'],
            ['categories', `Categories (${categories.length})`],
            ['models', `Models (${models.length})`],
            ['channels', `Channels (${channels.length})`],
            ['ads', 'Monetization'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-md px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === key ? 'bg-[#E50914] text-white' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {statusError && (
        <div role="alert" className="rounded-lg border border-[#E50914]/40 bg-[#E50914]/10 px-4 py-2.5 text-xs text-[#FCA5A5]">
          {statusError}
        </div>
      )}

      {tab === 'form' && (
        <VideoForm
          editingVideo={editingVideo}
          categories={categories}
          channels={channels}
          models={models}
          blockYouTubeShorts={adConfig.block_youtube_shorts}
          onCategoryCreated={(c) => setCategories((prev) => (prev.some((x) => x.id === c.id) ? prev : [...prev, c]))}
          onChannelCreated={(ch) => setChannels((prev) => (prev.some((x) => x.id === ch.id) ? prev : [...prev, ch]))}
          onModelCreated={(m) => setModels((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]))}
          onCancel={() => {
            setEditingVideo(null);
            setTab('videos');
          }}
          onSaved={() => {
            setEditingVideo(null);
            setTab('videos');
            void loadAll();
          }}
          onDeleted={async (videoId) => {
            await api.deleteVideo(videoId);
            setVideos((prev) => prev.filter((item) => item.id !== videoId));
            setSelectedIds((prev) => prev.filter((id) => id !== videoId));
            setEditingVideo(null);
            setTab('videos');
          }}
        />
      )}

      {tab === 'channel' && (
        <ChannelImportTab
          categories={categories}
          onImported={() => {
            void loadAll();
          }}
        />
      )}

      {tab === 'videos' && (
        <div className="space-y-3">
          {/* Videos Search Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] px-3.5 py-2.5">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={videoSearch}
                onChange={(e) => setVideoSearch(e.target.value)}
                placeholder="Search videos by title, channel, model, tag, or URL..."
                aria-label="Search admin videos"
                className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] py-2 pl-9 pr-9 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#E50914] focus:outline-none"
              />
              {videoSearch && (
                <button
                  type="button"
                  onClick={() => setVideoSearch('')}
                  aria-label="Clear video search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <div className="text-xs text-[#94A3B8] tabular-nums whitespace-nowrap shrink-0 px-1">
              {searchingVideos
                ? 'Searching...'
                : videoSearch.trim()
                  ? `${displayedVideos.length} match${displayedVideos.length === 1 ? '' : 'es'}`
                  : `${videos.length} total loaded`}
            </div>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E50914]/40 bg-[#E50914]/10 px-4 py-2.5">
              <span className="text-xs font-medium text-[#F8FAFC]">
                {selectedIds.length} link{selectedIds.length === 1 ? '' : 's'} selected
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds([]);
                    setConfirmBulkDelete(false);
                  }}
                  className="rounded-md border border-[#1F1F2E] bg-[#12121A] px-3 py-1.5 text-xs text-[#CBD5E1] hover:text-[#F8FAFC] cursor-pointer"
                >
                  Clear Selection
                </button>
                {confirmBulkDelete ? (
                  <button
                    type="button"
                    disabled={deletingBulk}
                    onClick={() => void handleBulkDelete()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#E50914] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#F40612] disabled:opacity-50 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{deletingBulk ? 'Deleting...' : `Confirm Delete (${selectedIds.length})`}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmBulkDelete(true)}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#E50914] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#F40612] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Delete Selected</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-[#1F1F2E] bg-[#12121A]">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-[#1F1F2E] text-xs text-[#94A3B8]">
                <tr>
                  <th className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label="Select all links"
                      checked={
                        displayedVideos.length > 0 &&
                        displayedVideos.every((v) => selectedIds.includes(v.id))
                      }
                      onChange={toggleSelectAll}
                      className="h-4 w-4 accent-[#E50914] cursor-pointer"
                    />
                  </th>
                  <th className="px-4 py-3 font-medium">Title</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Category</th>
                  <th className="px-4 py-3 font-medium text-right">Views</th>
                  <th className="px-4 py-3 font-medium text-right">Likes</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F1F2E]/70">
                {displayedVideos.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#94A3B8]">
                      {videoSearch.trim()
                        ? `No videos found matching "${videoSearch.trim()}".`
                        : 'No videos added yet.'}
                    </td>
                  </tr>
                ) : (
                displayedVideos.map((v) => {
                  const isSelected = selectedIds.includes(v.id);
                  return (
                    <tr
                      key={v.id}
                      className={`transition-colors ${
                        isSelected ? 'bg-[#E50914]/5' : 'hover:bg-[#171722]/60'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${v.title}`}
                          checked={isSelected}
                          onChange={() => toggleSelectRow(v.id)}
                          className="h-4 w-4 accent-[#E50914] cursor-pointer"
                        />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3 min-w-[220px]">
                          <img
                            src={resolveMediaUrl(v.thumbnail_url)}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="h-10 w-16 rounded object-cover border border-[#1F1F2E] shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-[#F8FAFC] max-w-[260px]">
                              {v.title}
                            </p>
                            <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums">
                              {v.provider} · {formatDuration(v.duration_seconds)}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[#94A3B8] capitalize">{v.type}</td>
                      <td className="px-4 py-3 text-xs text-[#CBD5E1]">{v.category?.name || '—'}</td>
                      <td className="px-4 py-3 text-right text-xs text-[#CBD5E1] font-mono tabular-nums">
                        {formatCount(v.views)}
                      </td>
                      <td className="px-4 py-3 text-right text-xs text-[#CBD5E1] font-mono tabular-nums">
                        {formatCount(v.likes)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleFeatured(v)}
                            aria-label={v.is_featured ? `Unfeature ${v.title}` : `Feature ${v.title}`}
                            className={`inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors cursor-pointer ${
                              v.is_featured
                                ? 'text-amber-400 bg-amber-500/10'
                                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                            }`}
                          >
                            <Star className={`h-4 w-4 ${v.is_featured ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingVideo(v);
                              setTab('form');
                            }}
                            aria-label={`Edit ${v.title}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteVideo(v)}
                            aria-label={`Delete ${v.title}`}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-[#FCA5A5] hover:bg-[#E50914]/15 hover:text-[#E50914] transition-colors cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span className="hidden sm:inline">Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'categories' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateCategory} className="flex flex-col sm:flex-row gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5">
            <input
              type="text"
              required
              value={newCatName}
              onChange={(e) => setNewCatName(e.target.value)}
              placeholder="New category name"
              className="flex-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <input
              type="color"
              aria-label="Category accent color"
              value={newCatColor}
              onChange={(e) => setNewCatColor(e.target.value)}
              className="h-10 w-14 rounded-lg border border-[#1F1F2E] bg-[#09090D] p-1 cursor-pointer"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#E50914] px-5 py-2 text-sm font-semibold text-white cursor-pointer whitespace-nowrap"
            >
              Add Category
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] p-4"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#F8FAFC]">{cat.name}</p>
                  <p className="text-xs text-[#94A3B8] font-mono tabular-nums">
                    /{cat.slug} · {cat.video_count || 0} videos
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteCategory(cat)}
                  aria-label={`Delete category ${cat.name}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-[#E50914] cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'models' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateModel} className="grid grid-cols-1 md:grid-cols-4 gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5">
            <input
              type="text"
              required
              value={newModelName}
              onChange={(e) => setNewModelName(e.target.value)}
              placeholder="Model name"
              className="rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <input
              type="text"
              value={newModelAvatar}
              onChange={(e) => setNewModelAvatar(e.target.value)}
              placeholder="Avatar HTTPS URL (optional)"
              className="rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <input
              type="text"
              value={newModelBio}
              onChange={(e) => setNewModelBio(e.target.value)}
              placeholder="Short bio"
              className="rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-[#E50914] px-5 py-2 text-sm font-semibold text-white cursor-pointer whitespace-nowrap"
            >
              Add Model
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {models.map((mod) => (
              <div
                key={mod.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] p-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={resolveMediaUrl(mod.avatar_url)}
                    alt={mod.name}
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 rounded-full object-cover border border-[#1F1F2E] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#F8FAFC]">{mod.name}</p>
                    <p className="text-xs text-[#94A3B8] tabular-nums">
                      {mod.video_count || 0} videos · {formatCount(mod.total_views || 0)} views
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteModel(mod)}
                  aria-label={`Delete model ${mod.name}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-[#E50914] cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'channels' && (
        <div className="space-y-6">
          <form onSubmit={handleCreateChannel} className="grid grid-cols-1 md:grid-cols-4 gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5">
            <input
              type="text"
              required
              value={newChannelName}
              onChange={(e) => setNewChannelName(e.target.value)}
              placeholder="Channel name"
              className="rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <input
              type="text"
              value={newChannelAvatar}
              onChange={(e) => setNewChannelAvatar(e.target.value)}
              placeholder="Avatar HTTPS URL (optional)"
              className="rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <input
              type="text"
              value={newChannelBio}
              onChange={(e) => setNewChannelBio(e.target.value)}
              placeholder="Short description"
              className="rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-[#052E16] cursor-pointer whitespace-nowrap"
            >
              Add Channel
            </button>
          </form>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {channels.map((ch) => (
              <div
                key={ch.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] p-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={resolveMediaUrl(ch.avatar_url)}
                    alt={ch.name}
                    referrerPolicy="no-referrer"
                    className="h-10 w-10 rounded-full object-cover border border-[#1F1F2E] shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[#F8FAFC]">{ch.name}</p>
                    <p className="text-xs text-[#94A3B8] tabular-nums">
                      {ch.video_count || 0} videos · {formatCount(ch.total_views || 0)} views
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDeleteChannel(ch)}
                  aria-label={`Delete channel ${ch.name}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#94A3B8] hover:text-[#E50914] cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'ads' && (
        <AdsSettingsTab
          initialConfig={adConfig}
          onSaved={() => {
            void refreshAdConfig();
          }}
        />
      )}
    </div>
  );
}
