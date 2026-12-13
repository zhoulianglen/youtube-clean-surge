'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const core = require('./youtube-clean.js');
const enc = core.utf8Encode, dec = core.utf8Decode;
const concat = (...parts) => core.join(parts);
const field = (no, value) => concat(core.varint(no * 8 + 2), core.varint(value.length), value);
const nested = (path, value) => path.reduceRight((data, no) => field(no, data), value);
const jsonResponse = data => ({ status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': '999', ETag: 'old', 'Content-Encoding': 'br' }, body: enc(JSON.stringify(data)) });
const app = 'https://youtubei.googleapis.com/youtubei/v1/';
const web = 'https://www.youtube.com/';
const protoResponse = body => ({ status: 200, headers: { 'Content-Type': 'application/x-protobuf' }, body });

test('player preroll JSON stripped while streams, captions and playability survive', () => {
  const data = { adPlacements: [{ ad: 1 }], adSlots: [{}], playerAds: [{}], streamingData: { url: 'signed-video' }, captions: { text: '字幕😀' }, playabilityStatus: { status: 'OK' } };
  const result = core.transform({ url: web + 'youtubei/v1/player?prettyPrint=false' }, jsonResponse(data));
  const actual = JSON.parse(dec(result.body));
  assert.deepEqual(actual, { streamingData: data.streamingData, captions: data.captions, playabilityStatus: data.playabilityStatus });
  assert.equal(result.headers.ETag, undefined);
  assert.equal(result.headers['Content-Length'], undefined);
  assert.equal(result.headers['Content-Encoding'], undefined);
});

test('home/search/continuation ads removed without deleting organic items or continuation', () => {
  for (const endpoint of ['browse', 'search', 'next']) {
    const keep = { richItemRenderer: { content: { videoRenderer: { videoId: 'organic', title: { simpleText: 'adSlots is just text' } } } } };
    const next = { continuationItemRenderer: { token: 'page2' } };
    const data = { contents: [keep, { richItemRenderer: { content: { adSlotRenderer: { ad: true } } } }, { promotedVideoRenderer: {} }, next] };
    const result = core.transform({ url: web + 'youtubei/v1/' + endpoint }, jsonResponse(data));
    assert.deepEqual(JSON.parse(dec(result.body)).contents, [keep, next]);
  }
});

test('JSON ad_break can be cleaned; unknown binary ad_break is preserved', () => {
  const result = core.transform({ url: app + 'player/ad_break' }, jsonResponse({ adSlots: [{}], context: { keep: true } }));
  assert.deepEqual(JSON.parse(dec(result.body)), { context: { keep: true } });
  assert.deepEqual(core.transform({ url: app + 'player/ad_break' }, protoResponse(field(7, enc('unverified')))), {});
});

test('binary player strips only known ad fields; unknown fields remain byte-identical', () => {
  const unknown = concat(field(404, enc('unknown-schema')), new Uint8Array([8, 255, 255, 255, 255, 255, 255, 255, 255, 255, 1]));
  const trackingKeep = field(1, enc('video stats'));
  const tracking = field(9, concat(trackingKeep, field(18, enc('ad stats'))));
  const body = concat(unknown, field(7, enc('ad placement')), field(68, enc('ad slot')), tracking);
  const output = core.transform({ url: app + 'player' }, protoResponse(body));
  assert.deepEqual(output.body, concat(unknown, field(9, trackingKeep)));
});

test('protobuf browse, next, search and get_watch retain organic video and pagination', () => {
  const organic = field(123456789, enc('organic video'));
  const ad = nested([153515154, 172660663, 2, 183314536, 1], enc('inline_injection_entrypoint_layout.eml|foo'));
  const continuation = field(98765, enc('next token'));
  const items = concat(field(1, organic), field(1, ad), continuation);
  const cleanItems = concat(field(1, organic), continuation);
  const cases = [
    ['browse', [10, 49399797, 1, 50195462]],
    ['browse', [9, 58173949, 1, 58174010, 4, 49399797, 1, 50195462]],
    ['next', [7, 51779735, 1, 49399797, 1, 50195462]],
    ['search', [7, 50195462]],
    ['get_watch', [1, 3, 7, 51779735, 1, 49399797, 1, 50195462]]
  ];
  for (const [type, path] of cases) {
    const output = core.transform({ url: app + type }, protoResponse(nested(path, items)));
    assert.deepEqual(output.body, nested(path, cleanItems), type + ': ' + path.join('.'));
  }
  const player = concat(field(7, enc('ad')), field(15, enc('video')));
  const output = core.transform({ url: app + 'get_watch' }, protoResponse(nested([1, 2], player)));
  assert.deepEqual(output.body, nested([1, 2], field(15, enc('video'))));
});

test('unchanged binary and unknown response formats pass through', () => {
  const body = field(123, enc('do not decode me'));
  for (const url of [app + 'player', app.replace('youtubei.googleapis.com', 'youtubei-att.googleapis.com') + 'player']) {
    assert.deepEqual(core.transform({ url }, protoResponse(body)), {});
  }
  assert.deepEqual(core.transform({ url: app + 'player' }, { ...protoResponse(body), headers: { 'Content-Type': 'text/plain' } }), {});
  assert.equal(core.classify('https://www.youtube.com.evil.test/youtubei/v1/player'), null);
  assert.equal(core.classify('https://youtubei.googleapis.com/youtubei/v1/player/unknown'), null);
  assert.equal(core.classify('https://www.youtube.com/api/stats/ads'), null);
});

test('HTML rewrite injects before player scripts, reuses CSP nonce and parses braces in strings', () => {
  const player = { adPlacements: [{}], streamingData: { url: 'https://example.test/x?x={}' }, title: '测试😀' };
  const html = '<html><head><script nonce="aBc_123">var ytInitialPlayerResponse = ' + JSON.stringify(player) + ';</script></head><body></body></html>';
  const response = { status: 200, headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "script-src 'nonce-aBc_123'" }, body: enc(html) };
  const result = core.transform({ url: web + 'watch?v=test' }, response);
  const output = dec(result.body);
  assert.match(output, /<head><script id="len-yt-clean-bootstrap" nonce="aBc_123">/);
  assert.ok(!output.includes('"adPlacements"'));
  assert.ok(output.includes('测试😀'));
  assert.equal(result.headers['Content-Security-Policy'], response.headers['Content-Security-Policy']);
  const second = core.rewriteHTML(output, response.headers, { skip: true });
  assert.equal(second.html, output);
});

test('strict CSP without nonce is respected; initial data still cleaned', () => {
  const input = '<head><script>var ytInitialData={"contents":[{"adSlotRenderer":{}},{"videoRenderer":{"videoId":"keep"}}]};</script></head>';
  const result = core.rewriteHTML(input, { 'Content-Security-Policy': "script-src 'self'" }, {});
  assert.equal(result.injectionSkipped, true);
  assert.ok(!result.html.includes('len-yt-clean-bootstrap'));
  assert.match(result.html, /"videoId":"keep"/);
  assert.ok(!result.html.includes('"adSlotRenderer"'));
});

test('UTF-8 keeps multilingual text and rejects corrupted data', () => {
  const text = '周良 😀 日本語 한글 \u0000';
  assert.equal(dec(enc(text)), text);
  assert.throws(() => dec(new Uint8Array([0xc0, 0x80])));
  assert.throws(() => dec(new Uint8Array([0xf0, 0x9f])));
});

test('Surge entrypoint calls done once and fails open on malformed JSON/protobuf', () => {
  const script = fs.readFileSync(__dirname + '/youtube-clean.js', 'utf8');
  for (const response of [jsonResponse({}), { ...jsonResponse({}), body: enc('{broken') }, protoResponse(new Uint8Array([58, 255])), protoResponse(new Uint8Array([0])), protoResponse(new Uint8Array([255, 255, 255]))]) {
    const calls = [];
    vm.runInNewContext(script, { $request: { url: app + 'player' }, $response: response, $done: result => calls.push(result), console: { log() {} }, Uint8Array }, { timeout: 1000 });
    assert.equal(calls.length, 1);
    assert.equal(Object.keys(calls[0]).length, 0);
  }
});

test('browser bootstrap cleans initial data and clicks only visible ad skip buttons', async () => {
  let tick, clicks = 0, active = false, visible = true;
  const player = { classList: { contains: () => active }, querySelector: () => ({ disabled: false, getClientRects: () => visible ? [{}] : [], click: () => clicks++ }) };
  const document = { head: { appendChild() {} }, getElementById: () => null, createElement: () => ({}), addEventListener() {}, querySelector: () => player };
  const window = { setInterval: fn => { tick = fn; } };
  const context = vm.createContext({ window, document, console, Set, Date });
  vm.runInContext('(' + core.browserBootstrap.toString() + ')(' + core.makeJSONCleaner.toString() + ',{skip:true})', context);
  window.ytInitialPlayerResponse = { adPlacements: [{}], streamingData: { url: 'keep' } };
  assert.equal(window.ytInitialPlayerResponse.adPlacements, undefined);
  assert.equal(window.ytInitialPlayerResponse.streamingData.url, 'keep');
  tick(); assert.equal(clicks, 0);
  active = true; visible = false; tick(); assert.equal(clicks, 0);
  visible = true; tick(); assert.equal(clicks, 1);
});

test('optional fallback only intercepts native YouTube ack initplayback', () => {
  const script = fs.readFileSync(__dirname + '/ios-fallback.js', 'utf8');
  for (const [url, ua, expected] of [
    ['https://rr1.googlevideo.com/initplayback?foo=1&ack=1', 'com.google.ios.youtube/20.43.3', true],
    ['https://rr1.googlevideo.com/initplayback?ack=1', 'Mozilla/5.0 Chrome/130 Safari/537.36', false],
    ['https://rr1.googlevideo.com/videoplayback?ack=1', 'YouTube/20.43.3', false],
    ['https://rr1.googlevideo.com/initplayback?foo=1', 'YouTube/20.43.3', false],
    ['https://evil.test/initplayback?ack=1', 'YouTube/20.43.3', false]
  ]) {
    const calls = [];
    vm.runInNewContext(script, { $request: { url, headers: { 'User-Agent': ua } }, $done: r => calls.push(r), console: { log() {} }, Uint8Array });
    assert.equal(calls.length, 1);
    assert.equal(!!calls[0].response, expected, url);
  }
});

test('shipped module patterns match their documented entrypoints', () => {
  const moduleText = fs.readFileSync(__dirname + '/../YouTubeClean.sgmodule', 'utf8');
  const patterns = [...moduleText.matchAll(/pattern=([^,\n]+),/g)].map(match => new RegExp(match[1]));
  for (const url of [web, web + '?app=desktop', web + 'watch?v=1', web + 'playlist?list=2', web + 'results?search_query=abc', web + 'feed/subscriptions', web + 'shorts/abc', app + 'player/ad_break', app.replace('youtubei.', 'youtubei-att.') + 'browse']) {
    assert.ok(patterns.some(pattern => pattern.test(url)), url);
    assert.ok(core.classify(url), url);
  }
  for (const url of [web + 's/player/asset.js', web + 'api/stats/ads', 'https://www.youtube.com.evil.test/watch?v=1']) {
    assert.ok(!patterns.some(pattern => pattern.test(url)), url);
  }
  const fallbackText = fs.readFileSync(__dirname + '/../YouTubeClean.iOS-Fallback.sgmodule', 'utf8');
  const fallbackPattern = new RegExp(fallbackText.match(/pattern=([^,\n]+),/)[1]);
  assert.ok(fallbackPattern.test('https://rr1.googlevideo.com/initplayback?ack=1'));
  assert.ok(fallbackPattern.test('https://rr1.googlevideo.com/initplayback?foo=1&ack=1&x=1'));
  assert.ok(!fallbackPattern.test('https://rr1.googlevideo.com/initplayback?track=1'));
});
