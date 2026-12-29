import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Film,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  Smartphone,
  Square,
  Tv,
  UserPlus,
  Users,
  Video as VideoIcon,
} from 'lucide-react';
import { formatDuration } from '../../../shared/logic.ts';
import type {
  BulkImportResponse,
  BulkImportVideoResult,
  Category,
  ChannelFetchResult,
} from '../../../shared/types.ts';
import { api } from '../../lib/api.ts';
import { Link } from '../../lib/router.tsx';

const MAX_BATCH_SIZE = 200;

interface ChannelImportTabProps {
  categories: Category[];
  onImported: () => void;
}

export function ChannelImportTab({ categories, onImported }: ChannelImportTabProps) {
  const [profileUrl, setProfileUrl] = useState('');
  const [importKind, setImportKind] = useState<'channel' | 'model' | 'page'>('channel');
  const [contentFilter, setContentFilter] = useState<'video' | 'short' | 'all'>('video');
  const [fetching, setFetching] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [channel, setChannel] = useState<ChannelFetchResult | null>(null);

  // Editable model/channel metadata before import
  const [modelName, setModelName] = useState('');
  const [modelAvatar, setModelAvatar] = useState('');
  const [avatarBroken, setAvatarBroken] = useState(false);
  const [modelBio, setModelBio] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [typeOverride, setTypeOverride] = useState<'auto' | 'video' | 'short'>('video');

  const [selectedUrls, setSelectedUrls] = useState<string[]>([]);
  const [hideImported, setHideImported] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<BulkImportResponse | null>(null);
  const [importProgress, setImportProgress] = useState<{
    total: number;
    completed: number;
    imported: number;
    skipped: number;
    failed: number;
    currentTitle: string;
    stopped: boolean;
    items: BulkImportVideoResult[];
  } | null>(null);
  const cancelImportRef = useRef(false);

  const newVideos = useMemo(() => {
    if (!channel) return [];
    return channel.videos.filter((v) => !v.already_imported);
  }, [channel]);

  const visibleVideos = useMemo(() => {
    if (!channel) return [];
    return hideImported ? newVideos : channel.videos;
  }, [channel, hideImported, newVideos]);

  const runFetchProfile = async (targetUrl: string, filter: 'video' | 'short' | 'all') => {
    const trimmed = targetUrl.trim();
    if (!trimmed) return;

    setFetching(true);
    setFetchError(null);
    setImportError(null);
    setImportResult(null);
    try {
      const res = await api.fetchChannel(trimmed, filter);
      setChannel(res);
      setModelName(res.channel_name);
      setModelAvatar(res.avatar_url || '');
      setAvatarBroken(false);
      setModelBio(res.bio || '');
      setTypeOverride(filter === 'all' ? 'auto' : filter);
      // Pre-select up to MAX_BATCH_SIZE videos that aren't already imported
      const fresh = res.videos.filter((v) => !v.already_imported).slice(0, MAX_BATCH_SIZE);
      setSelectedUrls(fresh.map((v) => v.url));
    } catch (err) {
      setChannel(null);
      setSelectedUrls([]);
      setFetchError(err instanceof Error ? err.message : 'Unable to fetch channel profile.');
    } finally {
      setFetching(false);
    }
  };

  const handleFetchProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await runFetchProfile(profileUrl, contentFilter);
  };

  const handleRefetchNew = async () => {
    const target = profileUrl.trim() || channel?.source_url || '';
    if (!target) return;
    setProfileUrl(target);
    await runFetchProfile(target, contentFilter);
  };

  const toggleVideo = (url: string) => {
    setImportError(null);
    setSelectedUrls((prev) => {
      if (prev.includes(url)) return prev.filter((u) => u !== url);
      if (prev.length >= MAX_BATCH_SIZE) {
        setImportError(`You can import up to ${MAX_BATCH_SIZE} videos per batch.`);
        return prev;
      }
      return [...prev, url];
    });
  };

  const handleSelectBatch = () => {
    setImportError(null);
    if (!channel) return;
    const pool = channel.videos.filter((v) => !v.already_imported).slice(0, MAX_BATCH_SIZE);
    if (pool.length === 0) {
      setImportError('No new unimported items found in this scan. Try "Re-fetch New" to check the profile again.');
      return;
    }
    setSelectedUrls(pool.map((v) => v.url));
  };

  const handleClearSelection = () => {
    setImportError(null);
    setSelectedUrls([]);
  };

  const handleStopImport = () => {
    cancelImportRef.current = true;
  };

  const handleBulkImport = async () => {
    if (!channel) return;
    const isPageMode = importKind === 'page';
    const trimmedName = modelName.trim();
    if (!isPageMode && trimmedName.length < 2) {
      setImportError(`Enter a valid ${importKind} name (at least 2 characters).`);
      return;
    }
    const picked = channel.videos.filter((v) => selectedUrls.includes(v.url));
    if (picked.length === 0) {
      setImportError('Select at least one video to import.');
      return;
    }

    cancelImportRef.current = false;
    setImporting(true);
    setImportError(null);
    setImportResult(null);

    const total = picked.length;
    let importedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;
    const allResults: BulkImportVideoResult[] = [];
    let linkedModel: BulkImportResponse['model'] = null;
    let linkedChannel: BulkImportResponse['channel'] = null;
    let activeModelId: string | null = importKind === 'model' ? channel.existing_model_id : null;
    let activeChannelId: string | null =
      importKind === 'channel' ? (channel.existing_channel_id ?? null) : null;

    setImportProgress({
      total,
      completed: 0,
      imported: 0,
      skipped: 0,
      failed: 0,
      currentTitle: picked[0].title,
      stopped: false,
      items: [],
    });

    try {
      for (let i = 0; i < picked.length; i++) {
        if (cancelImportRef.current) break;
        const vid = picked[i];
        setImportProgress({
          total,
          completed: i,
          imported: importedCount,
          skipped: skippedCount,
          failed: failedCount,
          currentTitle: vid.title,
          stopped: false,
          items: [...allResults],
        });

        try {
          const singleRes = await api.importChannel({
            import_kind: importKind,
            model: {
              name: isPageMode ? '' : trimmedName,
              avatar_url: isPageMode ? undefined : modelAvatar.trim() || undefined,
              bio: isPageMode ? '' : modelBio.trim(),
              social_url: isPageMode ? '' : channel.source_url,
              existing_model_id: importKind === 'model' ? activeModelId : null,
              existing_channel_id: importKind === 'channel' ? activeChannelId : null,
            },
            category_id: selectedCategoryId || undefined,
            type_override: typeOverride,
            videos: [
              {
                url: vid.url,
                title: vid.title,
                thumbnail_url: vid.thumbnail_url,
                duration_seconds: vid.duration_seconds,
                type: vid.type,
              },
            ],
          });

          if (singleRes.model) {
            linkedModel = singleRes.model;
            activeModelId = singleRes.model.id;
          }
          if (singleRes.channel) {
            linkedChannel = singleRes.channel;
            activeChannelId = singleRes.channel.id;
          }

          importedCount += singleRes.imported_count;
          skippedCount += singleRes.skipped_count;
          failedCount += singleRes.failed_count;
          allResults.push(...singleRes.results);

          const isDone = singleRes.results.some(
            (r) => r.status === 'imported' || r.status === 'skipped'
          );
          if (isDone) {
            setChannel((prev) =>
              prev
                ? {
                    ...prev,
                    existing_model_id: activeModelId || prev.existing_model_id,
                    existing_model_name: linkedModel?.name || prev.existing_model_name,
                    existing_channel_id: activeChannelId || prev.existing_channel_id,
                    existing_channel_name: linkedChannel?.name || prev.existing_channel_name,
                    videos: prev.videos.map((item) =>
                      item.url === vid.url ? { ...item, already_imported: true } : item
                    ),
                  }
                : prev
            );
            setSelectedUrls((prev) => prev.filter((u) => u !== vid.url));
          }
        } catch (err) {
          failedCount += 1;
          allResults.push({
            url: vid.url,
            title: vid.title,
            status: 'failed',
            error: err instanceof Error ? err.message : 'Request failed.',
          });
        }

        setImportProgress({
          total,
          completed: i + 1,
          imported: importedCount,
          skipped: skippedCount,
          failed: failedCount,
          currentTitle: i + 1 < picked.length ? picked[i + 1].title : '',
          stopped: false,
          items: [...allResults],
        });
      }

      const wasStopped = cancelImportRef.current;
      if (wasStopped) {
        setImportProgress((prev) => (prev ? { ...prev, stopped: true, currentTitle: '' } : prev));
      }

      setImportResult({
        import_kind: importKind,
        model: linkedModel,
        channel: linkedChannel,
        imported_count: importedCount,
        skipped_count: skippedCount,
        failed_count: failedCount,
        results: allResults,
      });
      onImported();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Bulk import failed.');
    } finally {
      cancelImportRef.current = false;
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Step 1: Paste Channel / Model Profile URL */}
      <form
        onSubmit={handleFetchProfile}
        className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5 space-y-4"
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#F8FAFC] flex items-center gap-2">
            {importKind === 'channel' ? (
              <Tv className="h-4 w-4 text-emerald-400" />
            ) : importKind === 'model' ? (
              <Users className="h-4 w-4 text-[#E50914]" />
            ) : (
              <Globe className="h-4 w-4 text-sky-400" />
            )}
            <span>
              {importKind === 'page'
                ? 'Fetch Videos from Any Page Link'
                : `Import as ${importKind === 'channel' ? 'Channel' : 'Model'} Profile`}
            </span>
          </h2>
          <p className="text-xs text-[#94A3B8]">
            {importKind === 'page' ? (
              <>
                Paste any public category, tag, search, or listing page URL. Every video will automatically fetch its own <strong className="text-[#CBD5E1]">Model, Channel, Tags, and profile images</strong>.
              </>
            ) : (
              <>
                Choose whether to fetch this public link as a <strong className="text-[#CBD5E1]">Channel</strong>, a <strong className="text-[#CBD5E1]">Model</strong>, or <strong className="text-[#CBD5E1]">Any Page</strong>. Categories are auto-detected from each video link.
              </>
            )}
          </p>
        </div>

        {/* Separate Channel vs Model vs Any Page Toggle + Content Type Filter */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] p-1">
            <button
              type="button"
              onClick={() => setImportKind('channel')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                importKind === 'channel'
                  ? 'bg-emerald-500 text-[#052E16]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Tv className="h-3.5 w-3.5" />
              <span>Fetch Channel</span>
            </button>
            <button
              type="button"
              onClick={() => setImportKind('model')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                importKind === 'model'
                  ? 'bg-[#E50914] text-white'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Fetch Model</span>
            </button>
            <button
              type="button"
              onClick={() => setImportKind('page')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                importKind === 'page'
                  ? 'bg-sky-500 text-[#082F49]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>Fetch Any Page</span>
            </button>
          </div>

          <div
            role="group"
            aria-label="Content type to fetch"
            className="inline-flex items-center gap-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] p-1"
          >
            <button
              type="button"
              onClick={() => {
                setContentFilter('video');
                setTypeOverride('video');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                contentFilter === 'video'
                  ? 'bg-[#F8FAFC] text-[#09090D]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              <span>Videos Only</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setContentFilter('short');
                setTypeOverride('short');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                contentFilter === 'short'
                  ? 'bg-[#F8FAFC] text-[#09090D]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span>Shorts Only</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setContentFilter('all');
                setTypeOverride('auto');
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                contentFilter === 'all'
                  ? 'bg-[#F8FAFC] text-[#09090D]'
                  : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              <span>Both</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="url"
            required
            value={profileUrl}
            onChange={(e) => setProfileUrl(e.target.value)}
            placeholder={
              importKind === 'channel'
                ? 'https://example.com/channel/studio-name'
                : importKind === 'model'
                  ? 'https://example.com/user/model-name'
                  : 'https://example.com/category/trending-or-any-page'
            }
            className="flex-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3.5 py-2.5 text-sm text-[#F8FAFC] placeholder:text-[#64748B] focus:border-[#E50914] focus:outline-none"
          />
          <button
            type="submit"
            disabled={fetching}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#E50914] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
          >
            {fetching ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Scanning...</span>
              </>
            ) : (
              <>
                <Search className="h-4 w-4" />
                <span>
                  {importKind === 'page'
                    ? 'Fetch Page'
                    : `Fetch ${importKind === 'channel' ? 'Channel' : 'Model'}`}
                </span>
              </>
            )}
          </button>
        </div>

        {fetchError && (
          <div
            role="alert"
            className="rounded-lg border border-[#E50914]/40 bg-[#E50914]/10 px-4 py-2.5 text-xs text-[#FCA5A5]"
          >
            {fetchError}
          </div>
        )}
      </form>

      {/* Live Bulk Import Progress Tracker */}
      {importProgress && (importing || importProgress.stopped || importProgress.items.length > 0) && (
        <div
          aria-live="polite"
          className="rounded-xl border border-[#2A2A3D] bg-[#12121A] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <p className="text-sm font-semibold text-[#F8FAFC] flex items-center gap-2 tabular-nums">
                {importing ? (
                  <Loader2 className="h-4 w-4 animate-spin text-[#E50914] shrink-0" />
                ) : importProgress.stopped ? (
                  <AlertCircle className="h-4 w-4 text-amber-400 shrink-0" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                )}
                <span>
                  {importing
                    ? `Importing ${importProgress.completed} / ${importProgress.total} (${Math.round(
                        (importProgress.completed / Math.max(1, importProgress.total)) * 100
                      )}%)`
                    : importProgress.stopped
                      ? `Stopped at ${importProgress.completed} / ${importProgress.total}`
                      : `Finished ${importProgress.completed} / ${importProgress.total} (100%)`}
                </span>
              </p>
              {importing && importProgress.currentTitle && (
                <p className="text-xs text-[#94A3B8] truncate">
                  Current: <span className="text-[#CBD5E1]">{importProgress.currentTitle}</span>
                </p>
              )}
            </div>

            <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
              <span className="text-emerald-400 font-medium">
                {importProgress.imported} Imported
              </span>
              <span className="text-amber-300 font-medium">
                {importProgress.skipped} Skipped
              </span>
              <span className="text-[#FCA5A5] font-medium">
                {importProgress.failed} Failed
              </span>
              {importing && (
                <button
                  type="button"
                  onClick={handleStopImport}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E50914]/50 bg-[#E50914]/15 px-2.5 py-1 text-[11px] font-semibold text-[#FCA5A5] hover:bg-[#E50914] hover:text-white transition-colors cursor-pointer"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              )}
            </div>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#09090D] border border-[#1F1F2E]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#E50914] to-emerald-500 transition-all duration-300"
              style={{
                width: `${Math.min(
                  100,
                  Math.round((importProgress.completed / Math.max(1, importProgress.total)) * 100)
                )}%`,
              }}
            />
          </div>

          {importProgress.items.length > 0 && (
            <div className="max-h-40 overflow-y-auto space-y-1 rounded-lg border border-[#1F1F2E] bg-[#09090D] p-2">
              {importProgress.items.map((entry, idx) => (
                <div
                  key={`${entry.url}-${idx}`}
                  className="flex items-center justify-between gap-2 text-[11px] px-1.5 py-1 rounded hover:bg-[#12121A]"
                >
                  <span className="truncate text-[#CBD5E1]">{entry.title}</span>
                  <span
                    className={`shrink-0 font-semibold uppercase ${
                      entry.status === 'imported'
                        ? 'text-emerald-400'
                        : entry.status === 'skipped'
                          ? 'text-amber-300'
                          : 'text-[#FCA5A5]'
                    }`}
                  >
                    {entry.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Import Result Summary */}
      {importResult && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-[#F8FAFC]">
                Imported {importResult.imported_count} video{importResult.imported_count === 1 ? '' : 's'}
                {importResult.skipped_count > 0 ? ` · ${importResult.skipped_count} skipped` : ''}
                {importResult.failed_count > 0 ? ` · ${importResult.failed_count} failed` : ''}
              </p>
              {importResult.import_kind === 'channel' && importResult.channel && (
                <p className="text-xs text-[#CBD5E1]">
                  Linked to channel: <span className="font-medium text-white">{importResult.channel.name}</span>
                </p>
              )}
              {importResult.import_kind === 'model' && importResult.model && (
                <p className="text-xs text-[#CBD5E1]">
                  Linked to model: <span className="font-medium text-white">{importResult.model.name}</span>
                </p>
              )}
              {importResult.import_kind === 'page' && (
                <p className="text-xs text-[#CBD5E1]">
                  Each video auto-fetched its own Model, Channel, Tags, and profile images.
                </p>
              )}
            </div>
          </div>

          {importResult.import_kind === 'channel' && importResult.channel ? (
            <Link
              to={`/channels/${encodeURIComponent(importResult.channel.slug)}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#052E16] hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              <span>View Channel Page</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          ) : importResult.import_kind === 'model' && importResult.model ? (
            <Link
              to={`/models/${encodeURIComponent(importResult.model.slug)}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-[#052E16] hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0"
            >
              <span>View Model Page</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          ) : null}
        </div>
      )}

      {/* Step 2 & 3: Preview Profile + Select Videos */}
      {channel && (
        <div className="space-y-5">
          {/* Editable Profile Card (or Per-Video Auto-Detect Summary for Any Page mode) */}
          {importKind === 'page' ? (
            <div className="rounded-xl border border-sky-500/30 bg-[#12121A] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full border border-sky-500/40 bg-sky-500/15 text-sky-300 shrink-0">
                    <Globe className="h-6 w-6" />
                  </div>
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#F8FAFC]">
                        {channel.channel_name || 'Scanned Page'}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium text-sky-300 border border-sky-500/30">
                        Auto-detect per video
                      </span>
                    </div>
                    <p className="text-xs text-[#94A3B8]">
                      Each selected video will auto-fetch its own Model(s), Channel, Tags, duration, thumbnail, and profile images.
                      {channel.truncated ? ` (showing first ${channel.videos.length})` : ''}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={fetching}
                  onClick={() => void handleRefetchNew()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A2A3D] bg-[#09090D] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#E50914] hover:text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${fetching ? 'animate-spin' : ''}`} />
                  <span>Re-fetch New</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs text-[#94A3B8]">
                  <span>Category Override</span>
                  <select
                    value={selectedCategoryId}
                    onChange={(e) => setSelectedCategoryId(e.target.value)}
                    className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  >
                    <option value="">Auto from each video link</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-[#94A3B8]">
                  <span>Save As</span>
                  <select
                    value={typeOverride}
                    onChange={(e) => setTypeOverride(e.target.value as 'auto' | 'video' | 'short')}
                    className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  >
                    <option value="auto">Auto detect (Videos & Shorts)</option>
                    <option value="video">All as Videos (16:9)</option>
                    <option value="short">All as Shorts (9:16)</option>
                  </select>
                </label>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {modelAvatar && !avatarBroken ? (
                    <img
                      src={modelAvatar}
                      alt={modelName}
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarBroken(true)}
                      className="h-14 w-14 rounded-full object-cover border border-[#2A2A3D] bg-[#09090D]"
                    />
                  ) : (
                    <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[#2A2A3D] bg-[#1A1A26] text-lg font-bold text-[#F8FAFC]">
                      {(modelName || 'C').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#F8FAFC]">
                        {modelName || channel.channel_name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          (importKind === 'channel' ? channel.existing_channel_id : channel.existing_model_id)
                            ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                            : 'bg-[#E50914]/15 text-[#FCA5A5] border border-[#E50914]/30'
                        }`}
                      >
                        <UserPlus className="h-3 w-3" />
                        {importKind === 'channel'
                          ? channel.existing_channel_id
                            ? 'Matches existing channel'
                            : 'Will create new channel'
                          : channel.existing_model_id
                            ? 'Matches existing model'
                            : 'Will create new model'}
                      </span>
                    </div>
                    <p className="text-xs text-[#94A3B8]">
                      {channel.notes}
                      {channel.truncated ? ` (showing first ${channel.videos.length})` : ''}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={fetching}
                  onClick={() => void handleRefetchNew()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#2A2A3D] bg-[#09090D] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#E50914] hover:text-white disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${fetching ? 'animate-spin' : ''}`} />
                  <span>Re-fetch New</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                <label className="space-y-1 text-xs text-[#94A3B8]">
                  <span>{importKind === 'channel' ? 'Channel Name' : 'Model Name'}</span>
                  <input
                    type="text"
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-xs text-[#94A3B8]">
                  <span className="flex items-center justify-between gap-2">
                    <span>Profile Photo URL</span>
                    {modelAvatar ? (
                      <span className="text-[10px] font-medium text-emerald-400">Fetched</span>
                    ) : (
                      <span className="text-[10px] text-[#64748B]">Not found</span>
                    )}
                  </span>
                  <input
                    type="text"
                    value={modelAvatar}
                    onChange={(e) => {
                      setModelAvatar(e.target.value);
                      setAvatarBroken(false);
                    }}
                    placeholder="https://..."
                    className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  />
                </label>

                <label className="space-y-1 text-xs text-[#94A3B8]">
                  <span>Category</span>
                  <select
                    value={selectedCategoryId}
                    onChange={(e) => setSelectedCategoryId(e.target.value)}
                    className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  >
                    <option value="">Auto from video link</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs text-[#94A3B8]">
                  <span>Save As</span>
                  <select
                    value={typeOverride}
                    onChange={(e) => setTypeOverride(e.target.value as 'auto' | 'video' | 'short')}
                    className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                  >
                    <option value="auto">Auto detect (Videos & Shorts)</option>
                    <option value="video">All as Videos (16:9)</option>
                    <option value="short">All as Shorts (9:16)</option>
                  </select>
                </label>
              </div>

              <label className="block space-y-1 text-xs text-[#94A3B8]">
                <span>Bio (optional)</span>
                <input
                  type="text"
                  value={modelBio}
                  onChange={(e) => setModelBio(e.target.value)}
                  placeholder="Short creator bio"
                  className="w-full rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-2 text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
                />
              </label>
            </div>
          )}

          {/* Selection Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1F1F2E] bg-[#12121A] px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-[#F8FAFC] tabular-nums">
                {selectedUrls.length} selected (max {MAX_BATCH_SIZE} per batch)
              </span>
              <button
                type="button"
                onClick={handleSelectBatch}
                className="rounded-md border border-[#2A2A3D] bg-[#09090D] px-2.5 py-1 text-[#CBD5E1] hover:text-white cursor-pointer"
              >
                Select New ({newVideos.length})
              </button>
              <button
                type="button"
                onClick={handleClearSelection}
                className="rounded-md border border-[#2A2A3D] bg-[#09090D] px-2.5 py-1 text-[#CBD5E1] hover:text-white cursor-pointer"
              >
                Clear
              </button>
              <label className="inline-flex items-center gap-1.5 text-[#94A3B8] cursor-pointer ml-1">
                <input
                  type="checkbox"
                  checked={hideImported}
                  onChange={(e) => setHideImported(e.target.checked)}
                  className="accent-[#E50914]"
                />
                <span>Hide already imported</span>
              </label>
            </div>

            <button
              type="button"
              disabled={importing || selectedUrls.length === 0}
              onClick={() => void handleBulkImport()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#E50914] px-4 py-2 text-xs font-semibold text-white hover:bg-[#F40612] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
            >
              {importing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Importing {selectedUrls.length}...</span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4" />
                  <span>Import Selected ({selectedUrls.length})</span>
                </>
              )}
            </button>
          </div>

          {importError && (
            <div
              role="alert"
              className="rounded-lg border border-[#E50914]/40 bg-[#E50914]/10 px-4 py-2.5 text-xs text-[#FCA5A5]"
            >
              {importError}
            </div>
          )}

          {/* Video Candidates List */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {visibleVideos.map((vid) => {
              const checked = selectedUrls.includes(vid.url);
              const effectiveType = typeOverride === 'auto' ? vid.type : typeOverride;
              return (
                <label
                  key={vid.url}
                  className={`flex items-center gap-3 rounded-xl border p-3 transition-colors cursor-pointer ${
                    checked
                      ? 'border-[#E50914]/70 bg-[#E50914]/5'
                      : 'border-[#1F1F2E] bg-[#12121A] hover:border-[#2A2A3D]'
                  } ${vid.already_imported ? 'opacity-60' : ''}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleVideo(vid.url)}
                    className="h-4 w-4 accent-[#E50914] shrink-0 cursor-pointer"
                  />
                  {vid.thumbnail_url ? (
                    <img
                      src={vid.thumbnail_url}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-14 w-24 rounded-md object-cover border border-[#1F1F2E] bg-[#09090D] shrink-0"
                    />
                  ) : (
                    <div className="flex h-14 w-24 items-center justify-center rounded-md border border-[#1F1F2E] bg-[#09090D] text-[#64748B] shrink-0">
                      <VideoIcon className="h-5 w-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="line-clamp-2 text-xs font-medium text-[#F8FAFC] leading-snug">
                      {vid.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#94A3B8]">
                      <span className="uppercase font-medium text-[#CBD5E1]">{effectiveType}</span>
                      {vid.duration_seconds > 0 && (
                        <span className="font-mono tabular-nums">
                          {formatDuration(vid.duration_seconds)}
                        </span>
                      )}
                      {vid.already_imported && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                          Imported
                        </span>
                      )}
                    </div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
