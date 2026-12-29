import { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import type { Category, CreatorModel, Video, VideoSort } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { useRouter } from '../lib/router.tsx';
import { SkeletonGrid } from '../components/SkeletonGrid.tsx';
import { VideoGridWithAds } from '../components/VideoGridWithAds.tsx';

export function SearchPage() {
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const initialQ = params.get('q') || '';

  const [query, setQuery] = useState(initialQ);
  const [submittedQ, setSubmittedQ] = useState(initialQ);
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [sort, setSort] = useState<VideoSort>('trending');

  const [categories, setCategories] = useState<Category[]>([]);
  const [models, setModels] = useState<CreatorModel[]>([]);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const qParam = new URLSearchParams(search).get('q') || '';
    setQuery(qParam);
    setSubmittedQ(qParam);
  }, [search]);

  useEffect(() => {
    Promise.all([api.getCategories(), api.getModels()]).then(([c, m]) => {
      setCategories(c.items);
      setModels(m.items);
    });
  }, []);

  useEffect(() => {
    setLoading(true);
    api
      .search({
        q: submittedQ,
        type: typeFilter,
        category: categoryFilter,
        model: modelFilter,
        sort,
      })
      .then((res) => setVideos(res.videos))
      .finally(() => setLoading(false));
  }, [submittedQ, typeFilter, categoryFilter, modelFilter, sort]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    setSubmittedQ(trimmed);
    navigate(trimmed ? `/search?q=${encodeURIComponent(trimmed)}` : '/search', { replace: true });
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-8 space-y-8">
      <div className="space-y-5 border-b border-[#1F1F2E] pb-6">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#F8FAFC]">
          {submittedQ ? `Results for “${submittedQ}”` : 'Search Catalog'}
        </h1>

        <form onSubmit={handleSubmit} className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#94A3B8]"
              aria-hidden="true"
            />
            <label htmlFor="search-page-input" className="sr-only">
              Search keyword
            </label>
            <input
              id="search-page-input"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles, categories, or models..."
              className="w-full rounded-lg border border-[#1F1F2E] bg-[#12121A] pl-10 pr-4 py-2.5 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/70 focus:border-[#E50914] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-[#E50914] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#F40612] transition-colors cursor-pointer whitespace-nowrap"
          >
            Search
          </button>
        </form>

        {/* Filter Bar */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <select
            aria-label="Filter by content type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 py-2 text-xs md:text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          >
            <option value="all">All Types</option>
            <option value="video">Videos (16:9)</option>
            <option value="short">Shorts (9:16)</option>
          </select>

          <select
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 py-2 text-xs md:text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.slug}>{c.name}</option>
            ))}
          </select>

          <select
            aria-label="Filter by model"
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            className="rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 py-2 text-xs md:text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          >
            <option value="all">All Models</option>
            {models.map((m) => (
              <option key={m.id} value={m.slug}>{m.name}</option>
            ))}
          </select>

          <select
            aria-label="Sort results"
            value={sort}
            onChange={(e) => setSort(e.target.value as VideoSort)}
            className="rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 py-2 text-xs md:text-sm text-[#F8FAFC] focus:border-[#E50914] focus:outline-none"
          >
            <option value="trending">Trending</option>
            <option value="views">Most Viewed</option>
            <option value="likes">Most Liked</option>
            <option value="latest">Latest</option>
          </select>
        </div>
      </div>

      {loading ? (
        <SkeletonGrid count={8} />
      ) : videos.length === 0 ? (
        <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-12 text-center text-sm text-[#94A3B8]">
          No results found matching your filters.
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-[#94A3B8] tabular-nums">{videos.length} result(s)</p>
          <VideoGridWithAds videos={videos} />
        </div>
      )}
    </div>
  );
}
