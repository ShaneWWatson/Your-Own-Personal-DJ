/**
 * @file dj-engine.test.js — Unit tests for lib/dj-engine.js.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {
  SONIC_PROFILES,
  GENRE_MOOD_PROFILES,
  CRISIS_PATTERNS,
  MBID_UUID_RE,
  wordMatch,
  getSonicProfile,
  detectGenreMood,
  detectCrisisContent,
  getPrimaryArtist,
  areGenresCompatible,
  doesTrackMatchMood,
  getHeuristicScore,
  getHeuristicMetadata,
  weightedRandomPick,
  detectColdEnding,
  stripId3v2,
  isAlbumArtValid,
  sanitizeLibraryTrack
} = require('../lib/dj-engine');

/**
 * Build a base64 image data URL whose decoded bytes start with `magicBytes`
 * and whose payload is long enough to pass the minimum length check.
 * @param {string} mime - Image MIME type (e.g. `'image/jpeg'`).
 * @param {number[]} magicBytes - Leading header bytes.
 * @param {number} [totalBytes=420] - Decoded buffer size (420 bytes -> 560 base64 chars).
 * @returns {string}
 */
function makeImageDataUrl(mime, magicBytes, totalBytes = 420) {
  const buf = Buffer.alloc(totalBytes, 0x41);
  Buffer.from(magicBytes).copy(buf, 0);
  return `data:${mime};base64,${buf.toString('base64')}`;
}

const VALID_JPEG = makeImageDataUrl('image/jpeg', [0xFF, 0xD8, 0xFF, 0xE0]);
const VALID_PNG = makeImageDataUrl('image/png', [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const VALID_GIF = makeImageDataUrl('image/gif', Buffer.from('GIF89a'));
const VALID_WEBP = makeImageDataUrl('image/webp', Buffer.from('RIFF\x00\x00\x00\x00WEBP'));
const VALID_BMP = makeImageDataUrl('image/bmp', Buffer.from('BM\x00\x00\x00\x00'));

test('exports core constants and regex patterns', () => {
  assert.ok(SONIC_PROFILES && typeof SONIC_PROFILES === 'object');
  assert.ok(GENRE_MOOD_PROFILES && typeof GENRE_MOOD_PROFILES === 'object');
  assert.ok(Array.isArray(CRISIS_PATTERNS) && CRISIS_PATTERNS.length > 0);
  assert.ok(MBID_UUID_RE instanceof RegExp);
  assert.equal(MBID_UUID_RE.test('123e4567-e89b-12d3-a456-426614174000'), true);
  assert.equal(MBID_UUID_RE.test('not-a-uuid'), false);
});

test('wordMatch checks whole-word boundaries and escapes regex metacharacters', () => {
  assert.equal(wordMatch('Eli', 'eli'), true);
  assert.equal(wordMatch('Melissa', 'eli'), false);
  assert.equal(wordMatch('R.E.M. Greatest Hits', 'r.e.m.'), false); // trailing dot is non-word boundary
  assert.equal(wordMatch('B.O.C. Live', 'b.o.c.'), false);
  assert.equal(wordMatch('pop-punk anthem', 'pop-punk'), true);
  assert.equal(wordMatch('Monday Morning', 'day'), false);
  assert.equal(wordMatch('A New Day', 'day'), true);
  assert.equal(wordMatch('c++ rock', 'c++'), false);
});

test('getSonicProfile respects whole-word matching, rock hybrids, genre fallbacks, and caching', () => {
  const melissa = { artist: 'Melissa', title: 'Track', genre: 'Pop' };
  assert.equal(getSonicProfile(melissa), 'CLASSIC_POP');
  assert.equal(melissa.sonicProfile, 'CLASSIC_POP');

  const eli = { artist: 'Eli', title: 'Track', genre: 'Pop' };
  assert.equal(getSonicProfile(eli), 'INTIMATE');

  for (const genre of ['Southern Rock', 'Blues Rock', 'Blues-Rock', 'Rock and Roll', 'Rock & Roll', "Rock 'n' Roll"]) {
    const track = { artist: 'Unknown Band', title: 'Highway', genre };
    assert.equal(getSonicProfile(track), 'CLASSIC_POP', `expected ${genre} to stay CLASSIC_POP`);
  }

  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Metal' }), 'HEAVY_ROCK');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Hardcore' }), 'HEAVY_ROCK');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Trance' }), 'DANCE_FLOOR');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'EDM' }), 'DANCE_FLOOR');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Ambient' }), 'INTIMATE');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'New Age' }), 'INTIMATE');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Folk' }), 'INTIMATE');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Gospel' }), 'STEADY_CCM');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Jazz' }), 'TRADITIONAL');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Classical' }), 'TRADITIONAL');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Country' }), 'TRADITIONAL');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Hip-Hop' }), 'BIG_BEAT');
  assert.equal(getSonicProfile({ artist: 'X', title: 'Y', genre: 'Punk' }), 'DRIVING_ALT');

  // Cached value is returned even if genre changes afterward
  const cached = { artist: 'X', title: 'Y', genre: 'Metal', sonicProfile: 'INTIMATE' };
  assert.equal(getSonicProfile(cached), 'INTIMATE');
});

test('detectGenreMood prefers longer genre keys and returns null for feeling prompts', () => {
  assert.deepEqual(detectGenreMood('late night hard rock'), {
    genre: 'hard rock',
    profiles: ['HEAVY_ROCK']
  });
  assert.deepEqual(detectGenreMood('heavy metal workout'), {
    genre: 'heavy metal',
    profiles: ['HEAVY_ROCK', 'BUSY_INDUSTRIAL']
  });
  assert.deepEqual(detectGenreMood('uplifting trance'), {
    genre: 'trance',
    profiles: ['DANCE_FLOOR', 'BIG_BEAT']
  });
  assert.equal(detectGenreMood('rainy Sunday'), null);
  assert.equal(detectGenreMood('   '), null);
  assert.equal(detectGenreMood(''), null);
});

test('detectCrisisContent detects self-harm/suicide phrasing and ignores benign titles', () => {
  assert.equal(detectCrisisContent('I want to die'), true);
  assert.equal(detectCrisisContent('songs about suicide'), true);
  assert.equal(detectCrisisContent('self-harm vibes'), true);
  assert.equal(detectCrisisContent('thinking of hurting myself'), true);
  assert.equal(detectCrisisContent('unalive playlist'), true);
  assert.equal(detectCrisisContent('Sad Song'), false);
  assert.equal(detectCrisisContent('rainy Sunday morning'), false);
  assert.equal(detectCrisisContent('cutting edge techno'), false);
  assert.equal(detectCrisisContent('heartbreak ballads'), false);
});

test('getPrimaryArtist extracts normalized primary artist name', () => {
  assert.equal(getPrimaryArtist('Artist A feat. Artist B'), 'artist a');
  assert.equal(getPrimaryArtist('Artist A ft. Artist B'), 'artist a');
  assert.equal(getPrimaryArtist('Artist A & Artist B'), 'artist a');
  assert.equal(getPrimaryArtist('Artist A vs. Artist B'), 'artist a');
  assert.equal(getPrimaryArtist('Artist A and Artist B'), 'artist a');
  assert.equal(getPrimaryArtist('Artist A with Artist B'), 'artist a');
  assert.equal(getPrimaryArtist(''), '');
  assert.equal(getPrimaryArtist(null), '');
});

test('doesTrackMatchMood handles standard moods, uplifting fallback/verdict, and custom routing', () => {
  assert.equal(doesTrackMatchMood(null, 'chill'), false);

  const intimate = { artist: 'X', title: 'Quiet', genre: 'Ambient', key: 'C Maj', bpm: 72 };
  const ccm = { artist: 'Chris Tomlin', title: 'Praise', genre: 'Worship', key: 'G Maj', bpm: 95 };
  const tradFast = { artist: 'X', title: 'Reel', genre: 'Irish', key: 'D Maj', bpm: 140 };
  const tradSlow = { artist: 'X', title: 'Waltz', genre: 'Classical', key: 'A Min', bpm: 80 };
  const slowPop = { artist: 'X', title: 'Slow', genre: 'Pop', key: 'C Maj', bpm: 85 };
  const fastPop = { artist: 'X', title: 'Fast', genre: 'Pop', key: 'C Maj', bpm: 145 };
  const midPop = { artist: 'X', title: 'Mid', genre: 'Pop', key: 'C Maj', bpm: 125 };
  const metal = { artist: 'X', title: 'Roar', genre: 'Metal', key: 'E Min', bpm: 150 };
  const trance = { artist: 'X', title: 'Pulse', genre: 'Trance', key: 'A Min', bpm: 138 };

  // Standard moods + BPM elasticity
  assert.equal(doesTrackMatchMood(intimate, 'chill'), true);
  assert.equal(doesTrackMatchMood(ccm, 'chill'), true);
  assert.equal(doesTrackMatchMood(tradSlow, 'chill'), true);
  assert.equal(doesTrackMatchMood(slowPop, 'chill'), true);
  assert.equal(doesTrackMatchMood(midPop, 'chill'), false);
  assert.equal(doesTrackMatchMood(metal, 'chill'), false);

  assert.equal(doesTrackMatchMood(intimate, 'focus'), true);
  assert.equal(doesTrackMatchMood(ccm, 'focus'), true);
  assert.equal(doesTrackMatchMood(tradSlow, 'focus'), true);
  assert.equal(doesTrackMatchMood(trance, 'focus'), false);

  assert.equal(doesTrackMatchMood(midPop, 'party'), true);
  assert.equal(doesTrackMatchMood(tradFast, 'party'), true);
  assert.equal(doesTrackMatchMood(tradSlow, 'party'), false);
  assert.equal(doesTrackMatchMood(trance, 'party'), true);

  assert.equal(doesTrackMatchMood(fastPop, 'energy'), true);
  assert.equal(doesTrackMatchMood(metal, 'energy'), true);
  assert.equal(doesTrackMatchMood(intimate, 'energy'), false);

  // Uplifting: major-key warm fallback vs lyricVerdict override
  assert.equal(doesTrackMatchMood(intimate, 'uplifting'), true);
  assert.equal(doesTrackMatchMood(tradSlow, 'uplifting'), false); // minor key rejected
  assert.equal(doesTrackMatchMood(metal, 'uplifting'), false); // aggressive profile rejected
  assert.equal(doesTrackMatchMood(metal, 'uplifting', { lyricVerdict: true }), true);
  assert.equal(doesTrackMatchMood(intimate, 'uplifting', { lyricVerdict: false }), false);

  // Custom: empty prompt matches everything
  assert.equal(doesTrackMatchMood(metal, 'custom', { customMoodPrompt: '' }), true);

  // Custom genre prompt gates on Sonic Profile and ignores lyricVerdict
  assert.equal(doesTrackMatchMood(trance, 'custom', { customMoodPrompt: 'trance', lyricVerdict: false }), true);
  assert.equal(doesTrackMatchMood(metal, 'custom', { customMoodPrompt: 'trance', lyricVerdict: true }), false);

  // Custom feeling prompt honors lyricVerdict, else falls back to keyword match (>2 chars)
  const rainyTrack = { artist: 'X', title: 'Rainy Afternoon', genre: 'Pop', mood: 'chill' };
  assert.equal(doesTrackMatchMood(rainyTrack, 'custom', { customMoodPrompt: 'rainy Sunday' }), true);
  assert.equal(doesTrackMatchMood(metal, 'custom', { customMoodPrompt: 'rainy Sunday' }), false);
  assert.equal(doesTrackMatchMood(metal, 'custom', { customMoodPrompt: 'rainy Sunday', lyricVerdict: true }), true);
  assert.equal(doesTrackMatchMood(rainyTrack, 'custom', { customMoodPrompt: 'rainy Sunday', lyricVerdict: false }), false);
});

test('areGenresCompatible allows adjacent tiers and missing tracks, blocks distant jumps', () => {
  const intimate = { artist: 'X', title: 'A', genre: 'Ambient' };
  const ccm = { artist: 'X', title: 'B', genre: 'Worship' };
  const trance = { artist: 'X', title: 'C', genre: 'Trance' };
  const techno = { artist: 'X', title: 'D', genre: 'Techno' };
  const metal = { artist: 'X', title: 'E', genre: 'Metal' };

  assert.equal(areGenresCompatible('Ambient', 'Trance', null, trance), true);
  assert.equal(areGenresCompatible('Ambient', 'Trance', intimate, null), true);
  assert.equal(areGenresCompatible('Ambient', 'Worship', intimate, ccm), true);
  assert.equal(areGenresCompatible('Trance', 'Techno', trance, techno), true);
  assert.equal(areGenresCompatible('Ambient', 'Trance', intimate, trance), false);
  assert.equal(areGenresCompatible('Metal', 'Worship', metal, ccm), false);
});

test('getHeuristicScore applies mood, BPM, key, valence, dynamic contrast, and cooldown penalties', () => {
  const now = 10_000_000;
  const ref = {
    artist: 'Ref Artist',
    title: 'Ref Song',
    genre: 'Worship',
    bpm: 96,
    key: 'G Maj',
    loudness: 0.22
  };
  const goodMatch = {
    path: '/good.mp3',
    artist: 'Fresh Artist',
    title: 'Morning Calm',
    genre: 'Worship',
    bpm: 94,
    key: 'G Maj',
    mood: 'peaceful'
  };
  const pianoLed = {
    path: '/piano.mp3',
    artist: 'Other Artist',
    title: 'Soft Piano Intro',
    genre: 'Worship',
    bpm: 94,
    key: 'A Min',
    mood: 'chill'
  };

  // Mood match (+500) + compatible chill mood tag 'peaceful' (+150)
  // + compat (+10) + close BPM (+20) + key match (+10) + major valence (+30) = 720
  const goodScore = getHeuristicScore(goodMatch, 96, 'Worship', 'G Maj', {
    mood: 'chill',
    referenceTrack: ref,
    history: [],
    now
  });
  assert.equal(goodScore, 720);

  // Mood match (+500) + exact mood (+200)
  // + compat (+10) + close BPM (+20) + minor valence mismatch (-50) + dynamic contrast (-100) = 580
  const pianoScore = getHeuristicScore(pianoLed, 96, 'Worship', 'G Maj', {
    mood: 'chill',
    referenceTrack: ref,
    history: [],
    now
  });
  assert.equal(pianoScore, 580);

  // Song played 30 min ago => -150 decay; artist played 10 min ago (with feat.) => -125 decay
  const cooldownScore = getHeuristicScore(goodMatch, 96, 'Worship', 'G Maj', {
    mood: 'chill',
    referenceTrack: ref,
    history: [
      { path: '/good.mp3', artist: 'Someone Else', playedAt: now - 30 * 60 * 1000 },
      { path: '/other.mp3', artist: 'Fresh Artist feat. Guest', playedAt: now - 10 * 60 * 1000 }
    ],
    now
  });
  assert.equal(cooldownScore, 720 - 150 - 125);

  // Plays older than cooldown windows incur no penalty
  const expiredScore = getHeuristicScore(goodMatch, 96, 'Worship', 'G Maj', {
    mood: 'chill',
    referenceTrack: ref,
    history: [
      { path: '/good.mp3', artist: 'Fresh Artist', playedAt: now - 61 * 60 * 1000 }
    ],
    now
  });
  assert.equal(expiredScore, 720);

  // Standard mood lyric verdict nudge (±150)
  assert.equal(
    getHeuristicScore(goodMatch, 96, 'Worship', 'G Maj', { mood: 'chill', lyricVerdict: true, history: [], now }),
    650 + 150
  );
  assert.equal(
    getHeuristicScore(goodMatch, 96, 'Worship', 'G Maj', { mood: 'chill', lyricVerdict: false, history: [], now }),
    650 - 150
  );

  // Custom genre vs feeling scoring
  const trance = { path: '/t.mp3', artist: 'DJ X', title: 'Neon', genre: 'Trance', bpm: 138, key: 'A Min' };
  const rock = { path: '/r.mp3', artist: 'Band', title: 'Rainy Road', genre: 'Pop', bpm: 110, key: 'C Maj' };
  assert.equal(
    getHeuristicScore(trance, 138, 'Trance', 'A Min', { mood: 'custom', customMoodPrompt: 'trance', lyricVerdict: false, now }),
    500
  );
  assert.equal(
    getHeuristicScore(rock, 138, 'Trance', 'A Min', { mood: 'custom', customMoodPrompt: 'trance', lyricVerdict: true, now }),
    -1000
  );
  assert.equal(
    getHeuristicScore(rock, 110, 'Pop', 'C Maj', { mood: 'custom', customMoodPrompt: 'rainy night', lyricVerdict: true, now }),
    500 // 1 keyword match ('rainy') * 100 + lyricVerdict true (400)
  );
  assert.equal(
    getHeuristicScore(rock, 110, 'Pop', 'C Maj', { mood: 'custom', customMoodPrompt: 'rainy night', lyricVerdict: false, now }),
    -300 // 100 - 400
  );

  // Non-matching standard mood incurs -1000 penalty
  const mismatch = getHeuristicScore(trance, 96, 'Worship', 'G Maj', {
    mood: 'chill',
    referenceTrack: ref,
    now
  });
  assert.equal(mismatch, -1000 - 250 - 15 - 50); // incompatible genre (-250), bpm diff >= 20 (-15), valence (-50)
});

test('getHeuristicMetadata assigns profile BPM, mood, and deterministic key', () => {
  const intimate = getHeuristicMetadata({ artist: 'X', title: 'Quiet', genre: 'Ambient' });
  assert.equal(intimate.bpm, 75);
  assert.equal(intimate.mood, 'chill');
  assert.match(intimate.key, /^[A-G][#b]? (Maj|Min)$/);

  const heavy = getHeuristicMetadata({ artist: 'X', title: 'Storm', genre: 'Metal' });
  assert.equal(heavy.bpm, 135);
  assert.equal(heavy.mood, 'energy');

  const trance = getHeuristicMetadata({ artist: 'X', title: 'Pulse', genre: 'Trance' });
  assert.equal(trance.bpm, 128);
  assert.equal(trance.mood, 'party');
});

test('weightedRandomPick handles empty input, negative scores, and deterministic rng', () => {
  assert.equal(weightedRandomPick([]), null);
  assert.equal(weightedRandomPick(null), null);

  const a = { title: 'A' };
  const b = { title: 'B' };
  // scores -10 and -5 -> shifted weights 1 and 6, total 7
  assert.equal(weightedRandomPick([{ track: a, score: -10 }, { track: b, score: -5 }], () => 0), a);
  assert.equal(weightedRandomPick([{ track: a, score: -10 }, { track: b, score: -5 }], () => 0.5), b);
  assert.equal(weightedRandomPick([{ track: a, score: -10 }, { track: b, score: -5 }], () => 0.9999), b);
});

test('detectColdEnding distinguishes loud endings from faded endings and short/silent tracks', () => {
  const sr = 1000;
  assert.equal(detectColdEnding(new Float32Array(sr * 4), sr), false); // too short (<5s)
  assert.equal(detectColdEnding(new Float32Array(sr * 20), sr), false); // silent body

  const loudTail = new Float32Array(sr * 20).fill(0.5);
  assert.equal(detectColdEnding(loudTail, sr), true);

  const fadedTail = new Float32Array(sr * 20).fill(0.5);
  fadedTail.fill(0.05, sr * 19);
  assert.equal(detectColdEnding(fadedTail, sr), false);
});

test('stripId3v2 strips valid synchsafe tags (with and without footer) and leaves non-ID3 buffers untouched', () => {
  const noTag = new Uint8Array([0xFF, 0xFB, 0x90, 0x64, 0x01, 0x02]).buffer;
  assert.equal(stripId3v2(noTag), noTag);

  // Valid ID3v2.4 header: 128-byte tag body encoded as synchsafe (0,0,1,0)
  const payload = [0xFF, 0xFB, 0x90, 0x64];
  const withTag = new Uint8Array(10 + 128 + payload.length);
  withTag.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00], 0);
  withTag.set(payload, 10 + 128);
  const stripped = new Uint8Array(stripId3v2(withTag.buffer));
  assert.deepEqual(Array.from(stripped), payload);

  // Footer flag (0x10) adds 10 extra bytes
  const withFooter = new Uint8Array(10 + 128 + 10 + payload.length);
  withFooter.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x10, 0x00, 0x00, 0x01, 0x00], 0);
  withFooter.set(payload, 10 + 128 + 10);
  const strippedFooter = new Uint8Array(stripId3v2(withFooter.buffer));
  assert.deepEqual(Array.from(strippedFooter), payload);

  // Non-synchsafe size byte (>= 128) is rejected
  const invalidSize = new Uint8Array(10 + 200);
  invalidSize.set([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x80, 0x00], 0);
  assert.equal(stripId3v2(invalidSize.buffer), invalidSize.buffer);

  // Tag claims more bytes than buffer contains
  const truncatedTag = new Uint8Array(20);
  truncatedTag.set([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00], 0);
  assert.equal(stripId3v2(truncatedTag.buffer), truncatedTag.buffer);
});

test('isAlbumArtValid accepts valid images and https URLs, rejects truncated/corrupt/non-image payloads', () => {
  assert.equal(isAlbumArtValid(VALID_JPEG), true);
  assert.equal(isAlbumArtValid(VALID_PNG), true);
  assert.equal(isAlbumArtValid(VALID_GIF), true);
  assert.equal(isAlbumArtValid(VALID_WEBP), true);
  assert.equal(isAlbumArtValid(VALID_BMP), true);
  assert.equal(isAlbumArtValid('https://coverartarchive.org/release/abc/front-250'), true);

  // Non-https URLs and dangerous schemes
  assert.equal(isAlbumArtValid(null), false);
  assert.equal(isAlbumArtValid(undefined), false);
  assert.equal(isAlbumArtValid(''), false);
  assert.equal(isAlbumArtValid('http://example.com/art.jpg'), false);
  assert.equal(isAlbumArtValid('javascript:alert(1)'), false);
  assert.equal(isAlbumArtValid('data:text/html;base64,' + Buffer.alloc(420, 0x41).toString('base64')), false);

  // Stub / truncated data URLs (< 500 chars after comma) and missing comma
  assert.equal(isAlbumArtValid('data:image/jpeg;base64'), false);
  assert.equal(isAlbumArtValid(makeImageDataUrl('image/jpeg', [0xFF, 0xD8, 0xFF, 0xE0], 100)), false);

  // Corrupt / invalid base64 characters in header
  assert.equal(isAlbumArtValid('data:image/jpeg;base64,' + '!'.repeat(600)), false);
  assert.equal(isAlbumArtValid('data:image/png;base64,/9j/' + '***'.repeat(200)), false);

  // Truncated/malformed base64 padding in header slice
  assert.equal(isAlbumArtValid('data:image/jpeg;base64,A===' + 'A'.repeat(600)), false);

  // Valid base64 >= 500 chars, but payload is NOT a real image (HTML / text / SVG)
  const htmlPayload = 'data:image/jpeg;base64,' + Buffer.from('<script>alert(1)</script>'.repeat(25)).toString('base64');
  assert.equal(isAlbumArtValid(htmlPayload), false);
  const svgPayload = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.repeat(15)).toString('base64');
  assert.equal(isAlbumArtValid(svgPayload), false);
  const randomTextPayload = 'data:image/png;base64,' + Buffer.alloc(420, 0x58).toString('base64');
  assert.equal(isAlbumArtValid(randomTextPayload), false);
});

test('sanitizeLibraryTrack normalizes fields, strips corrupt/non-image album art, and validates bounds', () => {
  const corruptArt = 'data:image/jpeg;base64,' + '!'.repeat(600);
  const htmlAsImage = 'data:image/png;base64,' + Buffer.from('<html><body>nope</body></html>'.repeat(20)).toString('base64');
  const shortJpeg = makeImageDataUrl('image/jpeg', [0xFF, 0xD8, 0xFF, 0xE0], 60);

  const track = {
    path: '/music/my_song.mp3',
    title: '  \0  ',
    artist: '  \0 ',
    album: '',
    genre: 'Rock;Pop;Electronic',
    bpm: '124.9',
    key: 'Am',
    albumArt: corruptArt,
    replaygainTrackGain: -3.246,
    replaygainTrackPeak: 0.9876543,
    loudness: 0.123456
  };

  const result = sanitizeLibraryTrack(track);
  assert.equal(result, track); // mutated in place
  assert.equal(track.title, 'my_song');
  assert.equal(track.artist, 'Unknown Artist');
  assert.equal(track.album, 'Unknown Album');
  assert.equal(track.genre, 'Rock');
  assert.equal(track.bpm, 125);
  assert.equal(track.key, 'A Min');
  assert.equal(track.albumArt, null);
  assert.equal(track.replaygainTrackGain, -3.25);
  assert.equal(track.replaygainTrackPeak, 0.987654);
  assert.equal(track.loudness, 0.1235);

  // Non-music / numeric genres, out-of-range metrics, non-image & JS URLs & truncated art
  const bad = sanitizeLibraryTrack({
    path: '/music/bad.flac',
    title: 'Clean\0Title',
    genre: 'Podcast',
    bpm: 999,
    key: 'C# major',
    albumArt: htmlAsImage,
    replaygainTrackGain: 51.1,
    replaygainTrackPeak: 2.5,
    loudness: 0
  });
  assert.equal(bad.title, 'CleanTitle');
  assert.equal(bad.genre, 'Unknown');
  assert.equal(bad.bpm, null);
  assert.equal(bad.key, 'C# Maj');
  assert.equal(bad.albumArt, null);
  assert.equal(bad.replaygainTrackGain, null);
  assert.equal(bad.replaygainTrackPeak, null);
  assert.equal(bad.loudness, null);

  assert.equal(sanitizeLibraryTrack({ path: '/a.mp3', replaygainTrackGain: 51 }).replaygainTrackGain, 51);

  assert.equal(sanitizeLibraryTrack({ path: '/a.mp3', albumArt: shortJpeg }).albumArt, null);
  assert.equal(sanitizeLibraryTrack({ path: '/a.mp3', albumArt: 'javascript:alert(1)' }).albumArt, null);
  assert.equal(sanitizeLibraryTrack({ path: '/a.mp3', albumArt: VALID_JPEG }).albumArt, VALID_JPEG);
  assert.equal(sanitizeLibraryTrack({ path: '/a.mp3', genre: '186', key: 'invalid' }).genre, 'Unknown');
  assert.equal(sanitizeLibraryTrack({ path: '/a.mp3', key: 'invalid' }).key, null);
});

test('lib/dj-engine.js loads as a classic browser script after lib/metadata.js', () => {
  const metadataSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'metadata.js'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'dj-engine.js'), 'utf8');
  const context = vm.createContext({ atob: globalThis.atob, console });
  context.globalThis = context;
  vm.runInContext(metadataSrc, context);
  vm.runInContext(engineSrc, context);

  const sanitized = context.sanitizeLibraryTrack({
    path: '/music/test.mp3',
    genre: 'Rock;Pop',
    key: 'Am',
    albumArt: 'javascript:alert(1)'
  });
  assert.equal(sanitized.genre, 'Rock');
  assert.equal(sanitized.key, 'A Min');
  assert.equal(sanitized.albumArt, null);
});
