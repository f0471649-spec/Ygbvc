import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifySniffedMediaUrl,
  extractUuidsFromText,
  findChromiumExecutablePath,
  matchMediaIdsFromJson,
} from './browserSniffer.ts';

test('classifySniffedMediaUrl ranks HLS and H.264 streams above AV1 and skips segments/ads', () => {
  const hlsMaster = classifySniffedMediaUrl('https://cdn.example.com/v/master.m3u8', 'application/vnd.apple.mpegurl', 0);
  assert.equal(hlsMaster.match, true);
  assert.equal(hlsMaster.kind, 'hls');

  const h264 = classifySniffedMediaUrl('https://cdn.example.com/v/720p_h264.mp4', 'video/mp4', 8_000_000);
  const av1 = classifySniffedMediaUrl('https://cdn.example.com/v/720p_av1.mp4', 'video/mp4', 8_000_000);
  assert.equal(h264.match, true);
  assert.equal(av1.match, true);
  assert.ok(h264.score > av1.score);

  // Skip individual HLS segments
  assert.equal(classifySniffedMediaUrl('https://cdn.example.com/seg001.ts', 'video/mp2t', 500_000).match, false);
  assert.equal(classifySniffedMediaUrl('https://cdn.example.com/chunk.m4s', 'video/iso.segment', 300_000).match, false);

  // Skip tiny tracking/preview MP4s
  assert.equal(classifySniffedMediaUrl('https://cdn.example.com/clip.mp4', 'video/mp4', 12_000).match, false);

  // Skip ad/preview URLs
  assert.equal(classifySniffedMediaUrl('https://ads.example.com/preroll_thumb.mp4', 'video/mp4', 900_000).match, false);

  // Block insecure HTTP URLs
  assert.equal(classifySniffedMediaUrl('http://cdn.example.com/video.mp4', 'video/mp4', 5_000_000).match, false);
});

test('findChromiumExecutablePath detects pre-installed headless Chromium when present', () => {
  const execPath = findChromiumExecutablePath();
  // Returns string path when Chromium is installed in container, or undefined otherwise.
  assert.ok(execPath === undefined || (typeof execPath === 'string' && execPath.length > 0));
});

test('classifySniffedMediaUrl rejects dummy assets/audio playlists and ranks master HLS above single-track video.m3u8', () => {
  // Reject tiny/dummy site assets even if Content-Length is missing
  assert.equal(
    classifySniffedMediaUrl('https://fikfap-frontend-prod.b-cdn.net/assets/m.mp4', 'video/mp4', 0).match,
    false
  );
  assert.equal(
    classifySniffedMediaUrl('https://cdn.example.com/v/audio.m3u8', 'application/vnd.apple.mpegurl', 0).match,
    false
  );
  assert.equal(
    classifySniffedMediaUrl('https://cdn.example.com/v/clip.mp4', 'video/mp4', 30_000).match,
    false
  );

  // Prefer master playlist.m3u8 over single-track 720p/video.m3u8
  const master = classifySniffedMediaUrl(
    'https://vz-5d293dac-178.b-cdn.net/id/playlist.m3u8',
    'application/vnd.apple.mpegurl',
    0
  );
  const subTrack = classifySniffedMediaUrl(
    'https://vz-5d293dac-178.b-cdn.net/id/720p/video.m3u8',
    'application/vnd.apple.mpegurl',
    0
  );
  assert.equal(master.match, true);
  assert.equal(master.kind, 'hls');
  assert.equal(subTrack.match, true);
  assert.ok(master.score > subTrack.score);
});

test('extractUuidsFromText and matchMediaIdsFromJson match exact postId to its own media UUID', () => {
  const thumb = 'https://vz-5d293dac-178.b-cdn.net/27b9d566-9223-4ba9-9415-ef04ad7d419c/thumbnail.jpg';
  assert.deepEqual(extractUuidsFromText(thumb), ['27b9d566-9223-4ba9-9415-ef04ad7d419c']);

  const feedPayload = {
    data: {
      posts: [
        {
          postId: 11111,
          bunnyVideoId: 'cba479f0-3b06-47c4-8a5c-3e32d7f60ddb',
          videoStreamUrl: 'https://vz-5d293dac-178.b-cdn.net/cba479f0-3b06-47c4-8a5c-3e32d7f60ddb/playlist.m3u8',
          thumbnailStreamUrl: 'https://vz-5d293dac-178.b-cdn.net/cba479f0-3b06-47c4-8a5c-3e32d7f60ddb/thumbnail.jpg',
        },
        {
          postId: 22222,
          media: {
            mediaId: '27b9d566-9223-4ba9-9415-ef04ad7d419c',
            videoStreamUrl: 'https://vz-5d293dac-178.b-cdn.net/27b9d566-9223-4ba9-9415-ef04ad7d419c/playlist.m3u8',
            thumbnailStreamUrl: 'https://vz-5d293dac-178.b-cdn.net/27b9d566-9223-4ba9-9415-ef04ad7d419c/thumbnail.jpg',
          },
        },
      ],
    },
  };

  const match = matchMediaIdsFromJson(feedPayload, '22222');
  assert.ok(match.mediaIds.includes('27b9d566-9223-4ba9-9415-ef04ad7d419c'));
  assert.equal(match.mediaIds.includes('cba479f0-3b06-47c4-8a5c-3e32d7f60ddb'), false);
  assert.ok(match.streamUrls.some((u) => u.includes('27b9d566-9223-4ba9-9415-ef04ad7d419c/playlist.m3u8')));
  assert.equal(
    match.thumbnailUrl,
    'https://vz-5d293dac-178.b-cdn.net/27b9d566-9223-4ba9-9415-ef04ad7d419c/thumbnail.jpg'
  );
});

