/**
 * @file lib/metadata.js — Shared metadata sanitization, parsing, and HTML escaping helpers.
 *
 * Shared by the main process (Node `require`) and the renderer page
 * (loaded as a classic `<script>`, which defines these symbols as globals).
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version. See the LICENSE file for details.
 */

// Genre labels that describe non-music content. Podcast/audiobook tools stamp
// these onto plain music files often enough that they carry no signal for the
// DJ engine — treat them as Unknown so classification falls back to the audio.
const NON_MUSIC_GENRES = ['podcast', 'audiobook', 'audio book', 'speech', 'spoken word', 'spoken'];

const SAFE_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/bmp',
  'image/avif'
]);

/**
 * Escape a string for safe interpolation into HTML templates or local OAuth
 * callback pages (DOM-XSS guard).
 * @param {*} str - Any value; null/undefined become an empty string.
 * @returns {string} HTML-safe text.
 */
function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Strip null bytes and trim; return fallback for blank/missing values.
 * @param {*} val - Raw tag value.
 * @param {string} [fallback=''] - Returned when the cleaned value is empty.
 * @returns {string}
 */
function sanitizeText(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const cleaned = String(val).replace(/\0/g, '').trim();
  return cleaned || fallback;
}

/**
 * Reduce multi-genre tag dumps ("Rock;Pop;Dance/Electronic;...") down to the
 * first listed genre, discard unusable labels (raw ID3v1 numeric codes,
 * non-music categories), and cap runaway lengths.
 * @param {*} val - Raw genre tag value.
 * @returns {string} Cleaned genre label, or `'Unknown'` when unusable.
 */
function cleanGenre(val) {
  let g = sanitizeText(val, '');
  if (!g) return 'Unknown';
  const first = g.split(/[;,|/•·]+/)[0].trim();
  if (first) g = first;
  // Raw ID3v1 genre indexes ("186", "(17)") that reached us untranslated say
  // nothing useful — let the audio analysis classify the track instead.
  if (/^\(?\d{1,3}\)?$/.test(g)) return 'Unknown';
  if (NON_MUSIC_GENRES.includes(g.toLowerCase())) return 'Unknown';
  if (g.length > 48) g = g.slice(0, 48).trim();
  return g || 'Unknown';
}

/**
 * Accept any common BPM representation and return a rounded integer, or null.
 * Handles "128 BPM", "~128.4", "128.7", "0", out-of-range values, NaN, etc.
 * @param {*} val - Raw BPM tag value.
 * @returns {number|null} Integer BPM in the 20–300 range, or null.
 */
function normalizeBpm(val) {
  if (val === null || val === undefined) return null;
  const match = String(val).match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const parsed = Math.round(parseFloat(match[1]));
  if (isNaN(parsed) || parsed < 20 || parsed > 300) return null;
  return parsed;
}

/**
 * Normalise the many key formats music apps write into the consistent
 * "Note Maj/Min" form this app uses (e.g. "Am" → "A Min",
 * "C# major" → "C# Maj", "Bb" → "Bb Maj", "Am/C" → "A Min").
 * @param {*} val - Raw musical key tag value.
 * @returns {string|null} Normalized key, or null when unrecognised.
 */
function normalizeKey(val) {
  if (!val) return null;
  const s = String(val).trim().replace(/\/.*$/, '').trim(); // strip slash-chord bass note

  let m;
  // Already in app format: "A Maj" / "A Min"
  m = s.match(/^([A-G][#b]?)\s+(Maj|Min)$/i);
  if (m) return `${m[1]} ${m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()}`;

  // Long form: "A major" / "Bb minor"
  m = s.match(/^([A-G][#b]?)\s+(major|minor)$/i);
  if (m) return `${m[1]} ${m[2].toLowerCase() === 'minor' ? 'Min' : 'Maj'}`;

  // Short minor: "Am", "C#m", "Bbm"
  m = s.match(/^([A-G][#b]?)m$/i);
  if (m) return `${m[1]} Min`;

  // Bare note — assume major: "A", "C#", "Bb"
  m = s.match(/^([A-G][#b]?)$/i);
  if (m) return `${m[1]} Maj`;

  return null; // unrecognised — let Essentia determine it
}

/**
 * Normalise an embedded cover-art MIME type against an explicit allowlist.
 * @param {*} rawFormat - Format string from tag metadata (e.g. "png", "image/jpg").
 * @returns {string} Safe image MIME type, defaulting to `'image/jpeg'`.
 */
function sanitizeImageMime(rawFormat) {
  let mime = (rawFormat || 'image/jpeg').toLowerCase().trim();
  if (!mime.includes('/')) mime = 'image/' + mime;
  if (mime === 'image/jpg') mime = 'image/jpeg';
  return SAFE_IMAGE_MIMES.has(mime) ? mime : 'image/jpeg';
}

/**
 * Search native tag blocks for a ReplayGain entry. Handles ID3v2 TXXX frames
 * (MP3) and plain key=value tags (FLAC/Vorbis, APEv2, etc.).
 * @param {object} metadata - Parsed music-metadata object.
 * @param {string} descKey - ReplayGain description/tag name (case-insensitive).
 * @returns {*} Raw tag value, or null when not present.
 */
function findReplaygainNativeTag(metadata, descKey) {
  const upper = descKey.toUpperCase();
  for (const nativeType of Object.keys(metadata.native || {})) {
    const tags = metadata.native[nativeType];
    if (!Array.isArray(tags)) continue;
    for (const tag of tags) {
      // ID3v2 TXXX: { id: 'TXXX', value: { description: '...', text: '...' } }
      if (tag.id === 'TXXX' && tag.value &&
          String(tag.value.description || '').toUpperCase() === upper) {
        return tag.value.text ?? tag.value.value ?? null;
      }
      // Vorbis / APEv2 / generic: { id: 'REPLAYGAIN_TRACK_GAIN', value: '-3.24 dB' }
      if (String(tag.id || '').toUpperCase() === upper) {
        return tag.value;
      }
    }
  }
  return null;
}

/**
 * Parse a ReplayGain dB string or number ("-3.24 dB", "+2.0", 3.24, …)
 * into a rounded float within the inclusive range [-51, 51].
 * @param {*} val - Raw ReplayGain gain value.
 * @returns {number|null} Gain in dB rounded to 2 decimals, or null.
 */
function parseReplaygainDb(val) {
  if (val === null || val === undefined) return null;
  const m = String(val).match(/([+-]?\d+\.?\d*)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (isNaN(n) || n < -51 || n > 51) return null;
  return parseFloat(n.toFixed(2));
}

/**
 * Parse a ReplayGain peak value (linear amplitude, typically 0–1).
 * @param {*} val - Raw ReplayGain peak value.
 * @returns {number|null} Peak rounded to 6 decimals in (0, 2], or null.
 */
function parseReplaygainPeak(val) {
  if (val === null || val === undefined) return null;
  const n = parseFloat(String(val));
  if (isNaN(n) || n <= 0 || n > 2) return null;
  return parseFloat(n.toFixed(6));
}

/**
 * Find the first native tag with an exact matching ID across all tag blocks.
 * @param {object} metadata - Parsed music-metadata object.
 * @param {string} tagId - Native tag identifier (e.g. `'TBPM'`, `'TKEY'`).
 * @returns {*} Tag value, or null when missing.
 */
function findNativeTag(metadata, tagId) {
  for (const nativeType of Object.keys(metadata.native || {})) {
    const tags = metadata.native[nativeType];
    if (Array.isArray(tags)) {
      const match = tags.find(t => t.id === tagId);
      if (match) return match.value;
    }
  }
  return null;
}

/**
 * Flatten music-metadata lyrics values (plain strings, `{ text }` objects, or
 * `{ syncText }` arrays) into a single trimmed string, ignoring junk < 20 chars.
 * @param {*} value - Raw `common.lyrics` or native lyrics frame value.
 * @returns {string|null} Plain lyrics text, or null when empty or too short.
 */
function normalizeLyricsValue(value) {
  if (!value) return null;
  const parts = [];
  const entries = Array.isArray(value) ? value : [value];
  for (const entry of entries) {
    if (typeof entry === 'string') parts.push(entry);
    else if (entry && typeof entry.text === 'string') parts.push(entry.text);
    else if (entry && Array.isArray(entry.syncText)) {
      parts.push(entry.syncText.map(s => (s && s.text ? s.text : '')).join('\n'));
    }
  }
  const joined = parts.join('\n').replace(/\0/g, '').trim();
  return joined.length >= 20 ? joined : null;
}

/**
 * Parse the legacy Markdown library format back into structured data
 * (used once, to migrate pre-IndexedDB libraries).
 * @param {string} mdString - Contents of a legacy library.md file.
 * @returns {{folders: string[], library: object[]}}
 */
function markdownToLibrary(mdString) {
  const lines = mdString.split(/\r?\n/);
  const folders = [];
  const library = [];

  let inFoldersSection = false;
  let inTracksSection = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('## Scanned Folders')) {
      inFoldersSection = true;
      inTracksSection = false;
      continue;
    }
    if (trimmed.startsWith('## Track Database')) {
      inFoldersSection = false;
      inTracksSection = true;
      continue;
    }
    if (trimmed.startsWith('#')) {
      inFoldersSection = false;
      inTracksSection = false;
      continue;
    }

    if (inFoldersSection) {
      if (trimmed.startsWith('- ')) {
        folders.push(trimmed.slice(2).trim());
      }
      continue;
    }

    if (inTracksSection) {
      if (trimmed.startsWith('|') && !trimmed.includes('---') && !trimmed.toLowerCase().includes('title | artist')) {
        const cols = trimmed.split(/(?<!\\)\|/).map(c => c.trim());
        if (cols.length >= 11) {
          const hasMood = cols.length >= 13;
          const hasBeatOffset = cols.length >= 12;

          let mood = null;
          let beatOffset = null;
          let duration;
          let format;
          let pathVal;

          if (hasMood) {
            mood = cols[7] || null;
            beatOffset = cols[8] ? parseFloat(cols[8]) : null;
            duration = cols[9] ? parseFloat(cols[9]) : 0;
            format = cols[10] || 'mp3';
            pathVal = cols[11].replace(/\\\|/g, '|');
          } else if (hasBeatOffset) {
            beatOffset = cols[7] ? parseFloat(cols[7]) : null;
            duration = cols[8] ? parseFloat(cols[8]) : 0;
            format = cols[9] || 'mp3';
            pathVal = cols[10].replace(/\\\|/g, '|');
          } else {
            duration = cols[7] ? parseFloat(cols[7]) : 0;
            format = cols[8] || 'mp3';
            pathVal = cols[9].replace(/\\\|/g, '|');
          }

          const track = {
            title: cols[1].replace(/\\\|/g, '|'),
            artist: cols[2].replace(/\\\|/g, '|'),
            album: cols[3].replace(/\\\|/g, '|'),
            genre: cols[4].replace(/\\\|/g, '|'),
            bpm: cols[5] ? parseInt(cols[5], 10) : null,
            key: cols[6] || null,
            mood: mood,
            beatOffset: beatOffset,
            duration: duration,
            format: format,
            path: pathVal
          };
          library.push(track);
        }
      }
    }
  }

  return { folders, library };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    NON_MUSIC_GENRES,
    escapeHtml,
    sanitizeText,
    cleanGenre,
    normalizeBpm,
    normalizeKey,
    sanitizeImageMime,
    parseReplaygainDb,
    parseReplaygainPeak,
    findReplaygainNativeTag,
    findNativeTag,
    normalizeLyricsValue,
    markdownToLibrary
  };
}
