import React, { useEffect, useRef, useState } from 'react';
import {
  Clapperboard,
  Compass,
  Flame,
  Home,
  Menu,
  Search,
  Tv,
  Users,
  X,
} from 'lucide-react';
import { formatCount, formatDuration } from '../../shared/logic.ts';
import type { Category, Channel, CreatorModel, Video } from '../../shared/types.ts';
import { api, resolveMediaUrl } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';

const NAV_ITEMS = [
  { label: 'Home', to: '/', icon: Home },
  { label: 'Trending', to: '/trending', icon: Flame },
  { label: 'Categories', to: '/categories', icon: Compass },
  { label: 'Models', to: '/models', icon: Users },
  { label: 'Channels', to: '/channels', icon: Tv },
  { label: 'Shorts', to: '/shorts', icon: Clapperboard },
] as const;

const MENU_ITEMS = [
  { label: 'Home', to: '/', icon: Home },
  { label: 'Trending', to: '/trending', icon: Flame },
  { label: 'Channels', to: '/channels', icon: Tv },
  { label: 'Models', to: '/models', icon: Users },
  { label: 'Categories', to: '/categories', icon: Compass },
] as const;

const BOTTOM_NAV_ITEMS = [
  { label: 'Home', to: '/', icon: Home },
  { label: 'Shorts', to: '/shorts', icon: Clapperboard },
  { label: 'Trending', to: '/trending', icon: Flame },
] as const;

export function Navbar() {
  const { pathname, navigate } = useRouter();
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<{
    videos: Video[];
    categories: Category[];
    models: CreatorModel[];
    channels: Channel[];
  }>({ videos: [], categories: [], models: [], channels: [] });

  const inputRef = useRef<HTMLInputElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (searchOpen) {
      const t = window.setTimeout(() => inputRef.current?.focus(), 40);
      return () => window.clearTimeout(t);
    }
  }, [searchOpen]);

  // Close search on Escape or click outside
  useEffect(() => {
    if (!searchOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSearchOpen(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (overlayRef.current && !overlayRef.current.contains(e.target as Node)) {
        setSearchOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [searchOpen]);

  // Close menu dropdown on Escape or click outside
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [menuOpen]);

  // Close menu on route change
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Debounced live autocomplete search (220ms)
  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults({ videos: [], categories: [], models: [], channels: [] });
      setLoading(false);
      return;
    }

    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.search({ q: trimmed });
        setResults({
          videos: res.videos.slice(0, 5),
          categories: res.categories.slice(0, 3),
          models: res.models.slice(0, 3),
          channels: (res.channels || []).slice(0, 3),
        });
      } catch {
        setResults({ videos: [], categories: [], models: [], channels: [] });
      } finally {
        setLoading(false);
      }
    }, 220);

    return () => window.clearTimeout(timer);
  }, [query, searchOpen]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    setSearchOpen(false);
    if (trimmed) {
      navigate(`/search?q=${encodeURIComponent(trimmed)}`);
    } else {
      navigate('/search');
    }
  };

  const isActive = (to: string) => {
    if (to === '/') return pathname === '/';
    return pathname === to || pathname.startsWith(`${to}/`);
  };

  const hideTopBar = pathname === '/shorts';

  return (
    <>
      {!hideTopBar && (
      <header className="sticky top-0 z-40 h-14 md:h-16 border-b border-[#1F1F2E]/80 bg-[#09090D]/82 backdrop-blur-xl">
        <div className="mx-auto flex h-full max-w-[1440px] items-center justify-between gap-4 md:gap-8 px-4 md:px-8">
          {/* Zone 1: Single-line brand wordmark */}
          <Link
            to="/"
            className="text-lg md:text-xl font-bold tracking-tight text-[#F8FAFC] whitespace-nowrap shrink-0 flex items-center gap-2 focus-visible:rounded"
          >
            <span className="inline-flex h-6 w-6 items-center justify-center rounded bg-[#E50914] text-xs font-bold text-white">
              K
            </span>
            <span>KinoVault</span>
          </Link>

          {/* Zone 2: Clean single-line nav links (desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = isActive(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
                    active ? 'text-[#F8FAFC]' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#E50914]"
                    />
                  )}
                </Link>
              );
            })}
          </nav>

          {/* Zone 3: Search trigger + Menu button */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false);
                setSearchOpen(true);
              }}
              aria-label="Open search"
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#12121A] hover:text-[#F8FAFC] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Search className="h-[18px] w-[18px]" />
            </button>

            <div ref={menuRef} className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                aria-label="Open navigation menu"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className={`inline-flex h-10 w-10 items-center justify-center rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  menuOpen
                    ? 'bg-[#E50914]/15 text-[#F8FAFC]'
                    : 'text-[#94A3B8] hover:bg-[#12121A] hover:text-[#F8FAFC]'
                }`}
              >
                {menuOpen ? <X className="h-[18px] w-[18px]" /> : <Menu className="h-[18px] w-[18px]" />}
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  aria-label="Site navigation menu"
                  className="absolute right-0 mt-2 w-52 overflow-hidden rounded-xl border border-[#1F1F2E] bg-[#12121A] py-1.5 shadow-2xl z-50"
                >
                  {MENU_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = isActive(item.to);
                    return (
                      <Link
                        key={item.to}
                        to={item.to}
                        onClick={() => setMenuOpen(false)}
                        className={`flex items-center gap-3 px-4 py-2.5 text-sm font-medium transition-colors ${
                          active
                            ? 'bg-[#E50914]/12 text-[#F8FAFC]'
                            : 'text-[#CBD5E1] hover:bg-[#1F1F2E]/70 hover:text-white'
                        }`}
                      >
                        <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#E50914]' : 'text-[#94A3B8]'}`} />
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>
      )}

      {/* Expanding Search Overlay with Live Autocomplete */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#09090D]/75 backdrop-blur-sm flex items-start justify-center px-4 pt-16 md:pt-24"
          role="dialog"
          aria-modal="true"
          aria-label="Search catalog"
        >
          <div
            ref={overlayRef}
            className="w-full max-w-2xl rounded-xl border border-[#1F1F2E] bg-[#12121A] shadow-2xl overflow-hidden"
          >
            <form onSubmit={handleSubmit} className="flex items-center gap-3 px-4 py-3 border-b border-[#1F1F2E]">
              <Search className="h-5 w-5 text-[#94A3B8] shrink-0" aria-hidden="true" />
              <label htmlFor="global-search-input" className="sr-only">
                Search videos, categories, and models
              </label>
              <input
                id="global-search-input"
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search titles, channels, models, or categories..."
                className="w-full bg-transparent text-sm md:text-base text-[#F8FAFC] placeholder-[#94A3B8]/70 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search query"
                  className="text-xs text-[#94A3B8] hover:text-[#F8FAFC] px-2 py-1 cursor-pointer"
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#1F1F2E] hover:text-[#F8FAFC] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </form>

            <div className="max-h-[65vh] overflow-y-auto p-3">
              {!query.trim() ? (
                <div className="px-3 py-6 text-center text-sm text-[#94A3B8]">
                  Start typing to match videos, channels, models, and categories. Press Enter for full results.
                </div>
              ) : loading ? (
                <div className="space-y-2 p-2">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-14 rounded-lg kv-skeleton" />
                  ))}
                </div>
              ) : results.videos.length === 0 &&
                results.categories.length === 0 &&
                results.models.length === 0 &&
                results.channels.length === 0 ? (
                <div className="px-3 py-8 text-center text-sm text-[#94A3B8]">
                  No matches found for &ldquo;{query.trim()}&rdquo;.
                </div>
              ) : (
                <div className="space-y-4">
                  {results.categories.length > 0 && (
                    <div>
                      <p className="px-2 pb-1.5 text-xs font-medium text-[#94A3B8]">Categories</p>
                      <div className="flex flex-wrap gap-2 px-2">
                        {results.categories.map((cat) => (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(`/categories?category=${encodeURIComponent(cat.slug)}`);
                            }}
                            className="rounded-md border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs text-[#F8FAFC] hover:border-[#E50914] transition-colors cursor-pointer"
                          >
                            {cat.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {results.models.length > 0 && (
                    <div>
                      <p className="px-2 pb-1.5 text-xs font-medium text-[#94A3B8]">Models</p>
                      <div className="space-y-1">
                        {results.models.map((mod) => (
                          <button
                            key={mod.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(`/models/${encodeURIComponent(mod.slug)}`);
                            }}
                            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-[#1F1F2E]/60 transition-colors cursor-pointer"
                          >
                            <img
                              src={resolveMediaUrl(mod.avatar_url)}
                              alt={mod.name}
                              referrerPolicy="no-referrer"
                              className="h-8 w-8 rounded-full object-cover border border-[#1F1F2E]"
                            />
                            <span className="text-sm font-medium text-[#F8FAFC]">{mod.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {results.channels.length > 0 && (
                    <div>
                      <p className="px-2 pb-1.5 text-xs font-medium text-[#94A3B8]">Channels</p>
                      <div className="space-y-1">
                        {results.channels.map((ch) => (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => {
                              setSearchOpen(false);
                              navigate(`/channels/${encodeURIComponent(ch.slug)}`);
                            }}
                            className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-[#1F1F2E]/60 transition-colors cursor-pointer"
                          >
                            <img
                              src={resolveMediaUrl(ch.avatar_url)}
                              alt={ch.name}
                              referrerPolicy="no-referrer"
                              className="h-8 w-8 rounded-full object-cover border border-[#1F1F2E]"
                            />
                            <span className="text-sm font-medium text-[#F8FAFC]">{ch.name}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {results.videos.length > 0 && (
                    <div>
                      <p className="px-2 pb-1.5 text-xs font-medium text-[#94A3B8]">Videos</p>
                      <div className="space-y-1">
                        {results.videos.map((v) => {
                          const metaParts: string[] = [];
                          if (v.channel?.name) metaParts.push(v.channel.name);
                          if (v.models && v.models.length > 0) {
                            metaParts.push(v.models.map((m) => m.name).join(', '));
                          }
                          metaParts.push(`${formatCount(v.views)} views`);
                          if (v.duration_seconds > 0) metaParts.push(formatDuration(v.duration_seconds));
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => {
                                setSearchOpen(false);
                                navigate(v.type === 'short' ? `/shorts?id=${v.id}` : `/watch/${v.id}`);
                              }}
                              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-[#1F1F2E]/60 transition-colors cursor-pointer"
                            >
                              <div className="relative h-12 w-20 shrink-0 overflow-hidden rounded bg-[#09090D]">
                                <img
                                  src={resolveMediaUrl(v.thumbnail_url)}
                                  alt={v.title}
                                  referrerPolicy="no-referrer"
                                  className="h-full w-full object-cover"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-medium text-[#F8FAFC]">{v.title}</p>
                                <p className="truncate text-xs text-[#94A3B8] tabular-nums">
                                  {metaParts.join(' · ')}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="border-t border-[#1F1F2E] pt-2 px-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSearchOpen(false);
                        navigate(`/search?q=${encodeURIComponent(query.trim())}`);
                      }}
                      className="w-full rounded-lg bg-[#E50914] px-4 py-2 text-sm font-medium text-white hover:bg-[#F40612] transition-colors cursor-pointer"
                    >
                      View all results for &ldquo;{query.trim()}&rdquo;
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom Navigation Bar — ONLY Home, Shorts, Trending */}
      <nav
        aria-label="Mobile navigation"
        className={`fixed bottom-0 inset-x-0 z-40 grid h-[52px] grid-cols-3 border-t border-[#1F1F2E] backdrop-blur-xl md:hidden ${
          hideTopBar ? 'bg-black/95' : 'bg-[#09090D]/92'
        }`}
      >
        {BOTTOM_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isActive(item.to);
          return (
            <Link
              key={item.to}
              to={item.to}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                active ? 'text-[#E50914]' : 'text-[#94A3B8]'
              }`}
            >
              <Icon className="h-[19px] w-[19px]" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
