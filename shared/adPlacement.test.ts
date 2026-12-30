import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BACK_INTERSTITIAL_SESSION_KEY,
  normalizePathname,
  shouldFireBackInterstitialOnce,
  shouldShowCategoryInPagePush,
  shouldShowOutstreamAd,
} from './adPlacement';

test('normalizePathname strips query strings, hashes, and trailing slashes', () => {
  assert.equal(normalizePathname(''), '/');
  assert.equal(normalizePathname('/'), '/');
  assert.equal(normalizePathname('/categories/?category=action&page=2'), '/categories');
  assert.equal(normalizePathname('/channels/studio-x/'), '/channels/studio-x');
  assert.equal(normalizePathname('/models/jane#top'), '/models/jane');
});

test('shouldShowOutstreamAd matches strictly home, channel profiles, and model profiles', () => {
  assert.equal(shouldShowOutstreamAd('/'), true);
  assert.equal(shouldShowOutstreamAd(''), true);
  assert.equal(shouldShowOutstreamAd('/?sort=latest'), true);
  assert.equal(shouldShowOutstreamAd('/channels/peachyass'), true);
  assert.equal(shouldShowOutstreamAd('/channels/peachyass/'), true);
  assert.equal(shouldShowOutstreamAd('/models/maya-lin'), true);

  // Must NOT match directory indexes or other pages
  assert.equal(shouldShowOutstreamAd('/channels'), false);
  assert.equal(shouldShowOutstreamAd('/channels/'), false);
  assert.equal(shouldShowOutstreamAd('/channels/a/b'), false);
  assert.equal(shouldShowOutstreamAd('/models'), false);
  assert.equal(shouldShowOutstreamAd('/categories'), false);
  assert.equal(shouldShowOutstreamAd('/categories?category=demo'), false);
  assert.equal(shouldShowOutstreamAd('/shorts'), false);
  assert.equal(shouldShowOutstreamAd('/watch/vid-123'), false);
  assert.equal(shouldShowOutstreamAd('/search'), false);
  assert.equal(shouldShowOutstreamAd('/trgxgrt'), false);
});

test('shouldShowCategoryInPagePush matches all category pages only', () => {
  assert.equal(shouldShowCategoryInPagePush('/categories'), true);
  assert.equal(shouldShowCategoryInPagePush('/categories/'), true);
  assert.equal(shouldShowCategoryInPagePush('/categories?page=2'), true);
  assert.equal(shouldShowCategoryInPagePush('/categories?category=dance&page=1'), true);

  assert.equal(shouldShowCategoryInPagePush('/'), false);
  assert.equal(shouldShowCategoryInPagePush('/shorts'), false);
  assert.equal(shouldShowCategoryInPagePush('/channels/peachyass'), false);
  assert.equal(shouldShowCategoryInPagePush('/models/maya-lin'), false);
  assert.equal(shouldShowCategoryInPagePush('/watch/vid-123'), false);
});

test('shouldFireBackInterstitialOnce fires strictly once per session when enabled', () => {
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
  };

  assert.equal(
    shouldFireBackInterstitialOnce({ interstitial_enabled: false, interstitial_code: 'https://example.com' }, mockStorage),
    false
  );
  assert.equal(
    shouldFireBackInterstitialOnce({ interstitial_enabled: true, interstitial_code: '   ' }, mockStorage),
    false
  );
  assert.equal(
    shouldFireBackInterstitialOnce({ interstitial_enabled: true, interstitial_code: 'https://example.com' }, mockStorage),
    true
  );

  store.set(BACK_INTERSTITIAL_SESSION_KEY, '1');
  assert.equal(
    shouldFireBackInterstitialOnce({ interstitial_enabled: true, interstitial_code: 'https://example.com' }, mockStorage),
    false
  );
});
