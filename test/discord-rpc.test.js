/**
 * @file discord-rpc.test.js — Unit tests for discord-rpc.js (run with `npm test`).
 *
 * Covers Unix socket trust checking, platform IPC path formatting, binary
 * packet framing, handshake/auth flows (including oversized header rejection),
 * and Rich Presence activity dispatch.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const DiscordIPCClient = require('../discord-rpc');
const { isTrustedSocketPath } = require('../discord-rpc');

const MAX_IPC_PAYLOAD = 1024 * 1024;

/**
 * Create a lightweight mock socket that records written buffers and can emit
 * incoming IPC frames without opening OS pipes or waiting on timeouts.
 * @returns {EventEmitter & {written: Buffer[], destroyed: boolean, write: (chunk: Buffer) => void, destroy: () => void}}
 */
function createMockSocket() {
  const socket = new EventEmitter();
  socket.written = [];
  socket.destroyed = false;
  socket.write = (chunk) => {
    socket.written.push(Buffer.from(chunk));
  };
  socket.destroy = () => {
    socket.destroyed = true;
  };
  return socket;
}

/**
 * Encode a Discord IPC frame with an 8-byte little-endian [op, len] header.
 * @param {number} op - IPC opcode.
 * @param {object} payload - JSON-serializable payload.
 * @returns {Buffer}
 */
function encodeFrame(op, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(8);
  header.writeUInt32LE(op, 0);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

/**
 * Decode a Discord IPC frame captured by createMockSocket().
 * @param {Buffer} buf - Raw frame bytes.
 * @returns {{op: number, len: number, payload: object}}
 */
function decodeFrame(buf) {
  const op = buf.readUInt32LE(0);
  const len = buf.readUInt32LE(4);
  const payload = JSON.parse(buf.toString('utf8', 8, 8 + len));
  return { op, len, payload };
}

test('only a socket owned by this user is trusted', { skip: process.platform === 'win32' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yopdj-ipc-'));
  const sock = path.join(dir, 'discord-ipc-0');
  const plain = path.join(dir, 'discord-ipc-1');
  fs.writeFileSync(plain, 'not a socket');

  const server = net.createServer().listen(sock);
  await new Promise(resolve => server.once('listening', resolve));
  try {
    assert.equal(isTrustedSocketPath(sock), true);
    assert.equal(isTrustedSocketPath(plain), false);
    assert.equal(isTrustedSocketPath(path.join(dir, 'missing')), false);
  } finally {
    server.close();
  }
});

test('getIPCPath(0) returns the expected platform IPC endpoint format', () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  const ipcPath = client.getIPCPath(0);

  if (process.platform === 'win32') {
    assert.equal(ipcPath, '\\\\.\\pipe\\discord-ipc-0');
    assert.equal(client.getIPCPath(3), '\\\\.\\pipe\\discord-ipc-3');
  } else {
    assert.match(ipcPath, /^\/.+\/discord-ipc-0$/);
    assert.ok(!ipcPath.includes('//discord-ipc-0'));
    assert.ok(client.getIPCPath(3).endsWith('/discord-ipc-3'));
  }
});

test('send frames packets with an 8-byte little-endian [op, byteLength] header and UTF-8 JSON', () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = true;

  const payload = { cmd: 'PING', text: 'Café 🎧' };
  client.send(1, payload);

  assert.equal(socket.written.length, 1);
  const frame = socket.written[0];
  const expectedBody = Buffer.from(JSON.stringify(payload), 'utf8');
  assert.equal(frame.readUInt32LE(0), 1);
  assert.equal(frame.readUInt32LE(4), expectedBody.length);
  assert.deepEqual(frame.subarray(8), expectedBody);
  assert.equal(frame.length, 8 + expectedBody.length);
});

test('sendHandshake resolves on READY and sends opcode 0 handshake', async () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  client.clientId = '1234567890';
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = true;

  const promise = client.sendHandshake();
  assert.equal(socket.written.length, 1);
  const sent = decodeFrame(socket.written[0]);
  assert.equal(sent.op, 0);
  assert.deepEqual(sent.payload, { v: 1, client_id: '1234567890' });

  socket.emit('data', encodeFrame(1, { evt: 'READY', data: {} }));
  await promise;
  assert.equal(socket.listenerCount('data'), 0);
});

test('sendHandshake rejects on ERROR response', async () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  client.clientId = 'bad-id';
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = true;

  const promise = client.sendHandshake();
  socket.emit('data', encodeFrame(1, { evt: 'ERROR', data: { message: 'Invalid Client ID' } }));

  await assert.rejects(promise, /Handshake error: Invalid Client ID/);
  assert.equal(socket.listenerCount('data'), 0);
});

test('sendHandshake rejects immediately when header length exceeds MAX_IPC_PAYLOAD', async () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  client.clientId = '1234567890';
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = true;

  const promise = client.sendHandshake();
  const oversizedHeader = Buffer.alloc(8);
  oversizedHeader.writeUInt32LE(1, 0);
  oversizedHeader.writeUInt32LE(MAX_IPC_PAYLOAD + 1, 4);
  socket.emit('data', oversizedHeader);

  await assert.rejects(promise, /IPC packet exceeds maximum allowed size/);
  assert.equal(socket.listenerCount('data'), 0);
});

test('authenticate resolves on AUTHENTICATE success and sends nonce + access_token', async () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  client.accessToken = 'token-abc';
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = true;

  const promise = client.authenticate();
  assert.equal(socket.written.length, 1);
  const sent = decodeFrame(socket.written[0]);
  assert.equal(sent.op, 1);
  assert.equal(sent.payload.cmd, 'AUTHENTICATE');
  assert.deepEqual(sent.payload.args, { access_token: 'token-abc' });
  assert.equal(typeof sent.payload.nonce, 'string');
  assert.ok(sent.payload.nonce.length > 0);

  socket.emit('data', encodeFrame(1, { cmd: 'AUTHENTICATE', data: { user: { username: 'dj' } } }));
  await promise;
  assert.equal(socket.listenerCount('data'), 0);
});

test('authenticate rejects when cmd is AUTHENTICATE and evt is ERROR', async () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  client.accessToken = 'expired-token';
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = true;

  const promise = client.authenticate();
  socket.emit('data', encodeFrame(1, {
    cmd: 'AUTHENTICATE',
    evt: 'ERROR',
    data: { message: 'Invalid token' }
  }));

  await assert.rejects(promise, /Authentication failed: Invalid token/);
  assert.equal(socket.listenerCount('data'), 0);
});

test('authenticate rejects immediately when header length exceeds MAX_IPC_PAYLOAD', async () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  client.accessToken = 'token-abc';
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = true;

  const promise = client.authenticate();
  const oversizedHeader = Buffer.alloc(8);
  oversizedHeader.writeUInt32LE(1, 0);
  oversizedHeader.writeUInt32LE(MAX_IPC_PAYLOAD + 1, 4);
  socket.emit('data', oversizedHeader);

  await assert.rejects(promise, /IPC packet exceeds maximum allowed size/);
  assert.equal(socket.listenerCount('data'), 0);
});

test('setActivity sends SET_ACTIVITY with pid and activity when connected, and is a no-op when disconnected', () => {
  const client = new DiscordIPCClient({ logger: () => {} });
  const socket = createMockSocket();
  client.socket = socket;
  client.connected = false;

  const activity = { details: 'Test Track', state: 'Test Artist' };
  client.setActivity(activity);
  assert.equal(socket.written.length, 0);

  client.connected = true;
  client.setActivity(activity);
  assert.equal(socket.written.length, 1);

  const sent = decodeFrame(socket.written[0]);
  assert.equal(sent.op, 1);
  assert.equal(sent.payload.cmd, 'SET_ACTIVITY');
  assert.deepEqual(sent.payload.args, { pid: process.pid, activity });
  assert.equal(typeof sent.payload.nonce, 'string');
  assert.ok(sent.payload.nonce.length > 0);
});
