/* Optional legacy-player fallback. Experimental; may prevent playback. */
(function () {
  'use strict';
  let result = {};
  try {
    const url = $request.url || '';
    const headers = $request.headers || {};
    const key = Object.keys(headers).find(key => key.toLowerCase() === 'user-agent');
    const ua = key ? headers[key] : '';
    const nativeYouTube = /(?:com\.google\.ios\.youtube|YouTube\/)[\d.]*/i.test(ua) && !/Safari\//i.test(ua);
    if (/^https:\/\/[\w.-]+\.googlevideo\.com\/initplayback\?/.test(url) && /[?&]ack(?:=|&|$)/.test(url) && nativeYouTube) {
      result = { response: { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }, body: new Uint8Array(0) } };
      console.log('[YouTubeClean] experimental initplayback fallback');
    }
  } catch (_) {}
  $done(result);
})();
