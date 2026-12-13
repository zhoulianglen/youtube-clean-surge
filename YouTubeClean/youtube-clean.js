/* YouTube Clean 0.1.0 — standalone Surge script, no remote execution or uploads.
 * Protocol field references and limitations: see README.md.
 */
(function () {
  'use strict';

  // Also serialized into the page bootstrap. Keep this factory self-contained.
  function makeJSONCleaner() {
    const adKeys = new Set([
      'adPlacements', 'playerAds', 'adSlots', 'adBreakParams', 'adBreakHeartbeatParams'
    ]);
    const renderers = new Set([
      'adSlotRenderer', 'displayAdRenderer', 'promotedSparklesWebRenderer',
      'promotedSparklesTextSearchRenderer', 'promotedVideoRenderer',
      'promotedVideoWithDescriptionRenderer', 'inFeedAdLayoutRenderer',
      'searchPyvRenderer', 'adActionInterstitialRenderer', 'videoMastheadAdV3Renderer'
    ]);
    // Only wrappers which carry one feed item. Never discard a whole section.
    const wrappers = ['richItemRenderer', 'richSectionRenderer'];
    function isAd(item) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
      if (Object.keys(item).some(key => renderers.has(key))) return true;
      return wrappers.some(key => item[key] && isAd(item[key].content));
    }
    function clean(root) {
      const stack = [root];
      let removed = 0, visited = 0;
      while (stack.length) {
        if (++visited > 150000) throw new Error('JSON traversal limit');
        const value = stack.pop();
        if (!value || typeof value !== 'object') continue;
        if (Array.isArray(value)) {
          let write = 0;
          for (let read = 0; read < value.length; read++) {
            if (isAd(value[read])) { removed++; continue; }
            value[write++] = value[read];
          }
          value.length = write;
          for (const child of value) stack.push(child);
        } else {
          for (const key of Object.keys(value)) {
            if (adKeys.has(key) || renderers.has(key)) {
              delete value[key]; removed++;
            } else stack.push(value[key]);
          }
        }
      }
      return removed;
    }
    return { clean };
  }

  function browserBootstrap(makeCleaner, options) {
    if (window.__lenYouTubeClean) return;
    const state = { version: '0.1.0', removed: 0, skipped: 0 };
    Object.defineProperty(window, '__lenYouTubeClean', { value: state });
    const cleaner = makeCleaner();
    function clean(value) {
      try { state.removed += cleaner.clean(value); } catch (_) { /* keep player alive */ }
      return value;
    }
    for (const name of ['ytInitialPlayerResponse', 'ytInitialData']) {
      const descriptor = Object.getOwnPropertyDescriptor(window, name);
      if (descriptor && !descriptor.configurable) { clean(window[name]); continue; }
      let current = clean(window[name]);
      Object.defineProperty(window, name, {
        configurable: true, enumerable: true,
        get: () => current, set: value => { current = clean(value); }
      });
    }
    // In-page SPA requests, including responses served from browser cache.
    const apiURL = url => /^https:\/\/(?:www\.|m\.)?youtube\.com\/youtubei\/v1\/(?:player(?:\/ad_break)?|browse|next|search)(?:[?]|$)/.test(url);
    const originalFetch = window.fetch;
    if (originalFetch) window.fetch = async function () {
      const response = await originalFetch.apply(this, arguments);
      if (!apiURL(response.url) || !response.ok || !/json/i.test(response.headers.get('content-type') || '')) return response;
      // Preserve the native Response (url, type, redirects and header guards).
      // The network layer already rewrites text(); this catches cached json().
      const originalJSON = response.json.bind(response);
      response.json = async () => clean(await originalJSON());
      return response;
    };

    const css = [
      'ytd-ad-slot-renderer', 'ytd-display-ad-renderer',
      'ytd-promoted-sparkles-web-renderer', 'ytd-promoted-video-renderer',
      'ytd-in-feed-ad-layout-renderer', 'ytd-banner-promo-renderer',
      'ytd-video-masthead-ad-v3-renderer', 'ytm-promoted-sparkles-web-renderer',
      'ytm-ad-slot-renderer', '#masthead-ad'
    ].join(',') + '{display:none!important}';
    function mountStyle() {
      if (!document.head || document.getElementById('len-yt-clean-style')) return;
      const style = document.createElement('style');
      style.id = 'len-yt-clean-style';
      if (document.currentScript && document.currentScript.nonce) style.nonce = document.currentScript.nonce;
      style.textContent = css;
      document.head.appendChild(style);
    }
    mountStyle();
    document.addEventListener('DOMContentLoaded', mountStyle, { once: true });

    // Fallback is deliberately restricted to a player explicitly showing an ad.
    // Never seek the main video, change mute/rate, click overlays or remove errors.
    function tick() {
      if (!options.skip) return;
      const player = document.querySelector('#movie_player');
      if (!player || !(player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))) return;
      const skip = player.querySelector('.ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern');
      if (skip && !skip.disabled && skip.getClientRects().length) { skip.click(); state.skipped++; return; }
    }
    window.setInterval(tick, 500);
  }

  function utf8Decode(bytes) {
    // JavaScriptCore in Surge does not always expose TextDecoder.
    let result = '';
    for (let i = 0; i < bytes.length;) {
      const first = bytes[i++];
      if (first < 128) { result += String.fromCharCode(first); continue; }
      let count, code, min;
      if (first >= 194 && first <= 223) { count = 1; code = first & 31; min = 128; }
      else if (first >= 224 && first <= 239) { count = 2; code = first & 15; min = 2048; }
      else if (first >= 240 && first <= 244) { count = 3; code = first & 7; min = 65536; }
      else throw new Error('Invalid UTF-8');
      if (i + count > bytes.length) throw new Error('Truncated UTF-8');
      while (count--) {
        const next = bytes[i++];
        if ((next & 192) !== 128) throw new Error('Invalid UTF-8 continuation');
        code = code * 64 + (next & 63);
      }
      if (code < min || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) throw new Error('Invalid UTF-8 scalar');
      result += String.fromCodePoint(code);
    }
    return result;
  }
  function utf8Encode(text) {
    const out = [];
    for (const char of text) {
      let n = char.codePointAt(0);
      if (n >= 0xd800 && n <= 0xdfff) n = 0xfffd;
      if (n < 128) out.push(n);
      else if (n < 2048) out.push(192 | (n >> 6), 128 | (n & 63));
      else if (n < 65536) out.push(224 | (n >> 12), 128 | ((n >> 6) & 63), 128 | (n & 63));
      else out.push(240 | (n >> 18), 128 | ((n >> 12) & 63), 128 | ((n >> 6) & 63), 128 | (n & 63));
    }
    return new Uint8Array(out);
  }

  function readVarint(bytes, cursor, numeric) {
    let value = 0, factor = 1;
    for (let i = 0; i < 10; i++) {
      if (cursor.pos >= bytes.length) throw new Error('Truncated varint');
      const b = bytes[cursor.pos++];
      if (numeric) {
        value += (b & 127) * factor;
        if (!Number.isSafeInteger(value)) throw new Error('Oversized field/length');
      }
      if (i === 9 && b > 1) throw new Error('Invalid varint');
      if (b < 128) return value;
      factor *= 128;
    }
    throw new Error('Invalid varint');
  }
  function varint(n) {
    const out = [];
    do { const low = n % 128; n = Math.floor(n / 128); out.push(low | (n ? 128 : 0)); } while (n);
    return new Uint8Array(out);
  }
  function join(parts) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let offset = 0;
    for (const part of parts) { out.set(part, offset); offset += part.length; }
    return out;
  }
  function parseMessage(bytes) {
    const fields = [], cursor = { pos: 0 };
    while (cursor.pos < bytes.length) {
      const start = cursor.pos, tag = readVarint(bytes, cursor, true);
      const no = Math.floor(tag / 8), wire = tag % 8, tagEnd = cursor.pos;
      if (!no || no > 536870911) throw new Error('Invalid field number');
      let dataStart = cursor.pos;
      if (wire === 0) readVarint(bytes, cursor, false);
      else if (wire === 1) cursor.pos += 8;
      else if (wire === 5) cursor.pos += 4;
      else if (wire === 2) {
        const length = readVarint(bytes, cursor, true);
        dataStart = cursor.pos; cursor.pos += length;
      } else throw new Error('Unsupported protobuf wire type');
      if (cursor.pos > bytes.length) throw new Error('Truncated protobuf field');
      fields.push({ no, wire, raw: bytes.subarray(start, cursor.pos),
        tag: bytes.subarray(start, tagEnd), data: bytes.subarray(dataStart, cursor.pos) });
      if (fields.length > 100000) throw new Error('Too many fields');
    }
    return fields;
  }
  function atPath(bytes, path) {
    let values = [bytes];
    for (const no of path) {
      const next = [];
      for (const value of values) for (const field of parseMessage(value)) {
        if (field.no === no && field.wire === 2) next.push(field.data);
      }
      values = next;
    }
    return values;
  }

  // Known message boundaries only: never recursively interpret arbitrary bytes.
  const schema = {
    browse: { 9: 'content', 10: 'content' },
    next: { 7: 'nextContent', 8: 'content' },
    search: { 4: 'content', 7: 'searchCommand' },
    searchCommand: { 50195462: 'itemSection', 49399797: 'sectionList' },
    content: { 58173949: 'singleColumn', 49399797: 'sectionList' },
    singleColumn: { 1: 'tabWrapper' }, tabWrapper: { 58174010: 'tab' },
    tab: { 4: 'content' }, sectionList: { 1: 'section' },
    section: { 50195462: 'itemSection', 51845067: 'shelf' },
    itemSection: { 1: 'feedItem' }, shelf: { 5: 'shelfContent' },
    shelfContent: { 51431404: 'itemSection' },
    nextContent: { 51779735: 'nextResult' }, nextResult: { 1: 'content' },
    get_watch: { 1: 'watchContent' }, watchContent: { 2: 'player', 3: 'next' },
    player: { 9: 'playbackTracking' }, playbackTracking: {}, feedItem: {}
  };
  function isProtoAd(bytes) {
    const element = [153515154, 172660663];
    const layouts = atPath(bytes, element.concat([2, 183314536, 1]));
    if (layouts.some(value => /^inline_injection_entrypoint_layout\.eml(?:\||$)/.test(utf8Decode(value)))) return true;
    // Established legacy ad renderer. No classification by field number alone.
    if (atPath(bytes, [166487981, 1, 83537025, 3, 83784541, 1, 1, 1]).some(v => v.length)) return true;
    // Scan only the known video-content subtree for advertising service URLs.
    for (const data of atPath(bytes, element.concat([1, 168777401, 5]))) {
      let ascii = '';
      for (let i = 0; i < data.length; i++) ascii += data[i] < 128 ? String.fromCharCode(data[i]) : ' ';
      if (/https?:\/\/(?:[\w.-]+\.)?(?:doubleclick\.net|googleadservices\.com)\//i.test(ascii) ||
          /https?:\/\/[^\s\x00-\x20]+\/pagead\/(?:aclk|adview|interaction)/i.test(ascii)) return true;
    }
    return false;
  }
  function cleanProto(bytes, type, stats, depth) {
    if (depth > 24) throw new Error('Protobuf depth limit');
    let changed = false;
    const parts = [];
    for (const field of parseMessage(bytes)) {
      if ((type === 'player' && (field.no === 7 || field.no === 68) && field.wire === 2) ||
          (type === 'playbackTracking' && field.no === 18 && field.wire === 2)) {
        stats.removed++; changed = true; continue;
      }
      const childType = schema[type] && schema[type][field.no];
      if (field.wire !== 2 || !childType) { parts.push(field.raw); continue; }
      if (childType === 'feedItem') {
        if (isProtoAd(field.data)) { stats.removed++; changed = true; continue; }
        parts.push(field.raw); continue;
      }
      const child = cleanProto(field.data, childType, stats, depth + 1);
      if (child === field.data) parts.push(field.raw);
      else { changed = true; parts.push(field.tag, varint(child.length), child); }
    }
    return changed ? join(parts) : bytes;
  }

  function header(headers, name) {
    const key = Object.keys(headers || {}).find(key => key.toLowerCase() === name);
    return key ? String(headers[key]) : '';
  }
  function stripHeaders(headers, names) {
    const out = Object.assign({}, headers);
    for (const key of Object.keys(out)) if (names.includes(key.toLowerCase())) delete out[key];
    return out;
  }
  function classify(url) {
    const match = /^https:\/\/([^/:?#]+)(\/[^?#]*)?(?:\?[^#]*)?$/.exec(url);
    if (!match) return null;
    const host = match[1].toLowerCase(), path = match[2] || '/';
    const web = ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host);
    const app = ['youtubei.googleapis.com', 'youtubei-att.googleapis.com'].includes(host);
    if (!web && !app) return null;
    const api = /^\/youtubei\/v1\/(player(?:\/ad_break)?|browse|next|search|get_watch)$/.exec(path);
    if (api) return { type: api[1], web, app };
    if (web && (/^\/(?:watch|playlist|results|feed\/[^/]+|shorts\/[^/]+|embed\/[^/]+)\/?$/.test(path) || path === '/')) return { type: 'html', web };
    return null;
  }

  function rewriteInitialData(html, cleaner) {
    // Balanced JSON parser, not a regex consuming arbitrary JavaScript.
    const re = /(?:\bvar\s+)?(?:ytInitialPlayerResponse|ytInitialData|window\[(?:"|')(?:ytInitialPlayerResponse|ytInitialData)(?:"|')\])\s*=\s*/g;
    const replacements = [];
    let match;
    while ((match = re.exec(html))) {
      const start = re.lastIndex;
      if (html[start] !== '{' && html[start] !== '[') continue;
      let depth = 0, string = false, escape = false, end = start;
      for (; end < html.length; end++) {
        const c = html[end];
        if (string) { if (escape) escape = false; else if (c === '\\') escape = true; else if (c === '"') string = false; }
        else if (c === '"') string = true;
        else if (c === '{' || c === '[') depth++;
        else if ((c === '}' || c === ']') && --depth === 0) { end++; break; }
      }
      if (depth !== 0) continue;
      try {
        const value = JSON.parse(html.slice(start, end));
        if (cleaner.clean(value)) replacements.push({ start, end, value: JSON.stringify(value).replace(/</g, '\\u003c') });
      } catch (_) { /* non-JSON assignments are handled by the page setter */ }
      re.lastIndex = end;
    }
    for (let i = replacements.length - 1; i >= 0; i--) {
      const r = replacements[i]; html = html.slice(0, r.start) + r.value + html.slice(r.end);
    }
    return html;
  }
  function rewriteHTML(html, headers, options) {
    html = rewriteInitialData(html, makeJSONCleaner());
    if (html.includes('id="len-yt-clean-bootstrap"')) return { html, headers };
    const head = /<head(?:\s[^>]*)?>/i.exec(html);
    if (!head) return { html, headers };
    // Reuse the document's existing script nonce; do not weaken CSP headers.
    const nonceMatch = /<script\b[^>]*\bnonce\s*=\s*["']([\w+\/_=-]+)["']/i.exec(html);
    const hasCSP = !!header(headers, 'content-security-policy') || /<meta\b[^>]*http-equiv\s*=\s*["']content-security-policy/i.test(html);
    if (!nonceMatch && hasCSP) return { html, headers, injectionSkipped: true };
    const nonce = nonceMatch ? ' nonce="' + nonceMatch[1] + '"' : '';
    const code = '(' + browserBootstrap.toString() + ')(' + makeJSONCleaner.toString() + ',' + JSON.stringify({ skip: options.skip }) + ');';
    const injected = '<script id="len-yt-clean-bootstrap"' + nonce + '>' + code.replace(/<\/script/gi, '<\\/script') + '</script>';
    const pos = head.index + head[0].length;
    return { html: html.slice(0, pos) + injected + html.slice(pos), headers };
  }

  function transform(request, response, options) {
    options = Object.assign({ skip: true, debug: false }, options);
    const route = classify(request.url);
    if (!route || !response || Number(response.status || 200) !== 200 || response.body == null) return {};
    const body = response.body;
    const bytes = typeof body === 'string' ? utf8Encode(body) : new Uint8Array(body);
    if (!bytes.length || bytes.length > 8388608) return {};
    const contentType = header(response.headers, 'content-type');
    if (options.debug) console.log('[YouTubeClean] matched ' + route.type + '; bytes=' + bytes.length);
    const stats = { removed: 0 };
    let output;
    if (route.type === 'html') {
      if (!/text\/html/i.test(contentType)) return {};
      const text = utf8Decode(bytes);
      const result = rewriteHTML(text, response.headers, options);
      if (result.html === text) return {};
      output = utf8Encode(result.html);
      if (options.debug) console.log('[YouTubeClean] HTML rewritten' + (result.injectionSkipped ? '; CSP prevented bootstrap' : '; bootstrap injected'));
    } else if (/json/i.test(contentType) || bytes[0] === 123 || bytes[0] === 91) {
      const text = utf8Decode(bytes), prefix = text.match(/^\)\]\}'\s*\n/);
      const value = JSON.parse(prefix ? text.slice(prefix[0].length) : text);
      stats.removed = makeJSONCleaner().clean(value);
      if (!stats.removed) return {};
      output = utf8Encode((prefix ? prefix[0] : '') + JSON.stringify(value));
    } else if (route.app && /(?:protobuf|octet-stream|x-protobuffer)/i.test(contentType)) {
      // ad_break has a separate, unverified binary schema. Never assume Player.
      if (route.type === 'player/ad_break') {
        if (options.debug) console.log('[YouTubeClean] ad_break binary schema unknown; passthrough');
        return {};
      }
      output = cleanProto(bytes, route.type, stats, 0);
      if (output === bytes) return {};
    } else return {};
    if (options.debug && stats.removed) console.log('[YouTubeClean] ' + route.type + ': removed ' + stats.removed);
    const headers = stripHeaders(response.headers, ['content-length', 'content-encoding', 'transfer-encoding', 'etag', 'content-md5', 'digest']);
    // Avoid persisting a modified document across changes to the module.
    headers['Cache-Control'] = 'no-store';
    return { body: output, headers };
  }

  const api = { makeJSONCleaner, browserBootstrap, utf8Decode, utf8Encode, parseMessage, varint, join, cleanProto, classify, rewriteHTML, transform };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof $done === 'function') {
    let result = {};
    try {
      const arg = typeof $argument === 'string' ? $argument : '';
      const values = Object.fromEntries(arg.split('&').map(pair => pair.split('=')));
      result = transform($request, $response, { skip: values.skip !== 'false', debug: values.debug === 'true' });
    } catch (error) {
      console.log('[YouTubeClean] passthrough: ' + String(error.message || error));
    }
    $done(result);
  }
})();
