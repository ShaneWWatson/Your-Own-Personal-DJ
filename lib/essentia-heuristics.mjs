/**
 * @file lib/essentia-heuristics.mjs — Pure key formatting, provisional mood
 * derivation, and RMS loudness helpers used by `audio-analysis-worker.js`.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version. See the LICENSE file for details.
 */

/**
 * Map an Essentia key + scale pair to the app's display format,
 * e.g. `"C# Maj"` or `"A Min"`.
 * @param {string} key - Root pitch class from Essentia KeyExtractor.
 * @param {string} [scale] - Scale name (e.g. `'major'` or `'minor'`).
 * @returns {string} Formatted key string, defaulting to `'C Maj'`.
 */
export function formatKey(key, scale) {
  if (!key) return 'C Maj';
  const suffix = (scale && scale.toLowerCase() === 'minor') ? 'Min' : 'Maj';
  return `${key} ${suffix}`;
}

/**
 * Derive a mood tag from grounded audio features. Keeps the vocabulary
 * aligned with the app's selectable moods (`chill` / `focus` / `energy` /
 * `party` / `uplifting`) plus `dark`, so the heuristic scorer still works.
 * Note: `'uplifting'` is ultimately a lyric/feel judgment (see the Lyric Mood
 * AI); the tag emitted here is only a provisional, soft sonic hint.
 * @param {object} opts - Extracted audio features.
 * @param {number} opts.bpm - Track tempo in beats per minute.
 * @param {string} [opts.scale] - Musical scale (`'major'` or `'minor'`).
 * @param {number} opts.rms - Root-mean-square loudness proxy (roughly `0..1`).
 * @returns {string} Derived mood tag.
 */
export function deriveMood({ bpm, scale, rms }) {
  const isMinor = scale && scale.toLowerCase() === 'minor';
  // rms is roughly 0..1 perceived loudness/energy of the signal.
  const extremeEnergy = rms >= 0.26; // Wall-of-sound level
  const highEnergy = rms >= 0.20;    // Driving rock/dance level
  const midEnergy = rms >= 0.13;     // Standard pop/rock level
  const lowEnergy = rms < 0.08;      // Quiet/Acoustic level

  // Party Vibes: Major, steady driving energy, danceable tempo
  if (!isMinor && bpm >= 115 && bpm <= 135 && highEnergy && !extremeEnergy) {
    return 'party';
  }

  // High Energy: Requires BOTH high speed and high volume, OR extreme volume
  // This prevents power ballads (mid-tempo, loud) from being called "Energy"
  if (bpm >= 138 && highEnergy) {
    return 'energy';
  }

  if (extremeEnergy && bpm >= 120) {
    return 'energy';
  }

  // Chill: Low energy or very slow
  if (bpm <= 95 && lowEnergy) {
    return isMinor ? 'dark' : 'chill';
  }
  if (bpm <= 105 && !highEnergy) {
    return isMinor ? 'focus' : 'chill';
  }

  // Focus: Steady mid-tempo, controlled volume (most ballads fall here now)
  // We strictly limit Focus to tracks that are not too fast or too loud.
  if (bpm >= 90 && bpm <= 120 && midEnergy && !highEnergy) {
    return 'focus';
  }

  // Uplifting: a PROVISIONAL guess only. True "uplifting" depends on lyrics and
  // overall feel (judged by the Lyric Mood AI), not sonics — so this tag is just
  // a soft scoring hint for bright major-key mid-tempo songs, never a mood gate.
  if (!isMinor && bpm >= 100 && bpm <= 135 && midEnergy) {
    return 'uplifting';
  }

  // Fallback for everything else.
  // If it's fast, it can be energy/party — but ONLY if there's real loudness
  // behind the tempo. A fast-but-quiet track (e.g. an up-tempo choir piece at
  // 140 BPM) isn't a banger, so don't dump it into party/energy by default.
  if (bpm > 125) {
    if (highEnergy) {
      return isMinor ? 'energy' : 'party';
    }
    // Fast but not loud: bright major reads as uplifting, minor as neutral focus.
    return isMinor ? 'focus' : 'uplifting';
  }

  // Don't blanket-label leftover major-key tracks "uplifting" — that overstates
  // a feel the audio can't confirm. 'focus' is the honest neutral default.
  return 'focus';
}

/**
 * Compute an average loudness proxy (RMS) directly from mono PCM samples
 * using a stride of 10 samples for high-fidelity estimation.
 * @param {Float32Array} samples - Mono PCM audio samples.
 * @returns {number} Root-mean-square amplitude (`0` for an empty array).
 */
export function computeRms(samples) {
  let sumSq = 0;
  // Increase sampling density for better accuracy.
  // Stride of 10 samples (instead of 500k) provides high-fidelity loudness estimation.
  const stride = 10;
  let n = 0;
  for (let i = 0; i < samples.length; i += stride) {
    sumSq += samples[i] * samples[i];
    n++;
  }
  return Math.sqrt(sumSq / (n || 1));
}
