'use strict';
// Synthetic end-to-end test in a separate, headless Chromium profile.
// No Google account, real video, or user browser profile is accessed.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const core = require('./youtube-clean.js');

(async () => {
  const browser = await chromium.launch({ ...(process.env.YOUTUBE_CLEAN_CHROME ? { executablePath: process.env.YOUTUBE_CLEAN_CHROME } : {}), headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const html = `<!doctype html><html><head>
      <script nonce="yt_clean_fixture">var ytInitialPlayerResponse={"adPlacements":[{}],"streamingData":{"url":"video-kept"}};
      var ytInitialData={"contents":[{"adSlotRenderer":{}},{"videoRenderer":{"videoId":"organic"}}]};</script>
      </head><body><ytd-ad-slot-renderer>Sponsored</ytd-ad-slot-renderer>
      <div id="movie_player"><button class="ytp-skip-ad-button">Skip Ad</button></div>
      <script nonce="yt_clean_fixture">window.clicks=0;document.querySelector('button').onclick=()=>window.clicks++;</script>
      </body></html>`;
    await page.route('https://www.youtube.com/**', async route => {
      const url = route.request().url();
      if (url.includes('/youtubei/v1/')) {
        // Deliberately leave ads for the in-page fetch hook to clean.
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ playerAds: [{}], streamingData: { url: 'SPA-kept' } }) });
      } else {
        const response = { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'self'; script-src 'nonce-yt_clean_fixture'; style-src 'nonce-yt_clean_fixture'" }, body: core.utf8Encode(html) };
        const result = core.transform({ url }, response);
        await route.fulfill({ status: 200, headers: result.headers, body: Buffer.from(result.body) });
      }
    });
    await page.goto('https://www.youtube.com/watch?v=fixture');
    assert.equal(await page.evaluate(() => window.__lenYouTubeClean.version), '0.1.0');
    assert.equal(await page.evaluate(() => window.ytInitialPlayerResponse.adPlacements), undefined);
    assert.equal(await page.evaluate(() => window.ytInitialPlayerResponse.streamingData.url), 'video-kept');
    assert.equal(await page.evaluate(() => window.ytInitialData.contents.length), 1);
    assert.equal(await page.locator('ytd-ad-slot-renderer').isVisible(), false);
    assert.equal(await page.evaluate(() => window.clicks), 0);
    await page.evaluate(() => document.querySelector('#movie_player').classList.add('ad-showing'));
    await page.waitForFunction(() => window.clicks > 0);
    const data = await page.evaluate(async () => (await fetch('/youtubei/v1/player', { method: 'POST', body: '{}' })).json());
    assert.equal(data.playerAds, undefined);
    assert.equal(data.streamingData.url, 'SPA-kept');
    assert.deepEqual(errors, []);
    console.log('Chromium synthetic browser test: PASS (CSP nonce, initial player/feed, DOM ads, SPA fetch, ad skip)');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
