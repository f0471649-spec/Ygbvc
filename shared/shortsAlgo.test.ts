import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyShortsSignal,
  buildSmartShortsFeed,
  createEmptyShortsProfile,
  rerankUpcomingShorts,
} from './shortsAlgo.ts';
import type { Video } from './types.ts';

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeShort(overrides: Partial<Video> & { id: string }): Video {
  return {
    title: `Short ${overrides.id}`,
    slug: `short-${overrides.id}`,
    description: '',
    type: 'short',
    provider: 'hls',
    original_url: `https://example.com/short/${overrides.id}`,
    playable_url: `https://cdn.example.com/${overrides.id}/playlist.m3u8`,
    thumbnail_url: `https://cdn.example.com/${overrides.id}/thumb.jpg`,
    duration_seconds: 18,
    category_id: overrides.category_id ?? 'cat-a',
    channel_id: overrides.channel_id ?? '',
    model_ids: overrides.model_ids ?? ['mod-a'],
    views: overrides.views ?? 100,
    likes: overrides.likes ?? 10,
    is_featured: false,
    created_at: overrides.created_at ?? '2026-12-20T00:00:00.000Z',
    updated_at: overrides.updated_at ?? '2026-12-20T00:00:00.000Z',
    models: overrides.models,
    channel: overrides.channel,
    ...overrides,
  };
}

test('applyShortsSignal updates taste affinity, seen history, likes, and skip cooldown accurately', () => {
  const now = Date.parse('2026-12-25T10:00:00.000Z');
  const s1 = makeShort({ id: 's1', model_ids: ['m1'], channel_id: 'ch1', category_id: 'c1' });
  let profile = createEmptyShortsProfile(now);

  profile = applyShortsSignal(profile, s1, 'like', 14, now);
  assert.ok(profile.modelScores.m1 > 0);
  assert.ok(profile.channelScores.ch1 > 0);
  assert.ok(profile.categoryScores.c1 > 0);
  assert.equal(profile.likedIds.s1, true);

  profile = applyShortsSignal(profile, s1, 'watch_complete', 18, now);
  assert.ok(profile.modelScores.m1 >= 7);
  assert.equal(profile.seenAt.s1, now);
  assert.ok(profile.avgWatchDuration >= 10);

  const s2 = makeShort({ id: 's2', model_ids: ['m2'], channel_id: 'ch2', category_id: 'c2' });
  profile = applyShortsSignal(profile, s2, 'skip_fast', 1.2, now);
  assert.ok(profile.modelScores.m2 < 0);
  assert.ok(profile.skippedAt.s2 > 0);

  profile = applyShortsSignal(profile, s1, 'unlike', 0, now);
  assert.equal(profile.likedIds.s1, undefined);
});

test('buildSmartShortsFeed anchors targetId, puts unseen before seen, and shuffles differently per session', () => {
  const now = Date.parse('2026-12-25T10:00:00.000Z');
  const items: Video[] = [
    makeShort({ id: 'a1', model_ids: ['m1'], category_id: 'c1' }),
    makeShort({ id: 'a2', model_ids: ['m2'], category_id: 'c2' }),
    makeShort({ id: 'a3', model_ids: ['m3'], category_id: 'c3' }),
    makeShort({ id: 'a4', model_ids: ['m4'], category_id: 'c4' }),
    makeShort({ id: 'a5', model_ids: ['m5'], category_id: 'c5' }),
    makeShort({ id: 'a6', model_ids: ['m6'], category_id: 'c6' }),
  ];

  let profile = createEmptyShortsProfile(now);
  // Mark a1 and a2 as already seen recently
  profile = applyShortsSignal(profile, items[0], 'impression', 0, now - 1000);
  profile = applyShortsSignal(profile, items[1], 'impression', 0, now - 2000);

  const feed1 = buildSmartShortsFeed(items, profile, {
    rng: makeRng(42),
    nowMs: now,
    explorationRate: 0.25,
  });
  assert.equal(feed1.length, 6);
  // Unseen Shorts (a3..a6) must all appear BEFORE recently seen Shorts (a1, a2)
  const first4Ids = feed1.slice(0, 4).map((v) => v.id);
  assert.equal(first4Ids.includes('a1'), false);
  assert.equal(first4Ids.includes('a2'), false);

  // Target ID anchored strictly at index 0
  const anchored = buildSmartShortsFeed(items, createEmptyShortsProfile(now), {
    targetId: 'a5',
    rng: makeRng(99),
    nowMs: now,
  });
  assert.equal(anchored[0].id, 'a5');
  assert.equal(new Set(anchored.map((v) => v.id)).size, 6);

  // Different random seeds yield varied session orders (not static Trending)
  const orderA = buildSmartShortsFeed(items, createEmptyShortsProfile(now), {
    rng: makeRng(101),
    nowMs: now,
    explorationRate: 0.5,
  }).map((v) => v.id).join(',');
  const orderB = buildSmartShortsFeed(items, createEmptyShortsProfile(now), {
    rng: makeRng(202),
    nowMs: now,
    explorationRate: 0.5,
  }).map((v) => v.id).join(',');
  assert.notEqual(orderA, orderB);
});

test('buildSmartShortsFeed enforces creator diversity cap when alternatives exist', () => {
  const now = Date.parse('2026-12-25T10:00:00.000Z');
  const items: Video[] = [
    makeShort({ id: 'e1', model_ids: ['eva'], views: 900, likes: 90 }),
    makeShort({ id: 'e2', model_ids: ['eva'], views: 880, likes: 88 }),
    makeShort({ id: 'e3', model_ids: ['eva'], views: 860, likes: 86 }),
    makeShort({ id: 'e4', model_ids: ['eva'], views: 840, likes: 84 }),
    makeShort({ id: 'o1', model_ids: ['mia'], views: 50, likes: 5 }),
    makeShort({ id: 'o2', model_ids: ['zoe'], views: 40, likes: 4 }),
  ];

  const feed = buildSmartShortsFeed(items, createEmptyShortsProfile(now), {
    rng: makeRng(7),
    nowMs: now,
    explorationRate: 0,
    maxConsecutiveCreator: 2,
    jitterStrength: 0,
  });

  // Should never place 3 eva Shorts consecutively when mia/zoe are available
  let maxStreak = 0;
  let curStreak = 0;
  let prev = '';
  for (const s of feed) {
    const k = s.model_ids[0];
    if (k === prev) curStreak += 1;
    else {
      curStreak = 1;
      prev = k;
    }
    if (curStreak > maxStreak) maxStreak = curStreak;
  }
  assert.ok(maxStreak <= 2);
});

test('rerankUpcomingShorts keeps active slide locked and promotes newly preferred creator next', () => {
  const now = Date.parse('2026-12-25T10:00:00.000Z');
  const active = makeShort({ id: 'cur', model_ids: ['m-cur'], category_id: 'c-cur' });
  const dull1 = makeShort({ id: 'd1', model_ids: ['m-dull'], category_id: 'c-dull', views: 200 });
  const dull2 = makeShort({ id: 'd2', model_ids: ['m-other'], category_id: 'c-other', views: 200 });
  const fav = makeShort({ id: 'fav', model_ids: ['m-fav'], category_id: 'c-fav', views: 20 });

  let profile = createEmptyShortsProfile(now);
  profile = applyShortsSignal(profile, fav, 'like', 15, now);
  profile = applyShortsSignal(profile, fav, 'profile_click', 15, now);
  profile = applyShortsSignal(profile, dull1, 'skip_fast', 1.0, now);

  const reranked = rerankUpcomingShorts([active, dull1, dull2, fav], 0, profile, {
    rng: makeRng(11),
    nowMs: now,
    explorationRate: 0,
    jitterStrength: 0,
  });

  assert.equal(reranked[0].id, 'cur');
  assert.equal(reranked[1].id, 'fav');
  assert.equal(reranked[reranked.length - 1].id, 'd1');
});
