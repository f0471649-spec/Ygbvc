import assert from 'node:assert/strict';
import test from 'node:test';
import {
  looksLikeDirectVideoUrl,
  looksLikeVastXml,
  parseVastDurationSeconds,
  parseVastSkipOffsetSeconds,
  parseVastXmlDocument,
  resolveShortsVastPayload,
} from './vast.ts';

test('parseVastDurationSeconds parses HH:MM:SS correctly', () => {
  assert.equal(parseVastDurationSeconds('00:00:15'), 15);
  assert.equal(parseVastDurationSeconds('00:01:30.5'), 90);
  assert.equal(parseVastDurationSeconds('01:02:03'), 3723);
  assert.equal(parseVastDurationSeconds('bad'), 0);
});

test('parseVastXmlDocument parses InLine MP4, prefers vertical media, and extracts tracking', () => {
  const xml = `
    <VAST version="3.0">
      <Ad id="1">
        <InLine>
          <AdTitle><![CDATA[Vertical Promo Clip]]></AdTitle>
          <Impression><![CDATA[https://track.example.com/imp?id=1]]></Impression>
          <Impression>http://insecure.example.com/ignore</Impression>
          <Creatives>
            <Creative>
              <Linear>
                <Duration>00:00:18</Duration>
                <VideoClicks>
                  <ClickThrough><![CDATA[https://sponsor.example.com/landing?ref=kv]]></ClickThrough>
                </VideoClicks>
                <MediaFiles>
                  <MediaFile delivery="progressive" type="video/mp4" width="1280" height="720" bitrate="1200">
                    https://cdn.example.com/landscape.mp4
                  </MediaFile>
                  <MediaFile delivery="progressive" type="video/mp4" width="720" height="1280" bitrate="1200">
                    https://cdn.example.com/vertical.mp4
                  </MediaFile>
                  <MediaFile delivery="progressive" type="video/mp4" width="720" height="1280" bitrate="900">
                    http://insecure.example.com/ad.mp4
                  </MediaFile>
                </MediaFiles>
              </Linear>
            </Creative>
          </Creatives>
        </InLine>
      </Ad>
    </VAST>
  `;

  const parsed = parseVastXmlDocument(xml);
  assert.equal(parsed.resolved?.kind, 'video');
  assert.equal(parsed.resolved?.media_url, 'https://cdn.example.com/vertical.mp4');
  assert.equal(parsed.resolved?.media_kind, 'mp4');
  assert.equal(parsed.resolved?.title, 'Vertical Promo Clip');
  assert.equal(parsed.resolved?.click_url, 'https://sponsor.example.com/landing?ref=kv');
  assert.equal(parsed.resolved?.duration_seconds, 18);
  assert.deepEqual(parsed.resolved?.impression_urls, ['https://track.example.com/imp?id=1']);
});

test('parseVastXmlDocument detects Wrapper VASTAdTagURI', () => {
  const xml = `
    <VAST version="3.0">
      <Ad>
        <Wrapper>
          <VASTAdTagURI><![CDATA[https://ads.example.com/inner-vast.xml]]></VASTAdTagURI>
          <Impression><![CDATA[https://track.example.com/wrap-imp]]></Impression>
        </Wrapper>
      </Ad>
    </VAST>
  `;
  const parsed = parseVastXmlDocument(xml);
  assert.equal(parsed.wrapperUrl, 'https://ads.example.com/inner-vast.xml');
  assert.deepEqual(parsed.impressions, ['https://track.example.com/wrap-imp']);
  assert.equal(parsed.resolved, undefined);
});

test('resolveShortsVastPayload handles direct MP4, HLS, raw XML, HTML snippets, and empty', async () => {
  assert.equal((await resolveShortsVastPayload('')).kind, 'empty');
  assert.equal(looksLikeDirectVideoUrl('https://cdn.example.com/clip.mp4'), 'mp4');
  assert.equal(looksLikeDirectVideoUrl('https://cdn.example.com/master.m3u8?t=1'), 'hls');
  assert.equal(looksLikeVastXml('<VAST version="4.0"></VAST>'), true);

  const mp4 = await resolveShortsVastPayload('https://cdn.example.com/ad.mp4');
  assert.equal(mp4.kind, 'video');
  assert.equal(mp4.media_kind, 'mp4');

  const html = await resolveShortsVastPayload('<div class="ad"><script src="https://ads.example.com/a.js"></script></div>');
  assert.equal(html.kind, 'html');
  assert.ok(html.html_code?.includes('<script'));
});

test('parseVastXmlDocument prefers landscape media for video pre-roll', () => {
  const xml = `
    <VAST version="3.0">
      <Ad id="2">
        <InLine>
          <AdTitle>Landscape Pre-Roll</AdTitle>
          <Creatives>
            <Creative>
              <Linear>
                <MediaFiles>
                  <MediaFile delivery="progressive" type="video/mp4" width="720" height="1280" bitrate="1200">
                    https://cdn.example.com/vertical.mp4
                  </MediaFile>
                  <MediaFile delivery="progressive" type="video/mp4" width="1280" height="720" bitrate="1200">
                    https://cdn.example.com/landscape.mp4
                  </MediaFile>
                </MediaFiles>
              </Linear>
            </Creative>
          </Creatives>
        </InLine>
      </Ad>
    </VAST>
  `;
  const parsed = parseVastXmlDocument(xml, 'landscape');
  assert.equal(parsed.resolved?.media_url, 'https://cdn.example.com/landscape.mp4');
  assert.equal(parsed.resolved?.title, 'Landscape Pre-Roll');
});

test('parseVastSkipOffsetSeconds and parseVastXmlDocument extract skipoffset accurately', () => {
  assert.equal(parseVastSkipOffsetSeconds('00:00:05', 20), 5);
  assert.equal(parseVastSkipOffsetSeconds('25%', 20), 5);
  assert.equal(parseVastSkipOffsetSeconds('00:00:10', 0), 10);
  assert.equal(parseVastSkipOffsetSeconds('100%', 20), 0);
  assert.equal(parseVastSkipOffsetSeconds('', 20), 0);

  const xml = `
    <VAST version="3.0">
      <Ad id="3">
        <InLine>
          <AdTitle>Skippable Pre-Roll</AdTitle>
          <Creatives>
            <Creative>
              <Linear skipoffset="00:00:05">
                <Duration>00:00:20</Duration>
                <MediaFiles>
                  <MediaFile delivery="progressive" type="video/mp4" width="854" height="480">
                    https://cdn.example.com/ad.mp4
                  </MediaFile>
                </MediaFiles>
              </Linear>
            </Creative>
          </Creatives>
        </InLine>
      </Ad>
    </VAST>
  `;
  const parsed = parseVastXmlDocument(xml, 'landscape');
  assert.equal(parsed.resolved?.duration_seconds, 20);
  assert.equal(parsed.resolved?.skip_after_seconds, 5);
});
