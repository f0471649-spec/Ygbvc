import {
  applyShortsSignal,
  createEmptyShortsProfile,
  type ShortsSignal,
  type ShortsTasteProfile,
} from '../../shared/shortsAlgo.ts';
import type { Video } from '../../shared/types.ts';

const STORAGE_KEY = 'kv_shorts_taste_v1';

function isRecordOfNumbers(val: unknown): val is Record<string, number> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function isRecordOfBooleans(val: unknown): val is Record<string, boolean> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

export function loadShortsTasteProfile(): ShortsTasteProfile {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyShortsProfile();
    const parsed = JSON.parse(raw) as Partial<ShortsTasteProfile>;
    return {
      modelScores: isRecordOfNumbers(parsed.modelScores) ? parsed.modelScores : {},
      channelScores: isRecordOfNumbers(parsed.channelScores) ? parsed.channelScores : {},
      categoryScores: isRecordOfNumbers(parsed.categoryScores) ? parsed.categoryScores : {},
      seenAt: isRecordOfNumbers(parsed.seenAt) ? parsed.seenAt : {},
      skippedAt: isRecordOfNumbers(parsed.skippedAt) ? parsed.skippedAt : {},
      likedIds: isRecordOfBooleans(parsed.likedIds) ? parsed.likedIds : {},
      avgWatchDuration:
        typeof parsed.avgWatchDuration === 'number' && Number.isFinite(parsed.avgWatchDuration)
          ? parsed.avgWatchDuration
          : 0,
      totalInteractions:
        typeof parsed.totalInteractions === 'number' && Number.isFinite(parsed.totalInteractions)
          ? parsed.totalInteractions
          : 0,
      updatedAt:
        typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
          ? parsed.updatedAt
          : Date.now(),
    };
  } catch {
    return createEmptyShortsProfile();
  }
}

export function saveShortsTasteProfile(profile: ShortsTasteProfile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // non-fatal if storage quota exceeded or blocked
  }
}

export function recordShortsInteraction(
  short: Video,
  signal: ShortsSignal,
  watchSeconds: number = 0
): ShortsTasteProfile {
  const current = loadShortsTasteProfile();
  const updated = applyShortsSignal(current, short, signal, watchSeconds);
  saveShortsTasteProfile(updated);
  return updated;
}
