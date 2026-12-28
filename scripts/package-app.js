/**
 * @file scripts/package-app.js — Centralized Electron Packager configuration and CLI runner.
 *
 * Replaces the duplicated inline `electron-packager` CLI flags across package.json
 * build scripts while preserving identical ASAR unpack and ignore rules.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version. See the LICENSE file for details.
 */
const path = require('node:path');

const APP_NAME = 'Your Own Personal DJ';
const ASAR_UNPACK_GLOB = '**/node_modules/{node-llama-cpp,@node-llama-cpp}/**';

/**
 * Regex patterns passed to `@electron/packager` `ignore` option.
 * Note: `lib/` must remain packaged inside app.asar and is intentionally not ignored.
 * @type {readonly RegExp[]}
 */
const IGNORE_PATTERNS = Object.freeze([
  /^\/\.github/,
  /^\/\.vscode/,
  /^\/\.worktrees/,
  /^\/\.superpowers/,
  /^\/\.env/,
  /^\/\.hintrc/,
  /^\/\.gitattributes/,
  /^\/\.editorconfig/,
  /^\/eslint\.config\.mjs/,
  /^\/docs/,
  /^\/scripts/,
  /^\/test/,
  /^\/icon\.icns/,
  /^\/icon\.ico/,
  /^\/debug\.log/,
  /\.bak[0-9]*$/,
  /\/node_modules\/@node-llama-cpp\/[^/]*-cuda/
]);

/**
 * Per-target platform, architecture, output directory, and icon/executable overrides.
 * @type {Record<'win' | 'mac' | 'mac-intel' | 'linux', object>}
 */
const TARGETS = Object.freeze({
  win: Object.freeze({
    platform: 'win32',
    arch: 'x64',
    out: 'dist/win',
    icon: 'icon.ico'
  }),
  mac: Object.freeze({
    platform: 'darwin',
    arch: 'arm64',
    out: 'dist/mac',
    icon: 'icon.icns'
  }),
  'mac-intel': Object.freeze({
    platform: 'darwin',
    arch: 'x64',
    out: 'dist/mac',
    icon: 'icon.icns'
  }),
  linux: Object.freeze({
    platform: 'linux',
    arch: 'x64',
    out: 'dist/linux',
    icon: 'icon.png',
    executableName: 'your-own-personal-dj'
  })
});

/**
 * Build the complete `@electron/packager` options object for a named build target.
 * @param {string} targetName - One of `'win'`, `'mac'`, `'mac-intel'`, or `'linux'`.
 * @returns {object} Options object suitable for `@electron/packager`.
 * @throws {Error} When `targetName` is not a recognized target.
 */
function buildPackagerOptions(targetName) {
  if (!targetName || !Object.prototype.hasOwnProperty.call(TARGETS, targetName)) {
    throw new Error(
      `Unknown target "${targetName}". Expected one of: ${Object.keys(TARGETS).join(', ')}`
    );
  }

  return {
    dir: path.resolve(__dirname, '..'),
    name: APP_NAME,
    overwrite: true,
    asar: {
      unpack: ASAR_UNPACK_GLOB
    },
    ignore: IGNORE_PATTERNS,
    ...TARGETS[targetName]
  };
}

/**
 * Package the application for the requested build target using `@electron/packager`.
 * @param {string} targetName - One of `'win'`, `'mac'`, `'mac-intel'`, or `'linux'`.
 * @returns {Promise<string[]>} Paths to the generated application bundles.
 */
async function runPackage(targetName) {
  const options = buildPackagerOptions(targetName);
  const { packager } = await import('@electron/packager');
  return packager(options);
}

/**
 * Extract the target name from CLI arguments (`--target=<name>` or `--target <name>`).
 * @param {string[]} argv - CLI argument vector (without node executable/script path).
 * @returns {string} Extracted target name, or an empty string if absent.
 */
function parseTargetArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--target=')) {
      return arg.slice('--target='.length);
    }
    if (arg === '--target' && i + 1 < argv.length) {
      return argv[i + 1];
    }
  }
  return '';
}

if (require.main === module) {
  const targetName = parseTargetArg(process.argv.slice(2));
  runPackage(targetName)
    .then((appPaths) => {
      if (Array.isArray(appPaths) && appPaths.length > 0) {
        console.log(`Packaged ${targetName} to:\n${appPaths.join('\n')}`);
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    });
}

module.exports = {
  TARGETS,
  IGNORE_PATTERNS,
  buildPackagerOptions,
  runPackage
};
