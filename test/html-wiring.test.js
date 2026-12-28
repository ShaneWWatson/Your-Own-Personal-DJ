/**
 * @file html-wiring.test.js — Static wiring checks across HTML, renderers, worker, preload, and main.
 *
 * Verifies DOM element IDs, script/module import paths, window.api surface,
 * and IPC channel registration without launching Electron.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

/**
 * Read a UTF-8 file relative to the repository root.
 * @param {string} relPath - Repo-relative file path.
 * @returns {string}
 */
function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

/**
 * Extract all HTML id attribute values from markup.
 * @param {string} html - HTML document source.
 * @returns {Set<string>}
 */
function extractHtmlIds(html) {
  return new Set([...html.matchAll(/\bid\s*=\s*['"]([^'"]+)['"]/g)].map(m => m[1]));
}

/**
 * Extract unique string-literal IDs passed to document.getElementById().
 * @param {string} jsSource - Renderer JavaScript source.
 * @returns {string[]}
 */
function extractGetElementByIdCalls(jsSource) {
  return [...new Set([...jsSource.matchAll(/document\.getElementById\(\s*['"]([^'"]+)['"]\s*\)/g)].map(m => m[1]))];
}

/**
 * Extract script src attributes from HTML markup.
 * @param {string} html - HTML document source.
 * @returns {string[]}
 */
function extractScriptSrcs(html) {
  return [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*['"]([^'"]+)['"]/gi)].map(m => m[1]);
}

/**
 * Extract relative ES module import specifiers from JavaScript source.
 * @param {string} jsSource - Module JavaScript source.
 * @returns {string[]}
 */
function extractRelativeImports(jsSource) {
  const withoutComments = jsSource
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  return [...withoutComments.matchAll(/\bimport\s+[\s\S]*?\s+from\s+['"](\.[^'"]+)['"]/g)].map(m => m[1]);
}

/**
 * Extract top-level property names exposed via contextBridge.exposeInMainWorld('api', { ... }).
 * @param {string} preloadSource - preload.js source.
 * @returns {Set<string>}
 */
function extractPreloadApiKeys(preloadSource) {
  const marker = /contextBridge\.exposeInMainWorld\(\s*['"]api['"]\s*,\s*\{/.exec(preloadSource);
  assert.ok(marker, 'Could not locate contextBridge.exposeInMainWorld(\'api\', { ... }) in preload.js');

  const start = marker.index + marker[0].length - 1;
  let depth = 0;
  let end = -1;
  for (let i = start; i < preloadSource.length; i++) {
    if (preloadSource[i] === '{') depth++;
    else if (preloadSource[i] === '}') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  assert.ok(end > start, 'Unbalanced braces in preload.js api object');

  const body = preloadSource
    .slice(start + 1, end)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

  const keys = new Set();
  let innerDepth = 0;
  for (const line of body.split(/\r?\n/)) {
    if (innerDepth === 0) {
      const m = /^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:/.exec(line);
      if (m) keys.add(m[1]);
    }
    for (const ch of line) {
      if (ch === '{') innerDepth++;
      else if (ch === '}') innerDepth--;
    }
  }
  return keys;
}

/**
 * Extract unique window.api.<name> property references from renderer source.
 * @param {string} jsSource - Renderer JavaScript source.
 * @returns {string[]}
 */
function extractWindowApiRefs(jsSource) {
  return [...new Set([...jsSource.matchAll(/window\.api\.([A-Za-z_$][A-Za-z0-9_$]*)/g)].map(m => m[1]))];
}

test('every document.getElementById target in renderer.js exists in index.html', () => {
  const indexIds = extractHtmlIds(readRepoFile('index.html'));
  const refs = extractGetElementByIdCalls(readRepoFile('renderer.js'));

  assert.ok(refs.length > 0, 'Expected renderer.js to call document.getElementById');
  const missing = refs.filter(id => !indexIds.has(id));
  assert.deepEqual(missing, [], `Missing IDs in index.html: ${missing.join(', ')}`);
});

test('every document.getElementById target in audio-renderer.js exists in audio.html', () => {
  const audioIds = extractHtmlIds(readRepoFile('audio.html'));
  const refs = extractGetElementByIdCalls(readRepoFile('audio-renderer.js'));

  assert.ok(refs.length > 0, 'Expected audio-renderer.js to call document.getElementById');
  const missing = refs.filter(id => !audioIds.has(id));
  assert.deepEqual(missing, [], `Missing IDs in audio.html: ${missing.join(', ')}`);
});

test('every script src in index.html and audio.html resolves to an existing file', () => {
  for (const htmlFile of ['index.html', 'audio.html']) {
    const srcs = extractScriptSrcs(readRepoFile(htmlFile));
    assert.ok(srcs.length > 0, `Expected <script src> entries in ${htmlFile}`);
    for (const src of srcs) {
      const cleanSrc = src.split(/[?#]/, 1)[0];
      const absPath = path.resolve(ROOT, cleanSrc);
      assert.ok(fs.existsSync(absPath), `${htmlFile} references missing script: ${src}`);
    }
  }
});

test('every relative import in audio-analysis-worker.js and audio-decode-worker.mjs resolves to an existing file', () => {
  for (const workerFile of ['audio-analysis-worker.js', 'audio-decode-worker.mjs']) {
    const imports = extractRelativeImports(readRepoFile(workerFile));
    assert.ok(imports.length > 0, `Expected relative imports in ${workerFile}`);
    for (const spec of imports) {
      const absPath = path.resolve(ROOT, spec);
      assert.ok(fs.existsSync(absPath), `${workerFile} imports missing file: ${spec}`);
    }
  }
});

test('every window.api reference in renderers is exposed in preload.js', () => {
  const apiKeys = extractPreloadApiKeys(readRepoFile('preload.js'));
  assert.ok(apiKeys.size > 0, 'Expected exposed keys in preload.js');

  for (const rendererFile of ['renderer.js', 'audio-renderer.js']) {
    const refs = extractWindowApiRefs(readRepoFile(rendererFile));
    assert.ok(refs.length > 0, `Expected window.api references in ${rendererFile}`);
    const missing = refs.filter(name => !apiKeys.has(name));
    assert.deepEqual(missing, [], `${rendererFile} uses unexposed window.api keys: ${missing.join(', ')}`);
  }
});

test('every IPC channel in preload.js has a matching handler or sender in main.js', () => {
  const preloadJs = readRepoFile('preload.js');
  const mainJs = readRepoFile('main.js');

  const invokeOrSendChannels = [
    ...new Set([...preloadJs.matchAll(/ipcRenderer\.(?:invoke|send)\(\s*['"]([^'"]+)['"]/g)].map(m => m[1]))
  ];
  const onChannels = [
    ...new Set([...preloadJs.matchAll(/ipcRenderer\.on\(\s*['"]([^'"]+)['"]/g)].map(m => m[1]))
  ];

  const mainHandlers = new Set(
    [...mainJs.matchAll(/ipcMain\.(?:handle|on)\(\s*['"]([^'"]+)['"]/g)].map(m => m[1])
  );
  const mainSenders = new Set(
    [...mainJs.matchAll(/\.send\(\s*['"]([^'"]+)['"]/g)].map(m => m[1])
  );

  assert.ok(invokeOrSendChannels.length > 0, 'Expected ipcRenderer.invoke/send channels in preload.js');
  assert.ok(onChannels.length > 0, 'Expected ipcRenderer.on channels in preload.js');

  const unhandled = invokeOrSendChannels.filter(ch => !mainHandlers.has(ch));
  const unsent = onChannels.filter(ch => !mainSenders.has(ch));

  assert.deepEqual(unhandled, [], `preload.js invoke/send channels missing ipcMain handler: ${unhandled.join(', ')}`);
  assert.deepEqual(unsent, [], `preload.js on channels missing sender in main.js: ${unsent.join(', ')}`);
});

test('HTML pages enforce strict CSP without unsafe-inline styles or inline style attributes', () => {
  for (const htmlFile of ['index.html', 'audio.html']) {
    const html = readRepoFile(htmlFile);
    assert.equal(html.includes("'unsafe-inline'"), false, `${htmlFile} CSP should not allow 'unsafe-inline'`);
    assert.equal(/\sstyle\s*=/i.test(html), false, `${htmlFile} should not contain inline style= attributes`);
  }
});
