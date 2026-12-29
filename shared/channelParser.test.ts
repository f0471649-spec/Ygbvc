import assert from 'node:assert/strict';
import test from 'node:test';
import {
  cleanChannelTitle,
  extractChannelFromHtml,
  extractFikfapProfileFromJson,
  extractFikfapUsername,
  extractPaginationUrlsFromHtml,
  extractProfilePhotoFromHtml,
  extractUsernameFromProfileUrl,
  isGalleryOrPhotoItem,
  isLikelySiteLogoOrPlaceholderAvatar,
  isLikelyVideoItemUrl,
} from './channelParser.ts';

test('cleanChannelTitle and extractUsernameFromProfileUrl normalize creator names', () => {
  assert.equal(cleanChannelTitle('SwayWinkz - FIKFAP', 'fikfap.com'), 'SwayWinkz');
  assert.equal(cleanChannelTitle('Stacy Cruz Videos | PornHat', 'pornhat.com'), 'Stacy Cruz');
  assert.equal(extractUsernameFromProfileUrl('https://fikfap.com/user/SwayWinkz'), 'SwayWinkz');
  assert.equal(extractUsernameFromProfileUrl('https://example.com/@jane_doe'), 'jane doe');
  assert.equal(extractFikfapUsername('https://fikfap.com/user/SwayWinkz'), 'SwayWinkz');
  assert.equal(extractFikfapUsername('https://example.com/user/SwayWinkz'), null);
});

test('isLikelyVideoItemUrl keeps same-site video links and skips nav/login/category pages', () => {
  const profile = 'https://www.pornhat.com/models/stacy-cruz/';
  assert.equal(isLikelyVideoItemUrl('https://www.pornhat.com/video/stacy-cruz-backpacker-hookup/', profile), true);
  assert.equal(isLikelyVideoItemUrl('https://www.pornhat.com/login/', profile), false);
  assert.equal(isLikelyVideoItemUrl('https://www.pornhat.com/categories/hd/', profile), false);
  assert.equal(isLikelyVideoItemUrl('https://evil.example.com/video/fake/', profile), false);
  assert.equal(isLikelyVideoItemUrl(profile, profile), false);
});

test('extractChannelFromHtml parses profile name, avatar, bio, and deduplicated video links', () => {
  const html = `
    <html>
      <head>
        <meta property="og:title" content="Luna Star Videos | ExampleTube" />
        <meta property="og:description" content="Official creator archive." />
        <meta property="og:image" content="https://cdn.exampletube.com/avatars/luna.jpg" />
      </head>
      <body>
        <a href="/login">Sign In</a>
        <a href="/categories/drama">Drama</a>
        <a href="/video/midnight-scene-1/" title="Midnight Scene 1">
          <img src="https://cdn.exampletube.com/t1.jpg" alt="Midnight Scene 1" />
          <span>12:34</span>
        </a>
        <a href="/video/midnight-scene-1/">Midnight Scene 1</a>
        <a href="/shorts/quick-clip-99">
          <img data-src="https://cdn.exampletube.com/t2.jpg" alt="Quick Clip 99" />
          <span>0:45</span>
        </a>
      </body>
    </html>
  `;

  const parsed = extractChannelFromHtml(html, 'https://exampletube.com/models/luna-star');
  assert.equal(parsed.channel_name, 'Luna Star');
  assert.equal(parsed.avatar_url, 'https://cdn.exampletube.com/avatars/luna.jpg');
  assert.equal(parsed.bio, 'Official creator archive.');
  assert.equal(parsed.videos.length, 2);
  assert.equal(parsed.videos[0].url, 'https://exampletube.com/video/midnight-scene-1/');
  assert.equal(parsed.videos[0].duration_seconds, 754);
  assert.equal(parsed.videos[0].type, 'video');
  assert.equal(parsed.videos[1].type, 'short');
  assert.equal(parsed.videos[1].thumbnail_url, 'https://cdn.exampletube.com/t2.jpg');
});

test('extractFikfapProfileFromJson maps author profile and Shorts posts cleanly', () => {
  const sample = [
    {
      postId: 2104300,
      label: 'First Short',
      duration: 12,
      thumbnailStreamUrl: 'https://cdn.fikfap.com/thumb1.jpg',
      author: {
        username: 'SwayWinkz',
        description: 'Daily vertical clips',
        thumbnail: 'https://cdn.fikfap.com/avatar.jpg',
      },
    },
    {
      postId: 2104301,
      label: 'Second Short',
      duration: 18,
      thumbnailStreamUrl: 'https://cdn.fikfap.com/thumb2.jpg',
    },
  ];
  const parsed = extractFikfapProfileFromJson(sample, 'SwayWinkz');
  assert.equal(parsed.channel_name, 'SwayWinkz');
  assert.equal(parsed.avatar_url, 'https://cdn.fikfap.com/avatar.jpg');
  assert.equal(parsed.bio, 'Daily vertical clips');
  assert.equal(parsed.videos.length, 2);
  assert.equal(parsed.videos[0].url, 'https://fikfap.com/user/SwayWinkz/post/2104300');
  assert.equal(parsed.videos[0].type, 'short');
});

test('isGalleryOrPhotoItem and channel parsers strictly skip photo galleries and image-only items', () => {
  const profile = 'https://exampletube.com/models/eva-vox/';

  assert.equal(isGalleryOrPhotoItem('https://exampletube.com/gallery/beach-set-12345/'), true);
  assert.equal(isGalleryOrPhotoItem('https://exampletube.com/photos/summer-2026/'), true);
  assert.equal(isGalleryOrPhotoItem('https://exampletube.com/albums/new-shoot-999/'), true);
  assert.equal(isGalleryOrPhotoItem('https://exampletube.com/post/123?type=photo'), true);
  assert.equal(isGalleryOrPhotoItem('https://exampletube.com/video/real-clip/', '24 photos'), true);
  assert.equal(isGalleryOrPhotoItem('https://exampletube.com/video/real-clip/', 'data-type="image"'), true);
  assert.equal(isGalleryOrPhotoItem('https://exampletube.com/video/real-clip/', '12:34 HD'), false);

  assert.equal(isLikelyVideoItemUrl('https://exampletube.com/gallery/beach-set-12345/', profile), false);
  assert.equal(isLikelyVideoItemUrl('https://exampletube.com/beach-photos-12345/', profile), false);
  assert.equal(isLikelyVideoItemUrl('https://exampletube.com/video/real-clip-98765/', profile), true);

  const html = `
    <html>
      <head>
        <meta property="og:title" content="Eva Vox | ExampleTube" />
        <script type="application/ld+json">
          [
            { "@type": "ImageGallery", "url": "https://exampletube.com/gallery/shoot-1/", "name": "Shoot 1" },
            { "@type": "VideoObject", "url": "https://exampletube.com/video/public-video-1/", "name": "Public Video 1", "duration": "PT5M10S" }
          ]
        </script>
      </head>
      <body>
        <a href="/gallery/summer-album-1001" title="Summer Album">24 photos</a>
        <a href="/summer-pics-2002" data-type="photo">Summer Pics</a>
        <a href="/photos/beach-day-3003">Beach Day</a>
        <a href="/video/second-real-video-4004" title="Second Real Video"><span>08:20</span></a>
      </body>
    </html>
  `;

  const parsed = extractChannelFromHtml(html, profile);
  assert.equal(parsed.videos.length, 2);
  assert.deepEqual(
    parsed.videos.map((v) => v.url),
    [
      'https://exampletube.com/video/public-video-1/',
      'https://exampletube.com/video/second-real-video-4004',
    ]
  );

  // Skip image-only FIKFAP posts
  const fikfapMixed = [
    { postId: 1, label: 'Image Only', mediaType: 'image', thumbnailStreamUrl: 'https://cdn.fikfap.com/p1.jpg' },
    { postId: 2, label: 'Real Short', mediaType: 'video', duration: 15, thumbnailStreamUrl: 'https://cdn.fikfap.com/v2.jpg' },
  ];
  const fikParsed = extractFikfapProfileFromJson(fikfapMixed, 'EvaVox');
  assert.equal(fikParsed.videos.length, 1);
  assert.equal(fikParsed.videos[0].title, 'Real Short');
});

test('extractProfilePhotoFromHtml prefers explicit avatar over og:image and skips placeholders', () => {
  assert.equal(isLikelySiteLogoOrPlaceholderAvatar('https://site.com/assets/default-avatar.jpg'), true);
  assert.equal(isLikelySiteLogoOrPlaceholderAvatar('https://site.com/favicon.ico'), true);
  assert.equal(isLikelySiteLogoOrPlaceholderAvatar('https://site.com/logo.svg'), true);
  assert.equal(isLikelySiteLogoOrPlaceholderAvatar('/api/avatars/test.svg'), true);
  assert.equal(isLikelySiteLogoOrPlaceholderAvatar('https://cdn.site.com/creators/eva-pfp.webp'), false);

  const htmlWithAvatar = `
    <html>
      <head>
        <meta property="og:image" content="https://cdn.site.com/banners/wide-video-banner.jpg" />
      </head>
      <body>
        <img class="site-logo" src="https://cdn.site.com/assets/site-logo.png" />
        <img class="profile-avatar" data-srcset="https://cdn.site.com/avatars/eva-100.jpg 100w, https://cdn.site.com/avatars/eva-400.jpg 400w" alt="Eva Vox" />
      </body>
    </html>
  `;
  assert.equal(
    extractProfilePhotoFromHtml(htmlWithAvatar, 'https://site.com/models/eva-vox'),
    'https://cdn.site.com/avatars/eva-400.jpg'
  );

  const htmlWithBgAvatar = `
    <html>
      <body>
        <div class="channel-icon" style="background-image: url('/uploads/studio-avatar.jpg')"></div>
      </body>
    </html>
  `;
  assert.equal(
    extractProfilePhotoFromHtml(htmlWithBgAvatar, 'https://site.com/channel/velvet'),
    'https://site.com/uploads/studio-avatar.jpg'
  );

  // FIKFAP alias fields (avatarUrl / root profile object)
  const fikWithRootProfile = extractFikfapProfileFromJson(
    {
      profile: {
        username: 'NovaSky',
        description: 'Creator bio',
        avatarUrl: 'https://cdn.fikfap.com/profiles/nova.jpg',
      },
      posts: [{ postId: 99, label: 'Clip', duration: 14, thumbnailUrl: 'https://cdn.fikfap.com/t.jpg' }],
    },
    'NovaSky'
  );
  assert.equal(fikWithRootProfile.avatar_url, 'https://cdn.fikfap.com/profiles/nova.jpg');
  assert.equal(fikWithRootProfile.bio, 'Creator bio');
});

test('channel parser supports broadened video paths, duration cards, parent-wrapper avatars, and pagination', () => {
  const base = 'https://exampletube.com/channels/nova-studio';
  assert.equal(isLikelyVideoItemUrl('https://exampletube.com/videos/midnight-drive/', base), true);
  assert.equal(isLikelyVideoItemUrl('https://exampletube.com/movie/summer-story/', base), true);
  assert.equal(isLikelyVideoItemUrl('https://exampletube.com/scene/episode-one/', base), true);
  assert.equal(isLikelyVideoItemUrl('https://exampletube.com/channels/', base), false);

  const html = `
    <html>
      <head>
        <link rel="next" href="/channels/nova-studio?page=2" />
      </head>
      <body>
        <div class="model-photo">
          <img src="https://cdn.exampletube.com/p/nova.jpg" alt="Nova Studio" />
        </div>
        <a href="/nova-studio/late-night-cut">
          <img src="https://cdn.exampletube.com/t/late-night.jpg" alt="Late Night Cut" />
          <span class="dur">14:22</span>
        </a>
        <a href="/channels/nova-studio?page=3">3</a>
        <a href="/channels/nova-studio?page=1">1</a>
      </body>
    </html>
  `;

  assert.equal(
    extractProfilePhotoFromHtml(html, base, 'Nova Studio'),
    'https://cdn.exampletube.com/p/nova.jpg'
  );

  const parsed = extractChannelFromHtml(html, base);
  assert.equal(parsed.videos.length, 1);
  assert.equal(parsed.videos[0].url, 'https://exampletube.com/nova-studio/late-night-cut');
  assert.equal(parsed.videos[0].duration_seconds, 862);

  const pages = extractPaginationUrlsFromHtml(html, base, 4);
  assert.deepEqual(pages, [
    'https://exampletube.com/channels/nova-studio?page=2',
    'https://exampletube.com/channels/nova-studio?page=3',
  ]);
});
