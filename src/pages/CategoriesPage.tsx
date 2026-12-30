import { useEffect, useState } from 'react';
import { ArrowLeft, Search, Shuffle, Tag } from 'lucide-react';
import { formatCount } from '../../shared/logic.ts';
import type { Category, Video, VideoSort } from '../../shared/types.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { api, resolveMediaUrl } from '../lib/api.ts';
import { useRouter } from '../lib/router.tsx';
import { InPagePushSlot } from '../components/InPagePushSlot.tsx';
import { AlphabetFilterBar, Pagination } from '../components/Pagination.tsx';
import { SkeletonGrid } from '../components/SkeletonGrid.tsx';
import { VideoGridWithAds } from '../components/VideoGridWithAds.tsx';

const TAGS_PER_PAGE = 36;
const VIDEOS_PER_PAGE = 36;

const SORT_OPTIONS: Array<{ value: VideoSort; label: string }> = [
  { value: 'random', label: 'Random' },
  { value: 'trending', label: 'Trending' },
  { value: 'likes', label: 'Likes' },
  { value: 'latest', label: 'Newest' },
  { value: 'views', label: 'Views' },
];

function TagCard({
  cat,
  onSelect,
}: {
  cat: Category;
  onSelect: (slug: string) => void;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const hasThumb = Boolean(cat.thumbnail_url) && !imgFailed;

  return (
    <button
      type="button"
      onClick={() => onSelect(cat.slug)}
      className="group block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914] cursor-pointer"
    >
      <div className="aspect-[4/3] w-full overflow-hidden rounded-none border border-[#1F1F2E] bg-[#12121A] transition-colors group-hover:border-[#E50914]">
        {hasThumb ? (
          <img
            src={resolveMediaUrl(cat.thumbnail_url)}
            alt={cat.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-full w-full rounded-none object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#161622] via-[#12121A] to-[#231015] text-[#94A3B8]">
            <Tag className="h-10 w-10 opacity-45" />
          </div>
        )}
      </div>

      <div className="pt-2 space-y-0.5">
        <p className="line-clamp-1 text-sm md:text-base font-semibold leading-snug text-[#F8FAFC] group-hover:text-white transition-colors">
          {cat.name}
        </p>
        <p className="text-[11px] font-medium text-[#94A3B8] tabular-nums">
          {cat.video_count || 0} {cat.video_count === 1 ? 'video' : 'videos'}
          {(cat.total_views || 0) > 0 ? ` · ${formatCount(cat.total_views || 0)} views` : ''}
        </p>
      </div>
    </button>
  );
}

export function CategoriesPage() {
  const { search, navigate } = useRouter();
  const { adConfig } = useAdConfig();
  const params = new URLSearchParams(search);
  const selectedSlug = params.get('category') || '';
  const urlPage = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
  const [pushDismissed, setPushDismissed] = useState(false);

  const [query, setQuery] = useState('');
  const [letter, setLetter] = useState('');
  const [dirPage, setDirPage] = useState(selectedSlug ? 1 : urlPage);
  const [categories, setCategories] = useState<Category[]>([]);
  const [dirTotal, setDirTotal] = useState(0);
  const [dirTotalPages, setDirTotalPages] = useState(1);
  const [availableLetters, setAvailableLetters] = useState<string[]>([]);
  const [dirLoading, setDirLoading] = useState(true);

  const [sort, setSort] = useState<VideoSort>('random');
  const [randomSeed, setRandomSeed] = useState(0);
  const [vidPage, setVidPage] = useState(selectedSlug ? urlPage : 1);
  const [videos, setVideos] = useState<Video[]>([]);
  const [vidTotal, setVidTotal] = useState(0);
  const [vidTotalPages, setVidTotalPages] = useState(1);
  const [vidLoading, setVidLoading] = useState(false);

  const [activeCategoryName, setActiveCategoryName] = useState('');

  useEffect(() => {
    const p = new URLSearchParams(search);
    const slug = p.get('category') || '';
    const pg = Math.max(1, parseInt(p.get('page') || '1', 10) || 1);
    if (slug) {
      setVidPage(pg);
    } else {
      setDirPage(pg);
    }
  }, [search]);

  // Fetch paginated A-Z tag directory when viewing Categories index
  useEffect(() => {
    if (selectedSlug) return;
    let active = true;
    setDirLoading(true);
    const timer = window.setTimeout(() => {
      api
        .getCategories({
          q: query,
          letter,
          page: dirPage,
          limit: TAGS_PER_PAGE,
        })
        .then((res) => {
          if (!active) return;
          setCategories(res.items);
          setDirTotal(res.total);
          setDirTotalPages(res.total_pages);
          setAvailableLetters(res.letters || []);
        })
        .finally(() => {
          if (active) setDirLoading(false);
        });
    }, 160);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [selectedSlug, query, letter, dirPage]);

  // Fetch matching videos (both Videos & Shorts) when a tag is selected
  useEffect(() => {
    if (!selectedSlug) return;
    let active = true;
    setVidLoading(true);
    const matchedFromList = categories.find((c) => c.slug === selectedSlug);
    if (matchedFromList) {
      setActiveCategoryName(matchedFromList.name);
    } else {
      setActiveCategoryName(
        selectedSlug
          .split('-')
          .filter(Boolean)
          .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
          .join(' ')
      );
    }

    api
      .getVideos({
        category: selectedSlug,
        sort,
        page: vidPage,
        limit: VIDEOS_PER_PAGE,
      })
      .then((res) => {
        if (!active) return;
        setVideos(res.items);
        setVidTotal(res.total);
        setVidTotalPages(res.total_pages || Math.max(1, Math.ceil(res.total / VIDEOS_PER_PAGE)));
      })
      .finally(() => {
        if (active) setVidLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedSlug, sort, vidPage, randomSeed, categories]);

  const handleSelectTag = (slug: string) => {
    setSort('random');
    setVidPage(1);
    navigate(`/categories?category=${encodeURIComponent(slug)}&page=1`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackToDirectory = () => {
    navigate(dirPage > 1 ? `/categories?page=${dirPage}` : '/categories');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDirPageChange = (nextPage: number) => {
    setDirPage(nextPage);
    navigate(nextPage > 1 ? `/categories?page=${nextPage}` : '/categories', { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleVidPageChange = (nextPage: number) => {
    setVidPage(nextPage);
    navigate(`/categories?category=${encodeURIComponent(selectedSlug)}&page=${nextPage}`, {
      replace: true,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (selectedSlug) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-6 md:py-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#1F1F2E] pb-4">
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleBackToDirectory}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>All Categories</span>
            </button>
            <div className="flex items-baseline gap-3">
              <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#F8FAFC]">
                {activeCategoryName}
              </h1>
              <span className="text-xs md:text-sm text-[#94A3B8] tabular-nums">
                {vidTotal} {vidTotal === 1 ? 'video' : 'videos'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1F1F2E] bg-[#12121A] p-1">
            {SORT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  setSort(opt.value);
                  setVidPage(1);
                  if (opt.value === 'random') {
                    setRandomSeed((s) => s + 1);
                  }
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  sort === opt.value
                    ? 'bg-[#E50914] text-white'
                    : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                }`}
              >
                {opt.value === 'random' && <Shuffle className="h-3 w-3" />}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        {vidLoading ? (
          <SkeletonGrid count={8} />
        ) : videos.length === 0 ? (
          <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-12 text-center text-sm text-[#94A3B8]">
            No videos found for this tag yet.
          </div>
        ) : (
          <>
            <VideoGridWithAds videos={videos} />
            <Pagination
              page={vidPage}
              totalPages={vidTotalPages}
              totalItems={vidTotal}
              itemLabel="videos"
              onPageChange={handleVidPageChange}
            />
          </>
        )}
        <InPagePushSlot
          enabled={adConfig.inpage_push_enabled}
          code={adConfig.inpage_push_code}
          variant="category"
          dismissed={pushDismissed}
          onDismiss={() => setPushDismissed(true)}
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 md:px-6 py-6 md:py-8 space-y-5">
      {/* Search bar at the very top */}
      <div className="space-y-4">
        <div className="relative w-full">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#94A3B8]"
            aria-hidden="true"
          />
          <label htmlFor="categories-search" className="sr-only">
            Search categories and tags
          </label>
          <input
            id="categories-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setDirPage(1);
            }}
            placeholder="Search categories / tags..."
            className="w-full rounded-xl border border-[#1F1F2E] bg-[#12121A] pl-10 pr-4 py-3 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/70 focus:border-[#E50914] focus:outline-none"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#F8FAFC]">
              Categories
            </h1>
            <p className="text-xs md:text-sm text-[#94A3B8]">
              All video tags sorted A–Z with random video covers.
            </p>
          </div>
          <span className="text-xs text-[#94A3B8] tabular-nums">
            {dirTotal} {dirTotal === 1 ? 'tag' : 'tags'}
          </span>
        </div>

        <AlphabetFilterBar
          selected={letter}
          availableLetters={availableLetters}
          onSelect={(nextLetter) => {
            setLetter(nextLetter);
            setDirPage(1);
          }}
        />
      </div>

      {/* Strictly 2-column 4:3 sharp-cornered cards with text underneath */}
      {dirLoading ? (
        <div className="grid grid-cols-2 gap-3 md:gap-5">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="space-y-2">
              <div className="aspect-[4/3] rounded-none kv-skeleton" />
              <div className="h-4 w-2/3 kv-skeleton" />
              <div className="h-3 w-1/3 kv-skeleton" />
            </div>
          ))}
        </div>
      ) : categories.length === 0 ? (
        <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-12 text-center space-y-2">
          <Tag className="mx-auto h-8 w-8 text-[#94A3B8]/60" />
          <p className="text-sm text-[#94A3B8]">
            {query.trim() || letter
              ? 'No tags matched your filter.'
              : 'No tags available yet.'}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:gap-4">
            {categories.map((cat) => (
              <TagCard key={cat.slug} cat={cat} onSelect={handleSelectTag} />
            ))}
          </div>

          <Pagination
            page={dirPage}
            totalPages={dirTotalPages}
            totalItems={dirTotal}
            itemLabel="tags"
            onPageChange={handleDirPageChange}
          />
        </>
      )}
      <InPagePushSlot
        enabled={adConfig.inpage_push_enabled}
        code={adConfig.inpage_push_code}
        variant="category"
        dismissed={pushDismissed}
        onDismiss={() => setPushDismissed(true)}
      />
    </div>
  );
}
