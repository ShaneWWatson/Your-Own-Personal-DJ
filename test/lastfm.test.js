/**
 * @file lastfm.test.js — Unit tests for lastfm.js (run with `npm test`).
 *
 * Covers API signature generation, scrobbling threshold enforcement,
 * Now Playing updates, and API error handling with mocked fetch.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { URLSearchParams } = require('node:url');
const { version: APP_VERSION } = require('../package.json');
const { sign, apiCall, updateNowPlaying, scrobble } = require('../lastfm');

const TEST_CONFIG = {
  apiKey: 'test-api-key',
  apiSecret: 'test-secret',
  sessionKey: 'test-session-key'
};

/**
 * Temporarily replace globalThis.fetch with a mock handler and restore it afterward.
 * @param {(url: string, options: object) => Promise<object>} mockImpl - Mock fetch implementation.
 * @param {() => Promise<void>} fn - Async test body.
 * @returns {Promise<void>}
 */
async function withMockFetch(mockImpl, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = mockImpl;
  try {
    await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('sign sorts keys alphabetically, excludes api_sig and format, and returns lowercase MD5 hex', () => {
  const params = {
    method: 'track.scrobble',
    api_key: 'abc',
    format: 'json',
    api_sig: 'ignored-existing-sig',
    artist: 'Björk'
  };
  const expectedInput = 'api_keyabcartistBjörkmethodtrack.scrobblesecret123';
  const expectedHash = crypto.createHash('md5').update(expectedInput, 'utf8').digest('hex');

  const sig = sign(params, 'secret123');
  assert.equal(sig, expectedHash);
  assert.match(sig, /^[0-9a-f]{32}$/);

  const reordered = {
    artist: 'Björk',
    method: 'track.scrobble',
    api_key: 'abc'
  };
  assert.equal(sign(reordered, 'secret123'), sig);
});

test('apiCall sends signed form-encoded POST and returns parsed JSON', async () => {
  const calls = [];
  await withMockFetch(async (url, options) => {
    calls.push({ url, options });
    return {
      json: async () => ({ status: 'ok' })
    };
  }, async () => {
    const params = { method: 'auth.getSession', api_key: 'k1', token: 't1' };
    const result = await apiCall(params, 's1');
    assert.deepEqual(result, { status: 'ok' });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://ws.audioscrobbler.com/2.0/');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.equal(calls[0].options.headers['User-Agent'], `YourOwnPersonalDJ/${APP_VERSION}`);

    const body = new URLSearchParams(calls[0].options.body);
    assert.equal(body.get('method'), 'auth.getSession');
    assert.equal(body.get('api_key'), 'k1');
    assert.equal(body.get('token'), 't1');
    assert.equal(body.get('format'), 'json');
    assert.equal(body.get('api_sig'), sign(params, 's1'));
  });
});

test('apiCall throws when Last.fm returns an error field', async () => {
  await withMockFetch(async () => ({
    json: async () => ({ error: 9, message: 'Invalid session key' })
  }), async () => {
    await assert.rejects(
      () => apiCall({ method: 'track.scrobble', api_key: 'k1' }, 's1'),
      /Last\.fm API error 9: Invalid session key/
    );
  });
});

test('updateNowPlaying posts track metadata with defaults and optional fields', async () => {
  const calls = [];
  await withMockFetch(async (url, options) => {
    calls.push({ url, options });
    return {
      json: async () => ({ nowplaying: {} })
    };
  }, async () => {
    await updateNowPlaying(
      { artist: 'Daft Punk', title: 'Voyager', album: 'Discovery', duration: 227.9 },
      TEST_CONFIG
    );
    await updateNowPlaying({}, TEST_CONFIG);

    assert.equal(calls.length, 2);

    const fullBody = new URLSearchParams(calls[0].options.body);
    assert.equal(fullBody.get('method'), 'track.updateNowPlaying');
    assert.equal(fullBody.get('api_key'), TEST_CONFIG.apiKey);
    assert.equal(fullBody.get('sk'), TEST_CONFIG.sessionKey);
    assert.equal(fullBody.get('artist'), 'Daft Punk');
    assert.equal(fullBody.get('track'), 'Voyager');
    assert.equal(fullBody.get('album'), 'Discovery');
    assert.equal(fullBody.get('duration'), '227');

    const minimalBody = new URLSearchParams(calls[1].options.body);
    assert.equal(minimalBody.get('artist'), 'Unknown Artist');
    assert.equal(minimalBody.get('track'), 'Unknown Track');
    assert.equal(minimalBody.has('album'), false);
    assert.equal(minimalBody.has('duration'), false);
  });
});

test('scrobble enforces the official Last.fm threshold matrix', async () => {
  const cases = [
    { name: 'track shorter than 30s is skipped', duration: 29, playedSec: 29, shouldScrobble: false },
    { name: 'played shorter than 30s is skipped even if >= 50%', duration: 50, playedSec: 29, shouldScrobble: false },
    { name: 'played < 50% is skipped even if >= 30s', duration: 200, playedSec: 99, shouldScrobble: false },
    { name: 'missing duration is skipped below 240s cap', duration: 0, playedSec: 239, shouldScrobble: false },
    { name: 'missing duration scrobbles at 240s cap', duration: 0, playedSec: 240, shouldScrobble: true },
    { name: 'played >= 30s and >= 50% on short track scrobbles', duration: 50, playedSec: 30, shouldScrobble: true },
    { name: 'played exactly 50% on standard track scrobbles', duration: 200, playedSec: 100, shouldScrobble: true },
    { name: 'track longer than 8 minutes is skipped below 240s cap', duration: 600, playedSec: 239, shouldScrobble: false },
    { name: 'track longer than 8 minutes scrobbles at 240s cap', duration: 600, playedSec: 240, shouldScrobble: true }
  ];

  for (const tc of cases) {
    const calls = [];
    await withMockFetch(async (url, options) => {
      calls.push({ url, options });
      return { json: async () => ({ scrobbles: { '@attr': { accepted: 1 } } }) };
    }, async () => {
      const result = await scrobble(
        { artist: 'Artist', title: 'Song', album: 'Album', duration: tc.duration },
        1700000000.9,
        tc.playedSec,
        TEST_CONFIG
      );
      assert.equal(result.scrobbled, tc.shouldScrobble, tc.name);
      if (tc.shouldScrobble) {
        assert.equal(result.reason, 'OK', tc.name);
        assert.equal(calls.length, 1, tc.name);
        const body = new URLSearchParams(calls[0].options.body);
        assert.equal(body.get('method'), 'track.scrobble');
        assert.equal(body.get('artist[0]'), 'Artist');
        assert.equal(body.get('track[0]'), 'Song');
        assert.equal(body.get('album[0]'), 'Album');
        assert.equal(body.get('timestamp[0]'), '1700000000');
      } else {
        assert.equal(calls.length, 0, tc.name);
      }
    });
  }
});

test('scrobble omits album[0] and applies default artist/track when missing', async () => {
  const calls = [];
  await withMockFetch(async (url, options) => {
    calls.push({ url, options });
    return { json: async () => ({ scrobbles: {} }) };
  }, async () => {
    const result = await scrobble({ duration: 180 }, 1700000123, 90, TEST_CONFIG);
    assert.deepEqual(result, { scrobbled: true, reason: 'OK' });
    const body = new URLSearchParams(calls[0].options.body);
    assert.equal(body.get('artist[0]'), 'Unknown Artist');
    assert.equal(body.get('track[0]'), 'Unknown Track');
    assert.equal(body.has('album[0]'), false);
  });
});
