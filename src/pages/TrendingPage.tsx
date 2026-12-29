import { useEffect, useState } from 'react';
import { Flame } from 'lucide-react';
import type { Video, VideoSort } from '../../shared/types.ts';
import { api } from '../lib/api.ts';
import { SkeletonGrid } from '../components/SkeletonGrid.tsx';
import { VideoGridWithAds } from '../components/VideoGridWithAds.tsx';

export function TrendingPage() {
  const [sort, setSort] = useState<VideoSort>('trending');
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .getVideos({ type: 'video', sort, limit: 24 })
      .then((res) => setVideos(res.items))
      .finally(() => setLoading(false));
  }, [sort]);

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#1F1F2E] pb-5">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[#E50914]">
            <Flame className="h-5 w-5" />
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#F8FAFC]">
              Trending Now
            </h1>
          </div>
          <p className="text-sm text-[#94A3B8]">
            Ranked by weighted views, likes, and recency.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-[#1F1F2E] bg-[#12121A] p-1">
          {(
            [
              ['trending', 'Trending Score'],
              ['views', 'Most Viewed'],
              ['likes', 'Most Liked'],
              ['latest', 'Newest'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setSort(val)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                sort === val ? 'bg-[#E50914] text-white' : 'text-[#94A3B8] hover:text-[#F8FAFC]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {loading ? <SkeletonGrid count={8} /> : <VideoGridWithAds videos={videos} />}
    </div>
  );
}
