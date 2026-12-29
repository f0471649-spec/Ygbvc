import { useEffect, useState } from 'react';
import { Search, User } from 'lucide-react';
import { formatCount } from '../../shared/logic.ts';
import type { CreatorModel } from '../../shared/types.ts';
import { api, buildApiUrl } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { AlphabetFilterBar, Pagination } from '../components/Pagination.tsx';

const MODELS_PER_PAGE = 36;

function ModelPortraitCard({ mod }: { mod: CreatorModel }) {
  const [stage, setStage] = useState<'primary' | 'fallback' | 'empty'>('primary');
  const primarySrc = mod.avatar_url || '';
  const fallbackSrc =
    mod.fallback_thumbnail_url && mod.fallback_thumbnail_url !== primarySrc
      ? mod.fallback_thumbnail_url
      : '';
  const resolvedPrimary =
    primarySrc && primarySrc.startsWith('/api/avatars/')
      ? buildApiUrl(!primarySrc.includes('?') ? `${primarySrc}?ratio=4x3` : primarySrc)
      : primarySrc;
  const activeSrc =
    stage === 'primary' ? resolvedPrimary : stage === 'fallback' ? fallbackSrc : '';

  return (
    <Link
      to={`/models/${encodeURIComponent(mod.slug)}`}
      className="group block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
    >
      <div className="aspect-[4/3] w-full overflow-hidden rounded-none border border-[#1F1F2E] bg-[#12121A] transition-colors group-hover:border-[#E50914]">
        {activeSrc ? (
          <img
            src={activeSrc}
            alt={mod.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => {
              if (stage === 'primary' && fallbackSrc) {
                setStage('fallback');
              } else {
                setStage('empty');
              }
            }}
            className="h-full w-full rounded-none object-cover object-top transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#161622] via-[#12121A] to-[#231015] text-[#94A3B8]">
            <User className="h-10 w-10 opacity-45" />
          </div>
        )}
      </div>

      <div className="pt-2 space-y-0.5">
        <h2 className="line-clamp-1 text-sm md:text-base font-semibold leading-snug text-[#F8FAFC] group-hover:text-white transition-colors">
          {mod.name}
        </h2>
        <p className="text-[11px] font-medium text-[#94A3B8] tabular-nums">
          {mod.video_count || 0} {mod.video_count === 1 ? 'video' : 'videos'}
          {(mod.total_views || 0) > 0 ? ` · ${formatCount(mod.total_views || 0)} views` : ''}
        </p>
      </div>
    </Link>
  );
}

export function ModelsPage() {
  const { search, navigate } = useRouter();
  const initialPage = Math.max(1, parseInt(new URLSearchParams(search).get('page') || '1', 10) || 1);

  const [query, setQuery] = useState('');
  const [letter, setLetter] = useState('');
  const [page, setPage] = useState(initialPage);
  const [models, setModels] = useState<CreatorModel[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [availableLetters, setAvailableLetters] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const pg = Math.max(1, parseInt(new URLSearchParams(search).get('page') || '1', 10) || 1);
    setPage(pg);
  }, [search]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .getModels({ q: query, letter, page, limit: MODELS_PER_PAGE })
        .then((res) => {
          if (!active) return;
          setModels(res.items);
          setTotal(res.total);
          setTotalPages(res.total_pages);
          setAvailableLetters(res.letters || []);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 160);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, letter, page]);

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage);
    navigate(nextPage > 1 ? `/models?page=${nextPage}` : '/models', { replace: true });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="mx-auto max-w-4xl px-4 md:px-6 py-6 md:py-8 space-y-5">
      <div className="space-y-4">
        <div className="relative w-full">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#94A3B8]"
            aria-hidden="true"
          />
          <label htmlFor="models-search" className="sr-only">
            Search models
          </label>
          <input
            id="models-search"
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search models..."
            className="w-full rounded-xl border border-[#1F1F2E] bg-[#12121A] pl-10 pr-4 py-3 text-sm text-[#F8FAFC] placeholder-[#94A3B8]/70 focus:border-[#E50914] focus:outline-none"
          />
        </div>

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#F8FAFC]">
              Models &amp; Creators
            </h1>
            <p className="text-xs md:text-sm text-[#94A3B8]">
              Sorted alphabetically A–Z.
            </p>
          </div>
          <span className="text-xs text-[#94A3B8] tabular-nums">
            {total} {total === 1 ? 'model' : 'models'}
          </span>
        </div>

        <AlphabetFilterBar
          selected={letter}
          availableLetters={availableLetters}
          onSelect={(nextLetter) => {
            setLetter(nextLetter);
            setPage(1);
          }}
        />
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-3 md:gap-5">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="space-y-2">
              <div className="aspect-[4/3] rounded-none kv-skeleton" />
              <div className="h-4 w-2/3 kv-skeleton" />
              <div className="h-3 w-1/3 kv-skeleton" />
            </div>
          ))}
        </div>
      ) : models.length === 0 ? (
        <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-12 text-center text-sm text-[#94A3B8]">
          {query.trim() || letter
            ? `No models matched your filter.`
            : 'No models added yet.'}
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:gap-5">
            {models.map((mod) => (
              <ModelPortraitCard key={mod.id} mod={mod} />
            ))}
          </div>

          <Pagination
            page={page}
            totalPages={totalPages}
            totalItems={total}
            itemLabel="models"
            onPageChange={handlePageChange}
          />
        </>
      )}
    </div>
  );
}
