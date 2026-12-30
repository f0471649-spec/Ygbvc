import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeTopTenScore,
  computeTrendingScore,
  detectProviderAndEmbed,
  evaluatePopunderTrigger,
  formatCount,
  formatDuration,
  injectInFeedAds,
  isDummyMediaUrl,
  isExpiredSignedUrl,
  isJunkCreatorName,
  isPrivateOrLoopbackHost,
  isValidHttpsUrl,
  isYouTubeUrl,
  markPopunderFired,
  rankSuggestions,
  requiresRelayByUrl,
  slugify,
} from './logic.ts';
import type { Video } from './types.ts';

const baseNow = Date.parse('2026-12-24T12:00:00Z');

function makeVideo(overrides: Partial<Video> & { id: string }): Video {
  return {
    title: `Video ${overrides.id}`,
    slug: `video-${overrides.id}`,
    description: '',
    type: 'video',
    provider: 'mp4',
    original_url: 'https://example.com/v.mp4',
    playable_url: 'https://example.com/v.mp4',
    thumbnail_url: '/api/posters/test.svg',
    duration_seconds: 120,
    category_id: 'cat-a',
    model_ids: ['mod-1'],
    views: 100,
    likes: 10,
    is_featured: false,
    created_at: '2026-12-20T12:00:00Z',
    updated_at: '2026-12-20T12:00:00Z',
    ...overrides,
  };
}

test('rankSuggestions ranks by channel, model, tags, category, and views up to 60 items', () => {
  const current = makeVideo({
    id: 'curr',
    channel_id: 'ch-1',
    category_id: 'cat-1',
    model_ids: ['m-a'],
    tags: ['dance', 'remix', 'neon'],
  });

  const candidates: Video[] = [
    makeVideo({
      id: 'unrelated-huge',
      channel_id: 'ch-9',
      category_id: 'cat-9',
      model_ids: ['m-z'],
      tags: ['cooking'],
      views: 999999,
      likes: 50000,
    }),
    makeVideo({
      id: 'cat-only',
      channel_id: 'ch-8',
      category_id: 'cat-1',
      model_ids: ['m-y'],
      tags: [],
      views: 5000,
    }),
    makeVideo({
      id: 'two-tags',
      channel_id: 'ch-7',
      category_id: 'cat-2',
      model_ids: ['m-x'],
      tags: ['dance', 'remix'],
      views: 200,
    }),
    makeVideo({
      id: 'same-channel-low',
      channel_id: 'ch-1',
      category_id: 'cat-2',
      model_ids: ['m-w'],
      tags: [],
      views: 150,
    }),
    makeVideo({
      id: 'same-channel-high',
      channel_id: 'ch-1',
      category_id: 'cat-2',
      model_ids: ['m-w'],
      tags: [],
      views: 9000,
    }),
    makeVideo({
      id: 'model-plus-tags-plus-channel',
      channel_id: 'ch-1',
      category_id: 'cat-1',
      model_ids: ['m-a'],
      tags: ['dance', 'neon'],
      views: 50,
    }),
    makeVideo({
      id: 'curr',
      channel_id: 'ch-1',
      category_id: 'cat-1',
      model_ids: ['m-a'],
      tags: ['dance', 'remix', 'neon'],
      views: 500000,
    }),
  ];

  const ranked = rankSuggestions(current, candidates, 60, baseNow);
  assert.deepEqual(
    ranked.map((v) => v.id),
    [
      'model-plus-tags-plus-channel',
      'same-channel-high',
      'same-channel-low',
      'two-tags',
      'cat-only',
      'unrelated-huge',
    ]
  );

  const many = Array.from({ length: 75 }, (_, i) =>
    makeVideo({ id: `m-${i}`, views: 1000 - i, model_ids: ['m-a'] })
  );
  assert.equal(rankSuggestions(current, many, 60, baseNow).length, 60);
});

test('injectInFeedAds inserts exactly 1 ad after every 3 videos', () => {
  const videos = Array.from({ length: 7 }, (_, i) => makeVideo({ id: `v${i + 1}` }));
  const feed = injectInFeedAds(videos, 3, true);
  assert.equal(feed.length, 9);
  assert.equal(feed[3].kind, 'ad');
  assert.equal(feed[7].kind, 'ad');
  assert.equal(feed.filter((x) => x.kind === 'ad').length, 2);

  const disabledFeed = injectInFeedAds(videos, 3, false);
  assert.equal(disabledFeed.length, 7);
});

test('isValidHttpsUrl and isYouTubeUrl validate strictly', () => {
  assert.equal(isValidHttpsUrl('https://vimeo.com/123456'), true);
  assert.equal(isValidHttpsUrl('http://insecure.example.com/a.mp4'), false);
  assert.equal(isValidHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isValidHttpsUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isValidHttpsUrl('https://user:pass@example.com/v.mp4'), false);
  assert.equal(isValidHttpsUrl('/src/assets/images/hero.jpg', true), true);
  assert.equal(isValidHttpsUrl('/src/assets/../secret.env', true), false);

  assert.equal(isYouTubeUrl('https://www.youtube.com/shorts/abc123'), true);
  assert.equal(isYouTubeUrl('https://youtu.be/abc123'), true);
  assert.equal(isYouTubeUrl('https://vimeo.com/123456'), false);
});

test('isPrivateOrLoopbackHost blocks SSRF targets', () => {
  assert.equal(isPrivateOrLoopbackHost('localhost'), true);
  assert.equal(isPrivateOrLoopbackHost('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackHost('169.254.169.254'), true);
  assert.equal(isPrivateOrLoopbackHost('10.20.30.40'), true);
  assert.equal(isPrivateOrLoopbackHost('192.168.1.5'), true);
  assert.equal(isPrivateOrLoopbackHost('172.16.0.1'), true);
  assert.equal(isPrivateOrLoopbackHost('::1'), true);
  assert.equal(isPrivateOrLoopbackHost('metadata.google.internal'), true);
  assert.equal(isPrivateOrLoopbackHost('vimeo.com'), false);
});

test('detectProviderAndEmbed builds clean embed URLs', () => {
  const vimeo = detectProviderAndEmbed('https://vimeo.com/76979871');
  assert.equal(vimeo.provider, 'vimeo');
  assert.equal(vimeo.playable_url.startsWith('https://player.vimeo.com/video/76979871'), true);

  const dm = detectProviderAndEmbed('https://www.dailymotion.com/video/x8abc12');
  assert.equal(dm.provider, 'dailymotion');
  assert.equal(dm.playable_url.includes('/embed/video/x8abc12'), true);

  const hls = detectProviderAndEmbed('https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8');
  assert.equal(hls.provider, 'hls');

  const ig = detectProviderAndEmbed('https://www.instagram.com/reel/C9xyz123/');
  assert.equal(ig.provider, 'instagram');
  assert.equal(ig.playable_url, 'https://www.instagram.com/reel/C9xyz123/embed/');
});

test('evaluatePopunderTrigger enforces once_per_session and once_per_video', () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };

  const sessionCfg = {
    popup_enabled: true,
    popup_mode: 'once_per_session' as const,
    popup_url_or_code: 'https://sponsor.example.com',
  };

  const first = evaluatePopunderTrigger(sessionCfg, 'v1', storage);
  assert.equal(first.shouldFire, true);
  markPopunderFired(first.storageKey, storage);
  assert.equal(evaluatePopunderTrigger(sessionCfg, 'v2', storage).shouldFire, false);

  const map2 = new Map<string, string>();
  const storage2 = {
    getItem: (k: string) => map2.get(k) ?? null,
    setItem: (k: string, v: string) => void map2.set(k, v),
  };
  const perVideoCfg = { ...sessionCfg, popup_mode: 'once_per_video' as const };
  const p1 = evaluatePopunderTrigger(perVideoCfg, 'v1', storage2);
  assert.equal(p1.shouldFire, true);
  markPopunderFired(p1.storageKey, storage2);
  assert.equal(evaluatePopunderTrigger(perVideoCfg, 'v1', storage2).shouldFire, false);
  assert.equal(evaluatePopunderTrigger(perVideoCfg, 'v2', storage2).shouldFire, true);
});

test('formatting and trending helpers work predictably', () => {
  assert.equal(slugify("Neon Nights: Tokyo's Roof!"), 'neon-nights-tokyos-roof');
  assert.equal(formatDuration(125), '2:05');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.equal(formatCount(840), '840');
  assert.equal(formatCount(12400), '12.4K');
  assert.equal(formatCount(2_500_000), '2.5M');

  const hot = computeTrendingScore(
    { views: 5000, likes: 400, created_at: '2026-12-24T06:00:00Z' },
    baseNow
  );
  const old = computeTrendingScore(
    { views: 5000, likes: 400, created_at: '2026-11-01T06:00:00Z' },
    baseNow
  );
  assert.ok(hot > old);
});

test('isDummyMediaUrl flags site-bundle unlock/keep-alive clips and allows real videos', () => {
  assert.equal(isDummyMediaUrl('https://fikfap-frontend-prod.b-cdn.net/assets/m.mp4'), true);
  assert.equal(isDummyMediaUrl('https://cdn.example.com/static/blank.mp4'), true);
  assert.equal(isDummyMediaUrl('https://cdn.example.com/player/dummy.webm?v=1'), true);
  assert.equal(isDummyMediaUrl('https://cdn.example.com/assets/intro.mp4'), true);
  assert.equal(isDummyMediaUrl('https://cdn.example.com/assets/video_1080p.mp4'), false);
  assert.equal(isDummyMediaUrl('https://cdn.example.com/videos/scene-1080p.mp4'), false);
  assert.equal(isDummyMediaUrl('https://vz-abc.b-cdn.net/06f4cc78/playlist.m3u8'), false);
});

test('requiresRelayByUrl flags geo/token-locked BunnyCDN URLs', () => {
  assert.equal(
    requiresRelayByUrl(
      'https://vz-5d293dac-178.b-cdn.net/bcdn_token=abc&token_countries=SG&expires=1900000000/id/playlist.m3u8'
    ),
    true
  );
  assert.equal(requiresRelayByUrl('https://cdn.example.com/v/master.m3u8?bcdn_token=xyz'), true);
  assert.equal(requiresRelayByUrl('https://cdn.example.com/v/master.m3u8?token_path=%2Fvid%2F'), true);
  assert.equal(requiresRelayByUrl('https://cdn.example.com/v/master.m3u8'), false);
});

test('isExpiredSignedUrl detects expired query and BunnyCDN path tokens', () => {
  const nowSec = 1_800_000_000;
  assert.equal(isExpiredSignedUrl('https://cdn.example.com/v.m3u8?expires=1799999999', nowSec), true);
  assert.equal(isExpiredSignedUrl('https://cdn.example.com/v.m3u8?exp_time=1800000010', nowSec), true);
  assert.equal(isExpiredSignedUrl('https://cdn.example.com/v.m3u8?expires=1800000600', nowSec), false);
  assert.equal(
    isExpiredSignedUrl('https://vz-x.b-cdn.net/bcdn_token=abc&expires=1799999000/id/playlist.m3u8', nowSec),
    true
  );
  assert.equal(
    isExpiredSignedUrl('https://vz-x.b-cdn.net/bcdn_token=abc&expires=1800003600/id/playlist.m3u8', nowSec),
    false
  );
  assert.equal(isExpiredSignedUrl('https://cdn.example.com/v.m3u8', nowSec), false);
});

test('computeTopTenScore ranks high views, search hits, likes, and fresh hype higher', () => {
  const highSignal = computeTopTenScore(
    {
      views: 5000,
      likes: 200,
      search_hits: 40,
      is_featured: true,
      created_at: '2026-12-24T08:00:00Z',
    },
    baseNow
  );
  const lowSignal = computeTopTenScore(
    {
      views: 5000,
      likes: 200,
      search_hits: 0,
      is_featured: false,
      created_at: '2026-11-10T08:00:00Z',
    },
    baseNow
  );
  assert.ok(highSignal > lowSignal);
});

test('isJunkCreatorName filters scraped search labels while preserving real names', () => {
  assert.equal(isJunkCreatorName('Search results for emma magnolia'), true);
  assert.equal(isJunkCreatorName('search for something'), true);
  assert.equal(isJunkCreatorName('Results for neon'), true);
  assert.equal(isJunkCreatorName('   '), true);
  assert.equal(isJunkCreatorName(''), true);
  assert.equal(isJunkCreatorName('Emma Magnolia'), false);
  assert.equal(isJunkCreatorName('Searchlight Studio'), false);
});
