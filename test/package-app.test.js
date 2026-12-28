/**
 * @file test/package-app.test.js — Unit tests for scripts/package-app.js packaging configuration.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version. See the LICENSE file for details.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
  TARGETS,
  IGNORE_PATTERNS,
  buildPackagerOptions,
  runPackage
} = require('../scripts/package-app');

const REPO_ROOT = path.resolve(__dirname, '..');
const EXPECTED_ASAR = { unpack: '**/node_modules/{node-llama-cpp,@node-llama-cpp}/**' };

/**
 * Helper to check whether any pattern in IGNORE_PATTERNS matches a candidate path.
 * @param {string} relPath - POSIX path relative to repo root starting with '/'.
 * @returns {boolean} True if ignored by electron-packager.
 */
function isIgnored(relPath) {
  return IGNORE_PATTERNS.some((re) => re.test(relPath));
}

test('TARGETS exposes win, mac, mac-intel, and linux', () => {
  assert.deepEqual(Object.keys(TARGETS).sort(), ['linux', 'mac', 'mac-intel', 'win']);
});

test('buildPackagerOptions builds win target options', () => {
  const opts = buildPackagerOptions('win');
  assert.equal(opts.dir, REPO_ROOT);
  assert.equal(opts.name, 'Your Own Personal DJ');
  assert.equal(opts.platform, 'win32');
  assert.equal(opts.arch, 'x64');
  assert.equal(opts.out, 'dist/win');
  assert.equal(opts.overwrite, true);
  assert.deepEqual(opts.asar, EXPECTED_ASAR);
  assert.equal(opts.icon, 'icon.ico');
  assert.equal(opts.executableName, undefined);
  assert.equal(opts.ignore, IGNORE_PATTERNS);
});

test('buildPackagerOptions builds mac target options', () => {
  const opts = buildPackagerOptions('mac');
  assert.equal(opts.dir, REPO_ROOT);
  assert.equal(opts.name, 'Your Own Personal DJ');
  assert.equal(opts.platform, 'darwin');
  assert.equal(opts.arch, 'arm64');
  assert.equal(opts.out, 'dist/mac');
  assert.equal(opts.overwrite, true);
  assert.deepEqual(opts.asar, EXPECTED_ASAR);
  assert.equal(opts.icon, 'icon.icns');
  assert.equal(opts.executableName, undefined);
});

test('buildPackagerOptions builds mac-intel target options', () => {
  const opts = buildPackagerOptions('mac-intel');
  assert.equal(opts.dir, REPO_ROOT);
  assert.equal(opts.name, 'Your Own Personal DJ');
  assert.equal(opts.platform, 'darwin');
  assert.equal(opts.arch, 'x64');
  assert.equal(opts.out, 'dist/mac');
  assert.equal(opts.overwrite, true);
  assert.deepEqual(opts.asar, EXPECTED_ASAR);
  assert.equal(opts.icon, 'icon.icns');
  assert.equal(opts.executableName, undefined);
});

test('buildPackagerOptions builds linux target options', () => {
  const opts = buildPackagerOptions('linux');
  assert.equal(opts.dir, REPO_ROOT);
  assert.equal(opts.name, 'Your Own Personal DJ');
  assert.equal(opts.platform, 'linux');
  assert.equal(opts.arch, 'x64');
  assert.equal(opts.out, 'dist/linux');
  assert.equal(opts.overwrite, true);
  assert.deepEqual(opts.asar, EXPECTED_ASAR);
  assert.equal(opts.icon, 'icon.png');
  assert.equal(opts.executableName, 'your-own-personal-dj');
});

test('buildPackagerOptions throws for unknown target', () => {
  assert.throws(() => buildPackagerOptions('freebsd'), /Unknown target/i);
  assert.throws(() => buildPackagerOptions(''), /Unknown target/i);
  assert.throws(() => buildPackagerOptions(undefined), /Unknown target/i);
});

test('runPackage rejects on unknown target', async () => {
  assert.equal(typeof runPackage, 'function');
  await assert.rejects(() => runPackage('unknown'), /Unknown target/i);
});

test('IGNORE_PATTERNS matches dev, doc, test, backup, and CUDA paths', () => {
  assert.ok(Array.isArray(IGNORE_PATTERNS));
  assert.equal(Object.isFrozen(IGNORE_PATTERNS), true);
  for (const pattern of IGNORE_PATTERNS) {
    assert.ok(pattern instanceof RegExp, `Expected RegExp, got ${typeof pattern}`);
  }

  const shouldIgnore = [
    '/.github/ci.yml',
    '/.vscode/settings.json',
    '/.worktrees/foo/bar.js',
    '/.superpowers/sdd/progress.md',
    '/.env',
    '/.hintrc',
    '/.gitattributes',
    '/.editorconfig',
    '/eslint.config.mjs',
    '/docs/MIGRATION_NOTES.md',
    '/scripts/package-app.js',
    '/test/metadata.test.js',
    '/icon.icns',
    '/icon.ico',
    '/debug.log',
    '/song.mp3.bak',
    '/song.mp3.bak12',
    '/node_modules/@node-llama-cpp/win-x64-cuda/x.node'
  ];

  for (const candidate of shouldIgnore) {
    assert.equal(isIgnored(candidate), true, `Expected ${candidate} to be ignored`);
  }
});

test('IGNORE_PATTERNS does not ignore runtime app or non-CUDA llama-cpp files', () => {
  const shouldKeep = [
    '/lib/metadata.js',
    '/lib/essentia-heuristics.mjs',
    '/media-url.js',
    '/audio-analysis-worker.js',
    '/main.js',
    '/icon.png',
    '/node_modules/@node-llama-cpp/win-x64/x.node'
  ];

  for (const candidate of shouldKeep) {
    assert.equal(isIgnored(candidate), false, `Expected ${candidate} NOT to be ignored`);
  }
});
