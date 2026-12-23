/**
 * @file lib/mp3-health.js — Audio container magic checks and MP3 frame analysis/repair.
 *
 * CommonJS module used by the Electron main process (`main.js`) and Node unit
 * tests. Detection works across all supported audio extensions; rebuilding is
 * strictly limited to MP3 streams where valid MPEG frame chains can be verified.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version. See the LICENSE file for details.
 */

const HEALTH_AUDIO_EXTS = ['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.wma'];
const MIN_REPAIR_FRAMES = 20; // below this we can't trust the scan enough to rewrite
const MAX_HEALTH_FILE_BYTES = 256 * 1024 * 1024;

const MP3_BITRATES = {
  1: { // MPEG1
    1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
    2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
    3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320]
  },
  2: { // MPEG2 / 2.5
    1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
    3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]
  }
};
const MP3_SAMPLERATES = {
  3: [44100, 48000, 32000], // MPEG1
  2: [22050, 24000, 16000], // MPEG2
  0: [11025, 12000, 8000]   // MPEG2.5
};

/**
 * Parse a 4-byte MPEG audio frame header.
 * @param {Buffer} buf - File contents.
 * @param {number} offset - Byte offset of the candidate header.
 * @returns {{frameLen: number}|null} Frame length in bytes, or null if the
 *   bytes at `offset` are not a valid MPEG frame header.
 */
function parseMp3FrameHeader(buf, offset) {
  if (offset + 4 > buf.length) return null;
  const b1 = buf[offset + 1], b2 = buf[offset + 2];
  if (buf[offset] !== 0xFF || (b1 & 0xE0) !== 0xE0) return null;

  const versionBits = (b1 >> 3) & 0x03; // 0=2.5, 1=reserved, 2=MPEG2, 3=MPEG1
  const layerBits = (b1 >> 1) & 0x03;   // 0=reserved, 1=III, 2=II, 3=I
  if (versionBits === 1 || layerBits === 0) return null;

  const bitrateIdx = (b2 >> 4) & 0x0F;
  const samplerateIdx = (b2 >> 2) & 0x03;
  if (bitrateIdx === 0 || bitrateIdx === 0x0F || samplerateIdx === 3) return null;

  const padding = (b2 >> 1) & 0x01;
  const layer = layerBits === 3 ? 1 : (layerBits === 2 ? 2 : 3);
  const vKey = versionBits === 3 ? 1 : 2;
  const bitrate = MP3_BITRATES[vKey][layer][bitrateIdx] * 1000;
  const samplerate = MP3_SAMPLERATES[versionBits][samplerateIdx];
  if (!bitrate || !samplerate) return null;

  let frameLen;
  if (layer === 1) {
    frameLen = (Math.floor((12 * bitrate) / samplerate) + padding) * 4;
  } else if (layer === 2 || versionBits === 3) {
    frameLen = Math.floor((144 * bitrate) / samplerate) + padding;
  } else {
    frameLen = Math.floor((72 * bitrate) / samplerate) + padding; // MPEG2/2.5 Layer III
  }
  return frameLen >= 24 ? { frameLen } : null;
}

/**
 * Check whether `offset` begins a known trailing tag block (ID3v1, APEv2, or
 * Lyrics3) that must never be treated as garbage.
 * @param {Buffer} buf - File contents.
 * @param {number} offset - Byte offset to inspect.
 * @returns {boolean} True when a known trailer signature matches at `offset`.
 */
function looksLikeKnownTrailer(buf, offset) {
  const s = (n) => buf.toString('latin1', offset, Math.min(buf.length, offset + n));
  return s(3) === 'TAG' || s(8) === 'APETAGEX' || s(11) === 'LYRICSBEGIN';
}

/**
 * Verify `chain` consecutive valid MPEG frame headers starting at `pos`
 * (guards against random bytes that happen to look like a frame sync).
 * @param {Buffer} buf - File contents.
 * @param {number} pos - Candidate starting offset.
 * @param {number} chain - Number of consecutive valid frames required.
 * @returns {boolean} True if a solid chain runs from `pos` (or hits EOF/trailer).
 */
function isSolidFrameChain(buf, pos, chain) {
  let p = pos;
  for (let i = 0; i < chain; i++) {
    const h = parseMp3FrameHeader(buf, p);
    if (!h || p + h.frameLen > buf.length) return false;
    p += h.frameLen;
    if (p >= buf.length - 4 || looksLikeKnownTrailer(buf, p)) return true; // hit EOF/trailer mid-chain: fine
  }
  return true;
}

/**
 * Walk an MP3 byte stream and classify its ID3v2 header, valid MPEG frame
 * segments, garbage byte ranges, and trailing region.
 * The region from `trailerStart` to EOF (tag blocks, or harmless trailing data
 * with no recoverable frames after it) is always preserved untouched.
 * @param {Buffer} buf - Raw MP3 file contents.
 * @returns {{id3v2End: number, corruptId3: boolean, validFrames: number, junkBytes: number, junkRanges: number[][], frameSegments: number[][], trailerStart: number}}
 */
function analyzeMp3Structure(buf) {
  let id3v2End = 0;
  let corruptId3 = false;

  if (buf.length >= 10 && buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) {
    const b6 = buf[6], b7 = buf[7], b8 = buf[8], b9 = buf[9];
    if (b6 < 128 && b7 < 128 && b8 < 128 && b9 < 128) {
      let total = 10 + ((b6 << 21) | (b7 << 14) | (b8 << 7) | b9);
      if ((buf[5] & 0x10) !== 0) total += 10; // footer present
      if (total < buf.length) {
        id3v2End = total;
      } else {
        corruptId3 = true; // tag claims to be larger than the file
      }
    } else {
      corruptId3 = true; // malformed synchsafe size bytes
    }
  }

  const frameSegments = [];
  const junkRanges = [];
  let junkBytes = 0;
  let validFrames = 0;
  let pos = corruptId3 ? 0 : id3v2End;
  let trailerStart = buf.length;

  while (pos < buf.length - 4) {
    const chainNeeded = validFrames === 0 ? 3 : 1; // strict initial lock-on
    const h = parseMp3FrameHeader(buf, pos);

    let ok = false;
    if (h && pos + h.frameLen <= buf.length && isSolidFrameChain(buf, pos, chainNeeded)) {
      const next = pos + h.frameLen;
      ok = next >= buf.length - 4 ||
           parseMp3FrameHeader(buf, next) !== null ||
           looksLikeKnownTrailer(buf, next);
    }

    if (ok) {
      validFrames++;
      const segLen = h.frameLen;
      if (frameSegments.length > 0 && frameSegments[frameSegments.length - 1][1] === pos) {
        frameSegments[frameSegments.length - 1][1] = pos + segLen; // extend contiguous run
      } else {
        frameSegments.push([pos, pos + segLen]);
      }
      pos += segLen;
    } else {
      // Sync lost — scan forward for the next solid frame chain
      let scan = pos + 1;
      let found = -1;
      while (scan < buf.length - 4) {
        if (buf[scan] === 0xFF && (buf[scan + 1] & 0xE0) === 0xE0 && isSolidFrameChain(buf, scan, 2)) {
          found = scan;
          break;
        }
        scan++;
      }
      if (found === -1) {
        trailerStart = pos; // no more audio — everything from here is trailer
        break;
      }
      junkBytes += (found - pos);
      junkRanges.push([pos, found]);
      pos = found;
    }
  }
  if (trailerStart === buf.length && pos < buf.length) {
    trailerStart = pos; // keep any final sub-4-byte remainder
  }

  return { id3v2End, corruptId3, validFrames, junkBytes, junkRanges, frameSegments, trailerStart };
}

/**
 * Container magic checks for non-MP3 audio formats (detection only).
 * @param {Buffer} buf - Leading bytes of the audio file (at least 12 bytes recommended).
 * @param {string} ext - Lowercase extension including leading dot (e.g. '.wav').
 * @returns {boolean} True when the header matches `ext` (or starts with an ID3 tag).
 */
function checkContainerMagic(buf, ext) {
  const s = (a, b) => buf.toString('latin1', a, b);
  if (buf.length >= 3 && s(0, 3) === 'ID3') return true; // tag-prefixed files are normal
  switch (ext) {
    case '.wav': return buf.length >= 12 && s(0, 4) === 'RIFF' && s(8, 12) === 'WAVE';
    case '.flac': return buf.length >= 4 && s(0, 4) === 'fLaC';
    case '.ogg': return buf.length >= 4 && s(0, 4) === 'OggS';
    case '.m4a': return buf.length >= 12 && s(4, 8) === 'ftyp';
    case '.wma': return buf.length >= 4 && buf[0] === 0x30 && buf[1] === 0x26 && buf[2] === 0xB2 && buf[3] === 0x75;
    default: return true;
  }
}

/**
 * Rebuild an MP3 buffer by stripping corrupt ID3v2 headers and mid-stream junk
 * while preserving valid ID3v2 tags, valid MPEG frame runs, and trailing tags.
 * Verifies the rebuilt stream before returning success.
 * @param {Buffer} buf - Raw MP3 file contents.
 * @returns {{ok: true, rebuilt: Buffer, report: object} | {ok: false, reason: string, report: object}}
 */
function rebuildMp3Buffer(buf) {
  const report = analyzeMp3Structure(buf);

  if (report.validFrames < MIN_REPAIR_FRAMES) {
    return {
      ok: false,
      reason: 'Too little readable audio remains to rebuild this file safely.',
      report
    };
  }
  if (!report.corruptId3 && report.junkBytes === 0) {
    return {
      ok: false,
      reason: 'No repairable damage was found.',
      report
    };
  }

  // Assemble: [valid ID3v2 tag] + [valid frame runs] + [untouched trailer]
  const parts = [];
  if (!report.corruptId3 && report.id3v2End > 0) parts.push(buf.subarray(0, report.id3v2End));
  for (const [from, to] of report.frameSegments) parts.push(buf.subarray(from, to));
  if (report.trailerStart < buf.length) parts.push(buf.subarray(report.trailerStart));
  const rebuilt = Buffer.concat(parts);

  // Verify the rebuilt stream before touching the original
  const verify = analyzeMp3Structure(rebuilt);
  if (verify.junkBytes !== 0 || verify.corruptId3 || verify.validFrames < report.validFrames) {
    return {
      ok: false,
      reason: 'The rebuilt file failed verification — the original was left untouched.',
      report
    };
  }

  return { ok: true, rebuilt, report };
}

module.exports = {
  HEALTH_AUDIO_EXTS,
  MIN_REPAIR_FRAMES,
  MAX_HEALTH_FILE_BYTES,
  parseMp3FrameHeader,
  looksLikeKnownTrailer,
  isSolidFrameChain,
  analyzeMp3Structure,
  checkContainerMagic,
  rebuildMp3Buffer
};
