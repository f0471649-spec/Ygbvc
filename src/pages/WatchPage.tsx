import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronDown, ChevronRight, ChevronUp, Clapperboard, Heart, Share2, Tag, Tv } from 'lucide-react';
import { formatCount, formatDuration, formatRelativeDate, isJunkCreatorName, slugify } from '../../shared/logic.ts';
import type { Video } from '../../shared/types.ts';
import { useAdConfig, useLikeState } from '../lib/adConfig.tsx';
import { api, resolveMediaUrl } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { BannerAdSlot, InFeedAdCard } from '../components/AdSlots.tsx';
import { InBannerVideoSlot } from '../components/InBannerVideoSlot.tsx';
import { SkeletonGrid } from '../components/SkeletonGrid.tsx';
import { SmartPlayer } from '../components/SmartPlayer.tsx';
import { VideoGridWithAds } from '../components/VideoGridWithAds.tsx';
import { injectInFeedAds } from '../../shared/logic.ts';
import { VideoCard } from '../components/VideoCard.tsx';
import { ShortHoverPreview } from '../components/HoverThumbPreview.tsx';

/**
 * Displays ONLY the first line of video tags with a clean More / Show less toggle
 * when additional tags wrap onto subsequent lines.
 */
function CollapsibleVideoTags({ tags }: { tags: string[] }) {
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState<number>(tags.length);
  const measureRef = useRef<HTMLDivElement | null>(null);

  const computeFirstLineCount = useCallback(() => {
    const container = measureRef.current;
    if (!container) return;
    const children = Array.from(container.children) as HTMLElement[];
    if (children.length === 0) {
      setVisibleCount(0);
      return;
    }
    const containerWidth = container.clientWidth;
    if (containerWidth <= 0) return;

    // Reserve space for the "Tags" label + "More" button on row 1
    const gap = 8;
    const moreBtnReserve = 82;
    let usedWidth = 0;
    let fit = 0;

    for (let i = 0; i < children.length; i += 1) {
      const childW = children[i].offsetWidth;
      const isLast = i === children.length - 1;
      const needed = (fit > 0 ? gap : 0) + childW;
      const budget = isLast ? containerWidth : containerWidth - moreBtnReserve;
      if (usedWidth + needed <= budget) {
        usedWidth += needed;
        fit += 1;
      } else {
        break;
      }
    }

    setVisibleCount(Math.max(1, fit));
  }, []);

  useEffect(() => {
    setExpanded(false);
  }, [tags]);

  useLayoutEffect(() => {
    computeFirstLineCount();
  }, [tags, computeFirstLineCount]);

  useEffect(() => {
    const container = measureRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => computeFirstLineCount());
    ro.observe(container);
    return () => ro.disconnect();
  }, [computeFirstLineCount]);

  const hasOverflow = visibleCount < tags.length;
  const shownTags = expanded || !hasOverflow ? tags : tags.slice(0, visibleCount);
  const hiddenCount = Math.max(0, tags.length - visibleCount);

  return (
    <div className="space-y-1.5" aria-label="Video tags">
      <div className="flex items-start gap-2">
        <span className="mt-1 inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-[#94A3B8]">
          <Tag className="h-3.5 w-3.5" />
          <span>Tags</span>
        </span>

        <div className="relative min-w-0 flex-1">
          {/* Off-screen single-line width measurer (never affects visible flow) */}
          <div
            ref={measureRef}
            aria-hidden="true"
            className="pointer-events-none invisible absolute inset-x-0 top-0 flex flex-nowrap gap-2 overflow-hidden h-0"
          >
            {tags.map((tag) => (
              <span
                key={`m-${slugify(tag) || tag}`}
                className="shrink-0 whitespace-nowrap rounded-lg border border-transparent px-3 py-1 text-xs font-medium"
              >
                {tag}
              </span>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {shownTags.map((tag) => {
              const tagSlug = slugify(tag);
              return (
                <Link
                  key={tagSlug || tag}
                  to={`/categories?category=${encodeURIComponent(tagSlug || tag)}`}
                  className="whitespace-nowrap rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 py-1 text-xs font-medium text-[#CBD5E1] hover:border-[#E50914] hover:text-white transition-colors"
                >
                  {tag}
                </Link>
              );
            })}

            {hasOverflow && (
              <button
                type="button"
                data-testid="watch-tags-toggle"
                onClick={() => setExpanded((prev) => !prev)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#E50914]/45 bg-[#E50914]/15 px-3 py-1 text-xs font-semibold text-[#F8FAFC] hover:bg-[#E50914] hover:text-white transition-colors cursor-pointer"
              >
                {expanded ? (
                  <>
                    <span>Less</span>
                    <ChevronUp className="h-3.5 w-3.5" />
                  </>
                ) : (
                  <>
                    <span>More ({hiddenCount})</span>
                    <ChevronDown className="h-3.5 w-3.5" />
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function WatchPage({ videoId }: { videoId: string }) {
  const { navigate } = useRouter();
  const { adConfig, triggerVideoClickPopunder, showInterstitialThen, showBackInterstitialOnceThen } =
    useAdConfig();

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
      <div className="mx-auto max-w-[1440px] px-4 md:px-6 py-6 space-y-6">
        <div className="aspect-video w-full max-w-5xl rounded-none kv-skeleton" />
        <div className="h-7 w-1/2 rounded kv-skeleton" />
        <SkeletonGrid count={4} />
      </div>
    );
  }

  if (error || !video) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 md:px-6 py-16 text-center space-y-4">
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

  const handleGoBack = () => {
    showBackInterstitialOnceThen(() => {
      if (window.history.length > 1) {
        window.history.back();
      } else {
        navigate('/');
      }
    });
  };

  const tagList =
    video.tags && video.tags.length > 0
      ? video.tags
      : video.category?.name
        ? [video.category.name]
        : [];

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-6 py-4 md:py-6">
      <div className="mb-3">
        <button
          type="button"
          data-testid="watch-back-btn"
          onClick={handleGoBack}
          aria-label="Go back"
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#E50914] hover:text-[#F8FAFC] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back</span>
        </button>
      </div>
      <div
        className={`grid grid-cols-1 gap-8 ${
          theaterMode ? 'xl:grid-cols-1' : 'xl:grid-cols-[minmax(0,1fr)_360px]'
        }`}
      >
        {/* Main Player Column */}
        <div className="min-w-0 space-y-5">
          {/* Unlocked player scrolls normally with the page (full-bleed edge-to-edge on mobile) */}
          <div data-testid="watch-player-wrapper" className="-mx-4 sm:mx-0 bg-black">
            <SmartPlayer
              video={video}
              onStartPlayback={handleStartPlayback}
              theaterMode={theaterMode}
              onToggleTheater={() => setTheaterMode((t) => !t)}
            />
          </div>

          {/* Actions Bar */}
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

          {/* Clickable Channel, Model & Collapsible Single-Row Video Tags */}
          <div className="space-y-4">
            {(video.channel || (video.models && video.models.length > 0)) && (
              <div className="flex flex-wrap items-center gap-2">
                {video.channel && !isJunkCreatorName(video.channel.name) && (
                  <Link
                    to={`/channels/${encodeURIComponent(video.channel.slug)}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 pl-1.5 pr-3 py-1 text-xs font-medium text-emerald-200 hover:border-emerald-400 transition-colors"
                  >
                    {video.channel.avatar_url ? (
                      <img
                        src={resolveMediaUrl(video.channel.avatar_url)}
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

                {(video.models || [])
                  .filter((mod) => !isJunkCreatorName(mod.name))
                  .map((mod) => (
                    <Link
                      key={mod.id}
                      to={`/models/${encodeURIComponent(mod.slug)}`}
                      className="inline-flex items-center gap-2 rounded-lg border border-[#1F1F2E] bg-[#12121A] pl-1.5 pr-3 py-1 text-xs font-medium text-[#F8FAFC] hover:border-[#E50914] transition-colors"
                    >
                      <img
                        src={resolveMediaUrl(mod.avatar_url)}
                        alt={mod.name}
                        referrerPolicy="no-referrer"
                        className="h-5 w-5 rounded-md object-cover object-top"
                      />
                      <span>{mod.name}</span>
                    </Link>
                  ))}
              </div>
            )}

            {tagList.length > 0 && <CollapsibleVideoTags tags={tagList} />}

            {video.description && (
              <p className="text-sm text-[#CBD5E1] leading-relaxed max-w-3xl">
                {video.description}
              </p>
            )}
          </div>

          {/* Optional Under-Player Responsive Banner Slot */}
          {adConfig.banner_under_player_enabled && (
            <div className="pt-2 -mx-4 sm:mx-0">
              <BannerAdSlot
                label="Featured Banner"
                code={adConfig.banner_under_player_code}
                heightClass="h-[250px] sm:h-[260px]"
              />
            </div>
          )}

          {/* Below-Player Suggested For You Grid — full-width larger sharp cards on mobile */}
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
                columnsClass="grid-cols-2"
                compact
                interstitialOnOpen
                edgeToEdge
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
                <VideoCard key={`side-${item.key}`} video={item.video} compact interstitialOnOpen />
              )
            )}
          </div>
        </aside>
      </div>

      {/* In-Banner Video (IBV) / Fixed Outstream Video Banner between Suggestions and Suggested Shorts */}
      <InBannerVideoSlot
        enabled={adConfig.ibv_enabled}
        code={adConfig.ibv_code}
        className="mt-10 -mx-4 sm:mx-auto"
      />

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

          <div className="-mx-4 sm:mx-0 flex gap-2 sm:gap-3 overflow-x-auto pb-2 kv-no-scrollbar snap-x snap-mandatory">
            {suggestedShorts.map((short) => (
              <a
                key={short.id}
                href={`/shorts?id=${encodeURIComponent(short.id)}`}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  triggerVideoClickPopunder(short.id);
                  const href = `/shorts?id=${encodeURIComponent(short.id)}`;
                  showInterstitialThen(() => navigate(href));
                }}
                className="group relative w-[44vw] sm:w-[190px] md:w-[205px] shrink-0 snap-start space-y-1.5"
              >
                <div className="relative aspect-[9/16] w-full overflow-hidden rounded-none bg-[#12121A]">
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
                      <span className="rounded-none bg-[#09090D]/80 px-1.5 py-0.5 font-mono tabular-nums">
                        {formatDuration(short.duration_seconds)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="space-y-0.5 px-2 sm:px-0">
                  <p className="truncate text-xs font-medium text-[#F8FAFC] leading-snug group-hover:text-white" title={short.title}>
                    {short.title}
                  </p>
                  {(() => {
                    const cleanModel = (short.models || []).find((m) => !isJunkCreatorName(m.name));
                    const cleanChannel =
                      short.channel && !isJunkCreatorName(short.channel.name) ? short.channel : null;
                    const label = cleanModel?.name || cleanChannel?.name || '';
                    return label ? (
                      <p className="truncate text-[11px] text-[#94A3B8]">{label}</p>
                    ) : null;
                  })()}
                </div>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
