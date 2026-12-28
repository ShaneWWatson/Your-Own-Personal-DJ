/**
 * @file test/credential-storage.test.js — Unit tests for fail-closed credential encryption.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const mainPath = path.resolve(__dirname, '../main.js');
const mainSource = fs.readFileSync(mainPath, 'utf8');
const requireFromMain = createRequire(mainPath);
const trustedEvent = { senderFrame: { url: 'app-media://app/index.html' } };

function loadMain(t, safeStorage) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dj-credentials-'));
  t.after(() => fs.rmSync(tempDir, { recursive: true, force: true }));
  const handlers = new Map();
  const electron = {
    app: {
      getPath: () => tempDir,
      setPath() {},
      on() {},
      // Run the real config loaders on demand without starting windows.
      whenReady: () => new Promise(() => {}),
    },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
    protocol: { registerSchemesAsPrivileged() {} },
    safeStorage,
  };
  const context = vm.createContext({
    require(id) {
      if (id === 'electron') return electron;
      if (id === 'fs') return { ...fs, appendFile() {} };
      if (['music-metadata', 'node-id3', '@anthropic-ai/sdk'].includes(id)) return {};
      return requireFromMain(id);
    },
    process: { platform: 'linux', env: {}, on() {} },
    __dirname: path.dirname(mainPath),
    Buffer,
  });
  vm.runInContext(mainSource, context, { filename: mainPath });
  return {
    invoke: (name, config) => handlers.get(name)(trustedEvent, config),
    migrate: () => vm.runInContext('loadAiConfig(); loadDiscordConfig(); loadLastfmConfig();', context),
    configPath: name => path.join(tempDir, 'YourOwnPersonalDJ', `${name}-config.json`),
  };
}

const cases = [
  ['ai', { provider: 'anthropic', apiKey: 'test-api-key' }, ['apiKey']],
  ['discord', { clientSecret: 'test-client-secret' }, ['clientSecret', 'accessToken', 'refreshToken']],
  ['lastfm', { apiSecret: 'test-api-secret' }, ['apiSecret', 'sessionKey']],
];

for (const [name, config, secretFields] of cases) {
  test(`${name} reports failed credential saves and preserves the file`, async t => {
    let available = true;
    let backend = 'gnome_libsecret';
    let failEncryption = false;
    const main = loadMain(t, {
      isEncryptionAvailable: () => available,
      getSelectedStorageBackend: () => backend,
      encryptString: () => {
        if (failEncryption) throw new Error('native error details');
        return Buffer.from('mock ciphertext');
      },
    });
    const target = main.configPath(name);
    const channel = `${name}-set-config`;
    assert.equal((await main.invoke(channel, config)).ok, true);
    const before = fs.readFileSync(target, 'utf8');
    assert.match(JSON.parse(before)[secretFields[0]], /^encv1:/);

    const replacement = { ...config, [secretFields[0]]: 'replacement-secret' };
    for (const state of [
      [false, 'gnome_libsecret', false],
      [true, 'basic_text', false],
      [true, 'gnome_libsecret', true],
    ]) {
      [available, backend, failEncryption] = state;
      const result = await main.invoke(channel, replacement);
      assert.equal(result.ok, false);
      assert.match(result.error, /Could not encrypt credentials/);
      assert.equal(fs.readFileSync(target, 'utf8'), before);
    }
    fs.unlinkSync(target);
    assert.equal((await main.invoke(channel, replacement)).ok, false);
    assert.equal(fs.existsSync(target), false);
  });
}

test('legacy migration preserves files when encryption fails and encrypts every secret on retry', t => {
  let failEncryption = true;
  const main = loadMain(t, {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: value => {
      if (failEncryption && value === 'legacy-final-secret') throw new Error('cannot encrypt');
      return Buffer.from('mock ciphertext');
    },
  });
  const fixtures = cases.map(([name, config, fields]) => {
    const file = main.configPath(name);
    const raw = { ...config };
    for (const field of fields) raw[field] = 'legacy-secret';
    raw[fields.at(-1)] = 'legacy-final-secret';
    const original = JSON.stringify(raw);
    fs.writeFileSync(file, original);
    return { file, fields, original };
  });

  main.migrate();
  for (const { file, original } of fixtures) assert.equal(fs.readFileSync(file, 'utf8'), original);

  failEncryption = false;
  main.migrate();
  for (const { file, fields } of fixtures) {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const field of fields) assert.match(saved[field], /^encv1:/);
  }
});
