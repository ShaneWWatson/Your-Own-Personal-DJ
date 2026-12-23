/**
 * Unit tests for media-url.js (run with `npm test`).
 * Each case builds a URL the way the renderer does, lets the WHATWG URL
 * parser normalise it (as Chromium does for the standard app-media scheme),
 * then checks the main-process parser recovers the original path.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mediaUrlForPath, artUrlForPath, parseMediaUrl } = require('../media-url');

// Node's URL parser only treats a few built-in schemes as "special"
// (host-bearing) the way Chromium treats app-media. Swapping the scheme
// for http:// reproduces Chromium's parse of a standard scheme.
function chromiumParse(appMediaUrl) {
  const u = new URL(appMediaUrl.replace(/^app-media:/, 'http:'));
  return 'app-media://' + u.host + u.pathname;
}

const roundTrip = (p, platform, resolveRootName) =>
  parseMediaUrl(chromiumParse(mediaUrlForPath(p)), { platform, resolveRootName });

test('Windows paths round-trip, including special characters', () => {
  for (const p of [
    'C:\\Music\\a.mp3',
    'D:\\Music\\Song #1.mp3',
    'C:\\Music\\Why?.mp3',
    'C:\\Music\\100% Pure.mp3',
    'C:\\Music\\AC&DC [Live] (2001)\\Thunder.flac',
    'C:\\Users\\Shane\\Music\\Café Ünïcode.m4a'
  ]) {
    assert.deepEqual(roundTrip(p, 'win32'), { kind: 'file', filePath: p.replace(/\\/g, '/') });
  }
});

test('macOS paths keep their first folder (Chromium lowercases it as the host)', () => {
  const realRoots = { users: 'Users', applications: 'Applications', volumes: 'Volumes' };
  const resolve = (n) => realRoots[n] || null;
  for (const p of [
    '/Users/me/Music/a b.mp3',
    '/Applications/Your Own Personal DJ.app/Contents/Resources/app.asar/index.html',
    '/Volumes/External/Song #1.mp3'
  ]) {
    assert.deepEqual(roundTrip(p, 'darwin', resolve), { kind: 'file', filePath: p });
  }
});

test('Linux paths round-trip', () => {
  assert.deepEqual(roundTrip('/home/user/Music/100% Pure.ogg', 'linux'),
    { kind: 'file', filePath: '/home/user/Music/100% Pure.ogg' });
});

test('app page URLs built by main.js resolve to the app folder', () => {
  const linuxPage = 'app-media:///home/user/Your%20Own%20Personal%20DJ/index.html';
  assert.equal(parseMediaUrl(chromiumParse(linuxPage), { platform: 'linux' }).filePath,
    '/home/user/Your Own Personal DJ/index.html');
  const winPage = 'app-media:///C:/Program%20Files/YOPDJ/index.html';
  assert.equal(parseMediaUrl(chromiumParse(winPage), { platform: 'win32' }).filePath,
    'C:/Program Files/YOPDJ/index.html');
});

test('album art URLs are recognised on every platform', () => {
  for (const [p, platform] of [['C:\\Music\\a #1.mp3', 'win32'], ['/Users/me/a.mp3', 'darwin']]) {
    assert.deepEqual(parseMediaUrl(chromiumParse(artUrlForPath(p)), { platform }), { kind: 'art', filePath: p });
  }
});

test('malformed percent-encoding throws instead of crashing later', () => {
  assert.throws(() => parseMediaUrl('app-media://c/Music/100%ZZ.mp3', { platform: 'win32' }), URIError);
});
