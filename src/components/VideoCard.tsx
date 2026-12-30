import React, { useState } from 'react';
import { Film, Play } from 'lucide-react';
import { formatDuration, isJunkCreatorName } from '../../shared/logic.ts';
import type { Video } from '../../shared/types.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { resolveMediaUrl } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { HoverThumbPreview } from './HoverThumbPreview.tsx';

export function VideoCard({
  video,
  compact = false,
  interstitialOnOpen = false,
  edgeToEdge = false,
}: {
  video: Video;
  compact?: boolean;
  interstitialOnOpen?: boolean;
  edgeToEdge?: boolean;
}) {
  const { navigate } = useRouter();
  const { triggerVideoClickPopunder, showInterstitialThen } = useAdConfig();
  const [imgFailed, setImgFailed] = useState(false);

  const href = video.type === 'short' ? `/shorts?id=${video.id}` : `/watch/${video.id}`;
  const channel = video.channel && !isJunkCreatorName(video.channel.name) ? video.channel : null;
  const models = (video.models || []).filter((m) => !isJunkCreatorName(m.name));
  const hasChannel = Boolean(channel?.name);
  const hasModels = models.length > 0;

  const handleOpen = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    // Fire one-time popunder strictly on video thumbnail/title click without blocking navigation.
    triggerVideoClickPopunder(video.id);
    if (interstitialOnOpen) {
      showInterstitialThen(() => navigate(href));
    } else {
      navigate(href);
    }
  };

  return (
    <article className="group flex flex-col">
      {/* Fixed 16:9 sharp full-bleed aspect ratio container eliminates CLS */}
      <a
        href={href}
        onClick={handleOpen}
        className="relative block aspect-video w-full overflow-hidden rounded-none bg-[#12121A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
      >
        {!imgFailed ? (
          <HoverThumbPreview
            videoId={video.id}
            thumbnailUrl={resolveMediaUrl(video.thumbnail_url)}
            alt={video.title}
            onError={() => setImgFailed(true)}
            className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#12121A] to-[#1E1419] text-[#94A3B8]">
            <Film className="h-8 w-8 opacity-60" />
          </div>
        )}

        {/* Subtle dark scrim & hover play affordance (Lite Facade — never mounts heavy iframes in grids) */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#09090D]/60 via-transparent to-transparent opacity-75 transition-opacity duration-200 group-hover:opacity-100" />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
          <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E50914]/92 text-white shadow-lg transition-transform duration-200 group-hover:scale-105">
            <Play className="h-5 w-5 fill-current ml-0.5" />
          </span>
        </div>

        {video.duration_seconds > 0 && (
          <span className="absolute bottom-1.5 right-1.5 rounded-none bg-[#09090D]/88 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-[#F8FAFC] tabular-nums">
            {formatDuration(video.duration_seconds)}
          </span>
        )}
      </a>

      {/* Clean title row — below title show ONLY channel (if present) + all models (if present), no avatar */}
      <div className={`${compact ? 'pt-1.5' : 'pt-2.5'} ${edgeToEdge ? 'px-1.5 sm:px-0' : ''}`}>
        <div className="min-w-0 flex-1">
          <a
            href={href}
            onClick={handleOpen}
            className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
          >
            <h3
              className={`font-semibold leading-snug text-[#F8FAFC] transition-colors group-hover:text-white ${
                compact ? 'truncate text-[14px] md:text-[15px]' : 'line-clamp-2 text-[16px]'
              }`}
              title={compact ? video.title : undefined}
            >
              {video.title}
            </h3>
          </a>

          {(hasChannel || hasModels) && (
            <p className={`mt-1 text-xs md:text-[13px] text-[#94A3B8] leading-snug ${compact ? 'truncate' : ''}`}>
              {hasChannel && channel && (
                <Link
                  to={`/channels/${encodeURIComponent(channel.slug)}`}
                  className="font-medium text-[#CBD5E1] hover:text-white transition-colors"
                >
                  {channel.name}
                </Link>
              )}
              {hasChannel && hasModels && (
                <span aria-hidden="true" className="mx-1.5">·</span>
              )}
              {hasModels &&
                models.map((mod, idx) => (
                  <React.Fragment key={mod.id}>
                    {idx > 0 && <span aria-hidden="true">, </span>}
                    <Link
                      to={`/models/${encodeURIComponent(mod.slug)}`}
                      className="hover:text-white transition-colors"
                    >
                      {mod.name}
                    </Link>
                  </React.Fragment>
                ))}
            </p>
          )}
        </div>
      </div>
    </article>
  );
}
