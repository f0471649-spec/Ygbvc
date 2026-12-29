import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanModelNames,
  extractCategoryHintsFromUrlPath,
  extractChannelFromUrlPath,
  extractMetadataFromHtml,
  extractModelsFromDescription,
  extractModelsFromUrlPath,
  formatTagName,
  inferCategoryName,
  inferContentType,
  isSiteOrGenericCategoryName,
  isSiteOrGenericChannelName,
  matchExistingModels,
  parseIsoDuration,
} from './metaParser.ts';
import { detectProviderAndEmbed, inferDirectStreamKind, resolveAbsoluteHttpsUrl } from './logic.ts';

test('parseIsoDuration parses ISO-8601, clock, human, and decimal durations', () => {
  assert.equal(parseIsoDuration('PT45S'), 45);
  assert.equal(parseIsoDuration('PT4M12S'), 252);
  assert.equal(parseIsoDuration('PT1H2M5S'), 3725);
  assert.equal(parseIsoDuration('180'), 180);
  assert.equal(parseIsoDuration('185.4'), 185);
  assert.equal(parseIsoDuration(92.2), 92);
  assert.equal(parseIsoDuration('12:34'), 754);
  assert.equal(parseIsoDuration('1:04:15'), 3855);
  assert.equal(parseIsoDuration('4m 30s'), 270);
});

test('extractMetadataFromHtml extracts title, thumbnail, duration, actors, genre, and tags', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Alpine Drift &amp; Fog" />
        <meta property="og:description" content="Cinematic rally drive across misty mountain passes." />
        <meta property="og:image" content="https://cdn.example.com/thumb.jpg" />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "VideoObject",
            "name": "Alpine Drift & Fog",
            "duration": "PT3M20S",
            "genre": "Motors",
            "actor": [{ "@type": "Person", "name": "Nadia Rostova" }, { "@type": "Person", "name": "Kai Mercer" }],
            "keywords": "drift, rally, mountain"
          }
        </script>
      </head>
    </html>
  `;

  const meta = extractMetadataFromHtml(html);
  assert.equal(meta.title, 'Alpine Drift & Fog');
  assert.equal(meta.thumbnail_url, 'https://cdn.example.com/thumb.jpg');
  assert.equal(meta.duration_seconds, 200);
  assert.equal(meta.genre, 'Motors');
  assert.deepEqual(meta.authors, ['Nadia Rostova', 'Kai Mercer']);
  assert.deepEqual(meta.tags, ['Motors', 'Drift', 'Rally', 'Mountain']);
});

test('extractMetadataFromHtml extracts direct stream URLs (skipping previews), duration badges, model attrs, and channel bio', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Midnight Neon Session" />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "VideoObject",
            "name": "Midnight Neon Session",
            "publisher": {
              "@type": "Organization",
              "name": "Velvet Studio",
              "description": "Official channel featuring Sora Takahashi and live modular synth films."
            }
          }
        </script>
      </head>
      <body>
        <span class="video-duration">08:15</span>
        <a data-model="Elena Vance" class="model-name" href="/model/elena">Elena Vance</a>
        <div class="channel-bio">Model: Maya Lin. Original cinema sessions every Friday.</div>
        <script>
          const cfg = {
            preview: "https:\\/\\/cdn.example.com\\/preview-clip.mp4",
            stream720: "https:\\/\\/cdn.example.com\\/full-720p.mp4",
            stream1080: "https:\\/\\/cdn.example.com\\/full-1080p.mp4"
          };
        </script>
      </body>
    </html>
  `;

  const meta = extractMetadataFromHtml(html);
  assert.equal(meta.direct_stream_url, 'https://cdn.example.com/full-1080p.mp4');
  assert.equal(meta.duration_seconds, 495);
  assert.equal(meta.channel_name, 'Velvet Studio');
  assert.match(meta.channel_description, /Sora Takahashi/);
  const models = cleanModelNames(meta.authors, 4);
  assert.ok(models.includes('Elena Vance'));
  assert.equal(models.includes('Velvet Studio'), false);
});

test('extractMetadataFromHtml falls back to iframe embed URL when no direct media exists', () => {
  const html = `
    <html>
      <body>
        <iframe src="https://player.example.org/embed/xyz987"></iframe>
      </body>
    </html>
  `;
  const meta = extractMetadataFromHtml(html);
  assert.equal(meta.direct_stream_url, '');
  assert.equal(meta.embed_url, 'https://player.example.org/embed/xyz987');
});

test('extractModelsFromDescription reads labeled model cues and handles', () => {
  const found = extractModelsFromDescription(
    'Late night studio film. Model: Aria Stone, Mia Lane. Channel: Neon Reels. Follow @kai_mercer.'
  );
  const cleaned = cleanModelNames(found, 5);
  assert.deepEqual(cleaned, ['Aria Stone', 'Mia Lane', 'Neon Reels', 'Kai Mercer']);
});

test('inferDirectStreamKind and detectProviderAndEmbed handle direct streams and standard YouTube URLs', () => {
  assert.equal(inferDirectStreamKind('https://cdn.example.com/video.mp4?token=abc'), 'mp4');
  assert.equal(inferDirectStreamKind('https://cdn.example.com/master.m3u8'), 'hls');
  assert.equal(inferDirectStreamKind('https://example.com/watch/123'), null);

  const yt = detectProviderAndEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt.playable_url, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1&rel=0');
  assert.equal(yt.source_name, 'YouTube');
});

test('inferCategoryName matches existing DB categories and keyword groups', () => {
  const categories = [
    { id: 'cat-cinema', name: 'Night Cinema', slug: 'night-cinema' },
    { id: 'cat-auto', name: 'Motors & Drift', slug: 'motors-drift' },
    { id: 'cat-sound', name: 'Studio Craft', slug: 'studio-craft' },
  ];

  const drift = inferCategoryName({
    title: 'Twilight Rally Coupe',
    description: 'Drifting across desert salt flats',
    tags: ['racing'],
    existingCategories: categories,
  });
  assert.equal(drift.matchedCategoryId, 'cat-auto');
  assert.equal(drift.categoryName, 'Motors & Drift');

  const synth = inferCategoryName({
    title: 'Analog Modular Vinyl Session',
    description: 'Recorded to tape in the studio',
    tags: [],
    existingCategories: categories,
  });
  assert.equal(synth.matchedCategoryId, 'cat-sound');

  const newCat = inferCategoryName({
    title: 'Tokyo Ramen Kitchen',
    description: 'Street food recipe from a local chef',
    tags: ['cooking'],
    existingCategories: categories,
  });
  assert.equal(newCat.matchedCategoryId, null);
  assert.equal(newCat.categoryName, 'Food');
});

test('cleanModelNames and matchExistingModels separate existing and new creators', () => {
  const names = cleanModelNames(['@Elena Vance', 'Vimeo', 'Aria Stone', 'elena vance']);
  assert.deepEqual(names, ['Elena Vance', 'Aria Stone']);

  const matched = matchExistingModels(names, [
    { id: 'mod-elena', name: 'Elena Vance', slug: 'elena-vance' },
  ]);
  assert.deepEqual(matched.matchedIds, ['mod-elena']);
  assert.deepEqual(matched.missingNames, ['Aria Stone']);
});

test('inferContentType detects vertical Shorts from URL or dimensions', () => {
  assert.equal(inferContentType('https://www.instagram.com/reel/abc123/'), 'short');
  assert.equal(inferContentType('https://vimeo.com/123456', 720, 1280, 35), 'short');
  assert.equal(inferContentType('https://vimeo.com/123456', 1920, 1080, 240), 'video');
});

test('resolveAbsoluteHttpsUrl resolves relative and protocol-relative media paths safely', () => {
  assert.equal(
    resolveAbsoluteHttpsUrl('/media/clip.mp4', 'https://videos.example.com/watch/12'),
    'https://videos.example.com/media/clip.mp4'
  );
  assert.equal(
    resolveAbsoluteHttpsUrl('//cdn.example.com/master.m3u8', 'https://videos.example.com/'),
    'https://cdn.example.com/master.m3u8'
  );
  assert.equal(resolveAbsoluteHttpsUrl('javascript:alert(1)', 'https://videos.example.com/'), '');

  const html = `
    <html>
      <head><meta property="og:image" content="/thumbs/poster.jpg" /></head>
      <body>
        <div data-hls="//cdn.example.com/stream/master.m3u8"></div>
      </body>
    </html>
  `;
  const parsed = extractMetadataFromHtml(html, 'https://videos.example.com/watch/12');
  assert.equal(parsed.thumbnail_url, 'https://videos.example.com/thumbs/poster.jpg');
  assert.equal(parsed.direct_stream_url, 'https://cdn.example.com/stream/master.m3u8');
});

test('extractModelsFromUrlPath and extractCategoryHintsFromUrlPath read model and category cues from URLs', () => {
  assert.deepEqual(
    extractModelsFromUrlPath('https://site.example.com/model/elena-vance/video-99'),
    ['Elena Vance']
  );
  assert.deepEqual(
    extractModelsFromUrlPath('https://site.example.com/@aria_stone/reel/123'),
    ['Aria Stone']
  );
  assert.deepEqual(
    extractCategoryHintsFromUrlPath('https://www.reddit.com/r/nature/comments/abc/title/'),
    ['nature']
  );
  assert.deepEqual(
    extractCategoryHintsFromUrlPath('https://site.example.com/category/motors-drift/video-1'),
    ['motors drift']
  );
});

test('detectProviderAndEmbed supports Imgur gifv, TikTok, Loom, and PeerTube', () => {
  assert.equal(
    detectProviderAndEmbed('https://i.imgur.com/abc123.gifv').playable_url,
    'https://i.imgur.com/abc123.mp4'
  );
  assert.equal(
    detectProviderAndEmbed('https://www.tiktok.com/@creator/video/7123456789012345').playable_url,
    'https://www.tiktok.com/embed/v2/7123456789012345'
  );
  assert.equal(
    detectProviderAndEmbed('https://www.loom.com/share/abcd1234efgh').playable_url,
    'https://www.loom.com/embed/abcd1234efgh'
  );
  assert.equal(
    detectProviderAndEmbed('https://tube.example.org/w/aBcDeFgHiJk').playable_url,
    'https://tube.example.org/videos/embed/aBcDeFgHiJk'
  );
});

test('inferCategoryName returns empty categoryName when link has no category cue', () => {
  const result = inferCategoryName({
    title: 'Untitled Clip 42',
    description: '',
    tags: [],
    existingCategories: [],
  });
  assert.equal(result.matchedCategoryId, null);
  assert.equal(result.categoryName, '');
});

test('extractChannelFromUrlPath extracts studio and channel names separately from models', () => {
  assert.equal(extractChannelFromUrlPath('https://site.example.com/channel/velvet-studio/video-1'), 'Velvet Studio');
  assert.equal(extractChannelFromUrlPath('https://site.example.com/studios/neon-films/clip'), 'Neon Films');
  assert.equal(extractChannelFromUrlPath('https://site.example.com/model/elena-vance/video-99'), '');
});

test('isSiteOrGenericCategoryName and inferCategoryName never pick website or domain names as category', () => {
  assert.equal(isSiteOrGenericCategoryName('Pornhat', 'pornhat.com', 'Pornhat'), true);
  assert.equal(isSiteOrGenericCategoryName('Porn Hat', 'www.pornhat.com', 'Porn Hat'), true);
  assert.equal(isSiteOrGenericCategoryName('xHamster Videos', 'xhamster.com', 'xHamster'), true);
  assert.equal(isSiteOrGenericCategoryName('SpankBang', 'spankbang.com'), true);
  assert.equal(isSiteOrGenericCategoryName('ExampleTube', 'exampletube.com'), true);
  assert.equal(isSiteOrGenericCategoryName('Example Tube', 'www.exampletube.com'), true);
  assert.equal(isSiteOrGenericCategoryName('Travel', 'exampletube.com'), false);

  const rejected = inferCategoryName({
    title: 'Clip 101',
    description: '',
    genre: 'Pornhat',
    tags: ['Porn Hat', 'pornhat.com', 'HD', 'ExampleTube'],
    existingCategories: [{ id: 'cat-bad', name: 'Pornhat', slug: 'pornhat' }],
    sourceHost: 'exampletube.com',
    sourceName: 'ExampleTube',
  });
  assert.equal(rejected.matchedCategoryId, null);
  assert.equal(rejected.categoryName, '');

  const kept = inferCategoryName({
    title: 'Weekend Beach Clip',
    description: '',
    genre: 'ExampleTube',
    tags: ['Example Tube', 'Comedy'],
    existingCategories: [{ id: 'cat-bad', name: 'ExampleTube', slug: 'exampletube' }],
    sourceHost: 'exampletube.com',
    sourceName: 'ExampleTube',
  });
  assert.equal(kept.matchedCategoryId, null);
  assert.equal(kept.categoryName, 'Comedy');
});

test('extractMetadataFromHtml captures channel and model profile photo URLs and profile links', () => {
  const html = `
    <html>
      <head>
        <title>Sample Watch Page</title>
        <script type="application/ld+json">
          {
            "@type": "VideoObject",
            "name": "Studio Demo",
            "publisher": {
              "@type": "Organization",
              "name": "Velvet Films",
              "url": "/channel/velvet-films",
              "logo": { "@type": "ImageObject", "url": "https://cdn.example.com/channels/velvet.jpg" }
            },
            "actor": [
              {
                "@type": "Person",
                "name": "Aria Stone",
                "url": "/model/aria-stone",
                "image": "https://cdn.example.com/models/aria.webp"
              }
            ]
          }
        </script>
      </head>
      <body>
        <a class="model" href="/model/luna-ray">
          <img data-src="/avatars/luna-ray.jpg" alt="Luna Ray" />
          Luna Ray
        </a>
      </body>
    </html>
  `;

  const parsed = extractMetadataFromHtml(html, 'https://example.com/video/123');
  assert.equal(parsed.channel_name, 'Velvet Films');
  assert.equal(parsed.channel_avatar_url, 'https://cdn.example.com/channels/velvet.jpg');
  assert.equal(parsed.channel_profile_url, 'https://example.com/channel/velvet-films');
  assert.equal(parsed.model_avatar_urls['aria-stone'], 'https://cdn.example.com/models/aria.webp');
  assert.equal(parsed.model_profile_urls['aria-stone'], 'https://example.com/model/aria-stone');
  assert.equal(parsed.model_avatar_urls['luna-ray'], 'https://example.com/avatars/luna-ray.jpg');
  assert.equal(parsed.model_profile_urls['luna-ray'], 'https://example.com/model/luna-ray');
});

test('isSiteOrGenericChannelName rejects site names and og:site_name while keeping real channels', () => {
  assert.equal(isSiteOrGenericChannelName('Porn Hat', 'www.pornhat.com', 'Porn Hat', 'PornHat'), true);
  assert.equal(isSiteOrGenericChannelName('PornHat', 'pornhat.com', '', 'PornHat'), true);
  assert.equal(isSiteOrGenericChannelName('fikfap', 'fikfap.com', 'FIKFAP', 'FIKFAP'), true);
  assert.equal(isSiteOrGenericChannelName('All Channels', 'example.com'), true);
  assert.equal(isSiteOrGenericChannelName('Velvet Films', 'www.pornhat.com', 'Porn Hat', 'PornHat'), false);
  assert.equal(formatTagName('pov'), 'POV');
  assert.equal(formatTagName('late-night cinema'), 'Late Night Cinema');
});

test('extractMetadataFromHtml skips og:site_name as channel and extracts real studio plus all video tags', () => {
  const html = `
    <html>
      <head>
        <meta property="og:site_name" content="PornHat" />
        <meta property="og:title" content="Neon Rooftop Session" />
        <meta name="keywords" content="PornHat, Cinema, Night Life, POV" />
        <script type="application/ld+json">
          {
            "@type": "VideoObject",
            "name": "Neon Rooftop Session",
            "publisher": { "@type": "Organization", "name": "PornHat" },
            "genre": "Porn Hat"
          }
        </script>
      </head>
      <body>
        <a href="/channels/midnight-collective">Midnight Collective</a>
        <a rel="tag" href="/tags/rooftop">rooftop</a>
        <a href="/tags/music-video">Music Video</a>
        <a href="/categories/neon-vibes">Neon Vibes</a>
        <script>
          window.__VIDEO__ = { "tags": ["City Lights", "4K", "PornHat", "Midnight Collective", "Slow Motion"] };
        </script>
      </body>
    </html>
  `;

  const parsed = extractMetadataFromHtml(html, 'https://www.pornhat.com/video/neon-rooftop');
  assert.equal(parsed.channel_name, 'Midnight Collective');
  assert.ok(parsed.tags.some((t) => t.toLowerCase() === 'cinema'));
  assert.ok(parsed.tags.some((t) => t.toLowerCase() === 'rooftop'));
  assert.ok(parsed.tags.some((t) => t.toLowerCase() === 'music video'));
  assert.ok(parsed.tags.some((t) => t.toLowerCase() === 'neon vibes'));
  assert.ok(parsed.tags.some((t) => t.toLowerCase() === 'city lights'));
  assert.ok(parsed.tags.some((t) => t.toLowerCase() === 'slow motion'));
  assert.equal(parsed.tags.some((t) => t.toLowerCase().includes('pornhat')), false);
  assert.equal(parsed.tags.some((t) => t.toLowerCase().includes('porn hat')), false);
  assert.equal(parsed.tags.some((t) => t.toLowerCase() === 'midnight collective'), false);
});
