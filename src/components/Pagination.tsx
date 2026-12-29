import { ChevronLeft, ChevronRight } from 'lucide-react';

const ALPHABET = [
  'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M',
  'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', '#',
];

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | 'ellipsis'> = [1];
  const left = Math.max(2, current - 1);
  const right = Math.min(total - 1, current + 1);

  if (left > 2) pages.push('ellipsis');
  for (let p = left; p <= right; p += 1) {
    pages.push(p);
  }
  if (right < total - 1) pages.push('ellipsis');
  pages.push(total);
  return pages;
}

export function AlphabetFilterBar({
  selected,
  availableLetters,
  onSelect,
}: {
  selected: string;
  availableLetters: string[];
  onSelect: (letter: string) => void;
}) {
  const availableSet = new Set(availableLetters.map((l) => l.toUpperCase()));

  return (
    <div
      role="navigation"
      aria-label="Filter alphabetically"
      className="flex items-center gap-1.5 overflow-x-auto sm:flex-wrap pb-1 scrollbar-none"
    >
      <button
        type="button"
        onClick={() => onSelect('')}
        aria-pressed={selected === ''}
        className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
          selected === ''
            ? 'bg-[#E50914] text-white'
            : 'border border-[#1F1F2E] bg-[#12121A] text-[#CBD5E1] hover:border-[#E50914]/60 hover:text-white'
        }`}
      >
        All
      </button>
      {ALPHABET.map((letter) => {
        const active = selected === letter;
        const hasItems = availableLetters.length === 0 || availableSet.has(letter);
        return (
          <button
            key={letter}
            type="button"
            disabled={!hasItems && !active}
            onClick={() => onSelect(active ? '' : letter)}
            aria-pressed={active}
            className={`shrink-0 h-7 w-7 rounded-md text-xs font-semibold transition-colors ${
              active
                ? 'bg-[#E50914] text-white cursor-pointer'
                : hasItems
                  ? 'border border-[#1F1F2E] bg-[#12121A] text-[#CBD5E1] hover:border-[#E50914]/60 hover:text-white cursor-pointer'
                  : 'border border-[#1F1F2E]/50 bg-[#0D0D14] text-[#94A3B8]/30 cursor-not-allowed'
            }`}
          >
            {letter}
          </button>
        );
      })}
    </div>
  );
}

export function Pagination({
  page,
  totalPages,
  onPageChange,
  totalItems,
  itemLabel = 'items',
}: {
  page: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  totalItems?: number;
  itemLabel?: string;
}) {
  if (totalPages <= 1 && (totalItems === undefined || totalItems === 0)) {
    return null;
  }

  const pageNumbers = buildPageNumbers(page, Math.max(1, totalPages));

  return (
    <nav
      aria-label="Pagination"
      className="flex flex-col items-center gap-3 pt-6 border-t border-[#1F1F2E]"
    >
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label="Previous page"
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 text-xs font-medium text-[#F8FAFC] transition-colors hover:border-[#E50914] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Prev</span>
          </button>

          {pageNumbers.map((entry, idx) =>
            entry === 'ellipsis' ? (
              <span
                key={`ellipsis-${idx}`}
                className="px-2 text-xs text-[#94A3B8] select-none"
                aria-hidden="true"
              >
                &hellip;
              </span>
            ) : (
              <button
                key={entry}
                type="button"
                onClick={() => onPageChange(entry)}
                aria-current={entry === page ? 'page' : undefined}
                className={`h-9 min-w-[36px] rounded-lg px-2.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                  entry === page
                    ? 'bg-[#E50914] text-white'
                    : 'border border-[#1F1F2E] bg-[#12121A] text-[#CBD5E1] hover:border-[#E50914] hover:text-white'
                }`}
              >
                {entry}
              </button>
            )
          )}

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label="Next page"
            className="inline-flex h-9 items-center gap-1 rounded-lg border border-[#1F1F2E] bg-[#12121A] px-3 text-xs font-medium text-[#F8FAFC] transition-colors hover:border-[#E50914] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}

      {totalItems !== undefined && (
        <p className="text-xs text-[#94A3B8] tabular-nums">
          Page {page} of {Math.max(1, totalPages)} · {totalItems} {itemLabel}
        </p>
      )}
    </nav>
  );
}
