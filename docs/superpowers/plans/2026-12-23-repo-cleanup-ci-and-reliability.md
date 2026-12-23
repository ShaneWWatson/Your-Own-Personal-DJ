# Repo Cleanup, Cross-Platform CI, and Reliability Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clean up repository leftovers, extract pure bug-prone logic into zero-dependency testable `lib/` modules, fix all confirmed bugs and Windows test failures, expand `node:test` coverage, deduplicate packaging, and upgrade CI to run across Linux, Windows, and macOS plus a Windows build workflow.

**Architecture:** Keep the zero-bundler Electron architecture intact. Dual-environment CommonJS + browser-global modules under `lib/` (`metadata.js`, `dj-engine.js`, `audio-math.js`) mirror `media-url.js`, `lib/mp3-health.js` uses CommonJS for `main.js`, and `lib/essentia-heuristics.mjs` uses ESM for `audio-analysis-worker.js`.

**Tech Stack:** Electron 45, Node.js `>=22.12.0` (`node:test`, `node:assert/strict`), ESLint 10 (`--max-warnings=0`), `@electron/packager` 20, GitHub Actions (`@v7`).

**Spec:** [2026-12-23-repo-cleanup-ci-and-reliability-design.md](../specs/2026-12-23-repo-cleanup-ci-and-reliability-design.md)

## Global Constraints

- Node.js `>=22.12.0` (`node:test`, `node:assert/strict`); zero new runtime or dev npm dependencies.
- Zero bundler: CommonJS in `main.js`, `lib/mp3-health.js`, `scripts/*.js`; dual CommonJS/browser-global in `lib/metadata.js`, `lib/dj-engine.js`, `lib/audio-math.js`; ES module in `audio-analysis-worker.js` and `lib/essentia-heuristics.mjs`.
- `lib/` MUST be included in Electron ASAR (never added to `--ignore`); dev files (`.github/`, `.vscode/`, `.env`, `.editorconfig`, `.gitattributes`, `eslint.config.mjs`, `docs/`, `scripts/`, `test/`, `icon.icns`, `debug.log`, `*.bak*`, `/node_modules/@node-llama-cpp/[^/]*-cuda`) MUST remain ignored.
- Electron security posture (`contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, explicit `preload.js` allowlist, `app-media://` restrictions, `folder-access.js`, `safeStorage`, loopback OAuth + `state`) must never be weakened.
- Every new JS file starts with an `@file` header and `@license AGPL-3.0-or-later` notice, plus JSDoc (`@param`, `@returns`) on non-obvious functions.
- `npm run lint` (`eslint . --max-warnings=0`) must pass with 0 errors and 0 warnings; `npm test` must pass 100% on Linux, Windows, and macOS.
- Do NOT prune existing local or remote git branches.

## Review Focus

- Decimal/annotated BPM tags (`"128.7"`, `"~128.4"`, `"128 BPM"`, `"19.4"`, `"300.4"`) and inclusive ReplayGain bounds (`-51`, `51`, `-51.1`) -> pinned in Task 2 (`test/metadata.test.js`).
- Random `0xFF 0xFB` sync-like bytes embedded in mid-stream MP3 garbage must not fool `isSolidFrameChain` / `rebuildMp3Buffer` -> pinned in Task 3 (`test/mp3-health.test.js`).
- Truncated/corrupt base64 album art and non-image payloads in `isAlbumArtValid` / `sanitizeLibraryTrack` -> pinned in Task 4 (`test/dj-engine.test.js`).
- Negative `(currentTimeOut - currentOffset)` wraparound in `computeBeatAlignedCue` must yield a cue in `[0, T_beat_in)` -> pinned in Task 5 (`test/audio-math.test.js`).
- Oversized Discord IPC packet headers (`> MAX_IPC_PAYLOAD`, 1 MB) must reject without buffering unbounded memory -> pinned in Task 7 (`test/discord-rpc.test.js`).

## File Structure

| File | Action | Responsibility |
|---|---|---|
| `ai-worker.js`, `hftest.json`, `LICENSES.chromium.html`, `.hintrc` | Delete | Remove untracked v1 leftovers and unused webhint stub |
| `package.json`, `eslint.config.mjs` | Modify | Strict `--max-warnings=0` lint, env configs for `lib/` and `scripts/`, single-entrypoint build scripts |
| `lib/metadata.js` | Create | Shared BPM/key/genre/ReplayGain/lyrics sanitization, `escapeHtml`, `sanitizeImageMime`, `markdownToLibrary` |
| `lib/mp3-health.js` | Create | MPEG frame header parser, structure analyzer, container magic check, pure `rebuildMp3Buffer` |
| `lib/dj-engine.js` | Create | Sonic DNA profiles, custom-mood routing, crisis patterns, mood match, heuristic scoring, cold-ending/art/ID3v2 helpers |
| `lib/audio-math.js` | Create | Normalization gain curve, tempo match rate, beat-aligned cue math |
| `lib/essentia-heuristics.mjs` | Create | ESM `formatKey`, `deriveMood`, `computeRms` for `audio-analysis-worker.js` |
| `main.js`, `renderer.js`, `audio-renderer.js`, `audio-analysis-worker.js`, `index.html`, `audio.html` | Modify | Wire `lib/` modules and fix all confirmed runtime/security bugs |
| `scripts/package-app.js` | Create | Single canonical `IGNORE_PATTERNS` and `@electron/packager` runner for `win`, `mac`, `mac-intel`, `linux` |
| `test/*.test.js` | Modify/Create | Fix Windows test failures; add unit tests for all `lib/` modules, `lastfm.js`, `discord-rpc.js`, `package-app.js`, and HTML/IPC wiring |
| `.github/workflows/ci.yml`, `build-windows.yml`, `build-linux.yml`, `build-macos.yml` | Modify/Create | 3-OS CI matrix + audit; add Windows build workflow; add `lib/**` triggers and `concurrency` |
| `README.md`, `CHANGELOG.md` | Modify | Update Project Structure tree and `[Unreleased]` entries |

---

### Task 1: Repo Leftovers Cleanup, Strict ESLint Config, and Windows Test Fixes

**Files:**
- Delete: `ai-worker.js`, `hftest.json`, `LICENSES.chromium.html`, `.hintrc`
- Modify: `package.json`, `eslint.config.mjs`, `test/folder-access.test.js`, `test/media-url.test.js`

**Interfaces:**
- Consumes: `folder-access.js` (`createFolderAccess`, `isInside`), `media-url.js` (`mediaUrlForPath`, `artUrlForPath`, `parseMediaUrl`).
- Produces: Clean working tree, strict `npm run lint` (`eslint . --max-warnings=0`), and 100% passing `npm test` on Windows/macOS/Linux.

- [ ] **Step 1: Delete untracked leftovers and `.hintrc`**

Remove `ai-worker.js`, `hftest.json`, `LICENSES.chromium.html` (keeping `LICENSES_chromium.html`), and `.hintrc`.

- [ ] **Step 2: Update `package.json` and `eslint.config.mjs`**

In `package.json`, change `"lint"` to `"eslint . --max-warnings=0"`.
In `eslint.config.mjs`, add `scripts/**/*.js` and `lib/*.js` (CommonJS/dual globals `module: 'writable'`, `require: 'readonly'`, `Buffer: 'readonly'`, `atob: 'readonly'`) and `lib/*.mjs` (`sourceType: 'module'`, `Float32Array: 'readonly'`, `Math: 'readonly'`).

- [ ] **Step 3: Fix `test/folder-access.test.js` for Windows**

In `test/folder-access.test.js`, update the four `createFolderAccess(store, 'linux')` calls that operate on real `os.tmpdir()` paths (`first sync after upgrade...`, `later syncs reject...`, `picked folders are allowed...`, `upgrade adoption skips...`) to pass `process.platform`, and use `path.parse(dir).root` instead of `'/'` in the root-skipping test. Keep explicit `'win32'`, `'linux'`, `'darwin'` assertions for pure `isInside(...)`.

- [ ] **Step 4: Fix `test/media-url.test.js` for Windows**

In `test/media-url.test.js`, replace `pathToFileURL('/home/user/Your Own Personal DJ/index.html')` with `'app-media:///home/user/Your%20Own%20Personal%20DJ/index.html'` so Windows does not prepend `D:`, and add a Windows app-page URL assertion (`app-media:///C:/Program%20Files/YOPDJ/index.html` -> `'C:/Program Files/YOPDJ/index.html'`).

- [ ] **Step 5: Verify lint and tests pass on Windows**

Run: `npm run lint; npm test`
Expected: `eslint . --max-warnings=0` exits 0; `node --test "test/**/*.test.js"` reports 0 failures.

- [ ] **Step 6: Commit**

```bash
git rm .hintrc && git add package.json eslint.config.mjs test/folder-access.test.js test/media-url.test.js
git commit -m "chore: clean up leftovers, enforce zero-warning lint, and fix Windows tests"
```

---

### Task 2: Extract `lib/metadata.js`, Fix `normalizeBpm`, and Wire Main/Renderer

**Files:**
- Create: `lib/metadata.js`
- Test: `test/metadata.test.js`
- Modify: `main.js`, `index.html`, `renderer.js`, `eslint.config.mjs`

**Interfaces:**
- Produces (`lib/metadata.js`, dual CommonJS + browser global):
  - `NON_MUSIC_GENRES: string[]`
  - `escapeHtml(str: unknown): string`
  - `sanitizeText(val: unknown, fallback?: string): string`
  - `cleanGenre(val: unknown): string`
  - `normalizeBpm(val: unknown): number | null`
  - `normalizeKey(val: unknown): string | null`
  - `sanitizeImageMime(rawFormat: unknown): string`
  - `parseReplaygainDb(val: unknown): number | null`
  - `parseReplaygainPeak(val: unknown): number | null`
  - `findReplaygainNativeTag(metadata: object, descKey: string): unknown`
  - `findNativeTag(metadata: object, tagId: string): unknown`
  - `normalizeLyricsValue(value: unknown): string | null`
  - `markdownToLibrary(mdString: string): { folders: string[], library: object[] }`

- [ ] **Step 1: Write failing tests in `test/metadata.test.js`**

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  escapeHtml, sanitizeText, cleanGenre, normalizeBpm, normalizeKey,
  sanitizeImageMime, parseReplaygainDb, parseReplaygainPeak,
  findReplaygainNativeTag, findNativeTag, normalizeLyricsValue, markdownToLibrary
} = require('../lib/metadata');

test('normalizeBpm handles decimals, annotations, and bounds', () => {
  assert.equal(normalizeBpm('128.7'), 129);
  assert.equal(normalizeBpm('~128.4 BPM'), 128);
  assert.equal(normalizeBpm(120), 120);
  assert.equal(normalizeBpm('19.4'), null);
  assert.equal(normalizeBpm('300.4'), 300);
  assert.equal(normalizeBpm('301'), null);
  assert.equal(normalizeBpm(null), null);
});

test('parseReplaygainDb enforces inclusive [-51, 51] bounds', () => {
  assert.equal(parseReplaygainDb('-51'), -51);
  assert.equal(parseReplaygainDb('51'), 51);
  assert.equal(parseReplaygainDb('-51.1'), null);
  assert.equal(parseReplaygainDb('-3.24 dB'), -3.24);
});
```
Include tests for `escapeHtml`, `sanitizeText`, `cleanGenre` (multi-genre split, ID3v1 numeric codes, `NON_MUSIC_GENRES`, 48-char cap), `normalizeKey` (`Am`, `C# major`, `Am/C`, invalid), `sanitizeImageMime` (allowlist + `image/jpg` -> `image/jpeg` + fallback), `parseReplaygainPeak`, `findReplaygainNativeTag`, `findNativeTag`, `normalizeLyricsValue` (strings, `{ text }`, `syncText`, `< 20` chars), and `markdownToLibrary` (11/12/13-column rows, escaped pipes).

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/metadata.test.js`
Expected: FAIL with `Cannot find module '../lib/metadata'`.

- [ ] **Step 3: Implement `lib/metadata.js`**

Move the metadata helpers from `main.js` into `lib/metadata.js` with `@file` and `@license AGPL-3.0-or-later` header. Fix `normalizeBpm(val)` to match the first float (`/(\d+(?:\.\d+)?)/`), round with `Math.round`, and accept `20..300`. Make `parseReplaygainDb` check `n < -51 || n > 51`. Export via `if (typeof module !== 'undefined' && module.exports) { module.exports = { ... }; }`.

- [ ] **Step 4: Wire `main.js`, `index.html`, `renderer.js`, and `eslint.config.mjs`**

- `main.js`: `const { escapeHtml, sanitizeText, cleanGenre, normalizeBpm, normalizeKey, sanitizeImageMime, parseReplaygainDb, parseReplaygainPeak, findReplaygainNativeTag, findNativeTag, normalizeLyricsValue, markdownToLibrary } = require('./lib/metadata');` and remove local duplicates.
- `index.html`: add `<script src="lib/metadata.js"></script>` before `<script src="renderer.js"></script>`.
- `renderer.js`: remove local `escapeHtml`, `NON_MUSIC_GENRES`, and `cleanGenre` definitions.
- `eslint.config.mjs`: add `escapeHtml`, `cleanGenre`, `normalizeKey`, `NON_MUSIC_GENRES` as `'readonly'` globals for `renderer.js`.

- [ ] **Step 5: Run lint and full test suite**

Run: `npm run lint; npm test`
Expected: PASS (0 lint errors/warnings; all tests pass).

- [ ] **Step 6: Commit**

```bash
git add lib/metadata.js test/metadata.test.js main.js index.html renderer.js eslint.config.mjs
git commit -m "refactor: extract lib/metadata.js, fix decimal BPM normalization, and add unit tests"
```

---

### Task 3: Extract `lib/mp3-health.js` and Test MP3 Frame Repair

**Files:**
- Create: `lib/mp3-health.js`
- Test: `test/mp3-health.test.js`
- Modify: `main.js`

**Interfaces:**
- Produces (`lib/mp3-health.js`, CommonJS):
  - `HEALTH_AUDIO_EXTS: string[]`
  - `MIN_REPAIR_FRAMES: number` (`20`)
  - `MAX_HEALTH_FILE_BYTES: number` (`256 * 1024 * 1024`)
  - `parseMp3FrameHeader(buf: Buffer, offset: number): { frameLen: number } | null`
  - `looksLikeKnownTrailer(buf: Buffer, offset: number): boolean`
  - `isSolidFrameChain(buf: Buffer, pos: number, chain: number): boolean`
  - `analyzeMp3Structure(buf: Buffer): { id3v2End: number, corruptId3: boolean, validFrames: number, junkBytes: number, junkRanges: number[][], frameSegments: number[][], trailerStart: number }`
  - `checkContainerMagic(buf: Buffer, ext: string): boolean`
  - `rebuildMp3Buffer(buf: Buffer): { ok: true, rebuilt: Buffer, report: object } | { ok: false, reason: string, report: object }`

- [ ] **Step 1: Write failing tests in `test/mp3-health.test.js`**

Write a synthetic MPEG1 Layer III frame helper (`makeMpeg1Frame(0xFB, 0x90, fillByte)` -> 417-byte valid frame at 128 kbps / 44.1 kHz). Test:
- `parseMp3FrameHeader` on valid MPEG1/MPEG2 headers and invalid sync/reserved/bitrate/samplerate bytes.
- `analyzeMp3Structure` on clean 25-frame MP3 with valid ID3v2 header and `TAG` / `APETAGEX` / `LYRICSBEGIN` trailers.
- `rebuildMp3Buffer` on mid-stream junk containing fake `0xFF 0xFB 0x90 0x00` sync-like bytes (must be stripped, not treated as a valid frame chain, and rebuilt buffer must verify with `junkBytes === 0` and all 25 valid frames kept).
- `rebuildMp3Buffer` on corrupt ID3v2 tag (oversized synchsafe length) and on `< 20` valid frames (must return `{ ok: false }`).
- `checkContainerMagic` for `.wav`, `.flac`, `.ogg`, `.m4a`, `.wma`, and `ID3`-prefixed headers.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/mp3-health.test.js`
Expected: FAIL with `Cannot find module '../lib/mp3-health'`.

- [ ] **Step 3: Implement `lib/mp3-health.js` and wire `main.js`**

Move the MP3 constants, frame parser, structure analyzer, and `checkContainerMagic` from `main.js` into `lib/mp3-health.js`. Add `rebuildMp3Buffer(buf)` which runs `analyzeMp3Structure`, enforces `validFrames >= MIN_REPAIR_FRAMES` and `(corruptId3 || junkBytes > 0)`, assembles `rebuilt`, and verifies `verify.junkBytes === 0 && !verify.corruptId3 && verify.validFrames >= report.validFrames`. Update `main.js` `check-file-health` and `repair-file` to use `lib/mp3-health.js`.

- [ ] **Step 4: Run lint and full test suite**

Run: `npm run lint; npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/mp3-health.js test/mp3-health.test.js main.js
git commit -m "refactor: extract lib/mp3-health.js and add MP3 frame repair unit tests"
```

---

### Task 4: Extract `lib/dj-engine.js`, Wire `renderer.js`, and Test DJ Logic

**Files:**
- Create: `lib/dj-engine.js`
- Test: `test/dj-engine.test.js`
- Modify: `index.html`, `renderer.js`, `eslint.config.mjs`

**Interfaces:**
- Consumes: `lib/metadata.js` (`cleanGenre`, `normalizeKey`).
- Produces (`lib/dj-engine.js`, dual CommonJS + browser global):
  - `SONIC_PROFILES`, `GENRE_MOOD_PROFILES`, `CRISIS_PATTERNS`, `MBID_UUID_RE`
  - `wordMatch(text: string, term: string): boolean`
  - `getSonicProfile(track: object): string`
  - `detectGenreMood(prompt: string): { genre: string, profiles: string[] } | null`
  - `detectCrisisContent(text: string): boolean`
  - `getPrimaryArtist(artist: string): string`
  - `areGenresCompatible(genre1: string, genre2: string, track1: object, track2: object): boolean`
  - `doesTrackMatchMood(track: object, mood: string, opts?: { customMoodPrompt?: string, lyricVerdict?: boolean }): boolean`
  - `getHeuristicScore(track: object, currentBpm: number, currentGenre: string, currentKey: string, ctx?: { mood?: string, customMoodPrompt?: string, lyricVerdict?: boolean, referenceTrack?: object, history?: object[], now?: number }): number`
  - `getHeuristicMetadata(track: object): { bpm: number, key: string, mood: string }`
  - `weightedRandomPick(scoredCandidates: Array<{ track: object, score: number }>, rng?: () => number): object | null`
  - `detectColdEnding(samples: Float32Array, sampleRate: number): boolean`
  - `stripId3v2(arrayBuffer: ArrayBuffer): ArrayBuffer`
  - `isAlbumArtValid(art: unknown): boolean`
  - `sanitizeLibraryTrack(track: object): object`

- [ ] **Step 1: Write failing tests in `test/dj-engine.test.js`**

Test:
- `getSonicProfile`: whole-word `'eli'` does not match `'Melissa'`; `'southern rock'` stays `CLASSIC_POP` instead of `TRADITIONAL`; genre fallbacks (`metal`, `trance`, `ambient`).
- `detectGenreMood`: `'hard rock'` matches `hard rock` before `rock`; `'rainy Sunday'` returns `null`.
- `detectCrisisContent`: matches crisis phrasing; does not match benign titles like `'Sad Song'`.
- `doesTrackMatchMood`: standard moods, `uplifting` major-key fallback vs `lyricVerdict`, `custom` genre vs feeling prompt.
- `areGenresCompatible` and `getHeuristicScore` (mood boost, BPM/key/valence continuity, dynamic contrast penalty, repeat/artist cooldown decay).
- `detectColdEnding` (loud tail vs faded tail), `stripId3v2` (valid synchsafe tag + footer vs no tag), `isAlbumArtValid` (valid JPEG/PNG/GIF/WebP/BMP >= 500 chars vs truncated/corrupt base64 vs `javascript:` URL), and `sanitizeLibraryTrack`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/dj-engine.test.js`
Expected: FAIL with `Cannot find module '../lib/dj-engine'`.

- [ ] **Step 3: Implement `lib/dj-engine.js`**

Extract the pure DJ, mood, scoring, cold-ending, ID3v2-strip, album-art validation, and track-sanitization functions from `renderer.js` into `lib/dj-engine.js`. In Node, load `cleanGenre` and `normalizeKey` from `./metadata`; in the browser, use the globals loaded by `lib/metadata.js`. Make `doesTrackMatchMood` and `getHeuristicScore` accept `opts`/`ctx` cleanly, and export via `module.exports` when in CommonJS.

- [ ] **Step 4: Wire `index.html`, `renderer.js`, and `eslint.config.mjs`**

- `index.html`: add `<script src="lib/dj-engine.js"></script>` after `lib/metadata.js` and before `renderer.js`.
- `renderer.js`: remove extracted implementations and provide thin local wrappers (`doesTrackMatchMoodForState` or keep `doesTrackMatchMood` / `getHeuristicScore` call sites passing `{ customMoodPrompt: state.customMoodPrompt, lyricVerdict: getLyricVerdict(track), ... }` or thin wrapper functions in `renderer.js` without shadowing global names if ESLint flags redeclare). Note: avoid redeclaring globals in `renderer.js` — name local state-bound helpers `trackMatchesCurrentMood(track, mood)` / `scoreTrackForMix(track, currentBpm, currentGenre, currentKey, referenceTrack)` or pass `opts`/`ctx` directly at the call sites.
- `eslint.config.mjs`: declare `lib/dj-engine.js` exports as `'readonly'` globals for `renderer.js`.

- [ ] **Step 5: Run lint and full test suite**

Run: `npm run lint; npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/dj-engine.js test/dj-engine.test.js index.html renderer.js eslint.config.mjs
git commit -m "refactor: extract lib/dj-engine.js and add DJ engine unit tests"
```

---

### Task 5: Extract `lib/audio-math.js` and `lib/essentia-heuristics.mjs` and Test

**Files:**
- Create: `lib/audio-math.js`, `lib/essentia-heuristics.mjs`
- Test: `test/audio-math.test.js`, `test/essentia-heuristics.test.js`
- Modify: `audio.html`, `audio-renderer.js`, `audio-analysis-worker.js`, `eslint.config.mjs`

**Interfaces:**
- Produces (`lib/audio-math.js`, dual CommonJS + browser global):
  - `TARGET_RMS` (`0.12`), `PEAK_HEADROOM` (`1.25`)
  - `computeNormalizationGain(track: object): number`
  - `computeTempoMatchRate(outgoingBpm: number, incomingBpm: number): number`
  - `computeBeatAlignedCue(opts: { currentTimeOut: number, currentBpm: number, currentOffset?: number, nextBpm: number, nextOffset?: number | null, bufferSec?: number }): number`
- Produces (`lib/essentia-heuristics.mjs`, ESM):
  - `formatKey(key: string, scale?: string): string`
  - `deriveMood(opts: { bpm: number, scale?: string, rms: number }): string`
  - `computeRms(samples: Float32Array): number`

- [ ] **Step 1: Write failing tests in `test/audio-math.test.js` and `test/essentia-heuristics.test.js`**

In `test/audio-math.test.js`: test `computeNormalizationGain` (RMS priority over ReplayGain, peak headroom cap, `[0.1, 5.0]` clamp), `computeTempoMatchRate` (`[0.85, 1.15]` clamp), and `computeBeatAlignedCue` (including negative `currentTimeOut - currentOffset` wraparound returning a value in `[0, T_beat_in)`).
In `test/essentia-heuristics.test.js`: dynamically `import('../lib/essentia-heuristics.mjs')` and test `formatKey`, `deriveMood` across `party`/`energy`/`chill`/`dark`/`focus`/`uplifting`, and `computeRms` on a known constant/sine `Float32Array`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/audio-math.test.js test/essentia-heuristics.test.js`
Expected: FAIL (modules not found).

- [ ] **Step 3: Implement `lib/audio-math.js` and `lib/essentia-heuristics.mjs`, and wire `audio.html`, `audio-renderer.js`, `audio-analysis-worker.js`, `eslint.config.mjs`**

- `audio.html`: add `<script src="lib/audio-math.js"></script>` before `<script src="audio-renderer.js"></script>`.
- `audio-renderer.js`: remove local `TARGET_RMS`, `PEAK_HEADROOM`, `computeNormalizationGain`; use `computeTempoMatchRate` and `computeBeatAlignedCue` in `startCrossfade`.
- `audio-analysis-worker.js`: import `{ formatKey, deriveMood, computeRms } from './lib/essentia-heuristics.mjs'`.
- `eslint.config.mjs`: add `computeNormalizationGain`, `computeTempoMatchRate`, `computeBeatAlignedCue` as `'readonly'` globals for `audio-renderer.js`.

- [ ] **Step 4: Run lint and full test suite**

Run: `npm run lint; npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/audio-math.js lib/essentia-heuristics.mjs test/audio-math.test.js test/essentia-heuristics.test.js audio.html audio-renderer.js audio-analysis-worker.js eslint.config.mjs
git commit -m "refactor: extract lib/audio-math.js and lib/essentia-heuristics.mjs with unit tests"
```

---

### Task 6: Fix Confirmed Bugs in `main.js`, `audio-renderer.js`, and `renderer.js`

**Files:**
- Modify: `main.js`, `audio-renderer.js`, `renderer.js`

**Interfaces:**
- Applies all remaining runtime/security bug fixes from Spec Pillar 3.

- [ ] **Step 1: Fix `main.js` bugs**

1. `lfmScrobbleCurrent()`: snapshot `const track = lfmCurrentTrack; const startTimeSec = lfmTrackStartTimeSec; lfmAccumulatePlayTime(); const playedSec = lfmPlayedSec;` before `await lastfm.scrobble(track, startTimeSec, playedSec, lastfmConfig)` so logs and UI `audio-player-event` announce `track` (not `lfmCurrentTrack` overwritten by `lfmResetTrack`).
2. `window-all-closed`: call `discordClient.disconnect();` before `app.exit(0);`.
3. `write-tags`: extract MIME from `albumArtBase64` (`/^data:([^;,]+);base64,/i`), sanitize with `sanitizeImageMime`, and pass to `tags.image.mime`.
4. `lastfm-set-config` & `lastfm-authorize`: ignore empty string `''` for `apiSecret` (`if (typeof config.apiSecret === 'string' && config.apiSecret && config.apiSecret !== '••••••••')`).
5. `discord-authorize` & `lastfm-authorize`: set `discordConfig.enabled = true` / `lastfmConfig.enabled = true` and save before resolving `{ ok: true, ... }` when authorization succeeds.
6. `app-media://` `mimeTypes`: add `'.wma': 'audio/x-ms-wma'`.
7. Add `if (!isTrustedSender(event)) return ...` to `to-audio-player`, `from-audio-player`, `debug-log`, `ai-get-status`, `get-app-version`, and `get-system-music-folder`.

- [ ] **Step 2: Fix `audio-renderer.js` bugs**

1. Add `waitForMetadata(player, timeoutMs = 3000)` helper resolving when `player.readyState >= 1` or on one-shot `loadedmetadata` / `error` / timeout, plus a monotonic `let transitionToken = 0;` counter checked after `await waitForMetadata(...)` in both `startCrossfade` and `startColdTransition` before setting `currentTime` and calling `play()`.
2. In `startCrossfade`: handle `activePlayer.play().catch(...)` in both `crossfadeDuration === 0` and `> 0` branches by setting `isCrossfading = false`, calling `sendEvent('crossfade-end')`, and calling `sendEvent('error', { message: ..., path: nextTrack.path })`.
3. In `stopPlayback()`: clear `audioPlayerA.driftInterval` and `audioPlayerB.driftInterval`, and reset `currentTrack = null`.

- [ ] **Step 3: Fix `renderer.js` bugs**

1. `drawSimulatedVisualizer()`: when `!state.isPlaying`, set `animFrameId = null` and return without scheduling another `requestAnimationFrame`.
2. `playNextTrackFromQueue()`: if `state.queue.length === 0`, `await fillQueue()`. Guard `if (!track) return;` in `playNextFromQueue`, `skipTrack`, and `playNextTrackFromQueue`.
3. `volumeSlider`: when `vol > 0`, set `state.isMuted = false`.
4. `showNotification()`: track `let notificationTimeoutId = null;`, clear any existing timer before scheduling the 5-second hide.
5. `btnDiscordDisconnect`: remove manual `discordClientSecretInput.value = ''` and let `updateDiscordSettingsUI()` drive the field.
6. `setUpMoodSelector()`: clear `customMoodInput.value = ''` when switching away from `custom` mood.
7. `btnPrev`: verify `const track = state.library.find(t => t.path === prev.path)` exists before popping history and calling `playTrack(track)`.

- [ ] **Step 4: Run lint and full test suite**

Run: `npm run lint; npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add main.js audio-renderer.js renderer.js
git commit -m "fix: resolve scrobble race, audio cueing/recovery, visualizer loop, and IPC/UI bugs"
```

---

### Task 7: Expand `discord-rpc`, `lastfm`, and Add Static HTML/IPC Wiring Tests

**Files:**
- Modify: `test/discord-rpc.test.js`
- Create: `test/lastfm.test.js`, `test/html-wiring.test.js`

- [ ] **Step 1: Expand `test/discord-rpc.test.js`**

Keep existing Unix socket trust test, and add cross-platform tests using a real `net.createServer` (Unix socket on POSIX or TCP/pipe-backed or mock socket):
- `getIPCPath(0)` format on current platform.
- Binary packet framing (`send(op, payload)` writes 8-byte little-endian `[op, len]` + UTF-8 JSON).
- `sendHandshake()` resolves on `READY`, rejects on `ERROR`, and rejects on `len > MAX_IPC_PAYLOAD` (1 MB + 1) without waiting for 1 MB of data.
- `authenticate()` resolves on `AUTHENTICATE` success and rejects on `evt === 'ERROR'`.
- `setActivity()` sends `SET_ACTIVITY` with `pid` and `activity` when connected, and is a no-op when disconnected.

- [ ] **Step 2: Create `test/lastfm.test.js`**

Test `sign` (alphabetical key sort, `api_sig`/`format` exclusion, MD5 hex), `scrobble` threshold matrix (`<30s` track skipped, `<30s` played skipped, `<50%` skipped, `>=30s && >=50%` scrobbled, `>8min` track capped at 240s), `updateNowPlaying`, and `apiCall` error throwing using mocked `global.fetch` (restored in `finally`).

- [ ] **Step 3: Create `test/html-wiring.test.js`**

Statically read `index.html`, `audio.html`, `renderer.js`, `audio-renderer.js`, `audio-analysis-worker.js`, `preload.js`, and `main.js`:
- Assert every `document.getElementById('...')` in `renderer.js` exists in `index.html` and in `audio-renderer.js` exists in `audio.html`.
- Assert every `<script src="...">` in `index.html` and `audio.html` and every relative `import ... from './...'` in `audio-analysis-worker.js` resolves to an existing file on disk.
- Assert every `window.api.<method>` called in `renderer.js` and `audio-renderer.js` is exposed in `preload.js`, and every IPC channel in `preload.js` has a matching `ipcMain.handle` or `ipcMain.on` in `main.js`.

- [ ] **Step 4: Run lint and full test suite**

Run: `npm run lint; npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add test/discord-rpc.test.js test/lastfm.test.js test/html-wiring.test.js
git commit -m "test: add discord-rpc, lastfm, and static HTML/IPC wiring unit tests"
```

---

### Task 8: Deduplicate Packaging via `scripts/package-app.js` and Test

**Files:**
- Create: `scripts/package-app.js`
- Test: `test/package-app.test.js`
- Modify: `package.json`

**Interfaces:**
- Produces (`scripts/package-app.js`, CommonJS):
  - `TARGETS: Record<'win' | 'mac' | 'mac-intel' | 'linux', object>`
  - `IGNORE_PATTERNS: RegExp[]`
  - `buildPackagerOptions(targetName: string): object`
  - `runPackage(targetName: string): Promise<string[]>`

- [ ] **Step 1: Write failing tests in `test/package-app.test.js`**

Test `buildPackagerOptions` for `'win'`, `'mac'`, `'mac-intel'`, `'linux'` and unknown targets (throws):
- Assert `out` (`dist/win`, `dist/mac`, `dist/linux`), `platform`, `arch`, `asar.unpack`, `icon`, `executableName`.
- Assert `IGNORE_PATTERNS` matches `/\.github/ci.yml`, `/docs/MIGRATION_NOTES.md`, `/scripts/package-app.js`, `/test/metadata.test.js`, `/debug.log`, `/song.mp3.bak`, `/eslint.config.mjs`, `/node_modules/@node-llama-cpp/win-x64-cuda/x.node`.
- Assert `IGNORE_PATTERNS` does **NOT** match `/lib/metadata.js`, `/lib/essentia-heuristics.mjs`, `/media-url.js`, `/audio-analysis-worker.js`, `/node_modules/@node-llama-cpp/win-x64/x.node`.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/package-app.test.js`
Expected: FAIL with `Cannot find module '../scripts/package-app'`.

- [ ] **Step 3: Implement `scripts/package-app.js` and update `package.json`**

Implement `scripts/package-app.js` with `IGNORE_PATTERNS`, `TARGETS`, `buildPackagerOptions`, `runPackage` (calling `const { packager } = await import('@electron/packager');`), and CLI `--target=` entrypoint guarded by `if (require.main === module)`. Update `package.json` `build:win`, `build:mac`, `build:mac-intel`, `build:linux` to `node scripts/package-app.js --target=...`.

- [ ] **Step 4: Run lint and full test suite**

Run: `npm run lint; npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add scripts/package-app.js test/package-app.test.js package.json
git commit -m "build: centralize electron-packager config in scripts/package-app.js"
```

---

### Task 9: Upgrade CI & Build Workflows

**Files:**
- Modify: `.github/workflows/ci.yml`, `.github/workflows/build-linux.yml`, `.github/workflows/build-macos.yml`
- Create: `.github/workflows/build-windows.yml`

- [ ] **Step 1: Update `.github/workflows/ci.yml`**

Add `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }`. Split into:
- `test` job with `strategy.fail-fast: false`, `matrix.os: [ubuntu-latest, windows-latest, macos-latest]`, `ELECTRON_SKIP_BINARY_DOWNLOAD: '1'`, `actions/checkout@v7`, `actions/setup-node@v7` (`node-version: 22`, `cache: npm`), `npm ci`, `npm run lint`, `npm test`.
- `audit` job on `ubuntu-latest` running `npm ci` and `npm audit --omit=dev --audit-level=high`.

- [ ] **Step 2: Create `.github/workflows/build-windows.yml`**

`workflow_dispatch` + `pull_request` on `paths: [package.json, package-lock.json, scripts/**, lib/**, .github/workflows/build-windows.yml]`, `concurrency`, `runs-on: windows-latest`, `npm ci`, `npm run build:win`, verify `dist/win/Your Own Personal DJ-win32-x64/Your Own Personal DJ.exe` and `resources/app.asar` + unpacked `node-llama-cpp`, zip via `Compress-Archive` to `dist/win/YourOwnPersonalDJ-win-x64.zip`, upload artifact `YourOwnPersonalDJ-win-x64` (`actions/upload-artifact@v7`).

- [ ] **Step 3: Update `build-linux.yml` and `build-macos.yml`**

Add `concurrency` to both workflows, and add `lib/**` to `build-linux.yml`'s `pull_request.paths`.

- [ ] **Step 4: Verify lint, tests, and workflow syntax**

Run: `npm run lint; npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add .github/workflows/ci.yml .github/workflows/build-windows.yml .github/workflows/build-linux.yml .github/workflows/build-macos.yml
git commit -m "ci: run lint/tests across Linux, Windows, and macOS and add Windows build workflow"
```

---

### Task 10: Update Docs (`README.md`, `CHANGELOG.md`) and Final Verification

**Files:**
- Modify: `README.md`, `CHANGELOG.md`

- [ ] **Step 1: Update `README.md` and `CHANGELOG.md`**

- `README.md`: update Project Structure tree to include `discord-rpc.js`, `lastfm.js`, `lib/`, `scripts/package-app.js`, `dist/win/`, `dist/mac/`, `dist/linux/`, and `build-windows.yml` in `.github/workflows/`; update Development CI note to mention Linux, Windows, and macOS checks.
- `CHANGELOG.md`: add concise bullets under `[Unreleased]` for the runtime bug fixes, `lib/` extraction + expanded test suite, `scripts/package-app.js`, and 3-OS CI + Windows build workflow.

- [ ] **Step 2: Run final verification**

Run: `npm run lint; npm test; git status -s`
Expected: `npm run lint` exits 0 with 0 warnings; `npm test` passes 100%; `git status -s` is clean after commit.

- [ ] **Step 3: Commit**

```bash
git add README.md CHANGELOG.md
git commit -m "docs: update README structure and CHANGELOG for CI and reliability updates"
```
