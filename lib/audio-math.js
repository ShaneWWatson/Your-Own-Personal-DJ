/**
 * @file lib/audio-math.js — Pure audio normalization, tempo-matching, and
 * beat-phase alignment math shared by the audio renderer and unit tests.
 *
 * Loaded as a classic `<script>` in `audio.html` (exposing globals) and
 * via `require()` in Node.js tests.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version. See the LICENSE file for details.
 */

const TARGET_RMS = 0.12;
const PEAK_HEADROOM = 1.25; // allow modest peak overs — the limiter catches them

/**
 * Compute a linear gain multiplier for track normalization.
 *
 * The app's own measured loudness (RMS, from analysis) is ALWAYS preferred,
 * because every track in the library is measured with the same method — one
 * consistent reference level. ReplayGain tags written by other programs are
 * only used as an interim value before our analysis has run; they reference
 * a different loudness standard and previously caused tracks to sit at very
 * different volumes depending on which path they happened to take.
 * @param {object|null|undefined} track - Track metadata with optional
 *   `loudness`, `replaygainTrackGain`, and `replaygainTrackPeak` fields.
 * @returns {number} Linear gain multiplier clamped to `[0.1, 5.0]`.
 */
function computeNormalizationGain(track) {
  if (!track) return 1.0;

  let factor = null;

  // 1. Our own measured loudness — the consistent, library-wide reference
  if (track.loudness != null && track.loudness > 0) {
    factor = TARGET_RMS / track.loudness;
  }
  // 2. Interim fallback: ReplayGain tags from the file (until analysis runs)
  else if (track.replaygainTrackGain != null) {
    factor = Math.pow(10, track.replaygainTrackGain / 20);
  }

  if (factor === null) return 1.0;

  // Peak cap with headroom. The old hard cap (1.0 / peak) silently blocked
  // quiet-but-fully-peaked recordings from ever being boosted; with the
  // limiter in the chain we can safely allow some overshoot.
  if (track.replaygainTrackPeak != null && track.replaygainTrackPeak > 0) {
    factor = Math.min(factor, PEAK_HEADROOM / track.replaygainTrackPeak);
  }

  return Math.max(0.1, Math.min(5.0, factor));
}

/**
 * Compute the tempo-matching playbackRate for an incoming track, clamped to
 * `[0.85, 1.15]`. Missing, zero, negative, or non-finite BPMs default to `100`.
 * @param {number} outgoingBpm - Outgoing track BPM.
 * @param {number} incomingBpm - Incoming track BPM.
 * @returns {number} Clamped playbackRate multiplier in `[0.85, 1.15]`.
 */
function computeTempoMatchRate(outgoingBpm, incomingBpm) {
  const outBpm = (Number.isFinite(outgoingBpm) && outgoingBpm > 0) ? outgoingBpm : 100;
  const inBpm = (Number.isFinite(incomingBpm) && incomingBpm > 0) ? incomingBpm : 100;
  const playbackRateIn = outBpm / inBpm;
  return Math.max(0.85, Math.min(1.15, playbackRateIn));
}

/**
 * Compute the incoming track cue point (in seconds) that aligns its beat
 * phase with the outgoing track's current beat phase, wrapped into
 * `[0, 60 / nextBpm)`. Handles negative `(currentTimeOut - currentOffset)`
 * cleanly via mathematical modulo.
 * @param {object} opts - Cue calculation parameters.
 * @param {number} opts.currentTimeOut - Outgoing track `currentTime` (seconds).
 * @param {number} opts.currentBpm - Outgoing track BPM (defaults to 100 if invalid).
 * @param {number} [opts.currentOffset=0] - Outgoing track first-beat offset (seconds).
 * @param {number} opts.nextBpm - Incoming track BPM (defaults to 100 if invalid).
 * @param {number|null} [opts.nextOffset=0] - Incoming track first-beat offset (seconds).
 * @param {number} [opts.bufferSec=0.05] - Scheduling lead buffer (seconds).
 * @returns {number} Cue position in seconds in `[0, 60 / nextBpm)`.
 */
function computeBeatAlignedCue({
  currentTimeOut,
  currentBpm,
  currentOffset = 0,
  nextBpm,
  nextOffset = 0,
  bufferSec = 0.050
} = {}) {
  const outBpm = (Number.isFinite(currentBpm) && currentBpm > 0) ? currentBpm : 100;
  const inBpm = (Number.isFinite(nextBpm) && nextBpm > 0) ? nextBpm : 100;
  const outOffset = currentOffset || 0;
  const inOffset = Number.isFinite(nextOffset) ? nextOffset : 0;
  const tOut = currentTimeOut || 0;

  const beatOut = 60 / outBpm;
  const beatIn = 60 / inBpm;
  const mod = (n, m) => ((n % m) + m) % m;

  const elapsedSinceLastBeatOut = mod(tOut - outOffset, beatOut);
  const phaseRatioOut = elapsedSinceLastBeatOut / beatOut;

  return mod(inOffset + (phaseRatioOut * beatIn) + bufferSec, beatIn);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    TARGET_RMS,
    PEAK_HEADROOM,
    computeNormalizationGain,
    computeTempoMatchRate,
    computeBeatAlignedCue
  };
}
