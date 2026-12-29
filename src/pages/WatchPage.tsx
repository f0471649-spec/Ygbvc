import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, Clapperboard, Heart, Share2, Tag, Tv } from 'lucide-react';
import { formatCount, formatDuration, formatRelativeDate, slugify } from '../../shared/logic.ts';
import type { Video } from '../../shared/types.ts';
import { useAdConfig, useLikeState } from '../lib/adConfig.tsx';
import { api } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { BannerAdSlot, InFeedAdCard } from '../components/AdSlots.tsx';
import { SkeletonGrid } from '../components/SkeletonGrid.tsx';
import { SmartPlayer } from '../components/SmartPlayer.tsx';
import { VideoGridWithAds } from '../components/VideoGridWithAds.tsx';
import { injectInFeedAds } from '../../shared/logic.ts';
import { VideoCard } from '../components/VideoCard.tsx';
import { ShortHoverPreview } from '../components/HoverThumbPreview.tsx';

export function WatchPage({ videoId }: { videoId: string }) {
  const { navigate } = useRouter();
  const { adConfig } = useAdConfig();

  const [video, setVideo] = useState<Video | null>(null);
  const [suggestions, setSuggestions] = useState<Video[]>([]);
  const [suggestedShorts, setSuggestedShorts] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);

  const { liked, persistLiked } = useLikeState(videoId);
  const [likeBusy, setLikeBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    Promise.all([api.getVideo(videoId), api.getSuggestions(videoId, 60)])
      .then(([vid, suggRes]) => {
        if (!active) return;
        setVideo(vid);
        setSuggestions(suggRes.items.filter((v) => v.type !== 'short'));
        setSuggestedShorts(
          suggRes.shorts && suggRes.shorts.length > 0
            ? suggRes.shorts
            : suggRes.items.filter((v) => v.type === 'short')
        );
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Unable to load this video.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [videoId]);

  // Track view atomically once per browser session per video
  const handleStartPlayback = useCallback(() => {
    if (!video) return;
    const key = `kv_viewed_${video.id}`;
    try {
      if (window.sessionStorage.getItem(key) === '1') return;
      window.sessionStorage.setItem(key, '1');
    } catch {
      // continue if sessionStorage unavailable
    }
    api
      .trackView(video.id)
      .then((res) => {
        setVideo((prev) => (prev && prev.id === video.id ? { ...prev, views: res.views } : prev));
      })
      .catch(() => {
        // non-fatal
      });
  }, [video]);

  const handleToggleLike = async () => {
    if (!video || likeBusy) return;
    setLikeBusy(true);
    const nextAction = liked ? 'unlike' : 'like';
    try {
      const res = await api.toggleLike(video.id, nextAction);
      persistLiked(res.liked);
      setVideo((prev) => (prev ? { ...prev, likes: res.likes } : prev));
    } catch {
      // keep previous state on network error
    } finally {
      setLikeBusy(false);
    }
  };

  const handleShare = async () => {
    const shareUrl = window.location.href;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-6 space-y-6">
        <div className="aspect-video w-full max-w-5xl rounded-xl kv-skeleton" />
        <div className="h-7 w-1/2 rounded kv-skeleton" />
        <SkeletonGrid count={4} />
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-16 text-center space-y-4">
        <p className="text-lg font-semibold text-[#F8FAFC]">{error || 'Video not found.'}</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-2 rounded-lg bg-[#E50914] px-5 py-2.5 text-sm font-medium text-white cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Home</span>
        </button>
      </div>
    );
  }

  const sidebarItems = injectInFeedAds(suggestions.slice(0, 6), adConfig.native_every_n, adConfig.native_enabled);

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-5 md:py-8">
      <div
        className={`grid grid-cols-1 gap-8 ${
          theaterMode ? 'xl:grid-cols-1' : 'xl:grid-cols-[minmax(0,1fr)_360px]'
        }`}
      >
        {/* Main Player Column */}
        <div className="min-w-0 space-y-5">
          {/* YouTube-style sticky player stays pinned below header while scrolling description & suggestions */}
          <div className="sticky top-14 md:top-16 z-30 -mx-4 bg-[#09090D] px-4 pt-1 pb-2 border-b border-[#1F1F2E]/70 shadow-[0_12px_28px_-14px_rgba(0,0,0,0.95)] md:mx-0 md:px-0 md:pt-0 md:pb-3">
            <SmartPlayer
              video={video}
              onStartPlayback={handleStartPlayback}
              theaterMode={theaterMode}
              onToggleTheater={() => setTheaterMode((t) => !t)}
            />
          </div>

          {/* Official Site Fallback + Actions Bar */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[#1F1F2E] pb-5">
            <div className="space-y-2 min-w-0">
              <h1 className="text-xl md:text-2xl font-bold tracking-tight text-[#F8FAFC]">
                {video.title}
              </h1>
              <p className="text-xs md:text-sm text-[#94A3B8] tabular-nums">
                {formatCount(video.views)} views
                <span aria-hidden="true"> · </span>
                {formatRelativeDate(video.created_at)}
                <span aria-hidden="true"> · </span>
                <span className="uppercase tracking-wide">
                  {video.provider === 'custom_embed' ? 'Embed' : video.provider}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleToggleLike}
                disabled={likeBusy}
                aria-pressed={liked}
                className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium tabular-nums transition-colors cursor-pointer whitespace-nowrap ${
                  liked
                    ? 'bg-[#E50914] text-white'
                    : 'border border-[#1F1F2E] bg-[#12121A] text-[#F8FAFC] hover:border-[#E50914]'
                }`}
              >
                <Heart className={`h-4 w-4 ${liked ? 'fill-current' : ''}`} />
                <span>{formatCount(video.likes)}</span>
              </button>

              <button
                type="button"
                onClick={handleShare}
                className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#12121A] px-4 py-2 text-sm font-medium text-[#F8FAFC] hover:border-[#94A3B8] transition-colors cursor-pointer whitespace-nowrap"
              >
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Share2 className="h-4 w-4" />}
                <span>{copied ? 'Copied' : 'Share'}</span>
              </button>
            </div>
          </div>

          {/* Clickable Channel, Model & All Video Tags */}
          <div className="space-y-4">
            {(video.channel || (video.models && video.models.length > 0)) && (
              <div className="flex flex-wrap items-center gap-2">
                {video.channel && (
                  <Link
                    to={`/channels/${encodeURIComponent(video.channel.slug)}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 pl-1.5 pr-3 py-1 text-xs font-medium text-emerald-200 hover:border-emerald-400 transition-colors"
                  >
                    {video.channel.avatar_url ? (
                      <img
                        src={video.channel.avatar_url}
                        alt={video.channel.name}
                        referrerPolicy="no-referrer"
                        className="h-5 w-5 rounded-md object-cover"
                      />
                    ) : (
                      <Tv className="h-4 w-4 ml-1" />
                    )}
                    <span>{video.channel.name}</span>
                  </Link>
                )}

                {(video.models || []).map((mod) => (
                  <Link
                    key={mod.id}
                    to={`/models/${encodeURIComponent(mod.slug)}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#12121A] pl-1.5 pr-3 py-1 text-xs font-medium text-[#F8FAFC] hover:border-[#E50914] transition-colors"
                  >
                    <img
                      src={mod.avatar_url}
                      alt={mod.name}
                      referrerPolicy="no-referrer"
                      className="h-5 w-5 rounded-md object-cover object-top"
                    />
                    <span>{mod.name}</span>
                  </Link>
                ))}
              </div>
            )}

            {(() => {
              const tagList =
                video.tags && video.tags.length > 0
                  ? video.tags
                  : video.category?.name
                    ? [video.category.name]
                    : [];
              if (tagList.length === 0) return null;
              return (
                <div className="flex flex-wrap items-center gap-2" aria-label="Video tags">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8] mr-1">
                    <Tag className="h-3.5 w-3.5" />
                    <span>Tags</span>
                  </span>
                  {tagList.map((tag) => {
                    const tagSlug = slugify(tag);
                    return (
                      <Link
                        key={tagSlug || tag}
                        to={`/categories?category=${encodeURIComponent(tagSlug || tag)}`}
                        className="rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 py-1 text-xs font-medium text-[#CBD5E1] hover:border-[#E50914] hover:text-white transition-colors"
                      >
                        {tag}
                      </Link>
                    );
                  })}
                </div>
              );
            })()}

            {video.description && (
              <p className="text-sm text-[#CBD5E1] leading-relaxed max-w-3xl">
                {video.description}
              </p>
            )}
          </div>

          {/* Optional Under-Player Responsive Banner Slot */}
          {adConfig.banner_under_player_enabled && (
            <div className="pt-2">
              <BannerAdSlot
                label="Under-Player Sponsor Banner"
                code={adConfig.banner_under_player_code}
                heightClass="h-[92px]"
              />
            </div>
          )}

          {/* Below-Player Suggested For You Grid (up to 60 ranked by channel, model, tags & views) */}
          <section aria-label="Suggested for you" className="pt-6 space-y-5">
            <div className="flex items-center justify-between border-b border-[#1F1F2E] pb-3">
              <h2 className="text-xl font-semibold tracking-tight text-[#F8FAFC]">
                Suggested For You
              </h2>
              {suggestions.length > 0 && (
                <span className="text-xs font-medium text-[#94A3B8] tabular-nums">
                  {suggestions.length} videos
                </span>
              )}
            </div>
            {suggestions.length > 0 ? (
              <VideoGridWithAds
                videos={suggestions}
                columnsClass="grid-cols-2 md:grid-cols-3"
                compact
              />
            ) : (
              <p className="text-sm text-[#94A3B8]">No suggestions available yet.</p>
            )}
          </section>
        </div>

        {/* Wide Desktop Right Sidebar */}
        <aside aria-label="Up next suggestions" className="hidden xl:block space-y-5">
          <h2 className="text-base font-semibold text-[#F8FAFC] border-b border-[#1F1F2E] pb-3">
            Up Next
          </h2>
          <div className="space-y-5">
            {sidebarItems.map((item) =>
              item.kind === 'ad' ? (
                <InFeedAdCard key={`side-${item.key}`} adIndex={item.adIndex} code={adConfig.native_ad_code} />
              ) : (
                <VideoCard key={`side-${item.key}`} video={item.video} compact />
              )
            )}
          </div>
        </aside>
      </div>

      {/* Separate Vertical Shorts Suggestion Shelf at the Very Bottom */}
      {suggestedShorts.length > 0 && (
        <section
          aria-label="Suggested Shorts"
          className="mt-10 border-t border-[#1F1F2E] pt-7 space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight text-[#F8FAFC]">
              <Clapperboard className="h-5 w-5 text-[#E50914]" />
              <span>Suggested Shorts</span>
            </h2>
            <Link
              to="/shorts"
              className="inline-flex items-center gap-1 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] transition-colors whitespace-nowrap"
            >
              <span>View All</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="flex gap-3 sm:gap-4 overflow-x-auto pb-2 kv-no-scrollbar snap-x snap-mandatory">
            {suggestedShorts.map((short) => (
              <Link
                key={short.id}
                to={`/shorts?id=${encodeURIComponent(short.id)}`}
                className="group relative w-[148px] sm:w-[172px] shrink-0 snap-start space-y-2"
              >
                <div className="relative aspect-[9/16] w-full overflow-hidden rounded-xl border border-[#1F1F2E] bg-[#12121A] transition-colors group-hover:border-[#E50914]/70">
                  <ShortHoverPreview
                    videoId={short.id}
                    thumbnailUrl={short.thumbnail_url}
                    alt={short.title}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#09090D]/90 via-[#09090D]/40 to-transparent" />
                  <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between text-[10px] font-medium text-white/95">
                    <span className="tabular-nums">{formatCount(short.views)} views</span>
                    {short.duration_seconds > 0 && (
                      <span className="rounded bg-[#09090D]/75 px-1.5 py-0.5 font-mono tabular-nums">
                        {formatDuration(short.duration_seconds)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="space-y-0.5 px-0.5">
                  <p className="line-clamp-2 text-xs font-medium text-[#F8FAFC] leading-snug group-hover:text-white">
                    {short.title}
                  </p>
                  {(short.models?.[0]?.name || short.channel?.name) && (
                    <p className="truncate text-[11px] text-[#94A3B8]">
                      {short.models?.[0]?.name || short.channel?.name}
                    </p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
