/**
 * @file audio-decode-worker.mjs — Bounded FFmpeg WebAssembly audio decode worker.
 *
 * Decode only the PCM windows needed by background analysis. This worker is
 * disposable: the renderer terminates it on completion, failure or timeout.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
import createFFmpeg from './node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js';

const MiB = 1024 * 1024;
const SAMPLE_RATE = 44100;
const MAX_HEAP_BYTES = 128 * MiB;
const WASM_PAGE_BYTES = 65536;

// The pinned single-thread core grows its heap through this JS method.
// Keep the guard in this dedicated worker, away from the Essentia runtime.
const growMemory = WebAssembly.Memory.prototype.grow;
WebAssembly.Memory.prototype.grow = function (pages) {
  if (this.buffer.byteLength + pages * WASM_PAGE_BYTES > MAX_HEAP_BYTES) {
    throw new RangeError('Audio analysis memory budget exceeded');
  }
  return growMemory.call(this, pages);
};

async function readAudio(url, maxBytes) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Fetch failed with status ${response.status}`);
  // The app-media handler supplies a size. Bound actual reads too, in case
  // the file changes after the handler stats it.
  const size = Number(response.headers.get('content-length'));
  if (size > maxBytes) throw new Error('File too large for audio analysis');
  if (!Number.isSafeInteger(size) || size <= 0 || !response.body) {
    throw new Error('Missing audio file size or data');
  }

  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > size - offset) throw new Error('Audio file size changed during analysis');
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== size) throw new Error('Audio file size changed during analysis');
    return bytes;
  } finally {
    await reader.cancel();
  }
}

async function decodeWindow(core, seconds, { tail = false, firstChannel = false } = {}) {
  const maxBytes = SAMPLE_RATE * seconds * Float32Array.BYTES_PER_ELEMENT;
  const output = '/window.f32';
  const status = await core.exec(
    '-loglevel', 'error', '-max_alloc', String(16 * MiB),
    '-protocol_whitelist', 'file', '-format_whitelist', 'aac,asf,flac,mov,mp3,ogg,wav',
    '-max_streams', '16',
    ...(tail ? ['-sseof', '-16'] : []),
    '-i', '/input', '-map', '0:a:0',
    ...(firstChannel ? ['-af', 'pan=mono|c0=c0'] : []),
    '-t', String(seconds), '-fs', String(maxBytes),
    '-ac', '1', '-ar', String(SAMPLE_RATE), '-c:a', 'pcm_f32le', '-f', 'f32le', output
  );
  if (status !== 0) throw new Error('Audio analysis could not read this format or track');

  const size = core.FS.stat(output).size;
  // If the end seek was inaccurate or unavailable, discard a tail that
  // reached the output cap instead of treating its cutoff as the actual end.
  if (tail && size >= maxBytes) return null;
  if (!size || size > maxBytes || size % Float32Array.BYTES_PER_ELEMENT) {
    throw new Error('Invalid audio analysis sample count');
  }
  const samples = new Float32Array(core.FS.readFile(output).buffer);
  core.FS.unlink(output);
  return samples;
}

self.onmessage = async ({ data: { url, fallback } }) => {
  try {
    const bytes = await readAudio(url, (fallback ? 256 : 100) * MiB);
    const core = await createFFmpeg();
    core.FS.writeFile('/input', bytes, { canOwn: true });
    const samples = await decodeWindow(core, fallback ? 30 : 90, { firstChannel: fallback });

    let endingSamples = null;
    if (!fallback) {
      core.reset();
      // Allow one second of tolerance for formats with estimated durations.
      // An unavailable ending must not discard successful opening analysis.
      try { endingSamples = await decodeWindow(core, 17, { tail: true }); } catch { /* optional */ }
    }

    postMessage({ samples, sampleRate: SAMPLE_RATE, endingSamples },
      endingSamples ? [samples.buffer, endingSamples.buffer] : [samples.buffer]);
  } catch (err) {
    postMessage({ error: err.message });
  }
};
