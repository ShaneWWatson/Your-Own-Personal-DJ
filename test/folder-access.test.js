/**
 * Unit tests for folder-access.js (run with `npm test`).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createFolderAccess, isInside } = require('../folder-access');

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yopdj-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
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

test('first sync after upgrade adopts the saved folders', (t) => {
  const { dir, store } = tempStore(t);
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

test('later syncs reject folders that were never picked', (t) => {
  const { dir, store } = tempStore(t);
  const fa = createFolderAccess(store, process.platform);
  const music = path.join(dir, 'Music');
  fs.mkdirSync(music);
  fa.syncFolders([music]);
  const res = fa.syncFolders([music, '/etc']);
  assert.deepEqual(res.rejected, ['/etc']);
  assert.equal(fa.canModify('/etc/hosts'), false);
});

test('picked folders are allowed; removed folders lose access', (t) => {
  const { dir, store } = tempStore(t);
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

test('upgrade adoption skips the filesystem root and missing folders', (t) => {
  const { dir, store } = tempStore(t);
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

test('canModify resolves aliased or symlinked ancestors for non-existent child files', (t) => {
  const { dir, store } = tempStore(t);
  const target = path.join(dir, 'Target');
  const alias = path.join(dir, 'Alias');
  fs.mkdirSync(target);
  try {
    fs.symlinkSync(target, alias, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (err) {
    if (err.code === 'EPERM' || err.code === 'EACCES') {
      t.skip('symlinks/junctions not permitted in this environment');
      return;
    }
    throw err;
  }

  const fa = createFolderAccess(store, process.platform);
  fa.syncFolders([alias]);
  assert.equal(fa.canModify(path.join(alias, 'not-yet-created.mp3')), true);
  assert.equal(fa.canModify(path.join(target, 'not-yet-created.mp3')), true);
  assert.equal(fa.canModify(path.join(dir, 'outside.mp3')), false);
});

test('isInside resolves aliased ancestor when leaf file does not exist', (t) => {
  const origRealpath = fs.realpathSync.native;
  t.after(() => { fs.realpathSync.native = origRealpath; });

  const isWin = process.platform === 'win32';
  const aliasDir = isWin ? 'C:\\Users\\RUNNER~1\\Music' : '/var/folders/tmp/Music';
  const realDir = isWin ? 'C:\\Users\\runneradmin\\Music' : '/private/var/folders/tmp/Music';
  const missingChild = isWin ? `${aliasDir}\\song.mp3` : `${aliasDir}/song.mp3`;
  const outsideFile = isWin ? 'C:\\Users\\runneradmin\\Other\\song.mp3' : '/private/var/folders/tmp/Other/song.mp3';

  fs.realpathSync.native = (p) => {
    const key = isWin ? p.toLowerCase() : p;
    const expected = isWin ? aliasDir.toLowerCase() : aliasDir;
    if (key === expected) return realDir;
    const err = new Error(`ENOENT: no such file or directory, lstat '${p}'`);
    err.code = 'ENOENT';
    throw err;
  };

  assert.equal(isInside(missingChild, aliasDir, process.platform), true);
  assert.equal(isInside(outsideFile, aliasDir, process.platform), false);
});
