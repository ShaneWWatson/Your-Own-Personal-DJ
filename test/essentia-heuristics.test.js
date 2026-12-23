/**
 * @file essentia-heuristics.test.js — Unit tests for lib/essentia-heuristics.mjs.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');

async function loadHeuristics() {
  return import('../lib/essentia-heuristics.mjs');
}

test('formatKey formats major and minor keys with C Maj fallback', async () => {
  const { formatKey } = await loadHeuristics();
  assert.equal(formatKey(''), 'C Maj');
  assert.equal(formatKey(null, 'minor'), 'C Maj');
  assert.equal(formatKey(undefined, 'major'), 'C Maj');
  assert.equal(formatKey('C#', 'major'), 'C# Maj');
  assert.equal(formatKey('D'), 'D Maj');
  assert.equal(formatKey('A', 'minor'), 'A Min');
  assert.equal(formatKey('F#', 'Minor'), 'F# Min');
  assert.equal(formatKey('Bb', 'MINOR'), 'Bb Min');
});

test('deriveMood classifies party, energy, chill, dark, focus, and uplifting', async () => {
  const { deriveMood } = await loadHeuristics();

  // party: major, 115..135 BPM, highEnergy (0.20..0.26)
  assert.equal(deriveMood({ bpm: 125, scale: 'major', rms: 0.22 }), 'party');
  // party fallback: >125 BPM, major, highEnergy (when >= 138 is energy, so check bpm 136..137)
  assert.equal(deriveMood({ bpm: 136, scale: 'major', rms: 0.22 }), 'party');

  // energy: fast + loud, or extreme loudness >= 120 BPM, or fast minor loud
  assert.equal(deriveMood({ bpm: 140, scale: 'major', rms: 0.22 }), 'energy');
  assert.equal(deriveMood({ bpm: 128, scale: 'major', rms: 0.27 }), 'energy');
  assert.equal(deriveMood({ bpm: 130, scale: 'minor', rms: 0.22 }), 'energy');

  // chill: slow low energy major, or <=105 BPM not highEnergy major
  assert.equal(deriveMood({ bpm: 85, scale: 'major', rms: 0.05 }), 'chill');
  assert.equal(deriveMood({ bpm: 100, scale: 'major', rms: 0.15 }), 'chill');

  // dark: slow (<=95) minor low energy (<0.08)
  assert.equal(deriveMood({ bpm: 85, scale: 'minor', rms: 0.05 }), 'dark');
  assert.equal(deriveMood({ bpm: 95, scale: 'Minor', rms: 0.07 }), 'dark');

  // focus: <=105 minor not highEnergy, mid-tempo midEnergy, fast minor not highEnergy, neutral fallback
  assert.equal(deriveMood({ bpm: 100, scale: 'minor', rms: 0.10 }), 'focus');
  assert.equal(deriveMood({ bpm: 112, scale: 'major', rms: 0.16 }), 'focus');
  assert.equal(deriveMood({ bpm: 140, scale: 'minor', rms: 0.10 }), 'focus');
  assert.equal(deriveMood({ bpm: 110, scale: 'major', rms: 0.05 }), 'focus');

  // uplifting: major 121..135 midEnergy, or >125 major not highEnergy
  assert.equal(deriveMood({ bpm: 128, scale: 'major', rms: 0.15 }), 'uplifting');
  assert.equal(deriveMood({ bpm: 140, scale: 'major', rms: 0.10 }), 'uplifting');
});

test('computeRms computes RMS on constant, zero, empty, and sine Float32Array inputs', async () => {
  const { computeRms } = await loadHeuristics();

  assert.equal(computeRms(new Float32Array(0)), 0);
  assert.equal(computeRms(new Float32Array(100)), 0);

  const constant = new Float32Array(100).fill(0.5);
  assert.ok(Math.abs(computeRms(constant) - 0.5) < 1e-6);

  const negativeConstant = new Float32Array(100).fill(-0.25);
  assert.ok(Math.abs(computeRms(negativeConstant) - 0.25) < 1e-6);

  // 1 second of 440 Hz sine at 44100 Hz, amplitude 0.4 -> RMS ~= 0.4 / sqrt(2)
  const sampleRate = 44100;
  const freq = 440;
  const amp = 0.4;
  const sine = new Float32Array(sampleRate);
  for (let i = 0; i < sampleRate; i++) {
    sine[i] = amp * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  const expected = amp / Math.SQRT2;
  const actual = computeRms(sine);
  assert.ok(Math.abs(actual - expected) < 0.005, `expected ~${expected}, got ${actual}`);
});
