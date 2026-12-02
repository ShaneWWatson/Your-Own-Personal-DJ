/**
 * @file media-url.js — Build and parse `app-media://` URLs.
 *
 * Shared by the main process (Node `require`) and both renderer pages
 * (loaded as a classic <script>, which defines the functions as globals).
 *
 * Why this exists: `app-media` is registered as a *standard* scheme, so
 * Chromium treats the first segment after `app-media://` as the URL host and
 * lowercases it:
 *   app-media:///C:/Music/a.mp3       → host "c",     path "/Music/a.mp3"
 *   app-media:///Users/me/a.mp3       → host "users", path "/me/a.mp3"
 *   app-media:///art/C%3A%5Ca.mp3     → host "art",   path "/C%3A%5Ca.mp3"
 * The parser below rebuilds the real file path from host + path on every
 * platform, and file names are percent-encoded so characters such as
 * `#`, `?` and `%` survive the round trip.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */

/**
 * Build an app-media:// URL for an absolute file path on any platform.
 * Windows:      C:\Music\Song #1.mp3 → app-media:///C:/Music/Song%20%231.mp3
 * macOS/Linux:  /Users/me/a b.mp3    → app-media:///Users/me/a%20b.mp3
 * @param {string} filePath - Absolute path of the media file.
 * @returns {string}
 */
function mediaUrlForPath(filePath) {
  const forward = String(filePath).replace(/\\/g, '/');
  const encoded = forward
    .split('/')
    .map((part, i) => (i === 0 && /^[A-Za-z]:$/.test(part) ? part : encodeURIComponent(part)))
    .join('/');
  return 'app-media://' + (forward.startsWith('/') ? '' : '/') + encoded;
}

/**
 * Build the app-media:// URL that serves a file's embedded album art.
 * @param {string} filePath - Absolute path of the audio file.
 * @returns {string}
 */
function artUrlForPath(filePath) {
  return 'app-media://art/' + encodeURIComponent(String(filePath));
}

/**
 * Turn an app-media:// request URL back into a file path.
 * @param {string} requestUrl - The URL Chromium hands to the protocol handler.
 * @param {object} opts
 * @param {string} opts.platform - process.platform of the main process.
 * @param {(lowerName: string) => (string|null)} [opts.resolveRootName] - POSIX
 *   only: map a lowercased top-level folder name (the URL host) back to its
 *   real on-disk spelling, e.g. "users" → "Users". Defaults to identity.
 * @returns {{kind: 'art'|'file', filePath: string}}
 * @throws {URIError} When the URL contains malformed percent-encoding.
 */
function parseMediaUrl(requestUrl, { platform, resolveRootName } = {}) {
  const parsed = new URL(requestUrl);
  const host = decodeURIComponent(parsed.host || '');
  const segments = parsed.pathname.split('/').map(decodeURIComponent);
  const rest = segments.join('/'); // keeps the leading '/'

  if (host === 'art') {
    return { kind: 'art', filePath: segments.slice(1).join('/') };
  }

  if (platform === 'win32') {
    const drive = host.endsWith(':') ? host.slice(0, -1) : host;
    if (/^[a-zA-Z]$/.test(drive)) {
      return { kind: 'file', filePath: drive.toUpperCase() + ':' + rest };
    }
    // Older URL form with no host: "/C:/Music/a.mp3"
    const m = /^\/([a-zA-Z])[:|](\/.*)?$/.exec(rest);
    if (m) return { kind: 'file', filePath: m[1].toUpperCase() + ':' + (m[2] || '/') };
    return { kind: 'file', filePath: rest };
  }

  if (!host) return { kind: 'file', filePath: rest };
  const root = (resolveRootName && resolveRootName(host)) || host;
  return { kind: 'file', filePath: '/' + root + rest };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { mediaUrlForPath, artUrlForPath, parseMediaUrl };
}
