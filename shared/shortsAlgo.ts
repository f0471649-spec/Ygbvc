import type { Video } from './types.ts';

export type ShortsSignal =
  | 'impression'
  | 'watch_partial'
  | 'watch_complete'
  | 'replay'
  | 'like'
  | 'unlike'
  | 'share'
  | 'skip_fast'
  | 'profile_click';

export interface ShortsTasteProfile {
  modelScores: Record<string, number>;
  channelScores: Record<string, number>;
  categoryScores: Record<string, number>;
  seenAt: Record<string, number>;
  skippedAt: Record<string, number>;
  likedIds: Record<string, boolean>;
  avgWatchDuration: number;
  totalInteractions: number;
  updatedAt: number;
}

export interface BuildShortsFeedOptions {
  /** Exact Short ID to anchor at index 0 (e.g., deep-link ?id=... from model profile or share link). */
  targetId?: string | null;
  /** Deterministic RNG override for unit tests; defaults to Math.random. */
  rng?: () => number;
  /** Current timestamp override for unit tests; defaults to Date.now(). */
  nowMs?: number;
  /** Max items returned (0 or undefined = return all). */
  limit?: number;
  /** Probability [0..1] of picking a discovery/exploration Short per slot (Reels-style randomness). */
  explorationRate?: number;
  /** Max consecutive Shorts from the same model/channel when alternatives exist. */
  maxConsecutiveCreator?: number;
  /** Strength of stochastic jitter so every session feels fresh & surprising. */
  jitterStrength?: number;
}

const MIN_AFFINITY = -8;
const MAX_AFFINITY = 30;
const MAX_HISTORY_ENTRIES = 300;
const MAX_SCORE_KEYS = 150;

export function createEmptyShortsProfile(nowMs: number = Date.now()): ShortsTasteProfile {
  return {
    modelScores: {},
    channelScores: {},
    categoryScores: {},
    seenAt: {},
    skippedAt: {},
    likedIds: {},
    avgWatchDuration: 0,
    totalInteractions: 0,
    updatedAt: nowMs,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function addScore(
  map: Record<string, number>,
  key: string | undefined,
  delta: number
): Record<string, number> {
  if (!key) return map;
  const next = { ...map };
  const updated = clamp((next[key] || 0) + delta, MIN_AFFINITY, MAX_AFFINITY);
  if (Math.abs(updated) < 0.05) {
    delete next[key];
  } else {
    next[key] = Math.round(updated * 100) / 100;
  }
  return pruneByMagnitude(next, MAX_SCORE_KEYS);
}

function pruneByMagnitude(map: Record<string, number>, maxKeys: number): Record<string, number> {
  const entries = Object.entries(map);
  if (entries.length <= maxKeys) return map;
  entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  return Object.fromEntries(entries.slice(0, maxKeys));
}

function pruneTimestamps(map: Record<string, number>, maxEntries: number): Record<string, number> {
  const entries = Object.entries(map);
  if (entries.length <= maxEntries) return map;
  entries.sort((a, b) => b[1] - a[1]);
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function getCreatorKey(video: Video): string {
  if (video.models && video.models.length > 0 && video.models[0]?.id) {
    return `m:${video.models[0].id}`;
  }
  if (video.model_ids && video.model_ids.length > 0 && video.model_ids[0]) {
    return `m:${video.model_ids[0]}`;
  }
  if (video.channel_id) {
    return `c:${video.channel_id}`;
  }
  if (video.channel?.id) {
    return `c:${video.channel.id}`;
  }
  return `v:${video.id}`;
}

function getModelIds(video: Video): string[] {
  const ids = new Set<string>();
  for (const id of video.model_ids || []) if (id) ids.add(id);
  for (const mod of video.models || []) if (mod?.id) ids.add(mod.id);
  return Array.from(ids);
}

/**
 * Updates the user's interest/taste profile immutably based on real playback & interaction signals.
 */
export function applyShortsSignal(
  profile: ShortsTasteProfile,
  short: Video,
  signal: ShortsSignal,
  watchSeconds: number = 0,
  nowMs: number = Date.now()
): ShortsTasteProfile {
  const weights: Record<ShortsSignal, { model: number; channel: number; category: number; interact: number }> = {
    impression: { model: 0, channel: 0, category: 0, interact: 0 },
    skip_fast: { model: -1.8, channel: -1.2, category: -1.0, interact: 1 },
    watch_partial: { model: 1.2, channel: 0.8, category: 0.7, interact: 1 },
    watch_complete: { model: 3.0, channel: 2.0, category: 1.8, interact: 1 },
    replay: { model: 3.5, channel: 2.2, category: 2.0, interact: 1 },
    like: { model: 4.5, channel: 3.0, category: 2.5, interact: 1 },
    unlike: { model: -3.5, channel: -2.0, category: -1.5, interact: 0 },
    share: { model: 4.0, channel: 2.5, category: 2.0, interact: 1 },
    profile_click: { model: 5.0, channel: 3.0, category: 2.0, interact: 1 },
  };

  const w = weights[signal];
  let modelScores = profile.modelScores;
  let channelScores = profile.channelScores;
  let categoryScores = profile.categoryScores;

  if (w.model !== 0) {
    for (const mid of getModelIds(short)) {
      modelScores = addScore(modelScores, mid, w.model);
    }
  }
  if (w.channel !== 0) {
    const chId = short.channel_id || short.channel?.id;
    if (chId) channelScores = addScore(channelScores, chId, w.channel);
  }
  if (w.category !== 0) {
    const catId = short.category_id || short.category?.id;
    if (catId) categoryScores = addScore(categoryScores, catId, w.category);
  }

  let seenAt = profile.seenAt;
  if (
    signal === 'impression' ||
    signal === 'watch_partial' ||
    signal === 'watch_complete' ||
    signal === 'skip_fast'
  ) {
    seenAt = pruneTimestamps({ ...seenAt, [short.id]: nowMs }, MAX_HISTORY_ENTRIES);
  }

  let skippedAt = profile.skippedAt;
  if (signal === 'skip_fast') {
    skippedAt = pruneTimestamps({ ...skippedAt, [short.id]: nowMs }, MAX_HISTORY_ENTRIES);
  } else if (signal === 'watch_complete' || signal === 'like' || signal === 'replay') {
    if (skippedAt[short.id]) {
      const nextSkipped = { ...skippedAt };
      delete nextSkipped[short.id];
      skippedAt = nextSkipped;
    }
  }

  let likedIds = profile.likedIds;
  if (signal === 'like') {
    likedIds = { ...likedIds, [short.id]: true };
  } else if (signal === 'unlike' && likedIds[short.id]) {
    const nextLiked = { ...likedIds };
    delete nextLiked[short.id];
    likedIds = nextLiked;
  }

  let avgWatchDuration = profile.avgWatchDuration;
  const safeWatch = Math.max(0, Number.isFinite(watchSeconds) ? watchSeconds : 0);
  if ((signal === 'watch_complete' || signal === 'watch_partial') && safeWatch >= 3) {
    const capped = Math.min(120, safeWatch);
    avgWatchDuration = avgWatchDuration > 0 ? avgWatchDuration * 0.75 + capped * 0.25 : capped;
    avgWatchDuration = Math.round(avgWatchDuration * 10) / 10;
  }

  return {
    modelScores,
    channelScores,
    categoryScores,
    seenAt,
    skippedAt,
    likedIds,
    avgWatchDuration,
    totalInteractions: profile.totalInteractions + w.interact,
    updatedAt: nowMs,
  };
}

/**
 * Computes the multi-factor affinity/quality/freshness score for one Short candidate.
 */
export function scoreShortCandidate(
  short: Video,
  profile: ShortsTasteProfile,
  nowMs: number = Date.now(),
  rng: () => number = Math.random,
  jitterStrength: number = 3.2
): number {
  const modelIds = getModelIds(short);
  let modelAffinity = 0;
  if (modelIds.length > 0) {
    // Take strongest matched model + mild bonus for additional matching co-stars
    const scores = modelIds.map((id) => profile.modelScores[id] || 0).sort((a, b) => b - a);
    modelAffinity = scores[0] + scores.slice(1).reduce((sum, s) => sum + s * 0.25, 0);
  }

  const chId = short.channel_id || short.channel?.id;
  const channelAffinity = chId ? profile.channelScores[chId] || 0 : 0;

  const catId = short.category_id || short.category?.id;
  const categoryAffinity = catId ? profile.categoryScores[catId] || 0 : 0;

  let durationMatch = 0;
  if (profile.avgWatchDuration >= 4 && short.duration_seconds > 0) {
    const diff = Math.abs(short.duration_seconds - profile.avgWatchDuration);
    if (diff <= 10) durationMatch = 1.2;
    else if (diff <= 20) durationMatch = 0.5;
  }

  const tasteScore = modelAffinity * 1.45 + channelAffinity * 1.0 + categoryAffinity * 0.9 + durationMatch;

  // Smoothed quality/engagement score (prevents old high-view clips from dominating forever)
  const views = Math.max(0, Number(short.views) || 0);
  const likes = Math.max(0, Number(short.likes) || 0);
  const engagementMass = Math.log1p(views + likes * 8) * 0.9;
  const likeRatioBonus = views >= 5 ? Math.min(2.2, (likes / views) * 10) : 0;
  const qualityScore = engagementMass + likeRatioBonus;

  // Freshness boost for new uploads
  const createdMs = Date.parse(short.created_at);
  const ageHours = Number.isNaN(createdMs) ? 720 : Math.max(0, (nowMs - createdMs) / 3_600_000);
  let freshnessScore = 0;
  if (ageHours <= 48) freshnessScore = 2.0;
  else if (ageHours <= 168) freshnessScore = 1.1;
  else if (ageHours <= 720) freshnessScore = 0.45;

  // Anti-repeat recency & fast-skip cooldown penalties
  let penalty = 0;
  const lastSeen = profile.seenAt[short.id];
  if (lastSeen) {
    const hoursSinceSeen = Math.max(0, (nowMs - lastSeen) / 3_600_000);
    if (hoursSinceSeen < 12) penalty += 14;
    else if (hoursSinceSeen < 72) penalty += 7;
    else penalty += 2.5;
  }
  const lastSkipped = profile.skippedAt[short.id];
  if (lastSkipped) {
    const hoursSinceSkip = Math.max(0, (nowMs - lastSkipped) / 3_600_000);
    if (hoursSinceSkip < 24) penalty += 10;
    else if (hoursSinceSkip < 96) penalty += 4;
  }

  // Controlled session randomness (so every visit plays a fresh Reels-like order)
  const noise = (rng() - 0.5) * 2 * jitterStrength;

  return Math.round((tasteScore + qualityScore + freshnessScore + noise - penalty) * 1000) / 1000;
}

function pickWeightedIndex(weights: number[], rng: () => number): number {
  const total = weights.reduce((sum, w) => sum + Math.max(0.001, w), 0);
  let cursor = rng() * total;
  for (let i = 0; i < weights.length; i++) {
    cursor -= Math.max(0.001, weights[i]);
    if (cursor <= 0) return i;
  }
  return Math.max(0, weights.length - 1);
}

/**
 * Builds a Reels / YouTube Shorts style personalized, randomized, diverse, anti-repeat feed.
 */
export function buildSmartShortsFeed(
  candidates: Video[],
  profile: ShortsTasteProfile,
  options: BuildShortsFeedOptions = {}
): Video[] {
  if (candidates.length <= 1) return [...candidates];

  const rng = options.rng || Math.random;
  const nowMs = options.nowMs ?? Date.now();
  const explorationRate = clamp(options.explorationRate ?? 0.28, 0, 1);
  const maxConsecutive = Math.max(1, options.maxConsecutiveCreator ?? 2);
  const jitterStrength = options.jitterStrength ?? 3.2;

  const uniqueMap = new Map<string, Video>();
  for (const item of candidates) {
    if (!uniqueMap.has(item.id)) uniqueMap.set(item.id, item);
  }
  const pool = Array.from(uniqueMap.values());

  const result: Video[] = [];
  let lockedItem: Video | null = null;
  if (options.targetId) {
    const idx = pool.findIndex((s) => s.id === options.targetId);
    if (idx >= 0) {
      lockedItem = pool.splice(idx, 1)[0];
      result.push(lockedItem);
    }
  }

  // Score every remaining candidate once
  const scored = pool.map((video) => ({
    video,
    creatorKey: getCreatorKey(video),
    isUnseen: !profile.seenAt[video.id],
    lastSeen: profile.seenAt[video.id] || 0,
    score: scoreShortCandidate(video, profile, nowMs, rng, jitterStrength),
  }));

  // Partition: prefer unseen items first, recycle oldest-seen items cleanly when unseen exhausted
  const unseenCount = scored.filter((s) => s.isUnseen).length;
  const remaining = [...scored];

  while (remaining.length > 0) {
    if (options.limit && options.limit > 0 && result.length >= options.limit) {
      break;
    }

    // Count trailing consecutive occurrences of the last creator
    const lastCreator = result.length > 0 ? getCreatorKey(result[result.length - 1]) : '';
    let streak = 0;
    for (let i = result.length - 1; i >= 0; i--) {
      if (getCreatorKey(result[i]) === lastCreator) streak += 1;
      else break;
    }

    // Filter eligible pool: unseen-first when available, and avoid >maxConsecutive same creator
    const unseenRemaining = unseenCount > 0 ? remaining.filter((e) => e.isUnseen) : remaining;
    const basePool = unseenRemaining.length > 0 ? unseenRemaining : remaining;
    const diversePool =
      streak >= maxConsecutive
        ? basePool.filter((e) => e.creatorKey !== lastCreator)
        : basePool;
    const eligible = diversePool.length > 0 ? diversePool : basePool;

    let pickedEntry: (typeof remaining)[number];

    // Reels-style exploration slot (~28%): weighted random discovery pick from eligible Shorts
    if (eligible.length > 1 && rng() < explorationRate) {
      const weights = eligible.map((e) => {
        // Soft positivity so even newer / low-view Shorts get genuine discovery chances
        const shifted = Math.exp(clamp(e.score * 0.16, -2.5, 2.5));
        // Mild extra boost for less-seen creator vs previous slide
        return e.creatorKey === lastCreator ? shifted * 0.45 : shifted;
      });
      pickedEntry = eligible[pickWeightedIndex(weights, rng)];
    } else {
      // Exploit: pick highest-scoring Short with subtle penalty if exact same creator as previous slide
      eligible.sort((a, b) => {
        const aScore = a.score - (a.creatorKey === lastCreator ? 2.2 : 0);
        const bScore = b.score - (b.creatorKey === lastCreator ? 2.2 : 0);
        if (bScore !== aScore) return bScore - aScore;
        return a.lastSeen - b.lastSeen;
      });
      // Mild top-3 stochastic pick when scores are close so refreshes feel genuinely organic
      const topWindow = Math.min(3, eligible.length);
      if (topWindow > 1 && Math.abs(eligible[0].score - eligible[topWindow - 1].score) <= 2.5) {
        const idx = Math.floor(rng() * topWindow);
        pickedEntry = eligible[idx];
      } else {
        pickedEntry = eligible[0];
      }
    }

    result.push(pickedEntry.video);
    const removeIdx = remaining.findIndex((e) => e.video.id === pickedEntry.video.id);
    if (removeIdx >= 0) remaining.splice(removeIdx, 1);
  }

  return result;
}

/**
 * Dynamically re-ranks ONLY the upcoming unseen Shorts ahead of activeIndex
 * so the user's very next swipe reacts immediately to likes, completions, replays, or skips
 * without ever jumping the Short currently on screen.
 */
export function rerankUpcomingShorts(
  currentFeed: Video[],
  activeIndex: number,
  profile: ShortsTasteProfile,
  options: Omit<BuildShortsFeedOptions, 'targetId'> = {}
): Video[] {
  const safeIdx = Math.max(0, Math.min(currentFeed.length - 1, activeIndex));
  const kept = currentFeed.slice(0, safeIdx + 1);
  const upcoming = currentFeed.slice(safeIdx + 1);
  if (upcoming.length <= 1) return currentFeed;

  const reranked = buildSmartShortsFeed(upcoming, profile, {
    ...options,
    explorationRate: options.explorationRate ?? 0.24,
    jitterStrength: options.jitterStrength ?? 2.2,
  });

  // Prevent immediate same-creator repetition across the boundary (active -> next slide)
  if (kept.length > 0 && reranked.length > 1) {
    const activeCreator = getCreatorKey(kept[kept.length - 1]);
    if (getCreatorKey(reranked[0]) === activeCreator) {
      const altIdx = reranked.findIndex((v) => getCreatorKey(v) !== activeCreator);
      if (altIdx > 0 && altIdx <= 3) {
        const [alt] = reranked.splice(altIdx, 1);
        reranked.unshift(alt);
      }
    }
  }

  return [...kept, ...reranked];
}
