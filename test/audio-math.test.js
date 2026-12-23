/**
 * @file audio-math.test.js — Unit tests for lib/audio-math.js.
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
  TARGET_RMS,
  PEAK_HEADROOM,
  computeNormalizationGain,
  computeTempoMatchRate,
  computeBeatAlignedCue
} = require('../lib/audio-math');

const EPS = 1e-9;

test('exports TARGET_RMS and PEAK_HEADROOM constants', () => {
  assert.equal(TARGET_RMS, 0.12);
  assert.equal(PEAK_HEADROOM, 1.25);
});

test('computeNormalizationGain returns 1.0 for missing track or missing loudness/replaygain', () => {
  assert.equal(computeNormalizationGain(null), 1.0);
  assert.equal(computeNormalizationGain(undefined), 1.0);
  assert.equal(computeNormalizationGain({}), 1.0);
  assert.equal(computeNormalizationGain({ loudness: 0, replaygainTrackGain: null }), 1.0);
  assert.equal(computeNormalizationGain({ loudness: -0.1 }), 1.0);
});

test('computeNormalizationGain prioritizes measured RMS loudness over ReplayGain', () => {
  const gain = computeNormalizationGain({
    loudness: 0.24,
    replaygainTrackGain: 6.0
  });
  assert.ok(Math.abs(gain - 0.5) < EPS, `expected 0.5, got ${gain}`);
});

test('computeNormalizationGain falls back to ReplayGain dB when RMS loudness is absent or zero', () => {
  const gainFromNull = computeNormalizationGain({
    loudness: null,
    replaygainTrackGain: -6
  });
  assert.ok(Math.abs(gainFromNull - Math.pow(10, -6 / 20)) < EPS);

  const gainFromZero = computeNormalizationGain({
    loudness: 0,
    replaygainTrackGain: 6
  });
  assert.ok(Math.abs(gainFromZero - Math.pow(10, 6 / 20)) < EPS);
});

test('computeNormalizationGain caps factor using PEAK_HEADROOM / replaygainTrackPeak', () => {
  // Raw RMS gain = 0.12 / 0.04 = 3.0, peak cap = 1.25 / 1.0 = 1.25
  const capped = computeNormalizationGain({
    loudness: 0.04,
    replaygainTrackPeak: 1.0
  });
  assert.ok(Math.abs(capped - 1.25) < EPS, `expected 1.25, got ${capped}`);

  // When raw gain is below the peak cap, keep raw gain
  const uncapped = computeNormalizationGain({
    loudness: 0.24,
    replaygainTrackPeak: 0.5
  });
  assert.ok(Math.abs(uncapped - 0.5) < EPS, `expected 0.5, got ${uncapped}`);

  // Zero or null peak is ignored
  const zeroPeak = computeNormalizationGain({
    loudness: 0.06,
    replaygainTrackPeak: 0
  });
  assert.ok(Math.abs(zeroPeak - 2.0) < EPS, `expected 2.0, got ${zeroPeak}`);
});

test('computeNormalizationGain clamps output to [0.1, 5.0]', () => {
  assert.equal(computeNormalizationGain({ loudness: 0.001 }), 5.0);
  assert.equal(computeNormalizationGain({ replaygainTrackGain: 24 }), 5.0);
  assert.equal(computeNormalizationGain({ loudness: 5.0 }), 0.1);
  assert.equal(computeNormalizationGain({ replaygainTrackGain: -40 }), 0.1);
  // Peak cap below minimum still clamps to 0.1
  assert.equal(computeNormalizationGain({ loudness: 0.05, replaygainTrackPeak: 100 }), 0.1);
});

test('computeTempoMatchRate computes ratio clamped to [0.85, 1.15]', () => {
  assert.ok(Math.abs(computeTempoMatchRate(120, 120) - 1.0) < EPS);
  assert.ok(Math.abs(computeTempoMatchRate(126, 120) - 1.05) < EPS);
  assert.equal(computeTempoMatchRate(140, 100), 1.15);
  assert.equal(computeTempoMatchRate(80, 120), 0.85);
});

test('computeTempoMatchRate defaults missing, zero, negative, or non-finite BPMs to 100', () => {
  assert.ok(Math.abs(computeTempoMatchRate(0, 110) - (100 / 110)) < EPS);
  assert.ok(Math.abs(computeTempoMatchRate(110, 0) - 1.1) < EPS);
  assert.equal(computeTempoMatchRate(120, 0), 1.15);
  assert.equal(computeTempoMatchRate(undefined, null), 1.0);
  assert.equal(computeTempoMatchRate(-120, NaN), 1.0);
  assert.equal(computeTempoMatchRate(Infinity, 100), 1.0);
});

test('computeBeatAlignedCue aligns incoming beat phase with default 50ms buffer', () => {
  // Outgoing: 120 BPM (0.5s beat), offset 0.1s, t = 10.225s -> elapsed = 0.125s -> phase = 0.25
  // Incoming: 100 BPM (0.6s beat), offset 0.05s -> 0.05 + 0.25*0.6 + 0.05 = 0.25s
  const cue = computeBeatAlignedCue({
    currentTimeOut: 10.225,
    currentBpm: 120,
    currentOffset: 0.1,
    nextBpm: 100,
    nextOffset: 0.05
  });
  assert.ok(Math.abs(cue - 0.25) < EPS, `expected 0.25, got ${cue}`);

  // Explicit bufferSec = 0
  const cueNoBuffer = computeBeatAlignedCue({
    currentTimeOut: 10.225,
    currentBpm: 120,
    currentOffset: 0.1,
    nextBpm: 100,
    nextOffset: 0.05,
    bufferSec: 0
  });
  assert.ok(Math.abs(cueNoBuffer - 0.2) < EPS, `expected 0.2, got ${cueNoBuffer}`);
});

test('computeBeatAlignedCue handles negative (currentTimeOut - currentOffset) wraparound in [0, T_beat_in)', () => {
  // currentTimeOut - currentOffset = 0.05 - 0.35 = -0.30s on 120 BPM (0.5s beat)
  // Wrapped elapsed = 0.20s -> phaseRatio = 0.4
  // Incoming 100 BPM (0.6s beat), nextOffset = 0.1, bufferSec = 0.05
  // startIn = (0.1 + 0.24 + 0.05) mod 0.6 = 0.39s
  const beatIn = 60 / 100;
  const cue = computeBeatAlignedCue({
    currentTimeOut: 0.05,
    currentBpm: 120,
    currentOffset: 0.35,
    nextBpm: 100,
    nextOffset: 0.1,
    bufferSec: 0.05
  });
  assert.ok(cue >= 0 && cue < beatIn, `cue ${cue} must be in [0, ${beatIn})`);
  assert.ok(Math.abs(cue - 0.39) < EPS, `expected 0.39, got ${cue}`);

  // Deeply negative difference and negative nextOffset still stay in [0, T_beat_in)
  const cueDeepNeg = computeBeatAlignedCue({
    currentTimeOut: 0.0,
    currentBpm: 120,
    currentOffset: 1.85,
    nextBpm: 150,
    nextOffset: -0.25,
    bufferSec: 0.05
  });
  const beatInFast = 60 / 150;
  assert.ok(cueDeepNeg >= 0 && cueDeepNeg < beatInFast, `cue ${cueDeepNeg} must be in [0, ${beatInFast})`);
});

test('computeBeatAlignedCue treats null/undefined/NaN nextOffset as 0 and invalid BPMs as 100', () => {
  const cueNull = computeBeatAlignedCue({
    currentTimeOut: 0.6,
    currentBpm: 0,
    currentOffset: 0,
    nextBpm: null,
    nextOffset: null,
    bufferSec: 0.05
  });
  const cueNaN = computeBeatAlignedCue({
    currentTimeOut: 0.6,
    currentBpm: 100,
    currentOffset: 0,
    nextBpm: 100,
    nextOffset: NaN,
    bufferSec: 0.05
  });
  const cueZero = computeBeatAlignedCue({
    currentTimeOut: 0.6,
    currentBpm: 100,
    nextBpm: 100,
    nextOffset: 0,
    bufferSec: 0.05
  });
  assert.ok(Math.abs(cueNull - cueZero) < EPS);
  assert.ok(Math.abs(cueNull - 0.05) < EPS, `expected 0.05, got ${cueNull}`);
  assert.ok(Math.abs(cueNaN - cueZero) < EPS, `expected ${cueZero}, got ${cueNaN}`);
});

test('lib/audio-math.js loads as a classic browser script and exposes globals', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'audio-math.js'), 'utf8');
  const context = vm.createContext({ Math, Number });
  context.globalThis = context;
  vm.runInContext(src, context);

  assert.equal(vm.runInContext('TARGET_RMS', context), 0.12);
  assert.equal(vm.runInContext('PEAK_HEADROOM', context), 1.25);
  assert.equal(context.computeNormalizationGain({ loudness: 0.12 }), 1.0);
  assert.equal(context.computeTempoMatchRate(140, 100), 1.15);
  const cue = context.computeBeatAlignedCue({
    currentTimeOut: 0.1,
    currentBpm: 120,
    currentOffset: 0.25,
    nextBpm: 120,
    nextOffset: 0,
    bufferSec: 0.05
  });
  assert.ok(cue >= 0 && cue < 0.5);
});
