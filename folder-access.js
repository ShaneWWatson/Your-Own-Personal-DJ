/**
 * @file folder-access.js — Remember which music folders the user approved,
 * and check that a file sits inside one of them before the app modifies it.
 *
 * Tag writing and MP3 repair rewrite files on disk. They should only ever
 * touch songs inside folders the user picked, never an arbitrary path a
 * (hypothetically compromised) renderer might send.
 *
 * A folder becomes approved when the user picks it in the native folder
 * dialog, when it is the OS default Music folder, or (one time only) when an
 * older version's saved folder list is scanned for the first time after
 * upgrading. The list is stored as JSON in the app-data folder.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const fs = require('fs');
const path = require('path');

/**
 * Resolve a path's real on-disk location even when the leaf (or intermediate
 * segments) does not exist yet, by walking up to the deepest existing ancestor
 * and following dangling symlinks safely.
 * @param {string} resolved - Already pathLib.resolve()'d path.
 * @param {object} pathLib - path.win32 or path.posix.
 * @param {number} [depth=0] - Recursion guard for dangling symlink chains.
 * @returns {string}
 */
function resolveDeepestExisting(resolved, pathLib, depth = 0) {
  if (depth > 16) return resolved;
  const tail = [];
  let current = resolved;

  while (true) {
    try {
      const real = fs.realpathSync.native(current);
      return tail.length ? pathLib.join(real, ...tail.reverse()) : real;
    } catch {
      // Check for a dangling symlink so a symlink pointing outside an
      // approved folder cannot bypass isInside() when its target is missing.
      try {
        if (fs.lstatSync(current).isSymbolicLink()) {
          const linkTarget = pathLib.resolve(pathLib.dirname(current), fs.readlinkSync(current));
          const resolvedTarget = resolveDeepestExisting(linkTarget, pathLib, depth + 1);
          return tail.length ? pathLib.join(resolvedTarget, ...tail.reverse()) : resolvedTarget;
        }
      } catch {
        // Not a symlink / does not exist — keep walking up.
      }

      const parent = pathLib.dirname(current);
      if (parent === current) return resolved;
      tail.push(pathLib.basename(current));
      current = parent;
    }
  }
}

/**
 * Canonical form of a path for comparison: absolute, symlinks/aliases resolved
 * via the deepest existing ancestor when targeting the host platform, and
 * case-folded on case-insensitive platforms.
 * @param {string} p
 * @param {string} platform - process.platform
 * @returns {string}
 */
function canonical(p, platform) {
  const pathLib = platform === 'win32' ? path.win32 : path.posix;
  let resolved = pathLib.resolve(String(p));
  if (platform === process.platform) {
    resolved = resolveDeepestExisting(resolved, pathLib);
  }
  // Windows paths are case-insensitive. macOS volumes can be case-sensitive,
  // so there we rely on realpath (which returns the on-disk spelling) instead
  // of folding case, which could merge two genuinely different folders.
  if (platform === 'win32') resolved = resolved.toLowerCase();
  return resolved;
}

/**
 * True when `filePath` is `root` itself or lies somewhere beneath it.
 * @param {string} filePath
 * @param {string} root
 * @param {string} platform
 * @returns {boolean}
 */
function isInside(filePath, root, platform) {
  const pathLib = platform === 'win32' ? path.win32 : path.posix;
  const f = canonical(filePath, platform);
  const r = canonical(root, platform);
  const rel = pathLib.relative(r, f);
  return rel === '' || (!rel.startsWith('..') && !pathLib.isAbsolute(rel));
}

/**
 * True when `folder` is an existing directory that is not a filesystem root
 * (such as `/` or `C:\`). Used for the one-time upgrade adoption.
 * @param {string} folder
 * @param {string} platform
 * @returns {boolean}
 */
function isAdoptableFolder(folder, platform) {
  const pathLib = platform === 'win32' ? path.win32 : path.posix;
  try {
    if (!fs.statSync(folder).isDirectory()) return false;
  } catch {
    return false;
  }
  const resolved = pathLib.resolve(folder);
  return pathLib.parse(resolved).root !== resolved;
}

/**
 * Create a store of approved folders backed by a JSON file.
 * @param {string} storePath - Where the JSON list lives.
 * @param {string} [platform=process.platform]
 */
function createFolderAccess(storePath, platform = process.platform) {
  let folders = [];
  let existed = false;
  try {
    const data = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    if (Array.isArray(data)) {
      folders = data.filter(f => typeof f === 'string');
      existed = true;
    }
  } catch {
    // No file yet (first run of this version) or unreadable: start empty.
  }

  function save() {
    try {
      fs.writeFileSync(storePath, JSON.stringify(folders, null, 2));
      existed = true;
    } catch (err) {
      console.error('Could not save approved folders:', err.message);
    }
  }

  function isApproved(folder) {
    const c = canonical(folder, platform);
    return folders.some(f => canonical(f, platform) === c);
  }

  return {
    /** Approve a folder the user chose (dialog pick or OS Music folder). */
    approve(folder) {
      if (typeof folder !== 'string' || !folder) return;
      if (!isApproved(folder)) {
        folders.push(folder);
        save();
      }
    },

    /**
     * Filter the renderer's folder list down to approved folders, then make
     * the approved list match it, so folders removed in the UI lose write
     * access. Called at startup, when a folder is removed, and on each scan.
     * The very first time after upgrading (no stored list yet), the folders
     * are adopted as-is so existing libraries keep working.
     * @param {string[]} requested
     * @returns {{allowed: string[], rejected: string[]}}
     */
    syncFolders(requested) {
      const list = requested.filter(f => typeof f === 'string' && f);
      if (!existed) {
        // One-time adoption of folders saved by an older version. Only real,
        // existing directories qualify, and never a whole drive or the
        // filesystem root, so this path cannot hand out blanket write access.
        const adoptable = list.filter(f => isAdoptableFolder(f, platform));
        folders = [...adoptable];
        save();
        return { allowed: adoptable, rejected: list.filter(f => !adoptable.includes(f)) };
      }
      const allowed = list.filter(isApproved);
      const rejected = list.filter(f => !isApproved(f));
      folders = [...allowed];
      save();
      return { allowed, rejected };
    },

    /** True when the file is inside an approved folder. */
    canModify(filePath) {
      if (typeof filePath !== 'string' || !filePath) return false;
      return folders.some(root => isInside(filePath, root, platform));
    },

    /** Copy of the current approved list (for logging and tests). */
    list() {
      return [...folders];
    }
  };
}

module.exports = { createFolderAccess, isInside };
