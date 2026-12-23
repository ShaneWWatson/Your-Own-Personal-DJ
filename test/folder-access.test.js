/**
 * Unit tests for folder-access.js (run with `npm test`).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFolderAccess, isInside } = require('../folder-access');

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yopdj-'));
  return { dir, store: path.join(dir, 'approved-folders.json') };
}

test('isInside: Windows paths, case-insensitive, no prefix tricks', () => {
  assert.equal(isInside('C:\\Music\\a.mp3', 'C:\\Music', 'win32'), true);
  assert.equal(isInside('c:\\music\\Sub\\a.mp3', 'C:\\Music', 'win32'), true);
  assert.equal(isInside('C:\\Music2\\a.mp3', 'C:\\Music', 'win32'), false);
  assert.equal(isInside('C:\\Music\\..\\Windows\\x.mp3', 'C:\\Music', 'win32'), false);
  assert.equal(isInside('D:\\Music\\a.mp3', 'C:\\Music', 'win32'), false);
});

test('isInside: POSIX paths', () => {
  assert.equal(isInside('/home/me/Music/a.mp3', '/home/me/Music', 'linux'), true);
  assert.equal(isInside('/home/me/Musicx/a.mp3', '/home/me/Music', 'linux'), false);
  assert.equal(isInside('/etc/passwd', '/home/me/Music', 'linux'), false);
});

test('first sync after upgrade adopts the saved folders', () => {
  const { dir, store } = tempStore();
  const fa = createFolderAccess(store, process.platform);
  const music = path.join(dir, 'Music');
  fs.mkdirSync(music);
  const res = fa.syncFolders([music]);
  assert.deepEqual(res.rejected, []);
  assert.equal(fa.canModify(path.join(music, 'song.mp3')), true);
  assert.equal(fa.canModify('/etc/hosts'), false);
  // Persisted: a fresh instance sees the same list
  assert.deepEqual(createFolderAccess(store, process.platform).list(), [music]);
});

test('later syncs reject folders that were never picked', () => {
  const { dir, store } = tempStore();
  const fa = createFolderAccess(store, process.platform);
  const music = path.join(dir, 'Music');
  fs.mkdirSync(music);
  fa.syncFolders([music]);
  const res = fa.syncFolders([music, '/etc']);
  assert.deepEqual(res.rejected, ['/etc']);
  assert.equal(fa.canModify('/etc/hosts'), false);
});

test('picked folders are allowed; removed folders lose access', () => {
  const { dir, store } = tempStore();
  const fa = createFolderAccess(store, process.platform);
  const a = path.join(dir, 'A');
  const b = path.join(dir, 'B');
  fs.mkdirSync(a);
  fs.mkdirSync(b);
  fa.syncFolders([a]);
  fa.approve(b);
  assert.deepEqual(fa.syncFolders([a, b]).rejected, []);
  fa.syncFolders([b]); // user removed A in the UI
  assert.equal(fa.canModify(path.join(a, 'x.mp3')), false);
  assert.equal(fa.canModify(path.join(b, 'x.mp3')), true);
});

test('upgrade adoption skips the filesystem root and missing folders', () => {
  const { dir, store } = tempStore();
  const fa = createFolderAccess(store, process.platform);
  const music = path.join(dir, 'Music');
  fs.mkdirSync(music);
  const res = fa.syncFolders([path.parse(dir).root, path.join(dir, 'missing'), music]);
  assert.deepEqual(res.allowed, [music]);
  assert.equal(fa.canModify('/etc/hosts'), false);
});

test('macOS paths are not case-folded (case-sensitive volumes)', () => {
  assert.equal(isInside('/Users/me/music/a.mp3', '/Users/me/Music', 'darwin'), false);
  assert.equal(isInside('/Users/me/Music/a.mp3', '/Users/me/Music', 'darwin'), true);
});
