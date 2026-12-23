# Design Spec: Repo Cleanup, Cross-Platform CI, and Reliability Hardening

**Date:** 2026-12-23
**Status:** Draft (pending builder check and user approval)
**License:** AGPL-3.0-or-later

---

## 1. Intent and Why

Your Own Personal DJ is a zero-bundler Electron desktop app (Electron 45, Node.js >= 22.12.0, AGPL-3.0-or-later). While recent PRs added macOS/Linux builds, security hardening, and a basic CI workflow, the repository currently has:

- **Failing checks on Windows:** 3 of 14 unit tests in `npm test` fail on Windows due to POSIX assumptions in `test/folder-access.test.js` and `test/media-url.test.js`, and `npm run lint` fails on an untracked v1 leftover (`ai-worker.js`).
- **Repository clutter:** Untracked leftovers (`ai-worker.js`, `hftest.json`, duplicate `LICENSES.chromium.html`), an unused `.hintrc`, duplicated `--ignore` flags across four build scripts in `package.json`, and minor drift in `README.md`.
- **Single-OS CI & missing Windows build:** `.github/workflows/ci.yml` only runs on `ubuntu-latest` (allowing Windows test regressions to slip through), and there is no Windows packaging workflow alongside `build-macos.yml` and `build-linux.yml`.
- **Confirmed runtime bugs & untested core logic:** Auditing `main.js`, `renderer.js`, and `audio-renderer.js` surfaced real bugs (e.g., decimal BPM dropping, Last.fm scrobble async race, Discord IPC not disconnecting on normal window close, premature `currentTime` assignment before metadata load, visualizer RAF loop running while paused) in code that currently has zero unit tests.

This effort cleans up the repository, fixes all confirmed bugs and Windows test failures, extracts pure bug-prone logic into small zero-dependency modules under `lib/` so it can be thoroughly unit-tested with `node:test`, and upgrades CI to validate all three platforms (`ubuntu-latest`, `windows-latest`, `macos-latest`).

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- `npm run lint` (`eslint . --max-warnings=0`) passes with 0 errors and 0 warnings.
- `npm test` (`node --test "test/**/*.test.js"`) passes 100% on Windows, macOS, and Linux.
- All confirmed runtime bugs in `main.js`, `renderer.js`, and `audio-renderer.js` are fixed.
- Pure, bug-prone logic (metadata sanitization, MP3 health/repair, DJ selection/Sonic DNA, audio math, Essentia heuristics) lives in testable `lib/` modules without duplicating code between `main.js` and `renderer.js`.
- Single canonical packaging ignore list shared across all four OS targets (`win`, `mac`, `mac-intel`, `linux`).
- Multi-OS CI (`ubuntu-latest`, `windows-latest`, `macos-latest`) on every push/PR, plus an on-demand/PR-triggered Windows build workflow (`build-windows.yml`).
- Accurate documentation in `README.md` and `CHANGELOG.md`.

### Non-Goals
- No bundler (Vite/Webpack/esbuild) or TypeScript migration.
- No UI redesign or new user-facing features.
- No Playwright or headless Electron E2E test suite in CI.
- No tag-triggered (`v*`) automated GitHub Releases.
- No pruning of existing local or remote git branches.

### Anti-Goals
- **Never weaken Electron security posture:** `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, explicit `preload.js` `contextBridge` allowlist, `app-media://` path/extension restrictions, `folder-access.js` write boundaries, `safeStorage` secret encryption, and loopback-only OAuth with `state` verification must all remain intact or be strengthened.
- **Never add runtime npm dependencies.**
- **Never break zero-build-step `npm start` or AGPL-3.0-or-later compliance.**

---

## 3. Constraints

- **Runtime:** Node.js `>=22.12.0` (`node:test`, `node:assert/strict`).
- **Module environments:**
  - `main.js`, `preload.js`, `discord-rpc.js`, `lastfm.js`, `folder-access.js`: CommonJS (`require` / `module.exports`).
  - `index.html` & `audio.html`: Classic `<script>` tags loaded under `sandbox: true` and `app-media://` CSP (`script-src 'self' 'wasm-unsafe-eval'` in `index.html`, `script-src 'self'` in `audio.html`).
  - `audio-analysis-worker.js`: ES module Web Worker (`new Worker(..., { type: 'module' })`).
- **Packaging (`electron-packager`):**
  - `lib/` **must** be bundled inside the Electron ASAR (do **not** add `^/lib` to `--ignore`).
  - Dev-only files (`.github/`, `.vscode/`, `.env`, `.editorconfig`, `.gitattributes`, `eslint.config.mjs`, `docs/`, `scripts/`, `test/`, `icon.icns`, `debug.log`, `*.bak*`, `/node_modules/@node-llama-cpp/[^/]*-cuda`) must remain ignored.
- **Code & doc conventions (`CONTRIBUTING.md`):**
  - Every new JS file starts with an `@file` header and `@license AGPL-3.0-or-later` notice.
  - Non-obvious functions include JSDoc (`@param`, `@returns`).
  - ESLint 10 flat config (`eslint.config.mjs`) runs with `--max-warnings=0`.

---

## 4. Approaches Considered

| Approach | Summary | Trade-offs | Status |
|---|---|---|---|
| **A — Targeted `lib/` extraction + deep `node:test` suite + 3-OS CI** | Extract pure, bug-prone logic into `lib/` using the dual CommonJS/global pattern already established by `media-url.js` (plus one `.mjs` for the Essentia worker); fix all confirmed bugs; expand `node:test` across all modules and HTML/IPC wiring; deduplicate packaging via `scripts/package-app.js`; upgrade CI to 3 OSes + `build-windows.yml`. | Medium diff because `main.js`, `renderer.js`, `audio-renderer.js`, `index.html`, and `audio.html` wire into `lib/`. Zero new dependencies, removes duplicated logic, and puts automated regression tests over the buggiest parts of the app. | **Selected** |
| **B — Minimal in-place fixes + 3-OS CI** | Keep `main.js`, `renderer.js`, and `audio-renderer.js` monolithic; fix bugs and 3 Windows tests in place; add tests only for existing standalone modules; upgrade CI. | Smallest diff, but leaves core DJ selection, MP3 repair, BPM/key normalizers, and loudness math completely untested. | Rejected |
| **C — Full modularization + Playwright Electron E2E** | Everything in A plus splitting all UI/IPC/IndexedDB code into modules and running Playwright E2E against Electron in CI. | Catches full-stack Electron window issues, but adds heavy dev dependencies, CI display/audio flakiness, and high refactor risk across ~6,000 lines of working UI/IPC glue. | Rejected |

---

## 5. Detailed Design

### Pillar 1 — Repo & Packaging Cleanup

1. **Remove untracked leftovers and unused config:**
   - Delete untracked working-tree leftovers: `ai-worker.js` (v1 Gemma worker), `hftest.json` (0-byte leftover), `LICENSES.chromium.html` (duplicate of tracked `LICENSES_chromium.html`).
   - Delete tracked `.hintrc` (44-byte unused VS Code webhint stub). *(Agent call — see Section 7.)*
2. **Centralize packaging ignores in `scripts/package-app.js`:**
   - Replace the duplicated inline `--ignore` flags across `build:win`, `build:mac`, `build:mac-intel`, and `build:linux` in `package.json` with `node scripts/package-app.js --target=<target>`.
   - `scripts/package-app.js` holds one canonical `IGNORE_PATTERNS` list and invokes `@electron/packager` (preserving exact output paths `dist/win`, `dist/mac`, `dist/linux`, app name `"Your Own Personal DJ"`, `--overwrite`, `--asar.unpack="**/node_modules/{node-llama-cpp,@node-llama-cpp}/**"`, `--icon=icon.icns` on macOS, `--icon=icon.png` and `--executable-name=your-own-personal-dj` on Linux).
3. **Lint strictness & config:**
   - Update `package.json` `"lint": "eslint . --max-warnings=0"`.
   - Update `eslint.config.mjs` to declare environments and globals for `lib/*.js`, `lib/*.mjs`, `scripts/*.js`, and `test/**/*.js`, plus globals exposed by `lib/*.js` in `renderer.js` and `audio-renderer.js`.
4. **Documentation:**
   - Update `README.md` Project Structure tree to include `discord-rpc.js`, `lastfm.js`, `lib/`, `scripts/package-app.js`, `dist/linux/`, and `build-windows.yml`.
   - Add a summary of fixes, tests, and CI improvements under `[Unreleased]` in `CHANGELOG.md`.

---

### Pillar 2 — Pure Shared Modules (`lib/`)

All classic-script shared modules follow `media-url.js`'s dual-environment pattern:
```js
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { ... };
}
```
When loaded via `<script src="lib/...">` in `index.html` or `audio.html`, top-level `function` and `const` declarations become globals in the renderer's `window` scope, requiring zero bundler and respecting `sandbox: true` and `script-src 'self'`.

1. **`lib/metadata.js`** (loaded by `main.js` via `require`, and `index.html` via `<script src="lib/metadata.js">` before `renderer.js`):
   - Eliminates duplicated `NON_MUSIC_GENRES`, `cleanGenre`, `normalizeKey`, and `escapeHtml` between `main.js` and `renderer.js`.
   - Exports: `NON_MUSIC_GENRES`, `escapeHtml`, `sanitizeText`, `cleanGenre`, `normalizeBpm` (fixed for decimals — see Pillar 3), `normalizeKey`, `sanitizeImageMime`, `parseReplaygainDb` (consistent `-51` to `51` inclusive bounds), `parseReplaygainPeak`, `findReplaygainNativeTag`, `findNativeTag`, `normalizeLyricsValue`, `markdownToLibrary`.
2. **`lib/mp3-health.js`** (loaded by `main.js` via `require`):
   - Exports: `HEALTH_AUDIO_EXTS`, `MIN_REPAIR_FRAMES`, `MAX_HEALTH_FILE_BYTES`, `parseMp3FrameHeader`, `looksLikeKnownTrailer`, `isSolidFrameChain`, `analyzeMp3Structure`, `checkContainerMagic`, `rebuildMp3Buffer(buf)` (pure buffer assembly + verification before disk I/O).
3. **`lib/dj-engine.js`** (loaded by `index.html` via `<script src="lib/dj-engine.js">` after `lib/metadata.js`, and by tests via `require`):
   - Exports: `SONIC_PROFILES`, `GENRE_MOOD_PROFILES`, `CRISIS_PATTERNS`, `wordMatch`, `getSonicProfile`, `detectGenreMood`, `detectCrisisContent`, `getPrimaryArtist`, `areGenresCompatible`, `doesTrackMatchMood(track, mood, opts)`, `getHeuristicScore(track, currentBpm, currentGenre, currentKey, ctx)`, `getHeuristicMetadata`, `weightedRandomPick`, `detectColdEnding`, `stripId3v2`, `isAlbumArtValid`, `sanitizeLibraryTrack`.
   - Pure functions take explicit context parameters (`opts`/`ctx` such as `customMoodPrompt`, `lyricVerdict`, `history`, `now`, `referenceTrack`) rather than closing over renderer `state`, while `renderer.js` provides thin wrappers passing `state`.
4. **`lib/audio-math.js`** (loaded by `audio.html` via `<script src="lib/audio-math.js">` before `audio-renderer.js`, and by tests via `require`):
   - Exports: `TARGET_RMS`, `PEAK_HEADROOM`, `computeNormalizationGain(track)`, `computeTempoMatchRate(outgoingBpm, incomingBpm)`, `computeBeatAlignedCue({ currentTimeOut, currentBpm, currentOffset, nextBpm, nextOffset, bufferSec })`.
5. **`lib/essentia-heuristics.mjs`** (ES module imported by `audio-analysis-worker.js` and `test/essentia-heuristics.test.js`):
   - Exports: `formatKey(key, scale)`, `deriveMood({ bpm, scale, rms })`, `computeRms(samples)`.

---

### Pillar 3 — Confirmed Bug Fixes

#### Failing Windows Tests
1. **`test/folder-access.test.js`:** Use `process.platform` (instead of hardcoded `'linux'`) when constructing `createFolderAccess(store, process.platform)` against real `os.tmpdir()` directories; keep explicit `'win32'`, `'linux'`, and `'darwin'` assertions for pure `isInside(...)`.
2. **`test/media-url.test.js`:** Construct the Linux app-page URL directly (`app-media:///home/user/Your%20Own%20Personal%20DJ/index.html`) instead of calling `pathToFileURL('/home/...')` (which prepends `D:` on Windows), and add an explicit Windows app-page URL test.

#### `main.js`
1. **`normalizeBpm("128.7")`:** Parse decimal floats properly (`match` numeric float, `Math.round`, validate `[20, 300]`) instead of stripping `.` and turning `"128.7"` into `1287` (`null`).
2. **`lfmScrobbleCurrent()` async race:** Snapshot `{ track, startTimeSec, playedSec }` into local variables before `await lastfm.scrobble(...)` so `crossfade-start` calling `lfmResetTrack(incomingTrack)` mid-flight cannot cause logs/UI events to announce the incoming song as scrobbled.
3. **`window-all-closed`:** Call `discordClient.disconnect()` before `app.exit(0)` (since `app.exit(0)` bypasses `will-quit`).
4. **`write-tags` image MIME:** Parse the MIME type from `albumArtBase64`'s `data:<mime>;base64,...` prefix and sanitize via `sanitizeImageMime()` (falling back to `'image/jpeg'`) instead of hardcoding `'image/jpeg'` for PNG/WebP art.
5. **`lastfm-set-config` & `lastfm-authorize`:** Ignore empty `''` for `apiSecret` (matching `discord-set-config`) so saving with a blank secret field preserves the stored secret instead of wiping it.
6. **`discord-authorize` & `lastfm-authorize`:** Set `enabled = true` and persist config upon successful OAuth authorization so subsequent `refreshDiscordStatus()` / `refreshLastfmStatus()` calls do not revert the UI to disabled.
7. **`app-media://` MIME types:** Add `'.wma': 'audio/x-ms-wma'` to `mimeTypes`.
8. **IPC sender checks:** Apply `isTrustedSender(event)` consistently to remaining IPC handlers (`to-audio-player`, `from-audio-player`, `debug-log`, `ai-get-status`, `get-app-version`, `get-system-music-folder`). *(Agent call — see Section 7.)*

#### `audio-renderer.js`
1. **Metadata readiness before cueing:** In `startCrossfade` and `startColdTransition`, wait for the incoming `<audio>` element to reach `readyState >= 1` (`HAVE_METADATA`) via a one-shot `loadedmetadata` listener (with `error` abort + timeout fallback, guarded by a monotonic transition token so rapid skips cancel stale transitions) before setting `currentTime` and calling `play()`. Prevents Chromium from silently resetting `currentTime` to `0` on unready elements.
2. **Crossfade `play()` failure handling:** In `startCrossfade`, handle `activePlayer.play()` rejections in both `crossfadeDuration === 0` and `> 0` branches by clearing `isCrossfading`, emitting `crossfade-end`, and emitting `error` with `{ message, path }` so seeking is never left locked and playback failures are surfaced.
3. **`stopPlayback()` cleanup:** Clear `audioPlayerA.driftInterval` and `audioPlayerB.driftInterval`, and reset `currentTrack = null`.

#### `renderer.js`
1. **Visualizer RAF loop:** In `drawSimulatedVisualizer()`, stop scheduling `requestAnimationFrame` when `!state.isPlaying` and set `animFrameId = null`.
2. **Queue safety in `playNextTrackFromQueue` / `skipTrack` / `playNextFromQueue`:** Call `await fillQueue()` when `state.queue.length === 0` in `playNextTrackFromQueue()`, and guard `if (!track) return;` in all three functions before calling `playTrack(track)` or sending `start-crossfade` (prevents crashing `audio-renderer.js` if a queued track disappeared on rescan).
3. **Mute state sync:** Clear `state.isMuted = false` in `volumeSlider` `'input'` handler when volume > 0.
4. **Notification timer:** Store `notificationTimeoutId` in `showNotification()` and `clearTimeout` before scheduling the 5-second hide so overlapping notifications are not cut short.
5. **Discord disconnect UI:** Remove manual `discordClientSecretInput.value = ''` in `btnDiscordDisconnect` click handler and let `updateDiscordSettingsUI()` drive input state consistently (and ensure `refreshDiscordStatus()` / `discordDisconnect` state aligns).
6. **Custom mood input state:** Clear `customMoodInput.value = ''` when switching away from `custom` mood so stale text in the hidden input does not misrepresent active state. *(Agent call — see Section 7.)*
7. **`btnPrev` missing-track guard:** Check `const track = state.library.find(...)` exists before popping history and calling `playTrack(track)`.

---

### Pillar 4 — Expanded Unit Test Suite (`test/`)

All tests use `node:test` and `node:assert/strict` with zero external test dependencies:

- `test/folder-access.test.js` (fixed for Windows + existing coverage)
- `test/media-url.test.js` (fixed for Windows + existing coverage)
- `test/discord-rpc.test.js` (expanded: binary packet framing, `MAX_IPC_PAYLOAD` enforcement, handshake `READY`/`ERROR`, `authenticate`, `setActivity`, plus Unix socket trust)
- `test/lastfm.test.js` (`sign` MD5 ordering & exclusions, `updateNowPlaying`, `scrobble` 30s/50%/240s cap thresholds, mocked `fetch` error handling)
- `test/metadata.test.js` (`normalizeBpm` decimals/bounds, `normalizeKey`, `cleanGenre`, `sanitizeImageMime`, `parseReplaygainDb`/`Peak`, `normalizeLyricsValue`, `markdownToLibrary`, `escapeHtml`)
- `test/mp3-health.test.js` (synthetic MPEG1/MPEG2 frame builder, `parseMp3FrameHeader`, `analyzeMp3Structure` with valid/corrupt ID3v2 + mid-stream junk + `TAG`/`APETAGEX`/`LYRICSBEGIN` trailers, `rebuildMp3Buffer` round-trip, `checkContainerMagic`)
- `test/dj-engine.test.js` (`getSonicProfile` whole-word & genre fallbacks, `detectGenreMood` precedence, `detectCrisisContent`, `doesTrackMatchMood` across standard/custom/uplifting/elasticity, `areGenresCompatible`, `getHeuristicScore`, `detectColdEnding`, `stripId3v2`, `isAlbumArtValid`, `sanitizeLibraryTrack`)
- `test/audio-math.test.js` (`computeNormalizationGain`, `computeTempoMatchRate`, `computeBeatAlignedCue`)
- `test/essentia-heuristics.test.js` (`formatKey`, `deriveMood`, `computeRms`)
- `test/html-wiring.test.js` (static verification: every `document.getElementById(...)` in `renderer.js` and `audio-renderer.js` exists in `index.html` / `audio.html`; every `<script src="...">` file exists on disk; every `window.api.*` call maps to `preload.js` and a matching `ipcMain` channel in `main.js`)

---

### Pillar 5 — CI & Build Workflows

1. **`.github/workflows/ci.yml`:**
   - Add `concurrency: { group: ci-${{ github.ref }}, cancel-in-progress: true }`.
   - `test` job: `strategy.matrix.os: [ubuntu-latest, windows-latest, macos-latest]`, `fail-fast: false`, Node 22 (`actions/setup-node@v7` with `cache: npm`), `ELECTRON_SKIP_BINARY_DOWNLOAD: '1'`, `npm ci`, `npm run lint`, `npm test`.
   - `audit` job: `ubuntu-latest`, `npm ci`, `npm audit --omit=dev --audit-level=high`.
   - Keep existing `@v7` action versions (`actions/checkout@v7`, `actions/setup-node@v7`).
2. **`.github/workflows/build-windows.yml` (new):**
   - Triggers: `workflow_dispatch` and `pull_request` on `paths: [package.json, package-lock.json, scripts/**, lib/**, .github/workflows/build-windows.yml]`.
   - Runs on `windows-latest`, Node 22, `npm ci`, `npm run build:win`.
   - Verifies `dist/win/Your Own Personal DJ-win32-x64/Your Own Personal DJ.exe` and `resources/app.asar` / unpacked `node-llama-cpp` exist.
   - Compresses to `dist/win/YourOwnPersonalDJ-win-x64.zip` (`Compress-Archive`) and uploads artifact `YourOwnPersonalDJ-win-x64`.
3. **`.github/workflows/build-linux.yml` & `build-macos.yml`:**
   - Add `lib/**` to `build-linux.yml` PR `paths` trigger and add `concurrency` group.
   - Keep `build-macos.yml` as `workflow_dispatch` only and add `concurrency` group.

---

## 6. What's Left to the Builder

- Exact implementation of `scripts/package-app.js` (invoking `@electron/packager` JS API directly vs spawning CLI, and normalizing Windows/POSIX paths in ignore regexes).
- Construction of synthetic MP3 frame buffers and mock `fetch`/socket fixtures inside `test/*.test.js`.
- Exact JSDoc wording and test case organization.
- Exact `CHANGELOG.md` bullet phrasing under `[Unreleased]`.

---

## 7. Agent Calls Made (for User Review)

1. **Module directory `lib/`:** Placed new shared pure-logic modules under `lib/` (bundled into ASAR) rather than the repository root to keep the root clean.
2. **Delete `.hintrc`:** Removed the 44-byte unused VS Code webhint config file.
3. **Zero-warning lint (`--max-warnings=0`):** Enforced `--max-warnings=0` in `npm run lint` so CI catches unused variables and empty catch blocks as failures.
4. **Uniform `isTrustedSender(event)` checks:** Added `isTrustedSender(event)` guards to the remaining main-process IPC handlers (`to-audio-player`, `from-audio-player`, `debug-log`, `ai-get-status`, `get-app-version`, `get-system-music-folder`).
5. **Clear `customMoodInput.value` on mood switch:** Cleared the custom mood text input when switching away from Custom Mood so stale text doesn't misrepresent active state.
