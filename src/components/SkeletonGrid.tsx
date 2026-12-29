export function SkeletonGrid({
  count = 6,
  columnsClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
}: {
  count?: number;
  columnsClass?: string;
}) {
  return (
    <div className={`grid ${columnsClass} gap-x-5 gap-y-8 md:gap-x-6 md:gap-y-10`} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="space-y-3">
          <div className="aspect-video w-full rounded-xl kv-skeleton border border-[#1F1F2E]/60" />
          <div className="space-y-2">
            <div className="h-4 w-4/5 rounded kv-skeleton" />
            <div className="h-3 w-3/5 rounded kv-skeleton" />
          </div>
        </div>
      ))}
    </div>
  );
}
