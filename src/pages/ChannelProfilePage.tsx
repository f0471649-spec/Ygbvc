import { useEffect, useState } from 'react';
import { ArrowLeft, Clapperboard, ExternalLink, Eye, Film, Heart, Play } from 'lucide-react';
import { formatCount, isValidHttpsUrl } from '../../shared/logic.ts';
import type { Channel, Video } from '../../shared/types.ts';
import { useAdConfig } from '../lib/adConfig.tsx';
import { api, resolveMediaUrl } from '../lib/api.ts';
import { Link, useRouter } from '../lib/router.tsx';
import { SkeletonGrid } from '../components/SkeletonGrid.tsx';
import { VideoGridWithAds } from '../components/VideoGridWithAds.tsx';

type ProfileTab = 'videos' | 'shorts';

function ChannelShortCard({
  short,
  channelSlug,
}: {
  short: Video;
  channelSlug: string;
}) {
  const { navigate } = useRouter();
  const { triggerVideoClickPopunder } = useAdConfig();
  const [imgFailed, setImgFailed] = useState(false);

  const href = `/shorts?id=${encodeURIComponent(short.id)}&channel=${encodeURIComponent(channelSlug)}`;

  return (
    <a
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        triggerVideoClickPopunder(short.id);
        navigate(href);
      }}
      className="group relative block aspect-[9/16] w-full overflow-hidden rounded-xl border border-[#1F1F2E] bg-[#12121A] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E50914]"
    >
      {!imgFailed ? (
        <img
          src={resolveMediaUrl(short.thumbnail_url)}
          alt={short.title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.04]"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#12121A] to-[#1E1419] text-[#94A3B8]">
          <Clapperboard className="h-8 w-8 opacity-60" />
        </div>
      )}

      <div className="absolute inset-0 bg-gradient-to-t from-[#09090D]/92 via-[#09090D]/15 to-transparent" />
      <div className="absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-200 group-hover:opacity-100">
        <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#E50914]/90 text-white shadow-lg transition-transform duration-200 group-hover:scale-105">
          <Play className="h-4 w-4 fill-current ml-0.5" />
        </span>
      </div>

      <div className="absolute inset-x-3 bottom-3 space-y-1">
        <p className="line-clamp-2 text-xs md:text-sm font-semibold leading-snug text-white">
          {short.title}
        </p>
        <p className="text-[11px] font-medium text-[#CBD5E1]/90 tabular-nums">
          {formatCount(short.views)} views
        </p>
      </div>
    </a>
  );
}

export function ChannelProfilePage({ slug }: { slug: string }) {
  const [channel, setChannel] = useState<Channel | null>(null);
  const [totalLikes, setTotalLikes] = useState(0);
  const [videos, setVideos] = useState<Video[]>([]);
  const [activeTab, setActiveTab] = useState<ProfileTab>('videos');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .getChannelProfile(slug)
      .then((res) => {
        setChannel(res.channel);
        setTotalLikes(res.total_likes);
        setVideos(res.videos);
        setAvatarFailed(false);
        const hasLong = res.videos.some((v) => v.type !== 'short');
        const hasShort = res.videos.some((v) => v.type === 'short');
        setActiveTab(!hasLong && hasShort ? 'shorts' : 'videos');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Channel not found.');
      })
      .finally(() => setLoading(false));
  }, [slug]);

  if (loading) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-8 space-y-8">
        <div className="h-36 rounded-xl kv-skeleton" />
        <SkeletonGrid count={4} />
      </div>
    );
  }

  if (error || !channel) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-16 text-center space-y-4">
        <p className="text-lg font-semibold text-[#F8FAFC]">{error || 'Channel not found.'}</p>
        <Link
          to="/channels"
          className="inline-flex items-center gap-2 rounded-lg bg-[#E50914] px-5 py-2.5 text-sm font-medium text-white"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Channels</span>
        </Link>
      </div>
    );
  }

  const safeSocial = channel.social_url && isValidHttpsUrl(channel.social_url) ? channel.social_url : '';
  const channelAvatarSrc = resolveMediaUrl(
    !avatarFailed && channel.avatar_url
      ? channel.avatar_url
      : channel.fallback_thumbnail_url || videos.find((v) => v.thumbnail_url)?.thumbnail_url || channel.avatar_url
  );
  const longVideos = videos.filter((v) => v.type !== 'short');
  const shortVideos = videos.filter((v) => v.type === 'short');
  const totalViews = channel.total_views || videos.reduce((acc, v) => acc + (v.views || 0), 0);

  return (
    <div className="mx-auto max-w-[1440px] px-4 md:px-8 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left gap-6 rounded-2xl border border-[#1F1F2E] bg-[#12121A] p-6 md:p-8">
        <img
          src={channelAvatarSrc}
          alt={channel.name}
          referrerPolicy="no-referrer"
          onError={() => {
            if (!avatarFailed) setAvatarFailed(true);
          }}
          className="h-28 w-28 md:h-32 md:w-32 rounded-full object-cover object-center border-2 border-[#E50914]/70 bg-[#09090D] shrink-0 shadow-lg"
        />

        <div className="space-y-3 flex-1 min-w-0">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3">
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-[#F8FAFC]">
              {channel.name}
            </h1>
            {safeSocial && (
              <a
                href={safeSocial}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs font-medium text-[#94A3B8] hover:text-[#F8FAFC] hover:border-[#E50914] transition-colors"
              >
                <span>Channel Link</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          {channel.bio && (
            <p className="text-sm text-[#CBD5E1] max-w-2xl leading-relaxed">{channel.bio}</p>
          )}

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-3 pt-1">
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs md:text-sm text-[#F8FAFC] tabular-nums">
              <Film className="h-3.5 w-3.5 text-[#E50914]" />
              <span className="font-semibold">{formatCount(videos.length)}</span>
              <span className="text-[#94A3B8]">Videos</span>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs md:text-sm text-[#F8FAFC] tabular-nums">
              <Eye className="h-3.5 w-3.5 text-sky-400" />
              <span className="font-semibold">{formatCount(totalViews)}</span>
              <span className="text-[#94A3B8]">Views</span>
            </div>
            <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#1F1F2E] bg-[#09090D] px-3 py-1.5 text-xs md:text-sm text-[#F8FAFC] tabular-nums">
              <Heart className="h-3.5 w-3.5 text-rose-400" />
              <span className="font-semibold">{formatCount(totalLikes)}</span>
              <span className="text-[#94A3B8]">Likes</span>
            </div>
          </div>
        </div>
      </div>

      <section className="space-y-6">
        {/* YouTube-style Channel Tabs: Videos / Shorts */}
        <div
          role="tablist"
          aria-label="Channel content"
          className="flex items-center gap-6 border-b border-[#1F1F2E]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'videos'}
            onClick={() => setActiveTab('videos')}
            className={`relative inline-flex items-center gap-2 pb-3 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'videos'
                ? 'text-[#F8FAFC]'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <Film className="h-4 w-4" />
            <span>Videos</span>
            <span className="rounded-md bg-[#12121A] border border-[#1F1F2E] px-1.5 py-0.5 text-[11px] font-medium text-[#94A3B8] tabular-nums">
              {longVideos.length}
            </span>
            {activeTab === 'videos' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E50914] rounded-full"
              />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'shorts'}
            onClick={() => setActiveTab('shorts')}
            className={`relative inline-flex items-center gap-2 pb-3 text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'shorts'
                ? 'text-[#F8FAFC]'
                : 'text-[#94A3B8] hover:text-[#F8FAFC]'
            }`}
          >
            <Clapperboard className="h-4 w-4" />
            <span>Shorts</span>
            <span className="rounded-md bg-[#12121A] border border-[#1F1F2E] px-1.5 py-0.5 text-[11px] font-medium text-[#94A3B8] tabular-nums">
              {shortVideos.length}
            </span>
            {activeTab === 'shorts' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E50914] rounded-full"
              />
            )}
          </button>
        </div>

        {activeTab === 'videos' ? (
          longVideos.length === 0 ? (
            <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-10 text-center text-sm text-[#94A3B8]">
              No long videos uploaded for {channel.name} yet.
            </div>
          ) : (
            <VideoGridWithAds videos={longVideos} />
          )
        ) : shortVideos.length === 0 ? (
          <div className="rounded-xl border border-[#1F1F2E] bg-[#12121A] p-10 text-center text-sm text-[#94A3B8]">
            No Shorts uploaded for {channel.name} yet.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3 md:gap-4">
            {shortVideos.map((short) => (
              <ChannelShortCard key={short.id} short={short} channelSlug={channel.slug} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

