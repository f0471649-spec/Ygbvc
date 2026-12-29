import { useMemo } from 'react';
import { injectInFeedAds } from '../../shared/logic.ts';
import type { Video } from '../../shared/types.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { InFeedAdCard } from './AdSlots.tsx';
import { VideoCard } from './VideoCard.tsx';

export function VideoGridWithAds({
  videos,
  columnsClass = 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3',
  compact = false,
}: {
  videos: Video[];
  columnsClass?: string;
  compact?: boolean;
}) {
  const { adConfig } = useAdConfig();

  const items = useMemo(
    () => injectInFeedAds(videos, adConfig.native_every_n, adConfig.native_enabled),
    [videos, adConfig.native_every_n, adConfig.native_enabled]
  );

  return (
    <div className={`grid ${columnsClass} gap-x-5 gap-y-8 md:gap-x-6 md:gap-y-10`}>
      {items.map((item) =>
        item.kind === 'ad' ? (
          <InFeedAdCard key={item.key} adIndex={item.adIndex} code={adConfig.native_ad_code} />
        ) : (
          <VideoCard key={item.key} video={item.video} compact={compact} />
        )
      )}
    </div>
  );
}
