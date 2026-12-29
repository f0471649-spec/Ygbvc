import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Eye, EyeOff, Image as ImageIcon, Loader2, Plus, Trash2, Wand2, X } from 'lucide-react';
import { inferDirectStreamKind, isValidHttpsUrl, isYouTubeUrl } from '../../../shared/logic.ts';
import type {
  Category,
  Channel,
  CreatorModel,
  MetaFetchResult,
  Video,
  VideoProvider,
  VideoType,
} from '../../../shared/types.ts';
import { api } from '../../lib/api.ts';

const PROVIDERS: Array<{ value: VideoProvider; label: string }> = [
  { value: 'mp4', label: 'Direct MP4 / WebM' },
  { value: 'hls', label: 'HLS Stream (.m3u8)' },
  { value: 'vimeo', label: 'Vimeo Embed' },
  { value: 'dailymotion', label: 'Dailymotion Embed' },
  { value: 'archive', label: 'Internet Archive' },
  { value: 'streamable', label: 'Streamable' },
  { value: 'instagram', label: 'Instagram Reel' },
  { value: 'facebook', label: 'Facebook Reel / Video' },
  { value: 'custom_embed', label: 'Custom HTTPS Embed' },
];

function PreviewMedia({ url }: { url: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const kind = inferDirectStreamKind(url);

  useEffect(() => {
    if (kind !== 'hls') return;
    const el = ref.current;
    if (!el) return;
    let hls: Hls | null = null;
    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: false });
      hls.loadSource(url);
      hls.attachMedia(el);
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = url;
    }
    return () => {
      if (hls) hls.destroy();
    };
  }, [kind, url]);

  if (kind === 'mp4' || kind === 'hls') {
    return (
      <video
        ref={(el) => {
          ref.current = el;
          el?.setAttribute('referrerpolicy', 'no-referrer');
        }}
        src={kind === 'mp4' ? url : undefined}
        controls
        playsInline
        className="h-full w-full"
      />
    );
  }

  return (
    <iframe
      title="Preview player"
      src={url}
      allow="autoplay; fullscreen; picture-in-picture; encrypted-media"
      allowFullScreen
      referrerPolicy="strict-origin-when-cross-origin"
      sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox allow-forms"
      className="h-full w-full border-0"
    />
  );
}

function EntityImageField({
  label,
  value,
  onChange,
  onFetch,
  onUseVideoThumb,
  canUseVideoThumb,
  fetching,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  onFetch: () => void;
  onUseVideoThumb: () => void;
  canUseVideoThumb: boolean;
  fetching: boolean;
  placeholder: string;
}) {
  const [broken, setBroken] = useState(false);
  useEffect(() => {
    setBroken(false);
  }, [value]);

  const valid = value.trim() && isValidHttpsUrl(value.trim(), true) && !broken;

  return (
    <div className="mt-1.5 rounded-lg border border-[#1F1F2E]/90 bg-[#09090D]/60 p-2.5 space-y-2">
      <div className="flex items-center gap-2.5">
        <div className="h-10 w-12 shrink-0 overflow-hidden border border-[#2A2A3D] bg-[#12121A] flex items-center justify-center">
          {valid ? (
            <img
              src={value.trim()}
              alt={label}
              referrerPolicy="no-referrer"
              onError={() => setBroken(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <ImageIcon className="h-4 w-4 text-[#64748B]" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-medium text-[#CBD5E1]">{label}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              {canUseVideoThumb && (
                <button
                  type="button"
                  onClick={onUseVideoThumb}
                  className="rounded border border-[#2A2A3D] bg-[#12121A] px-2 py-0.5 text-[10px] font-medium text-[#CBD5E1] hover:border-[#E50914] hover:text-white cursor-pointer"
                >
                  Use Video Thumb
                </button>
              )}
              <button
                type="button"
                disabled={fetching}
                onClick={onFetch}
                className="inline-flex items-center gap-1 rounded bg-[#1F1F2E] px-2 py-0.5 text-[10px] font-semibold text-[#F8FAFC] hover:bg-[#E50914] transition-colors cursor-pointer disabled:opacity-50"
              >
                {fetching ? <Loader2 className="h-2.5 w-2.5 animate-spin" /> : <Wand2 className="h-2.5 w-2.5" />}
                <span>{fetching ? 'Fetching...' : 'Fetch Image'}</span>
              </button>
            </div>
          </div>
          <input
            type="text"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            className="w-full rounded border border-[#1F1F2E] bg-[#09090D] px-2.5 py-1 text-[11px] text-[#F8FAFC] placeholder-[#64748B] focus:border-[#E50914] focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}

export function VideoForm({
  editingVideo,
  categories,
  channels,
  models,
  blockYouTubeShorts,
  onSaved,
  onCancel,
  onDeleted,
  onCategoryCreated,
  onChannelCreated,
  onModelCreated,
}: {
  editingVideo: Video | null;
  categories: Category[];
  channels: Channel[];
  models: CreatorModel[];
  blockYouTubeShorts: boolean;
  onSaved: () => void;
  onCancel: () => void;
  onDeleted?: (videoId: string) => Promise<void>;
  onCategoryCreated: (cat: Category) => void;
  onChannelCreated: (ch: Channel) => void;
  onModelCreated: (mod: CreatorModel) => void;
}) {
  const [originalUrl, setOriginalUrl] = useState(editingVideo?.original_url || '');
  const [playableUrl, setPlayableUrl] = useState(editingVideo?.playable_url || '');
  const [title, setTitle] = useState(editingVideo?.title || '');
  const [description, setDescription] = useState(editingVideo?.description || '');
  const [thumbnailUrl, setThumbnailUrl] = useState(editingVideo?.thumbnail_url || '');
  const [durationSeconds, setDurationSeconds] = useState(String(editingVideo?.duration_seconds || 0));
  const [provider, setProvider] = useState<VideoProvider>(editingVideo?.provider || 'mp4');
  const [type, setType] = useState<VideoType>(editingVideo?.type || 'video');
  const [categoryId, setCategoryId] = useState(editingVideo?.category_id || '');
  const [channelId, setChannelId] = useState(editingVideo?.channel_id || '');
  const [modelIds, setModelIds] = useState<string[]>(editingVideo?.model_ids || []);
  const [isFeatured, setIsFeatured] = useState(editingVideo?.is_featured || false);

  const [modelSearch, setModelSearch] = useState('');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newCategoryImage, setNewCategoryImage] = useState('');
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [categoryImageUrl, setCategoryImageUrl] = useState('');
  const [fetchingCategoryImg, setFetchingCategoryImg] = useState(false);

  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelImage, setNewChannelImage] = useState('');
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [channelImageUrl, setChannelImageUrl] = useState('');
  const [fetchingChannelImg, setFetchingChannelImg] = useState(false);

  const [newModelName, setNewModelName] = useState('');
  const [newModelImage, setNewModelImage] = useState('');
  const [showNewModel, setShowNewModel] = useState(false);
  const [modelImageDrafts, setModelImageDrafts] = useState<Record<string, string>>({});
  const [fetchingModelImgId, setFetchingModelImgId] = useState<string | null>(null);

  const [autoCreateMeta, setAutoCreateMeta] = useState(true);
  const [detectedTags, setDetectedTags] = useState<string[]>(editingVideo?.tags || []);
  const [thumbBroken, setThumbBroken] = useState(false);
  const [embedStatus, setEmbedStatus] = useState<MetaFetchResult['embed_status'] | null>(null);
  const [streamNote, setStreamNote] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const [fetching, setFetching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const lastAutoFetchedUrlRef = useRef<string>(editingVideo?.original_url || '');
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    setThumbBroken(false);
  }, [thumbnailUrl]);

  // Keep selected Category / Channel / Model image inputs synced when selection changes
  useEffect(() => {
    if (!categoryId) {
      setCategoryImageUrl('');
      return;
    }
    const found = categories.find((c) => c.id === categoryId);
    setCategoryImageUrl(found?.thumbnail_url || '');
  }, [categoryId, categories]);

  useEffect(() => {
    if (!channelId) {
      setChannelImageUrl('');
      return;
    }
    const found = channels.find((c) => c.id === channelId);
    setChannelImageUrl(found?.avatar_url || '');
  }, [channelId, channels]);

  useEffect(() => {
    setModelImageDrafts((prev) => {
      const next = { ...prev };
      for (const id of modelIds) {
        if (next[id] === undefined) {
          const found = models.find((m) => m.id === id);
          next[id] = found?.avatar_url || '';
        }
      }
      return next;
    });
  }, [modelIds, models]);

  const handleAutoFetch = useCallback(
    async (targetUrl?: string, opts?: { isAuto?: boolean }) => {
      const urlToFetch = (targetUrl ?? originalUrl).trim();
      if (!isValidHttpsUrl(urlToFetch)) {
        if (!opts?.isAuto) {
          setError('Paste a valid https:// video URL before auto-fetching.');
        }
        return;
      }

      const seq = ++fetchSeqRef.current;
      lastAutoFetchedUrlRef.current = urlToFetch;
      setError(null);
      setNotice(null);
      setFetching(true);

      try {
        const meta = await api.metaFetch(urlToFetch, editingVideo ? type : undefined, autoCreateMeta);
        if (seq !== fetchSeqRef.current) return;

        if (meta.title) setTitle(meta.title);
        if (meta.description) setDescription(meta.description);
        if (meta.thumbnail_url) setThumbnailUrl(meta.thumbnail_url);
        if (meta.playable_url) setPlayableUrl(meta.playable_url);
        setProvider(meta.provider);
        setDurationSeconds(meta.duration_seconds > 0 ? String(meta.duration_seconds) : '0');
        if (!editingVideo && meta.detected_type) {
          setType(meta.detected_type);
        }

        if (meta.created_categories && meta.created_categories.length > 0) {
          for (const created of meta.created_categories) {
            onCategoryCreated(created);
          }
        } else if (meta.created_category) {
          onCategoryCreated(meta.created_category);
        }
        setCategoryId(meta.suggested_category_id || '');

        if (meta.created_channel) {
          onChannelCreated(meta.created_channel);
        }
        setChannelId(meta.suggested_channel_id || '');
        if (meta.channel_avatar_url) {
          setChannelImageUrl(meta.channel_avatar_url);
        }

        if (meta.created_models && meta.created_models.length > 0) {
          for (const created of meta.created_models) {
            onModelCreated(created);
          }
        }
        setModelIds(meta.suggested_model_ids || []);
        if (meta.model_avatar_urls && Object.keys(meta.model_avatar_urls).length > 0) {
          setModelImageDrafts((prev) => {
            const next = { ...prev };
            for (const created of meta.created_models || []) {
              if (created.avatar_url) next[created.id] = created.avatar_url;
            }
            return next;
          });
        }

        setDetectedTags(meta.tags || []);
        setEmbedStatus(meta.embed_status || null);
        setStreamNote(meta.stream_note || null);

        const summary: string[] = [`Fetched ${meta.source_name}`];
        if (meta.embed_status === 'playable_direct') {
          summary.push('Direct Stream Ready');
        } else if (meta.embed_status === 'playable_embed') {
          summary.push('Embed Player Ready');
        }
        if (meta.suggested_category_name) {
          summary.push(
            `Category: ${meta.suggested_category_name}${meta.created_category ? ' (new)' : ''}`
          );
        }
        if (meta.channel_name) {
          summary.push(
            `Channel: ${meta.channel_name}${meta.created_channel ? ' (new)' : ''}${meta.channel_avatar_url ? ' · photo' : ''}`
          );
        }
        if (meta.suggested_model_names && meta.suggested_model_names.length > 0) {
          const newCount = meta.created_models?.length || 0;
          const photoCount = Object.keys(meta.model_avatar_urls || {}).length;
          summary.push(
            `Model: ${meta.suggested_model_names.join(', ')}${newCount > 0 ? ` (${newCount} new)` : ''}${photoCount > 0 ? ` · ${photoCount} photo` : ''}`
          );
        }
        if (meta.duration_seconds > 0) {
          summary.push(`${meta.duration_seconds}s`);
        }
        if (!editingVideo && meta.detected_type === 'short') {
          summary.push('Short (9:16)');
        }
        setNotice(`${summary.join(' · ')}. Review and save.`);
      } catch (err) {
        if (seq !== fetchSeqRef.current) return;
        setError(err instanceof Error ? err.message : 'Auto-fetch failed.');
      } finally {
        if (seq === fetchSeqRef.current) {
          setFetching(false);
        }
      }
    },
    [autoCreateMeta, editingVideo, onCategoryCreated, onChannelCreated, onModelCreated, originalUrl, type]
  );

  // Auto-probe duration directly from browser metadata for direct MP4/WebM links
  useEffect(() => {
    const trimmed = playableUrl.trim();
    if (!isValidHttpsUrl(trimmed)) return;
    if (inferDirectStreamKind(trimmed) !== 'mp4') return;
    if ((parseInt(durationSeconds, 10) || 0) > 0) return;

    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    let cancelled = false;

    const handleLoaded = () => {
      if (cancelled) return;
      if (Number.isFinite(probe.duration) && probe.duration > 0) {
        const secs = Math.round(probe.duration);
        setDurationSeconds(String(secs));
      }
      probe.removeAttribute('src');
      probe.load();
    };
    const handleErr = () => {
      probe.removeAttribute('src');
    };

    probe.addEventListener('loadedmetadata', handleLoaded);
    probe.addEventListener('error', handleErr);
    probe.src = trimmed;

    return () => {
      cancelled = true;
      probe.removeEventListener('loadedmetadata', handleLoaded);
      probe.removeEventListener('error', handleErr);
      probe.removeAttribute('src');
    };
  }, [playableUrl, durationSeconds]);

  // Clear embed warning if admin manually enters a direct MP4/HLS stream URL
  useEffect(() => {
    const kind = inferDirectStreamKind(playableUrl.trim());
    if (kind && embedStatus !== 'playable_direct') {
      setEmbedStatus('playable_direct');
      setStreamNote(`Direct ${kind.toUpperCase()} stream ready — plays natively inside this site.`);
    }
  }, [playableUrl, embedStatus]);

  // Debounced auto-fetch when a new valid https:// URL is entered
  useEffect(() => {
    if (editingVideo) return;
    const trimmed = originalUrl.trim();
    if (!isValidHttpsUrl(trimmed) || trimmed === lastAutoFetchedUrlRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      void handleAutoFetch(trimmed, { isAuto: true });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [editingVideo, handleAutoFetch, originalUrl]);

  const fetchAndSetImage = async (opts: {
    kind: 'category' | 'channel' | 'model';
    name: string;
    currentValue: string;
    onSuccess: (url: string) => void;
    setBusy: (busy: boolean) => void;
  }) => {
    setError(null);
    setNotice(null);
    const trimmedInput = opts.currentValue.trim();
    if (!trimmedInput && !originalUrl.trim()) {
      setError(`Paste a ${opts.kind} page URL, image URL, or video URL first.`);
      return;
    }
    opts.setBusy(true);
    try {
      const targetUrl =
        trimmedInput && isValidHttpsUrl(trimmedInput) ? trimmedInput : undefined;
      const res = await api.fetchProfileImage({
        kind: opts.kind,
        name: opts.name,
        target_url: targetUrl,
        source_video_url: originalUrl.trim() && isValidHttpsUrl(originalUrl.trim()) ? originalUrl.trim() : undefined,
      });
      opts.onSuccess(res.image_url);
      setNotice(`Fetched ${opts.kind} image from ${res.source}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not fetch ${opts.kind} image.`);
    } finally {
      opts.setBusy(false);
    }
  };

  const handleInlineCreateCategory = async () => {
    const trimmed = newCategoryName.trim();
    if (trimmed.length < 2) return;
    setError(null);
    try {
      const img = newCategoryImage.trim();
      const created = await api.createCategory({
        name: trimmed,
        ...(img && isValidHttpsUrl(img, true) ? { thumbnail_url: img } : {}),
      });
      onCategoryCreated(created);
      setCategoryId(created.id);
      if (img) setCategoryImageUrl(img);
      setNewCategoryName('');
      setNewCategoryImage('');
      setShowNewCategory(false);
      setNotice(`Created category “${created.name}”.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create category.');
    }
  };

  const handleInlineCreateChannel = async () => {
    const trimmed = newChannelName.trim();
    if (trimmed.length < 2) return;
    setError(null);
    try {
      const img = newChannelImage.trim();
      const created = await api.createChannel({
        name: trimmed,
        ...(img && isValidHttpsUrl(img, true) ? { avatar_url: img } : {}),
      });
      onChannelCreated(created);
      setChannelId(created.id);
      if (img) setChannelImageUrl(img);
      setNewChannelName('');
      setNewChannelImage('');
      setShowNewChannel(false);
      setNotice(`Created channel “${created.name}”.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create channel.');
    }
  };

  const handleInlineCreateModel = async () => {
    const trimmed = newModelName.trim();
    if (trimmed.length < 2) return;
    setError(null);
    try {
      const img = newModelImage.trim();
      const created = await api.createModel({
        name: trimmed,
        ...(img && isValidHttpsUrl(img, true) ? { avatar_url: img } : {}),
      });
      onModelCreated(created);
      setModelIds((prev) => [...prev, created.id]);
      if (img) {
        setModelImageDrafts((prev) => ({ ...prev, [created.id]: img }));
      }
      setNewModelName('');
      setNewModelImage('');
      setShowNewModel(false);
      setNotice(`Created model “${created.name}”.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create model.');
    }
  };

  const toggleModel = (id: string) => {
    setModelIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (!isValidHttpsUrl(originalUrl)) {
      setError('Source URL must start with https://.');
      return;
    }
    if (!isValidHttpsUrl(playableUrl)) {
      setError('Playable embed/stream URL must start with https://.');
      return;
    }
    if (!isValidHttpsUrl(thumbnailUrl, true)) {
      setError('Thumbnail URL must be a valid https:// URL or internal asset path.');
      return;
    }
    if (type === 'short' && blockYouTubeShorts && (isYouTubeUrl(originalUrl) || isYouTubeUrl(playableUrl))) {
      setError('YouTube URLs are blocked for Shorts in Platform Settings.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        type,
        provider,
        original_url: originalUrl.trim(),
        playable_url: playableUrl.trim(),
        thumbnail_url: thumbnailUrl.trim(),
        duration_seconds: Math.max(0, parseInt(durationSeconds, 10) || 0),
        category_id: categoryId,
        channel_id: channelId,
        model_ids: modelIds,
        tags: detectedTags,
        is_featured: isFeatured,
      };
      // Persist any custom/fetched images set for Category, Channel, or selected Models
      if (categoryId && categoryImageUrl.trim() && isValidHttpsUrl(categoryImageUrl.trim(), true)) {
        const curCat = categories.find((c) => c.id === categoryId);
        if (curCat && curCat.thumbnail_url !== categoryImageUrl.trim()) {
          await api.updateCategory(categoryId, { thumbnail_url: categoryImageUrl.trim() }).catch(() => {});
        }
      }
      if (channelId && channelImageUrl.trim() && isValidHttpsUrl(channelImageUrl.trim(), true)) {
        const curCh = channels.find((c) => c.id === channelId);
        if (curCh && curCh.avatar_url !== channelImageUrl.trim()) {
          await api.updateChannel(channelId, { avatar_url: channelImageUrl.trim() }).catch(() => {});
        }
      }
      for (const mId of modelIds) {
        const nextImg = (modelImageDrafts[mId] || '').trim();
        if (!nextImg || !isValidHttpsUrl(nextImg, true)) continue;
        const curMod = models.find((m) => m.id === mId);
        if (curMod && curMod.avatar_url !== nextImg) {
          await api.updateModel(mId, { avatar_url: nextImg }).catch(() => {});
        }
      }

      if (editingVideo) {
        await api.updateVideo(editingVideo.id, payload);
      } else {
        await api.createVideo(payload);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save video.');
    } finally {
      setSaving(false);
    }
  };

  const filteredModels = models.filter((m) =>
    m.name.toLowerCase().includes(modelSearch.trim().toLowerCase())
  );

  return (
    <form onSubmit={handleSubmit} className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-6 space-y-6">
      <div className="flex items-center justify-between border-b border-[#1F1F2E] pb-4">
        <h2 className="text-lg font-semibold text-[#F8FAFC]">
          {editingVideo ? `Edit “${editingVideo.title}”` : 'Add External Video Link'}
        </h2>
        <button
          type="button"
          onClick={onCancel}
          className="text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
        >
          Cancel
        </button>
      </div>

      {/* Source URL + Auto-Fetch */}
      <div className="space-y-2">
        <label htmlFor="vid-original-url" className="block text-xs font-medium text-[#CBD5E1]">
          Official Video URL (https://)
        </label>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="vid-original-url"
            type="url"
            required
            value={originalUrl}
            onChange={(e) => setOriginalUrl(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text').trim();
              if (isValidHttpsUrl(pasted)) {
                window.setTimeout(() => {
                  void handleAutoFetch(pasted, { isAuto: true });
                }, 0);
              }
            }}
            placeholder="Paste https:// link (Vimeo, Dailymotion, Archive, Streamable, Reddit, TikTok, MP4, HLS)"
            className="flex-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/50 focus:border-[#E50914] focus:outline-none"
          />
          {originalUrl && (
            <button
              type="button"
              onClick={() => {
                setOriginalUrl('');
                setPlayableUrl('');
                setTitle('');
                setDescription('');
                setThumbnailUrl('');
                setDurationSeconds('0');
                setDetectedTags([]);
                setEmbedStatus(null);
                setStreamNote(null);
                setNotice(null);
                setError(null);
                setShowPreview(false);
                lastAutoFetchedUrlRef.current = '';
              }}
              aria-label="Clear link"
              title="Clear pasted link"
              className="inline-flex items-center justify-center rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2.5 text-[#94A3B8] hover:border-[#E50914] hover:text-[#E50914] transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleAutoFetch()}
            disabled={fetching}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#171722] px-4 py-2.5 text-xs font-semibold text-[#F8FAFC] hover:border-[#E50914] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            {fetching ? (
              <Loader2 className="h-4 w-4 text-[#E50914] animate-spin" />
            ) : (
              <Wand2 className="h-4 w-4 text-[#E50914]" />
            )}
            <span>{fetching ? 'Fetching...' : 'Auto-Fetch Info'}</span>
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <label className="inline-flex items-center gap-2 text-xs text-[#94A3B8] cursor-pointer">
            <input
              type="checkbox"
              checked={autoCreateMeta}
              onChange={(e) => setAutoCreateMeta(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#E50914]"
            />
            <span>Auto-create missing Category, Channel &amp; Model</span>
          </label>
          <span className="text-[11px] text-[#94A3B8]">
            Paste any link to auto-fill title, thumbnail, category, channel, models &amp; duration.
          </span>
        </div>
        {notice && (
          <div role="status" className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-300">
            {notice}
          </div>
        )}
        {streamNote && (embedStatus === 'embed_blocked' || embedStatus === 'unknown') && (
          <div
            role="alert"
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200"
          >
            {streamNote}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label htmlFor="vid-title" className="block text-xs font-medium text-[#CBD5E1]">
            Title
          </label>
          <input
            id="vid-title"
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Enter video title"
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label htmlFor="vid-type" className="block text-xs font-medium text-[#CBD5E1]">
              Content Type
            </label>
            <select
              id="vid-type"
              value={type}
              onChange={(e) => setType(e.target.value as VideoType)}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            >
              <option value="video">Video (16:9)</option>
              <option value="short">Short (9:16)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="vid-duration" className="block text-xs font-medium text-[#CBD5E1]">
              Duration (sec)
            </label>
            <input
              id="vid-duration"
              type="number"
              min={0}
              value={durationSeconds}
              onChange={(e) => setDurationSeconds(e.target.value)}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] tabular-nums focus:border-[#E50914] focus:outline-none"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="vid-playable-url" className="block text-xs font-medium text-[#CBD5E1]">
              Resolved Embed / Stream URL
            </label>
            {isValidHttpsUrl(playableUrl.trim()) && (
              <button
                type="button"
                onClick={() => setShowPreview((p) => !p)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#E50914] hover:underline cursor-pointer"
              >
                {showPreview ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                <span>{showPreview ? 'Hide Preview' : 'Test Play'}</span>
              </button>
            )}
          </div>
          <input
            id="vid-playable-url"
            type="url"
            required
            value={playableUrl}
            onChange={(e) => setPlayableUrl(e.target.value)}
            placeholder="https://player.vimeo.com/video/..."
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
          {showPreview && isValidHttpsUrl(playableUrl.trim()) && (
            <div className="mt-2 aspect-video w-full overflow-hidden rounded-lg border border-[#1F1F2E] bg-black">
              <PreviewMedia url={playableUrl.trim()} />
            </div>
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="vid-provider" className="block text-xs font-medium text-[#CBD5E1]">
            Player Provider
          </label>
          <select
            id="vid-provider"
            value={provider}
            onChange={(e) => setProvider(e.target.value as VideoProvider)}
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          >
            {PROVIDERS.map((p) => (
              <option key={p.value} value={p.value}>{p.label}</option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-2">
        <label htmlFor="vid-thumb" className="block text-xs font-medium text-[#CBD5E1]">
          Thumbnail URL (required fallback)
        </label>
        <div className="flex flex-col sm:flex-row gap-3 items-start">
          <input
            id="vid-thumb"
            type="text"
            required
            value={thumbnailUrl}
            onChange={(e) => setThumbnailUrl(e.target.value)}
            placeholder="https://... or /api/posters/midnight-express.svg"
            className="w-full sm:flex-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
          {thumbnailUrl.trim() && isValidHttpsUrl(thumbnailUrl.trim(), true) && !thumbBroken && (
            <div
              className={`shrink-0 overflow-hidden rounded-lg border border-[#1F1F2E] bg-[#09090D] ${
                type === 'short' ? 'w-14 aspect-[9/16]' : 'w-28 aspect-video'
              }`}
            >
              <img
                src={thumbnailUrl.trim()}
                alt="Thumbnail preview"
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => setThumbBroken(true)}
                className="h-full w-full object-cover"
              />
            </div>
          )}
        </div>
        {thumbBroken && thumbnailUrl.trim() && (
          <p className="text-[11px] text-[#FCA5A5]">
            Preview unavailable for this URL. Check the image link or replace it manually.
          </p>
        )}
      </div>

      <div className="space-y-1.5">
        <label htmlFor="vid-desc" className="block text-xs font-medium text-[#CBD5E1]">
          Description
        </label>
        <textarea
          id="vid-desc"
          rows={3}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Short editorial synopsis..."
          className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
        />
      </div>

      {/* Category Picker + Channel Picker + Inline Creators */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="vid-category" className="text-xs font-medium text-[#CBD5E1]">
                Category (auto from link)
              </label>
              <button
                type="button"
                onClick={() => setShowNewCategory((s) => !s)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#E50914] hover:underline cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>New Category</span>
              </button>
            </div>
            <select
              id="vid-category"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            >
              <option value="">None / Auto-detect</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>

            {categoryId && (
              <EntityImageField
                label="Category Image (optional)"
                value={categoryImageUrl}
                onChange={setCategoryImageUrl}
                onFetch={() =>
                  void fetchAndSetImage({
                    kind: 'category',
                    name: categories.find((c) => c.id === categoryId)?.name || '',
                    currentValue: categoryImageUrl,
                    onSuccess: setCategoryImageUrl,
                    setBusy: setFetchingCategoryImg,
                  })
                }
                onUseVideoThumb={() => setCategoryImageUrl(thumbnailUrl.trim())}
                canUseVideoThumb={Boolean(thumbnailUrl.trim() && isValidHttpsUrl(thumbnailUrl.trim(), true))}
                fetching={fetchingCategoryImg}
                placeholder="Paste image URL or category page URL to fetch..."
              />
            )}

            {showNewCategory && (
              <div className="space-y-1.5 pt-1">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="Category name"
                    className="flex-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleInlineCreateCategory}
                    className="rounded-lg bg-[#E50914] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <EntityImageField
                  label="New Category Image"
                  value={newCategoryImage}
                  onChange={setNewCategoryImage}
                  onFetch={() =>
                    void fetchAndSetImage({
                      kind: 'category',
                      name: newCategoryName,
                      currentValue: newCategoryImage,
                      onSuccess: setNewCategoryImage,
                      setBusy: setFetchingCategoryImg,
                    })
                  }
                  onUseVideoThumb={() => setNewCategoryImage(thumbnailUrl.trim())}
                  canUseVideoThumb={Boolean(thumbnailUrl.trim() && isValidHttpsUrl(thumbnailUrl.trim(), true))}
                  fetching={fetchingCategoryImg}
                  placeholder="Optional image URL or page URL..."
                />
              </div>
            )}
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label htmlFor="vid-channel" className="text-xs font-medium text-[#CBD5E1]">
                Channel (auto from link)
              </label>
              <button
                type="button"
                onClick={() => setShowNewChannel((s) => !s)}
                className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>New Channel</span>
              </button>
            </div>
            <select
              id="vid-channel"
              value={channelId}
              onChange={(e) => setChannelId(e.target.value)}
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2.5 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
            >
              <option value="">No channel</option>
              {channels.map((ch) => (
                <option key={ch.id} value={ch.id}>{ch.name}</option>
              ))}
            </select>

            {channelId && (
              <EntityImageField
                label="Channel Image"
                value={channelImageUrl}
                onChange={setChannelImageUrl}
                onFetch={() =>
                  void fetchAndSetImage({
                    kind: 'channel',
                    name: channels.find((c) => c.id === channelId)?.name || '',
                    currentValue: channelImageUrl,
                    onSuccess: setChannelImageUrl,
                    setBusy: setFetchingChannelImg,
                  })
                }
                onUseVideoThumb={() => setChannelImageUrl(thumbnailUrl.trim())}
                canUseVideoThumb={Boolean(thumbnailUrl.trim() && isValidHttpsUrl(thumbnailUrl.trim(), true))}
                fetching={fetchingChannelImg}
                placeholder="Paste image URL or channel profile URL to fetch..."
              />
            )}

            {showNewChannel && (
              <div className="space-y-1.5 pt-1">
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newChannelName}
                    onChange={(e) => setNewChannelName(e.target.value)}
                    placeholder="Channel name"
                    className="flex-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleInlineCreateChannel}
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#052E16] cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                <EntityImageField
                  label="New Channel Image"
                  value={newChannelImage}
                  onChange={setNewChannelImage}
                  onFetch={() =>
                    void fetchAndSetImage({
                      kind: 'channel',
                      name: newChannelName,
                      currentValue: newChannelImage,
                      onSuccess: setNewChannelImage,
                      setBusy: setFetchingChannelImg,
                    })
                  }
                  onUseVideoThumb={() => setNewChannelImage(thumbnailUrl.trim())}
                  canUseVideoThumb={Boolean(thumbnailUrl.trim() && isValidHttpsUrl(thumbnailUrl.trim(), true))}
                  fetching={fetchingChannelImg}
                  placeholder="Optional image URL or channel page URL..."
                />
              </div>
            )}
          </div>
        </div>

        {/* Multi-select Models + Inline New Model */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="model-filter-input" className="text-xs font-medium text-[#CBD5E1]">
              Models / Creators ({modelIds.length} selected)
            </label>
            <button
              type="button"
              onClick={() => setShowNewModel((s) => !s)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#E50914] hover:underline cursor-pointer"
            >
              <Plus className="h-3 w-3" />
              <span>New Model</span>
            </button>
          </div>
          <input
            id="model-filter-input"
            type="text"
            value={modelSearch}
            onChange={(e) => setModelSearch(e.target.value)}
            placeholder="Filter models..."
            className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          />
          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto pt-1">
            {filteredModels.map((mod) => {
              const selected = modelIds.includes(mod.id);
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => toggleModel(mod.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#E50914] text-white'
                      : 'border border-[#1F1F2E] bg-[#09090D] text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {mod.name}
                </button>
              );
            })}
          </div>
          {modelIds.length > 0 && (
            <div className="space-y-1.5 pt-1">
              {modelIds.map((mId) => {
                const mod = models.find((m) => m.id === mId);
                if (!mod) return null;
                return (
                  <EntityImageField
                    key={mId}
                    label={`${mod.name} — Model Image`}
                    value={modelImageDrafts[mId] ?? mod.avatar_url ?? ''}
                    onChange={(next) =>
                      setModelImageDrafts((prev) => ({ ...prev, [mId]: next }))
                    }
                    onFetch={() =>
                      void fetchAndSetImage({
                        kind: 'model',
                        name: mod.name,
                        currentValue: modelImageDrafts[mId] ?? mod.avatar_url ?? '',
                        onSuccess: (url) =>
                          setModelImageDrafts((prev) => ({ ...prev, [mId]: url })),
                        setBusy: (busy) => setFetchingModelImgId(busy ? mId : null),
                      })
                    }
                    onUseVideoThumb={() =>
                      setModelImageDrafts((prev) => ({ ...prev, [mId]: thumbnailUrl.trim() }))
                    }
                    canUseVideoThumb={Boolean(thumbnailUrl.trim() && isValidHttpsUrl(thumbnailUrl.trim(), true))}
                    fetching={fetchingModelImgId === mId}
                    placeholder="Paste image URL or model profile URL to fetch..."
                  />
                );
              })}
            </div>
          )}

          {showNewModel && (
            <div className="space-y-1.5 pt-1">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newModelName}
                  onChange={(e) => setNewModelName(e.target.value)}
                  placeholder="Model name"
                  className="flex-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleInlineCreateModel}
                  className="rounded-lg bg-[#E50914] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  Add
                </button>
              </div>
              <EntityImageField
                label="New Model Image"
                value={newModelImage}
                onChange={setNewModelImage}
                onFetch={() =>
                  void fetchAndSetImage({
                    kind: 'model',
                    name: newModelName,
                    currentValue: newModelImage,
                    onSuccess: setNewModelImage,
                    setBusy: (busy) => setFetchingModelImgId(busy ? '__new__' : null),
                  })
                }
                onUseVideoThumb={() => setNewModelImage(thumbnailUrl.trim())}
                canUseVideoThumb={Boolean(thumbnailUrl.trim() && isValidHttpsUrl(thumbnailUrl.trim(), true))}
                fetching={fetchingModelImgId === '__new__'}
                placeholder="Optional image URL or model profile URL..."
              />
            </div>
          )}
          {detectedTags.length > 0 && (
            <p className="pt-1 text-[11px] text-[#94A3B8] leading-relaxed">
              Detected tags: {detectedTags.join(', ')}
            </p>
          )}
        </div>
      </div>

      <label className="inline-flex items-center gap-2.5 text-sm text-[#F8FAFC] cursor-pointer">
        <input
          type="checkbox"
          checked={isFeatured}
          onChange={(e) => setIsFeatured(e.target.checked)}
          className="h-4 w-4 accent-[#E50914]"
        />
        <span>Feature in Home Hero Spotlight</span>
      </label>

      {error && (
        <div role="alert" className="rounded-lg border border-[#E50914]/40 bg-[#E50914]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1F1F2E]">
        <div>
          {editingVideo && onDeleted && (
            confirmDelete ? (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    setDeleting(true);
                    setError(null);
                    try {
                      await onDeleted(editingVideo.id);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Could not delete link.');
                      setDeleting(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E50914] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#F40612] disabled:opacity-50 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>{deleting ? 'Deleting...' : 'Confirm Delete'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="text-xs text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  Keep
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E50914]/40 px-3.5 py-2 text-xs font-semibold text-[#FCA5A5] hover:bg-[#E50914]/15 hover:text-[#E50914] cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete Link</span>
              </button>
            )
          )}
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg border border-[#1F1F2E] px-4 py-2 text-sm font-medium text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#E50914] px-6 py-2 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors disabled:opacity-50 cursor-pointer"
          >
            {saving ? 'Saving...' : editingVideo ? 'Save Changes' : 'Add Video'}
          </button>
        </div>
      </div>
    </form>
  );
}
