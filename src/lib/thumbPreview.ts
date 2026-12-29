/**
 * Feature flag for experimental official hover/slide video preview.
 * Set to `false` to instantly disable across the whole site with zero impact.
 */
export const ENABLE_THUMB_PREVIEW = true;

const PORNHAT_THUMB_RE = /^https:\/\/static\.pornhat\.com\/contents\/videos_screenshots\//i;
const XHAMSTER_THUMB_RE = /^https:\/\/[a-z0-9-]+\.xhcdn\.com\//i;

/**
 * Returns true if the video thumbnail belongs to a source that supports
 * direct official preview video clips (`*_preview360p.mp4/` or xHamster `*.t.mp4`).
 */
export function supportsVideoPreview(thumbnailUrl: string): boolean {
  if (!ENABLE_THUMB_PREVIEW || !thumbnailUrl || typeof thumbnailUrl !== 'string') {
    return false;
  }
  const trimmed = thumbnailUrl.trim();
  return PORNHAT_THUMB_RE.test(trimmed) || XHAMSTER_THUMB_RE.test(trimmed);
}
