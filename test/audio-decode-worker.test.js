/**
 * @file test/audio-decode-worker.test.js — Unit tests for bounded FFmpeg audio decoding.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const assert = require('node:assert/strict');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { pathToFileURL } = require('node:url');
const { Worker } = require('node:worker_threads');

const workerUrl = pathToFileURL(resolve(__dirname, '../audio-decode-worker.mjs')).href;

function makeAudio() {
  const rate = 8000;
  const dataSize = 110 * rate * 2;
  const file = Buffer.alloc(44 + dataSize);
  file.write('RIFF', 0);
  file.writeUInt32LE(file.length - 8, 4);
  file.write('WAVEfmt ', 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20); // PCM
  file.writeUInt16LE(1, 22); // Mono
  file.writeUInt32LE(rate, 24);
  file.writeUInt32LE(rate * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write('data', 36);
  file.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < 110 * rate; i++) {
    const amplitude = i < 100 * rate ? 3000 : 12000;
    file.writeInt16LE(Math.round(amplitude * Math.sin(i * Math.PI / 10)), 44 + 2 * i);
  }
  return file;
}

async function decode({ file, fallback = false, size = file.byteLength }) {
  // Load the actual worker and WASM core; stand in for Electron's protocol
  // handler with a response carrying the same size header.
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    globalThis.self = globalThis;
    globalThis.postMessage = (reply, transfer) => parentPort.postMessage(reply, transfer);
    globalThis.fetch = async () => new Response(workerData.file, {
      headers: { 'content-length': String(workerData.size) }
    });
    import(workerData.workerUrl).then(() =>
      self.onmessage({ data: { url: 'app-media://fixture/test.wav', fallback: workerData.fallback } })
    ).catch(error => { throw error; });
  `, { eval: true, workerData: { workerUrl, file, fallback, size } });
  try {
    return await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', code => reject(new Error(`Decoder exited before sending a result (${code})`)));
    });
  } finally {
    await worker.terminate();
  }
}

test('analysis keeps the opening and the actual end of a longer track', async () => {
  const { samples, endingSamples, sampleRate, error } = await decode({ file: makeAudio() });
  assert.equal(error, undefined);
  assert.equal(sampleRate, 44100);
  assert.equal(samples.length, 90 * sampleRate);
  assert.equal(endingSamples.length, 16 * sampleRate);
  const peak = array => array.reduce((max, value) => Math.max(max, Math.abs(value)), 0);
  assert.ok(peak(samples) < 0.12);
  assert.ok(peak(endingSamples) > 0.30);
});

test('transient analysis keeps only the first 30 seconds', async () => {
  const { samples, endingSamples, sampleRate, error } = await decode({ file: makeAudio(), fallback: true });
  assert.equal(error, undefined);
  assert.equal(samples.length, 30 * sampleRate);
  assert.equal(endingSamples, null);
});

test('analysis rejects oversized or mismatched input before opening the decoder', async () => {
  const file = Buffer.alloc(32);
  for (const [fallback, limitMiB] of [[false, 100], [true, 256]]) {
    const { error } = await decode({ file, fallback, size: limitMiB * 1024 * 1024 + 1 });
    assert.match(error, /too large/);
  }
  const { error } = await decode({ file, size: file.length - 1 });
  assert.match(error, /size changed/);
});
