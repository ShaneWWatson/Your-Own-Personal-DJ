/**
 * Unit tests for the Discord IPC socket trust check (run with `npm test`).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { isTrustedSocketPath } = require('../discord-rpc');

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
