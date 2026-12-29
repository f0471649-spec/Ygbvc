import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPlaylistCacheHeaders,
  buildSegmentCacheHeaders,
  capOpenEndedRangeHeader,
  createPlaylistCache,
  createRelayLimiter,
  detectVodPlaylist,
  isAllowedMediaContentType,
  isLikelyHlsManifest,
  rewriteHlsPlaylist,
  signStreamToken,
  verifyStreamToken,
} from './streamEngine.ts';

test('signStreamToken and verifyStreamToken enforce video ID binding, signature, and expiry', () => {
  const token = signStreamToken({
    vid: 'vid-abc',
    url: 'https://cdn.example.com/hls/720p.m3u8',
    ref: 'https://example.com/',
    exp: Date.now() + 60_000,
  });

  const ok = verifyStreamToken(token, 'vid-abc');
  assert.ok(ok);
  assert.equal(ok.url, 'https://cdn.example.com/hls/720p.m3u8');

  // Wrong video ID must fail
  assert.equal(verifyStreamToken(token, 'vid-other'), null);

  // Tampered signature must fail
  assert.equal(verifyStreamToken(`${token}x`, 'vid-abc'), null);

  // Expired token must fail
  const expired = signStreamToken({
    vid: 'vid-abc',
    url: 'https://cdn.example.com/hls/720p.m3u8',
    ref: 'https://example.com/',
    exp: Date.now() - 1000,
  });
  assert.equal(verifyStreamToken(expired, 'vid-abc'), null);

  // Non-https URL inside signed token must still fail
  const httpToken = signStreamToken({
    vid: 'vid-abc',
    url: 'http://cdn.example.com/hls/720p.m3u8',
    ref: '',
    exp: Date.now() + 60_000,
  });
  assert.equal(verifyStreamToken(httpToken, 'vid-abc'), null);
});

test('rewriteHlsPlaylist rewrites relative segments, variants, and URI attributes cleanly', () => {
  const manifest = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720',
    '720p.mp4.m3u8',
    'https://other-cdn.example.com/seg001.ts?sig=1',
  ].join('\n');

  const rewritten = rewriteHlsPlaylist(
    manifest,
    'https://cdn.example.com/streams/master.m3u8',
    'vid-123',
    'https://source.example.com/'
  );

  assert.ok(rewritten.startsWith('#EXTM3U'));
  assert.ok(rewritten.includes('/api/videos/vid-123/stream?token='));
  assert.ok(!rewritten.includes('"init.mp4"'));
  assert.ok(!rewritten.includes('https://other-cdn.example.com/seg001.ts'));

  // Extract first rewritten token and verify it resolves to exact expected URL
  const tokenMatch = rewritten.match(/URI="\/api\/videos\/vid-123\/stream\?token=([^"]+)"/);
  assert.ok(tokenMatch?.[1]);
  const decoded = verifyStreamToken(decodeURIComponent(tokenMatch[1]), 'vid-123');
  assert.ok(decoded);
  assert.equal(decoded.url, 'https://cdn.example.com/streams/init.mp4');
  assert.equal(decoded.ref, 'https://source.example.com/');

  // Optional direct public segment bypass keeps nested playlists & token-locked URLs proxied
  const bypassed = rewriteHlsPlaylist(
    [
      '#EXTM3U',
      '#EXT-X-MAP:URI="init.mp4"',
      '720p.m3u8',
      'https://cdn.example.com/seg001.ts',
      'https://vz-x.b-cdn.net/bcdn_token=abc/seg002.ts',
    ].join('\n'),
    'https://cdn.example.com/streams/master.m3u8',
    'vid-123',
    'https://source.example.com/',
    { redirectPublicSegments: true }
  );
  assert.ok(bypassed.includes('URI="https://cdn.example.com/streams/init.mp4"'));
  assert.ok(bypassed.includes('\nhttps://cdn.example.com/seg001.ts'));
  assert.ok(!bypassed.includes('https://vz-x.b-cdn.net/bcdn_token=abc/seg002.ts'));
  assert.ok(bypassed.includes('/api/videos/vid-123/stream?token='));
});

test('isAllowedMediaContentType allows media streams and blocks HTML/JS/SVG', () => {
  assert.equal(isAllowedMediaContentType('video/mp4', 'https://cdn.example.com/clip'), true);
  assert.equal(isAllowedMediaContentType('video/webm; codecs=vp9', 'https://cdn.example.com/clip'), true);
  assert.equal(isAllowedMediaContentType('application/vnd.apple.mpegurl', 'https://cdn.example.com/list'), true);
  assert.equal(isAllowedMediaContentType('application/octet-stream', 'https://cdn.example.com/seg1.ts'), true);
  assert.equal(isAllowedMediaContentType('application/octet-stream', 'https://cdn.example.com/page.html'), false);
  assert.equal(isAllowedMediaContentType('text/html; charset=utf-8', 'https://cdn.example.com/video.mp4'), false);
  assert.equal(isAllowedMediaContentType('image/svg+xml', 'https://cdn.example.com/a.svg'), false);
  assert.equal(isAllowedMediaContentType('application/javascript', 'https://cdn.example.com/a.js'), false);

  assert.equal(isLikelyHlsManifest('application/vnd.apple.mpegurl', 'https://cdn.example.com/live'), true);
  assert.equal(isLikelyHlsManifest('text/plain', 'https://cdn.example.com/master.m3u8?exp=1'), true);
  assert.equal(isLikelyHlsManifest('video/mp4', 'https://cdn.example.com/clip.mp4'), false);
});

test('capOpenEndedRangeHeader bounds open-ended MP4 streams and leaves closed ranges untouched', () => {
  const chunk = 4 * 1024 * 1024;
  assert.equal(capOpenEndedRangeHeader('bytes=0-', chunk), `bytes=0-${chunk - 1}`);
  assert.equal(capOpenEndedRangeHeader('bytes=1024-', chunk), `bytes=1024-${1024 + chunk - 1}`);
  assert.equal(capOpenEndedRangeHeader('bytes=100-500', chunk), 'bytes=100-500');
  assert.equal(capOpenEndedRangeHeader('bytes=-512', chunk), 'bytes=-512');
  assert.equal(capOpenEndedRangeHeader('invalid', chunk), undefined);
  assert.equal(capOpenEndedRangeHeader(undefined, chunk), undefined);
});

test('playlist and segment cache headers distinguish VOD vs live and signed tokens', () => {
  assert.equal(detectVodPlaylist('#EXTM3U\n#EXTINF:6,\nseg.ts\n#EXT-X-ENDLIST'), true);
  assert.equal(detectVodPlaylist('#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\nseg.ts'), true);
  assert.equal(detectVodPlaylist('#EXTM3U\n#EXTINF:6,\nseg.ts'), false);
  assert.equal(buildPlaylistCacheHeaders(true), 'private, max-age=30');
  assert.equal(buildPlaylistCacheHeaders(false), 'private, max-age=2');
  assert.equal(buildSegmentCacheHeaders(true), 'private, max-age=300, immutable');
  assert.equal(buildSegmentCacheHeaders(false), 'private, max-age=60');
});

test('createRelayLimiter enforces global and per-client limits with idempotent release', () => {
  const limiter = createRelayLimiter(3, 2);
  const a1 = limiter.acquire('1.1.1.1');
  const a2 = limiter.acquire('1.1.1.1');
  const a3 = limiter.acquire('1.1.1.1');
  assert.equal(a1.allowed, true);
  assert.equal(a2.allowed, true);
  assert.equal(a3.allowed, false);
  assert.equal(a3.reason, 'client');

  const b1 = limiter.acquire('2.2.2.2');
  const c1 = limiter.acquire('3.3.3.3');
  assert.equal(b1.allowed, true);
  assert.equal(c1.allowed, false);
  assert.equal(c1.reason, 'global');

  a1.release();
  a1.release(); // idempotent double release must not decrement twice
  assert.equal(limiter.getStats().activeGlobal, 2);
  a2.release();
  b1.release();
  assert.equal(limiter.getStats().activeGlobal, 0);
  assert.equal(limiter.getStats().activeClients, 0);
});

test('createPlaylistCache handles TTL expiry and bounded LRU eviction', () => {
  const cache = createPlaylistCache(2);
  cache.set('p1', '#EXTM3U\n1', true, 1000, 100);
  cache.set('p2', '#EXTM3U\n2', true, 1000, 100);
  // Touch p1 so p2 becomes least-recently-used
  assert.equal(cache.get('p1', 200)?.body, '#EXTM3U\n1');
  cache.set('p3', '#EXTM3U\n3', false, 1000, 200);
  assert.equal(cache.get('p2', 300), null);
  assert.equal(cache.get('p1', 300)?.isVod, true);
  assert.equal(cache.get('p3', 300)?.isVod, false);
  // Expired entry returns null and cleans itself up
  assert.equal(cache.get('p1', 1500), null);
  assert.equal(cache.size, 1);
});
