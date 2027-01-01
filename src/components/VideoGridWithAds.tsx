import { useMemo } from 'react';
import { injectInFeedAds } from '../../shared/logic.ts';
import type { Video } from '../../shared/types.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { InFeedAdCard } from './AdSlots.tsx';
import { VideoCard } from './VideoCard.tsx';

export function VideoGridWithAds({
  videos,
  columnsClass = 'grid-cols-2',
  compact = false,
  interstitialOnOpen = false,
  edgeToEdge = false,
}: {
  videos: Video[];
  columnsClass?: string;
  compact?: boolean;
  interstitialOnOpen?: boolean;
  edgeToEdge?: boolean;
}) {
  const { adConfig } = useAdConfig();

  const items = useMemo(
    () => injectInFeedAds(videos, adConfig.native_every_n, adConfig.native_enabled),
    [videos, adConfig.native_every_n, adConfig.native_enabled]
  );

  return (
    <div
      className={`grid ${columnsClass} gap-x-1.5 gap-y-5 sm:gap-x-4 sm:gap-y-7 md:gap-x-4 md:gap-y-8 ${
        edgeToEdge ? '-mx-4 sm:mx-0' : ''
      }`}
    >
      {items.map((item) =>
        item.kind === 'ad' ? (
          <InFeedAdCard
            key={item.key}
            adIndex={item.adIndex}
            code={adConfig.native_ad_code}
            edgeToEdge={edgeToEdge}
            fillRow
          />
        ) : (
          <VideoCard
            key={item.key}
            video={item.video}
            compact={compact}
            interstitialOnOpen={interstitialOnOpen}
            edgeToEdge={edgeToEdge}
          />
        )
      )}
    </div>
  );
}
