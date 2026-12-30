import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Compass,
  Film,
  Flame,
  Home,
  Play,
  Tv,
  Users,
} from 'lucide-react';
import { isJunkCreatorName } from '../../shared/logic.ts';
import { buildSmartShortsFeed } from '../../shared/shortsAlgo.ts';
import type { Category, Channel, CreatorModel, Video, VideoSort } from '../../shared/types.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { api, resolveMediaUrl } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { loadShortsTasteProfile } from '../lib/shortsProfile.ts';
import { InBannerVideoSlot } from '../components/InBannerVideoSlot.tsx';
import { SkeletonGrid } from '../components/SkeletonGrid.tsx';
import { VideoGridWithAds } from '../components/VideoGridWithAds.tsx';

const SORT_TABS: Array<{ value: VideoSort; label: string }> = [
  { value: 'trending', label: 'Trending' },
  { value: 'views', label: 'Most Viewed' },
  { value: 'likes', label: 'Most Liked' },
  { value: 'latest', label: 'Latest' },
];

export function HomePage() {
  const { navigate } = useRouter();
  const { adConfig, triggerVideoClickPopunder } = useAdConfig();

  const [heroVideos, setHeroVideos] = useState<Video[]>([]);
  const [heroIdx, setHeroIdx] = useState(0);
  const [heroPaused, setHeroPaused] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [models, setModels] = useState<CreatorModel[]>([]);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [shorts, setShorts] = useState<Video[]>([]);

  const [activeSort, setActiveSort] = useState<VideoSort>('trending');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [activeModel, setActiveModel] = useState<string>('all');
  const [activeChannel, setActiveChannel] = useState<string>('all');

  const [videos, setVideos] = useState<Video[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sentinelRef = useRef<HTMLDivElement>(null);

  // Load Top 10 hero spotlight (ranked by views, search hits, likes & hype), categories, models, and vertical Shorts once
  useEffect(() => {
    let active = true;
    Promise.all([
      api.getVideos({ type: 'video', sort: 'top10', limit: 10 }),
      api.getCategories(),
      api.getModels(),
      api.getChannels(),
      api.getVideos({ type: 'short', sort: 'trending', limit: 36 }),
    ])
      .then(([topRes, catRes, modRes, chRes, shortRes]) => {
        if (!active) return;
        setHeroVideos(topRes.items.slice(0, 10));
        setCategories(catRes.items);
        setModels(modRes.items.filter((m) => !isJunkCreatorName(m.name)));
        setChannels(chRes.items.filter((c) => !isJunkCreatorName(c.name)));
        const smartShorts = buildSmartShortsFeed(shortRes.items, loadShortsTasteProfile(), {
          explorationRate: 0.28,
          maxConsecutiveCreator: 2,
          jitterStrength: 3.4,
        }).slice(0, 16);
        setShorts(smartShorts);
      })
      .catch(() => {
        // non-fatal for secondary rails
      });
    return () => {
      active = false;
    };
  }, []);

  // Auto-slide Top 10 hero spotlight every 4.5s (pauses on hover/focus)
  useEffect(() => {
    if (heroVideos.length <= 1 || heroPaused) return;
    const t = window.setInterval(() => {
      setHeroIdx((i) => (i + 1) % heroVideos.length);
    }, 4500);
    return () => window.clearInterval(t);
  }, [heroVideos.length, heroPaused]);

  // Keep heroIdx within bounds if heroVideos shrinks
  useEffect(() => {
    if (heroIdx >= heroVideos.length && heroVideos.length > 0) {
      setHeroIdx(0);
    }
  }, [heroIdx, heroVideos.length]);

  // Fetch main 16:9 video grid
  const loadVideos = useCallback(
    async (pageNum: number, append: boolean) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await api.getVideos({
          type: 'video',
          category: activeCategory,
          model: activeModel,
          channel: activeChannel,
          sort: activeSort,
          page: pageNum,
          limit: 12,
        });
        setVideos((prev) => (append ? [...prev, ...res.items] : res.items));
        setHasMore(res.has_more);
        setPage(pageNum);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load videos.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [activeCategory, activeModel, activeChannel, activeSort]
  );

  useEffect(() => {
    void loadVideos(1, false);
  }, [loadVideos]);

  // Infinite scroll via IntersectionObserver
  useEffect(() => {
    if (!hasMore || loadingMore || loading) return;
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadVideos(page + 1, true);
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loading, page, loadVideos]);

  const effectiveHeroList = heroVideos.length > 0 ? heroVideos : videos.slice(0, 10);
  const currentHero = effectiveHeroList[heroIdx] || effectiveHeroList[0] || null;

  const openVideo = (v: Video) => {
    triggerVideoClickPopunder(v.id);
    navigate(v.type === 'short' ? `/shorts?id=${v.id}` : `/watch/${v.id}`);
  };

  return (
    <div className="relative pb-6">
      {/* Ambient top radial glow for depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[440px] bg-[radial-gradient(ellipse_75%_55%_at_50%_-10%,rgba(229,9,20,0.16),transparent_70%)]"
      />

      <div className="relative mx-auto max-w-[1440px] px-4 md:px-6 pt-3 md:pt-5 space-y-6 md:space-y-9">
        {/* TOP SHORTS & DISCOVER TAB BAR — prominently placed at the very top of Home */}
        <section
          aria-label="Top navigation tabs"
          className="flex items-center gap-2 overflow-x-auto kv-no-scrollbar pb-1"
        >
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-xl bg-[#F8FAFC] px-4 py-2 text-xs md:text-sm font-semibold text-[#09090D] whitespace-nowrap shrink-0 shadow-sm"
          >
            <Home className="h-4 w-4" />
            <span>Home</span>
          </Link>

          <Link
            to="/shorts"
            className="inline-flex items-center gap-2 rounded-xl bg-[#E50914] px-4 py-2 text-xs md:text-sm font-semibold text-white whitespace-nowrap shrink-0 shadow-lg shadow-[#E50914]/25 hover:bg-[#F40612] transition-colors"
          >
            <Clapperboard className="h-4 w-4" />
            <span>Shorts</span>
          </Link>

          <Link
            to="/trending"
            className="inline-flex items-center gap-2 rounded-xl border border-[#222234] bg-[#12121A]/90 px-4 py-2 text-xs md:text-sm font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 hover:border-[#E50914]/70 hover:text-white transition-colors"
          >
            <Flame className="h-4 w-4 text-amber-400" />
            <span>Trending</span>
          </Link>

          <Link
            to="/categories"
            className="inline-flex items-center gap-2 rounded-xl border border-[#222234] bg-[#12121A]/90 px-4 py-2 text-xs md:text-sm font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 hover:border-[#E50914]/70 hover:text-white transition-colors"
          >
            <Compass className="h-4 w-4 text-sky-400" />
            <span>Categories</span>
          </Link>

          <Link
            to="/models"
            className="inline-flex items-center gap-2 rounded-xl border border-[#222234] bg-[#12121A]/90 px-4 py-2 text-xs md:text-sm font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 hover:border-[#E50914]/70 hover:text-white transition-colors"
          >
            <Users className="h-4 w-4 text-violet-400" />
            <span>Models</span>
          </Link>

          <Link
            to="/channels"
            className="inline-flex items-center gap-2 rounded-xl border border-[#222234] bg-[#12121A]/90 px-4 py-2 text-xs md:text-sm font-medium text-[#CBD5E1] whitespace-nowrap shrink-0 hover:border-[#E50914]/70 hover:text-white transition-colors"
          >
            <Tv className="h-4 w-4 text-emerald-400" />
            <span>Channels</span>
          </Link>
        </section>

        {/* Framed Top 10 Auto-Sliding Hero Spotlight */}
        <section
          aria-label="Top 10 spotlight"
          onMouseEnter={() => setHeroPaused(true)}
          onMouseLeave={() => setHeroPaused(false)}
          onFocus={() => setHeroPaused(true)}
          onBlur={() => setHeroPaused(false)}
        >
          {currentHero ? (
            <div className="group -mx-4 sm:mx-0 overflow-hidden rounded-none border-y sm:border border-[#1F1F2E] bg-[#12121A] shadow-2xl">
              <div className="relative aspect-[16/9] max-h-[460px] w-full overflow-hidden bg-[#09090D]">
                <img
                  key={currentHero.id}
                  src={resolveMediaUrl(currentHero.thumbnail_url)}
                  alt={currentHero.title}
                  referrerPolicy="no-referrer"
                  onClick={() => openVideo(currentHero)}
                  className="h-full w-full object-cover object-center cursor-pointer transition-transform duration-500 group-hover:scale-[1.015]"
                />

                {effectiveHeroList.length > 1 && (
                  <>
                    <button
                      type="button"
                      aria-label="Previous top video"
                      onClick={() =>
                        setHeroIdx((i) => (i - 1 + effectiveHeroList.length) % effectiveHeroList.length)
                      }
                      className="absolute left-3 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-[#09090D]/70 text-white hover:border-[#E50914] transition-colors cursor-pointer"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next top video"
                      onClick={() => setHeroIdx((i) => (i + 1) % effectiveHeroList.length)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-[#09090D]/70 text-white hover:border-[#E50914] transition-colors cursor-pointer"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-col gap-2.5 border-t border-[#1F1F2E] bg-[#12121A] px-3.5 py-2.5 sm:px-5 sm:py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span className="shrink-0 rounded bg-[#E50914] px-2 py-0.5 font-mono text-[11px] font-bold text-white tabular-nums">
                      #{Math.min(heroIdx + 1, effectiveHeroList.length)}
                    </span>
                    <h1 className="min-w-0 flex-1 line-clamp-2 text-sm sm:text-base md:text-lg font-semibold tracking-tight text-white leading-snug">
                      {currentHero.title}
                    </h1>
                  </div>
                  <button
                    type="button"
                    onClick={() => openVideo(currentHero)}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#E50914] px-3.5 py-2 sm:px-5 sm:py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-[#F40612] transition-colors active:scale-95 cursor-pointer whitespace-nowrap"
                  >
                    <Play className="h-3.5 w-3.5 sm:h-4 sm:w-4 fill-current" />
                    <span>Watch Now</span>
                  </button>
                </div>

                {effectiveHeroList.length > 1 && (
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] font-medium text-[#94A3B8] tabular-nums">
                      Top {effectiveHeroList.length} · Auto-slide
                    </span>
                    <div className="flex items-center gap-1.5" role="tablist" aria-label="Top 10 slides">
                      {effectiveHeroList.map((item, idx) => (
                        <button
                          key={item.id}
                          type="button"
                          role="tab"
                          aria-selected={idx === heroIdx}
                          aria-label={`Slide ${idx + 1}: ${item.title}`}
                          onClick={() => setHeroIdx(idx)}
                          className={`h-1.5 rounded-full transition-all cursor-pointer ${
                            idx === heroIdx ? 'w-5 bg-[#E50914]' : 'w-1.5 bg-[#334155] hover:bg-[#64748B]'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : loading ? (
            <div className="h-[320px] sm:h-[400px] w-full rounded-2xl kv-skeleton" />
          ) : (
            <div className="relative overflow-hidden rounded-2xl border border-[#222234] bg-gradient-to-br from-[#14141F] via-[#101018] to-[#1A0D12] p-8 sm:p-12 shadow-2xl">
              <div className="max-w-xl space-y-4">
                <span className="inline-flex items-center gap-1.5 rounded-md bg-[#E50914]/15 px-2.5 py-1 text-xs font-semibold text-[#F87171]">
                  Cinema Library
                </span>
                <h1 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
                  Your collection is ready
                </h1>
                <p className="text-sm sm:text-base text-[#94A3B8] leading-relaxed">
                  New videos and vertical Shorts will appear here as soon as they are published.
                </p>
                <div className="flex flex-wrap gap-3 pt-1">
                  <Link
                    to="/shorts"
                    className="inline-flex items-center gap-2 rounded-xl bg-[#E50914] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors"
                  >
                    <Clapperboard className="h-4 w-4" />
                    <span>Go to Shorts</span>
                  </Link>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Vertical Shorts Shelf (positioned above All/Latest/Category filter tabs) */}
        {shorts.length > 0 && (
          <section aria-label="Vertical shorts" className="space-y-5">
            <div className="flex items-center justify-between border-b border-[#1F1F2E] pb-3">
              <div className="flex items-center gap-3">
                <span aria-hidden="true" className="h-6 w-1 rounded-full bg-[#E50914]" />
                <h2 className="text-xl md:text-2xl font-semibold tracking-tight text-[#F8FAFC]">
                  Shorts
                </h2>
              </div>
              <Link
                to="/shorts"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#94A3B8] hover:text-white transition-colors"
              >
                <span>Open feed</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="-mx-4 sm:mx-0 flex gap-2 md:gap-3 overflow-x-auto kv-no-scrollbar snap-x snap-mandatory pb-2">
              {shorts.map((short) => {
                const primaryModel = short.models && short.models.length > 0 ? short.models[0] : null;
                return (
                  <div
                    key={short.id}
                    className="group shrink-0 w-[44vw] sm:w-[205px] md:w-[225px] snap-start"
                  >
                    <button
                      type="button"
                      onClick={() => openVideo(short)}
                      className="relative block aspect-[9/16] w-full overflow-hidden rounded-none bg-[#12121A] text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
                    >
                      <img
                        src={resolveMediaUrl(short.thumbnail_url)}
                        alt={short.title}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#09090D]/90 via-transparent to-transparent" />
                      <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
                        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#E50914]/90 text-white shadow-lg">
                          <Play className="h-4 w-4 fill-current ml-0.5" />
                        </span>
                      </div>
                      <p className="absolute inset-x-3 bottom-3 line-clamp-2 text-xs md:text-sm font-medium text-white">
                        {short.title}
                      </p>
                    </button>

                    {primaryModel && (
                      <Link
                        to={`/models/${encodeURIComponent(primaryModel.slug)}`}
                        className="mt-1.5 px-2 sm:px-0 inline-flex max-w-full items-center text-xs font-medium text-[#94A3B8] hover:text-white transition-colors"
                      >
                        <span className="truncate">{primaryModel.name}</span>
                      </Link>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* In-Banner Video (IBV) / Fixed Outstream Video Banner between Shorts and Discover Videos */}
        <InBannerVideoSlot enabled={adConfig.ibv_enabled} code={adConfig.ibv_code} />

        {/* Quick Category, Model & Channel Filter Strip */}
        {(categories.length > 0 || models.length > 0 || channels.length > 0) && (
          <section aria-label="Quick filters" className="flex items-center gap-2 overflow-x-auto kv-no-scrollbar pb-1">
            <button
              type="button"
              onClick={() => {
                setActiveCategory('all');
                setActiveModel('all');
                setActiveChannel('all');
                setActiveSort('trending');
              }}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeCategory === 'all' &&
                activeModel === 'all' &&
                activeChannel === 'all' &&
                activeSort === 'trending'
                  ? 'bg-[#F8FAFC] text-[#09090D]'
                  : 'bg-[#12121A] text-[#94A3B8] border border-[#1F1F2E] hover:text-[#F8FAFC]'
              }`}
            >
              All
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveCategory('all');
                setActiveModel('all');
                setActiveChannel('all');
                setActiveSort('latest');
              }}
              className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                activeCategory === 'all' &&
                activeModel === 'all' &&
                activeChannel === 'all' &&
                activeSort === 'latest'
                  ? 'bg-[#F8FAFC] text-[#09090D]'
                  : 'bg-[#12121A] text-[#94A3B8] border border-[#1F1F2E] hover:text-[#F8FAFC]'
              }`}
            >
              Latest
            </button>

            {categories.slice(0, 6).map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  setActiveModel('all');
                  setActiveChannel('all');
                  setActiveCategory((prev) => (prev === cat.slug ? 'all' : cat.slug));
                }}
                className={`rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeCategory === cat.slug
                    ? 'bg-[#E50914] text-white'
                    : 'bg-[#12121A] text-[#94A3B8] border border-[#1F1F2E] hover:text-[#F8FAFC]'
                }`}
              >
                {cat.name}
              </button>
            ))}

            {models.slice(0, 6).map((mod) => (
              <button
                key={mod.id}
                type="button"
                onClick={() => {
                  setActiveCategory('all');
                  setActiveChannel('all');
                  setActiveModel((prev) => (prev === mod.slug ? 'all' : mod.slug));
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeModel === mod.slug
                    ? 'bg-[#E50914] text-white'
                    : 'bg-[#12121A] text-[#94A3B8] border border-[#1F1F2E] hover:text-[#F8FAFC]'
                }`}
              >
                <img
                  src={resolveMediaUrl(mod.avatar_url)}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-5 w-5 rounded-full object-cover"
                />
                <span>{mod.name}</span>
              </button>
            ))}

            {channels.slice(0, 6).map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  setActiveCategory('all');
                  setActiveModel('all');
                  setActiveChannel((prev) => (prev === ch.slug ? 'all' : ch.slug));
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeChannel === ch.slug
                    ? 'bg-[#E50914] text-white'
                    : 'bg-[#12121A] text-[#94A3B8] border border-[#1F1F2E] hover:text-[#F8FAFC]'
                }`}
              >
                <Tv className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                <span>{ch.name}</span>
              </button>
            ))}
          </section>
        )}

        {/* Main 16:9 Video Grid with Sort Tabs */}
        <section aria-label="Discover videos" className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#1F1F2E] pb-4">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="h-6 w-1 rounded-full bg-[#E50914]" />
              <h2 className="text-xl md:text-2xl font-semibold tracking-tight text-[#F8FAFC]">
                {activeCategory !== 'all'
                  ? categories.find((c) => c.slug === activeCategory)?.name || 'Category'
                  : activeModel !== 'all'
                    ? models.find((m) => m.slug === activeModel)?.name || 'Model'
                    : activeChannel !== 'all'
                      ? channels.find((c) => c.slug === activeChannel)?.name || 'Channel'
                      : 'Discover Videos'}
              </h2>
              {!loading && videos.length > 0 && (
                <span className="rounded-md bg-[#12121A] border border-[#1F1F2E] px-2 py-0.5 text-[11px] font-medium text-[#94A3B8] tabular-nums">
                  {videos.length}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto kv-no-scrollbar rounded-xl bg-[#12121A] p-1 border border-[#1F1F2E]">
              {SORT_TABS.map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setActiveSort(tab.value)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    activeSort === tab.value
                      ? 'bg-[#E50914] text-white shadow-sm'
                      : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {error ? (
            <div className="rounded-2xl border border-[#1F1F2E] bg-[#12121A] p-8 text-center">
              <p className="text-sm text-[#F8FAFC]">{error}</p>
              <button
                type="button"
                onClick={() => void loadVideos(1, false)}
                className="mt-4 rounded-lg bg-[#E50914] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : loading ? (
            <SkeletonGrid count={4} />
          ) : videos.length === 0 ? (
            <div className="rounded-2xl border border-[#1F1F2E] bg-[#12121A] p-12 text-center space-y-3">
              <Film className="mx-auto h-9 w-9 text-[#94A3B8]/60" />
              <p className="text-sm font-medium text-[#F8FAFC]">
                {activeCategory !== 'all' || activeModel !== 'all' || activeChannel !== 'all'
                  ? 'No videos match this filter yet.'
                  : 'No videos available yet.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {(activeCategory !== 'all' || activeModel !== 'all' || activeChannel !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveCategory('all');
                      setActiveModel('all');
                      setActiveChannel('all');
                    }}
                    className="rounded-lg border border-[#1F1F2E] px-4 py-2 text-xs font-medium text-[#F8FAFC] hover:border-[#E50914] cursor-pointer"
                  >
                    Show All Videos
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <VideoGridWithAds
                videos={videos}
                columnsClass="grid-cols-2"
                compact
                edgeToEdge
              />
              {loadingMore && <SkeletonGrid count={4} />}
              <div ref={sentinelRef} className="h-4" aria-hidden="true" />
            </>
          )}
        </section>
      </div>
    </div>
  );
}
