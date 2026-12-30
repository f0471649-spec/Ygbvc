/**
 * Pure placement matching rules for page-scoped ad formats.
 * Keeps ad visibility rules decoupled from React components and easy to unit-test.
 */

export function normalizePathname(rawPathname: string): string {
  const withoutQuery = String(rawPathname || '').split('?')[0].split('#')[0];
  if (!withoutQuery || withoutQuery === '/') return '/';
  const trimmed = withoutQuery.replace(/\/+$/, '');
  return trimmed || '/';
}

/**
 * Out-stream Video Slider appears strictly on:
 * - Home screen (`/`)
 * - Channel profile pages (`/channels/:slug`)
 * - Model / creator profile pages (`/models/:slug`)
 */
export function shouldShowOutstreamAd(rawPathname: string): boolean {
  const pathname = normalizePathname(rawPathname);
  if (pathname === '/') return true;
  if (pathname.startsWith('/channels/')) {
    const slug = pathname.slice('/channels/'.length).trim();
    return slug.length > 0 && !slug.includes('/');
  }
  if (pathname.startsWith('/models/')) {
    const slug = pathname.slice('/models/'.length).trim();
    return slug.length > 0 && !slug.includes('/');
  }
  return false;
}

/**
 * In-Page Push / Social Bar on Categories appears on every Category page:
 * - Categories directory (`/categories`, `/categories?page=2`, etc.)
 * - Individual Category / tag listing (`/categories?category=...`)
 */
export function shouldShowCategoryInPagePush(rawPathname: string): boolean {
  const pathname = normalizePathname(rawPathname);
  return pathname === '/categories';
}

export const BACK_INTERSTITIAL_SESSION_KEY = 'kv_back_interstitial_fired';

/**
 * Determines whether the in-app Back button should display the Interstitial Ad
 * strictly once per browser session (never hijacks the browser's native Back button).
 */
export function shouldFireBackInterstitialOnce(
  config: { interstitial_enabled: boolean; interstitial_code: string },
  storage: Pick<Storage, 'getItem'>
): boolean {
  if (!config.interstitial_enabled || !config.interstitial_code.trim()) {
    return false;
  }
  return storage.getItem(BACK_INTERSTITIAL_SESSION_KEY) !== '1';
}

