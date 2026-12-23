/**
 * @file metadata.test.js — Unit tests for lib/metadata.js.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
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
} = require('../lib/metadata');

test('normalizeBpm parses decimals, annotations, integers, and rejects out-of-range values', () => {
  assert.equal(normalizeBpm('128.7'), 129);
  assert.equal(normalizeBpm('~128.4'), 128);
  assert.equal(normalizeBpm('~128.4 BPM'), 128);
  assert.equal(normalizeBpm('128 BPM'), 128);
  assert.equal(normalizeBpm(120), 120);
  assert.equal(normalizeBpm('19.4'), null);
  assert.equal(normalizeBpm('19.5'), 20);
  assert.equal(normalizeBpm('300.4'), 300);
  assert.equal(normalizeBpm('300.5'), null);
  assert.equal(normalizeBpm('301'), null);
  assert.equal(normalizeBpm('0'), null);
  assert.equal(normalizeBpm(''), null);
  assert.equal(normalizeBpm('abc'), null);
  assert.equal(normalizeBpm(NaN), null);
  assert.equal(normalizeBpm(null), null);
  assert.equal(normalizeBpm(undefined), null);
});

test('parseReplaygainDb accepts inclusive [-51, 51] bounds and rejects out-of-range values', () => {
  assert.equal(parseReplaygainDb('-51'), -51);
  assert.equal(parseReplaygainDb('51'), 51);
  assert.equal(parseReplaygainDb('-51.1'), null);
  assert.equal(parseReplaygainDb('51.1'), null);
  assert.equal(parseReplaygainDb('-3.24 dB'), -3.24);
  assert.equal(parseReplaygainDb('+2.0'), 2);
  assert.equal(parseReplaygainDb(3.246), 3.25);
  assert.equal(parseReplaygainDb('invalid'), null);
  assert.equal(parseReplaygainDb(null), null);
  assert.equal(parseReplaygainDb(undefined), null);
});

test('escapeHtml escapes special HTML characters and handles nullish values', () => {
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(42), '42');
  assert.equal(
    escapeHtml('<script attr="x">\'a & b\'</script>'),
    '&lt;script attr=&quot;x&quot;&gt;&#039;a &amp; b&#039;&lt;/script&gt;'
  );
  assert.equal(escapeHtml('Plain text'), 'Plain text');
});

test('sanitizeText strips null bytes, trims, and applies fallback', () => {
  assert.equal(sanitizeText(null), '');
  assert.equal(sanitizeText(undefined, 'Fallback'), 'Fallback');
  assert.equal(sanitizeText('  \0  ', 'Fallback'), 'Fallback');
  assert.equal(sanitizeText('  Hel\0lo  '), 'Hello');
  assert.equal(sanitizeText(123), '123');
});

test('NON_MUSIC_GENRES exposes expected non-music labels', () => {
  assert.ok(Array.isArray(NON_MUSIC_GENRES));
  for (const label of ['podcast', 'audiobook', 'audio book', 'speech', 'spoken word', 'spoken']) {
    assert.ok(NON_MUSIC_GENRES.includes(label), `expected ${label} in NON_MUSIC_GENRES`);
  }
});

test('cleanGenre handles multi-genre splits, ID3v1 codes, non-music labels, and 48-char cap', () => {
  assert.equal(cleanGenre(null), 'Unknown');
  assert.equal(cleanGenre('   '), 'Unknown');
  assert.equal(cleanGenre('Rock;Pop;Dance'), 'Rock');
  assert.equal(cleanGenre('House, Techno'), 'House');
  assert.equal(cleanGenre('Indie | Folk'), 'Indie');
  assert.equal(cleanGenre('Drum / Bass'), 'Drum');
  assert.equal(cleanGenre('Jazz•Soul'), 'Jazz');
  assert.equal(cleanGenre('Funk·Disco'), 'Funk');
  assert.equal(cleanGenre('186'), 'Unknown');
  assert.equal(cleanGenre('(17)'), 'Unknown');
  assert.equal(cleanGenre('Podcast'), 'Unknown');
  assert.equal(cleanGenre('Spoken Word'), 'Unknown');
  assert.equal(cleanGenre('Audiobook;Music'), 'Unknown');
  const longGenre = 'A'.repeat(40) + ' ' + 'B'.repeat(20);
  const cleaned = cleanGenre(longGenre);
  assert.ok(cleaned.length <= 48);
  assert.equal(cleaned, longGenre.slice(0, 48).trim());
});

test('normalizeKey normalizes supported formats and rejects invalid values', () => {
  assert.equal(normalizeKey('A Maj'), 'A Maj');
  assert.equal(normalizeKey('a min'), 'a Min');
  assert.equal(normalizeKey('C# major'), 'C# Maj');
  assert.equal(normalizeKey('Bb minor'), 'Bb Min');
  assert.equal(normalizeKey('Am'), 'A Min');
  assert.equal(normalizeKey('C#m'), 'C# Min');
  assert.equal(normalizeKey('Bbm'), 'Bb Min');
  assert.equal(normalizeKey('Bb'), 'Bb Maj');
  assert.equal(normalizeKey('A'), 'A Maj');
  assert.equal(normalizeKey('Am/C'), 'A Min');
  assert.equal(normalizeKey('invalid'), null);
  assert.equal(normalizeKey(''), null);
  assert.equal(normalizeKey(null), null);
  assert.equal(normalizeKey(undefined), null);
});

test('sanitizeImageMime enforces allowlist, maps image/jpg, and falls back to image/jpeg', () => {
  assert.equal(sanitizeImageMime('image/png'), 'image/png');
  assert.equal(sanitizeImageMime('  IMAGE/WEBP  '), 'image/webp');
  assert.equal(sanitizeImageMime('gif'), 'image/gif');
  assert.equal(sanitizeImageMime('bmp'), 'image/bmp');
  assert.equal(sanitizeImageMime('avif'), 'image/avif');
  assert.equal(sanitizeImageMime('image/jpg'), 'image/jpeg');
  assert.equal(sanitizeImageMime('jpg'), 'image/jpeg');
  assert.equal(sanitizeImageMime('image/svg+xml'), 'image/jpeg');
  assert.equal(sanitizeImageMime('text/html'), 'image/jpeg');
  assert.equal(sanitizeImageMime(''), 'image/jpeg');
  assert.equal(sanitizeImageMime(null), 'image/jpeg');
});

test('parseReplaygainPeak parses valid linear peaks and rejects invalid values', () => {
  assert.equal(parseReplaygainPeak('0.9876543'), 0.987654);
  assert.equal(parseReplaygainPeak(1), 1);
  assert.equal(parseReplaygainPeak('2'), 2);
  assert.equal(parseReplaygainPeak('0'), null);
  assert.equal(parseReplaygainPeak('-0.5'), null);
  assert.equal(parseReplaygainPeak('2.01'), null);
  assert.equal(parseReplaygainPeak('bad'), null);
  assert.equal(parseReplaygainPeak(null), null);
});

test('findReplaygainNativeTag reads ID3v2 TXXX and Vorbis/APEv2 tags', () => {
  const id3Meta = {
    native: {
      'ID3v2.4': [
        { id: 'TXXX', value: { description: 'replaygain_track_gain', text: '-4.5 dB' } },
        { id: 'TXXX', value: { description: 'REPLAYGAIN_TRACK_PEAK', value: '0.912345' } }
      ]
    }
  };
  assert.equal(findReplaygainNativeTag(id3Meta, 'REPLAYGAIN_TRACK_GAIN'), '-4.5 dB');
  assert.equal(findReplaygainNativeTag(id3Meta, 'replaygain_track_peak'), '0.912345');

  const vorbisMeta = {
    native: {
      ignored: 'not-an-array',
      vorbis: [{ id: 'REPLAYGAIN_TRACK_GAIN', value: '+1.25 dB' }]
    }
  };
  assert.equal(findReplaygainNativeTag(vorbisMeta, 'REPLAYGAIN_TRACK_GAIN'), '+1.25 dB');
  assert.equal(findReplaygainNativeTag(vorbisMeta, 'MISSING'), null);
  assert.equal(findReplaygainNativeTag({}, 'REPLAYGAIN_TRACK_GAIN'), null);
});

test('findNativeTag finds first matching native tag id across blocks', () => {
  const meta = {
    native: {
      bad: null,
      'ID3v2.3': [{ id: 'TBPM', value: '124.5' }, { id: 'TKEY', value: 'Am' }],
      vorbis: [{ id: 'TBPM', value: '99' }]
    }
  };
  assert.equal(findNativeTag(meta, 'TBPM'), '124.5');
  assert.equal(findNativeTag(meta, 'TKEY'), 'Am');
  assert.equal(findNativeTag(meta, 'USLT'), null);
  assert.equal(findNativeTag({}, 'TBPM'), null);
});

test('normalizeLyricsValue flattens strings, text objects, syncText, and filters short text', () => {
  assert.equal(normalizeLyricsValue(null), null);
  assert.equal(normalizeLyricsValue('Too short'), null);
  assert.equal(normalizeLyricsValue('This lyric line is definitely long enough.'), 'This lyric line is definitely long enough.');
  assert.equal(
    normalizeLyricsValue(['First line here', { text: 'Second\0 line here' }]),
    'First line here\nSecond line here'
  );
  assert.equal(
    normalizeLyricsValue([
      { syncText: [{ text: 'Line one of song' }, null, { text: 'Line two of song' }] }
    ]),
    'Line one of song\n\nLine two of song'
  );
  assert.equal(normalizeLyricsValue([{ text: '   short   ' }]), null);
});

test('markdownToLibrary parses folders plus 11-, 12-, and 13-column rows and escaped pipes', () => {
  const md = [
    '# Library Cache',
    '',
    '## Scanned Folders',
    '- C:\\Music\\Rock',
    '- /Users/me/Music',
    '',
    '## Track Database',
    '| Title | Artist | Album | Genre | BPM | Key | Mood | BeatOffset | Duration | Format | Path |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    '| Short | Row |',
    '| Eleven | Artist1 | Album1 | Rock | 120 | A Maj | 210.5 | mp3 | C:\\Music\\eleven.mp3 |',
    '| Twelve | Artist2 | Album2 | Jazz | 95 | C Min | 0.25 | 180 | flac | C:\\Music\\twelve.flac |',
    '| Thirteen \\| Live | Art \\| ist | Alb \\| um | Elec \\| tronic | 128 | F# Min | energetic | 0.125 | 240.2 | wav | C:\\Music\\a \\| b.wav |',
    '',
    '## Footer',
    '- ignored'
  ].join('\n');

  const result = markdownToLibrary(md);
  assert.deepEqual(result.folders, ['C:\\Music\\Rock', '/Users/me/Music']);
  assert.equal(result.library.length, 3);

  assert.deepEqual(result.library[0], {
    title: 'Eleven',
    artist: 'Artist1',
    album: 'Album1',
    genre: 'Rock',
    bpm: 120,
    key: 'A Maj',
    mood: null,
    beatOffset: null,
    duration: 210.5,
    format: 'mp3',
    path: 'C:\\Music\\eleven.mp3'
  });

  assert.deepEqual(result.library[1], {
    title: 'Twelve',
    artist: 'Artist2',
    album: 'Album2',
    genre: 'Jazz',
    bpm: 95,
    key: 'C Min',
    mood: null,
    beatOffset: 0.25,
    duration: 180,
    format: 'flac',
    path: 'C:\\Music\\twelve.flac'
  });

  assert.deepEqual(result.library[2], {
    title: 'Thirteen | Live',
    artist: 'Art | ist',
    album: 'Alb | um',
    genre: 'Elec | tronic',
    bpm: 128,
    key: 'F# Min',
    mood: 'energetic',
    beatOffset: 0.125,
    duration: 240.2,
    format: 'wav',
    path: 'C:\\Music\\a | b.wav'
  });
});
