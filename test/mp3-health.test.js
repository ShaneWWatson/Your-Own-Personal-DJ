/**
 * @file mp3-health.test.js — Unit tests for lib/mp3-health.js.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  HEALTH_AUDIO_EXTS,
  MIN_REPAIR_FRAMES,
  MAX_HEALTH_FILE_BYTES,
  parseMp3FrameHeader,
  looksLikeKnownTrailer,
  isSolidFrameChain,
  analyzeMp3Structure,
  checkContainerMagic,
  rebuildMp3Buffer
} = require('../lib/mp3-health');

/**
 * Build a synthetic MPEG1/MPEG2 Layer III frame buffer.
 * Defaults (b1=0xFB, b2=0x90) produce a 417-byte MPEG1 Layer III frame at
 * 128 kbps / 44.1 kHz with no padding.
 * @param {number} [b1=0xFB] - Second header byte (sync + version + layer + CRC).
 * @param {number} [b2=0x90] - Third header byte (bitrate + samplerate + padding).
 * @param {number} [fillByte=0x55] - Fill byte for the frame body.
 * @returns {Buffer} Complete synthetic MP3 frame.
 */
function makeMpeg1Frame(b1 = 0xFB, b2 = 0x90, fillByte = 0x55) {
  const header = Buffer.from([0xFF, b1, b2, 0x00]);
  const parsed = parseMp3FrameHeader(header, 0);
  if (!parsed) {
    throw new Error(`Invalid synthetic header bytes: 0x${b1.toString(16)} 0x${b2.toString(16)}`);
  }
  const frame = Buffer.alloc(parsed.frameLen, fillByte);
  header.copy(frame, 0);
  return frame;
}

/**
 * Build a synthetic ID3v2.3 header + payload with a synchsafe size.
 * @param {number} payloadLen - Tag body length in bytes.
 * @param {object} [opts]
 * @param {boolean} [opts.footer=false] - Set the ID3v2.4 footer flag (adds 10 bytes).
 * @param {number} [opts.declaredLen] - Override the encoded synchsafe length.
 * @returns {Buffer}
 */
function makeId3v2Tag(payloadLen, { footer = false, declaredLen = payloadLen } = {}) {
  const flags = footer ? 0x10 : 0x00;
  const header = Buffer.from([
    0x49, 0x44, 0x33, // 'ID3'
    footer ? 0x04 : 0x03, 0x00,
    flags,
    (declaredLen >> 21) & 0x7F,
    (declaredLen >> 14) & 0x7F,
    (declaredLen >> 7) & 0x7F,
    declaredLen & 0x7F
  ]);
  const body = Buffer.alloc(payloadLen, 0x00);
  const footerBuf = footer ? Buffer.alloc(10, 0x33) : Buffer.alloc(0);
  return Buffer.concat([header, body, footerBuf]);
}

function makeFrames(count, b1 = 0xFB, b2 = 0x90) {
  return Buffer.concat(Array.from({ length: count }, (_, i) => makeMpeg1Frame(b1, b2, (i * 7 + 1) & 0x7F)));
}

test('exports expected health constants', () => {
  assert.deepEqual(HEALTH_AUDIO_EXTS, ['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.wma']);
  assert.equal(MIN_REPAIR_FRAMES, 20);
  assert.equal(MAX_HEALTH_FILE_BYTES, 256 * 1024 * 1024);
});

test('parseMp3FrameHeader parses valid MPEG1/MPEG2 headers and rejects invalid bytes', () => {
  // MPEG1 Layer III, 128 kbps, 44.1 kHz, no padding -> 417 bytes
  assert.deepEqual(parseMp3FrameHeader(Buffer.from([0xFF, 0xFB, 0x90, 0x00]), 0), { frameLen: 417 });
  // MPEG1 Layer III, 128 kbps, 44.1 kHz, padding=1 -> 418 bytes
  assert.deepEqual(parseMp3FrameHeader(Buffer.from([0xFF, 0xFB, 0x92, 0x00]), 0), { frameLen: 418 });
  // MPEG2 Layer III, 64 kbps, 22.05 kHz, no padding -> 208 bytes
  assert.deepEqual(parseMp3FrameHeader(Buffer.from([0xFF, 0xF3, 0x80, 0x00]), 0), { frameLen: 208 });
  // MPEG2.5 Layer III, 64 kbps, 11.025 kHz, no padding -> 417 bytes
  assert.deepEqual(parseMp3FrameHeader(Buffer.from([0xFF, 0xE3, 0x80, 0x00]), 0), { frameLen: 417 });
  // MPEG1 Layer I, 288 kbps, 44.1 kHz -> 312 bytes
  assert.deepEqual(parseMp3FrameHeader(Buffer.from([0xFF, 0xFE, 0x90, 0x00]), 0), { frameLen: 312 });
  // MPEG1 Layer II, 160 kbps, 44.1 kHz -> 522 bytes
  assert.deepEqual(parseMp3FrameHeader(Buffer.from([0xFF, 0xFC, 0x90, 0x00]), 0), { frameLen: 522 });

  // Offset parameter and truncated buffer
  assert.deepEqual(parseMp3FrameHeader(Buffer.from([0x00, 0x00, 0xFF, 0xFB, 0x90, 0x00]), 2), { frameLen: 417 });
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFF, 0xFB, 0x90]), 0), null);

  // Bad sync word
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFE, 0xFB, 0x90, 0x00]), 0), null);
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFF, 0xDF, 0x90, 0x00]), 0), null);
  // Reserved version (bits = 01)
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFF, 0xEB, 0x90, 0x00]), 0), null);
  // Reserved layer (bits = 00)
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFF, 0xF9, 0x90, 0x00]), 0), null);
  // Free bitrate (0x0) and invalid bitrate (0xF)
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFF, 0xFB, 0x00, 0x00]), 0), null);
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFF, 0xFB, 0xF0, 0x00]), 0), null);
  // Reserved samplerate (bits = 11)
  assert.equal(parseMp3FrameHeader(Buffer.from([0xFF, 0xFB, 0x9C, 0x00]), 0), null);
});

test('looksLikeKnownTrailer matches ID3v1, APEv2, and Lyrics3 markers', () => {
  assert.equal(looksLikeKnownTrailer(Buffer.from('TAG' + 'x'.repeat(125), 'latin1'), 0), true);
  assert.equal(looksLikeKnownTrailer(Buffer.from('APETAGEX' + 'x'.repeat(24), 'latin1'), 0), true);
  assert.equal(looksLikeKnownTrailer(Buffer.from('LYRICSBEGIN' + 'x'.repeat(10), 'latin1'), 0), true);
  assert.equal(looksLikeKnownTrailer(Buffer.from('RANDOMBYTES', 'latin1'), 0), false);
});

test('isSolidFrameChain accepts consecutive valid frames and rejects isolated fake sync bytes', () => {
  const frames = makeFrames(3);
  assert.equal(isSolidFrameChain(frames, 0, 3), true);

  const fakeSyncThenGarbage = Buffer.concat([
    Buffer.from([0xFF, 0xFB, 0x90, 0x00]),
    Buffer.alloc(500, 0xAA)
  ]);
  assert.equal(isSolidFrameChain(fakeSyncThenGarbage, 0, 2), false);
});

test('analyzeMp3Structure handles clean 25-frame MP3 with ID3v2 header and TAG/APETAGEX/LYRICSBEGIN trailers', () => {
  const trailers = [
    Buffer.from('TAG' + 'A'.repeat(125), 'latin1'),
    Buffer.from('APETAGEX' + 'B'.repeat(56), 'latin1'),
    Buffer.from('LYRICSBEGIN' + 'C'.repeat(40), 'latin1')
  ];

  for (const trailer of trailers) {
    const id3 = makeId3v2Tag(64);
    const audio = makeFrames(25);
    const mp3 = Buffer.concat([id3, audio, trailer]);
    const report = analyzeMp3Structure(mp3);

    assert.equal(report.id3v2End, id3.length);
    assert.equal(report.corruptId3, false);
    assert.equal(report.validFrames, 25);
    assert.equal(report.junkBytes, 0);
    assert.deepEqual(report.junkRanges, []);
    assert.equal(report.frameSegments.length, 1);
    assert.deepEqual(report.frameSegments[0], [id3.length, id3.length + audio.length]);
    assert.equal(report.trailerStart, id3.length + audio.length);
  }
});

test('analyzeMp3Structure accounts for ID3v2.4 footer flag', () => {
  const id3 = makeId3v2Tag(32, { footer: true });
  const audio = makeFrames(20);
  const report = analyzeMp3Structure(Buffer.concat([id3, audio]));
  assert.equal(report.corruptId3, false);
  assert.equal(report.id3v2End, id3.length);
  assert.equal(report.validFrames, 20);
  assert.equal(report.junkBytes, 0);
});

test('rebuildMp3Buffer strips mid-stream junk containing fake 0xFF 0xFB 0x90 0x00 sync bytes and preserves trailer', () => {
  const id3 = makeId3v2Tag(32);
  const firstHalf = makeFrames(12);
  const secondHalf = makeFrames(13);
  const trailer = Buffer.from('TAG' + 'Z'.repeat(125), 'latin1');

  // Embed multiple fake MPEG1 Layer III sync headers inside mid-stream garbage.
  const junk = Buffer.concat([
    Buffer.from([0xAA, 0xBB, 0xCC, 0xDD]),
    Buffer.from([0xFF, 0xFB, 0x90, 0x00]),
    Buffer.alloc(120, 0xEE),
    Buffer.from([0xFF, 0xFB, 0x90, 0x00]),
    Buffer.alloc(80, 0x11)
  ]);

  const damaged = Buffer.concat([id3, firstHalf, junk, secondHalf, trailer]);
  const res = rebuildMp3Buffer(damaged);

  // analyzeMp3Structure requires each accepted frame's successor to be a valid
  // frame header or known trailer, so the 1 boundary frame directly before the
  // junk (417 bytes) is conservatively dropped along with the junk itself.
  const frameLen = 417;
  assert.equal(res.ok, true);
  assert.equal(res.report.junkBytes, frameLen + junk.length);
  assert.equal(res.report.validFrames, 24);
  assert.equal(res.report.corruptId3, false);

  const verified = analyzeMp3Structure(res.rebuilt);
  assert.equal(verified.junkBytes, 0);
  assert.equal(verified.corruptId3, false);
  assert.equal(verified.validFrames, 24);
  assert.deepEqual(
    res.rebuilt,
    Buffer.concat([id3, firstHalf.subarray(0, 11 * frameLen), secondHalf, trailer])
  );

  // Also ensure fake sync bytes placed immediately at the start of mid-stream
  // garbage (with no non-sync lead-in byte) are never accepted as a frame.
  // Here the fake header confirms frame 12's boundary, then fails its own
  // successor check and is completely stripped, keeping all 25 valid frames.
  const immediateFakeJunk = Buffer.concat([
    Buffer.from([0xFF, 0xFB, 0x90, 0x00]),
    Buffer.alloc(150, 0xEE)
  ]);
  const resImmediate = rebuildMp3Buffer(Buffer.concat([id3, firstHalf, immediateFakeJunk, secondHalf, trailer]));
  assert.equal(resImmediate.ok, true);
  assert.equal(resImmediate.report.junkBytes, immediateFakeJunk.length);
  assert.equal(resImmediate.report.validFrames, 25);
  const verifiedImmediate = analyzeMp3Structure(resImmediate.rebuilt);
  assert.equal(verifiedImmediate.junkBytes, 0);
  assert.equal(verifiedImmediate.validFrames, 25);
  assert.deepEqual(
    resImmediate.rebuilt,
    Buffer.concat([id3, firstHalf, secondHalf, trailer])
  );
});

test('rebuildMp3Buffer rejects fake leading sync bytes and strips leading garbage before valid frames', () => {
  const leadingJunk = Buffer.concat([
    Buffer.from([0xFF, 0xFB, 0x90, 0x00]),
    Buffer.alloc(100, 0xAB)
  ]);
  const audio = makeFrames(25);
  const res = rebuildMp3Buffer(Buffer.concat([leadingJunk, audio]));

  assert.equal(res.ok, true);
  assert.equal(res.report.junkBytes, leadingJunk.length);
  assert.equal(res.report.validFrames, 25);
  assert.deepEqual(res.rebuilt, audio);
});

test('rebuildMp3Buffer strips corrupt ID3v2 tag with oversized or malformed synchsafe length', () => {
  const audio = makeFrames(25);

  const oversizedId3 = makeId3v2Tag(20, { declaredLen: 0x00200000 });
  const oversizedRes = rebuildMp3Buffer(Buffer.concat([oversizedId3, audio]));
  assert.equal(oversizedRes.ok, true);
  assert.equal(oversizedRes.report.corruptId3, true);
  assert.equal(oversizedRes.report.validFrames, 25);
  const verifiedOversized = analyzeMp3Structure(oversizedRes.rebuilt);
  assert.equal(verifiedOversized.corruptId3, false);
  assert.equal(verifiedOversized.junkBytes, 0);
  assert.equal(verifiedOversized.validFrames, 25);
  assert.deepEqual(oversizedRes.rebuilt, audio);

  const malformedId3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x80, 0x00, 0x00, 0x10]);
  const malformedRes = rebuildMp3Buffer(Buffer.concat([malformedId3, audio]));
  assert.equal(malformedRes.ok, true);
  assert.equal(malformedRes.report.corruptId3, true);
  assert.deepEqual(malformedRes.rebuilt, audio);
});

test('rebuildMp3Buffer refuses to rewrite clean files and files with fewer than 20 valid frames', () => {
  const clean = Buffer.concat([makeId3v2Tag(16), makeFrames(25)]);
  const cleanRes = rebuildMp3Buffer(clean);
  assert.equal(cleanRes.ok, false);
  assert.match(cleanRes.reason, /no repairable damage/i);

  const tooFew = Buffer.concat([Buffer.alloc(32, 0xAA), makeFrames(19)]);
  const tooFewRes = rebuildMp3Buffer(tooFew);
  assert.equal(tooFewRes.ok, false);
  assert.equal(tooFewRes.report.validFrames, 19);
  assert.match(tooFewRes.reason, /too little readable audio/i);
});

test('checkContainerMagic validates .wav, .flac, .ogg, .m4a, .wma, and ID3-prefixed headers', () => {
  assert.equal(checkContainerMagic(Buffer.from('RIFF\x00\x00\x00\x00WAVE', 'latin1'), '.wav'), true);
  assert.equal(checkContainerMagic(Buffer.from('RIFF\x00\x00\x00\x00AVI ', 'latin1'), '.wav'), false);
  assert.equal(checkContainerMagic(Buffer.from('RIFF', 'latin1'), '.wav'), false);

  assert.equal(checkContainerMagic(Buffer.from('fLaC\x00\x00', 'latin1'), '.flac'), true);
  assert.equal(checkContainerMagic(Buffer.from('NOPE', 'latin1'), '.flac'), false);

  assert.equal(checkContainerMagic(Buffer.from('OggS\x00\x02', 'latin1'), '.ogg'), true);
  assert.equal(checkContainerMagic(Buffer.from('OggX', 'latin1'), '.ogg'), false);

  assert.equal(checkContainerMagic(Buffer.from('\x00\x00\x00\x18ftypM4A ', 'latin1'), '.m4a'), true);
  assert.equal(checkContainerMagic(Buffer.from('\x00\x00\x00\x18XXXXM4A ', 'latin1'), '.m4a'), false);
  assert.equal(checkContainerMagic(Buffer.from('\x00\x00\x00\x18ftyp', 'latin1'), '.m4a'), false);

  assert.equal(checkContainerMagic(Buffer.from([0x30, 0x26, 0xB2, 0x75, 0x00]), '.wma'), true);
  assert.equal(checkContainerMagic(Buffer.from([0x30, 0x26, 0xB2, 0x74]), '.wma'), false);

  // ID3-prefixed files are accepted across all formats
  for (const ext of ['.wav', '.flac', '.ogg', '.m4a', '.wma']) {
    assert.equal(checkContainerMagic(Buffer.from('ID3\x03\x00\x00', 'latin1'), ext), true);
  }

  // Unknown extensions pass through
  assert.equal(checkContainerMagic(Buffer.from('????', 'latin1'), '.mp3'), true);
});
