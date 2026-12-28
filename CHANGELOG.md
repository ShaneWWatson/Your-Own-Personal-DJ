# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed
- Settings shows the real app version (it was hard-coded as 2.2.0).
- The Settings window now scrolls on short screens instead of running off the bottom, with its title and close button kept in view. Pop-ups never grow taller than the app window.
- Decimal BPM values stored in metadata are normalized consistently instead of being dropped or mismatched.
- Resolved runtime reliability bugs across `main.js`, `renderer.js`, and `audio-renderer.js`: scrobble timer races on rapid skips, crossfade/cold-ending cueing after metadata load and playback error recovery, visualizer animation loop cleanup when paused, empty-queue crossfade refill, previous-track fallback, volume unmute state, and notification timeout / album-art MIME handling.
- Fixed `skipTrack()` lock handling when no track is playing, `folder-access.js` ancestor resolution for non-existent child files on aliased/symlinked paths, and `SIGINT`/`SIGTERM` Discord IPC disconnect.
- Unified `sanitizeLibraryTrack` in `lib/dj-engine.js` with `lib/metadata.js` BPM rounding and inclusive ReplayGain bounds.

### Added
- Linux (x64) build: `npm run build:linux`, a `.deb` installer via `npm run package:deb`, and a
  **Build Linux app** GitHub Actions workflow that produces the `.deb` and a portable `.tar.gz`.
- **Build Windows app** GitHub Actions workflow (`.github/workflows/build-windows.yml`) and 3-OS CI matrix (Linux, Windows, and macOS) in `.github/workflows/ci.yml`.
- Windows executable icon (`icon.ico`) for `build:win` and `*.sh` LF enforcement in `.gitattributes`.
- Expanded `node:test` unit test coverage for `lib/` modules, `discord-rpc.js`, `lastfm.js`, `scripts/package-app.js`, bounded audio decoding (`audio-decode-worker.mjs`), fail-closed credential encryption, and static HTML/IPC/CSP wiring.

### Security
- Fixes from the GitHub security scan:
  - Discord IPC on macOS/Linux only connects to a socket owned by the current user, so a
    planted fake socket cannot receive the OAuth token.
  - MP3 repair refuses symlinks, creates its backup exclusively, and keeps the file's permissions.
  - The upgrade-time folder adoption only accepts existing folders, never a drive or filesystem root.
  - Folder checks no longer fold case on macOS (case-sensitive volumes).
  - The microphone stream used to read output-device names is closed immediately.
  - The fallback beat detector skips files over 256 MB instead of loading them into memory.
- Tag writing and MP3 repair now only modify files inside the music folders you added.
  Folders saved by earlier versions are approved automatically the first time this version starts.
- Hardening from the maintainer's local edits:
  - Privileged IPC handlers only answer the app's own pages.
  - The app can no longer embed webviews, and navigation is limited to its two pages.
  - Only audio-capture permission is granted.
  - `app-media://` resolves symlinks before its checks and refuses `.git` and `debug.log`.
  - Range requests are parsed more strictly.
  - Album-art MIME types are allowlisted, with `nosniff`.
  - OAuth callbacks compare `state` in constant time and send a strict CSP.
  - Config files are written owner-only (macOS).
  - Discord IPC caps packet size and no longer reconnects on errors after connecting.
  - Album-art and file-health inputs are size-capped.
  - External links must be `https:`.
  - Credential encryption (`safeStorage`) now fails closed when secure OS storage is unavailable or errors, leaving existing config files intact instead of falling back to plaintext.
  - Background audio decoding now runs in a bounded FFmpeg WebAssembly worker (`audio-decode-worker.mjs`) to prevent renderer memory exhaustion.
  - Removed `'unsafe-inline'` from `style-src` CSP in `index.html` and `audio.html` by moving inline styles to `styles.css`.
  - Updated `LICENSES_chromium.html` to reflect AGPL-3.0-or-later and `@ffmpeg/core` (GPL-2.0-or-later), and marked `package.json` `"private": true`.

### Changed
- Packaged builds leave out node-llama-cpp's CUDA back-ends, cutting the app from about 1 GB to
  about 600 MB. The optional local Lyric Mood AI uses Vulkan or the CPU instead.
- Extracted pure shared logic into `lib/` (`metadata.js`, `mp3-health.js`, `dj-engine.js`, `audio-math.js`, `essentia-heuristics.mjs`) for direct unit testing and reuse.
- Centralized `@electron/packager` build configuration in `scripts/package-app.js` for Windows, macOS, and Linux targets.

## [2.1.0] - 2026-12-02

### Security
- Electron upgraded from 42.11 to **45.6** (latest stable).
- music-metadata upgraded from 11.16 to **13.0**, and @anthropic-ai/sdk from 0.104 to **1.16**.
- `npm audit` now reports **0 vulnerabilities**. `tar` is forced to the patched 8.x line, and
  node-llama-cpp is told to use only its prebuilt binaries (`build: 'never'`), so the
  llama.cpp source-build toolchain that uses `tar` never runs inside the app.

### Fixed
- BPM was never written to MP3 tags: node-id3 ignores the `BPM` key, which must be `bpm`.
  Key tags were unaffected.

### Changed
- Lyric Mood AI cloud models updated to Claude Haiku 5.5 (default), Sonnet 5.5, and Opus 5.5.
  A saved older model choice falls back to Haiku 5.5 automatically.
- Dependabot now runs weekly with minor/patch updates grouped into one PR, and also keeps
  GitHub Actions up to date.

### Added
- A CI workflow that runs lint, unit tests, and a production `npm audit` on every push and PR.
- CONTRIBUTING, CODE_OF_CONDUCT, this CHANGELOG, a fuller SECURITY policy, and issue and PR templates.

## [2.0.1] - 2026-12-02

### Fixed
- The macOS build opened to "File not found". The `app-media://` handler now handles
  POSIX paths. The new shared `media-url.js` builds and parses these URLs on every platform.
- Songs on a different drive from the app (for example OneDrive on `C:` with the app on `D:`)
  played silently. Both audio decks now request CORS, and the protocol handler answers it.
- Files with `#`, `?` or `%` in their names now play.
- Album art embedded in the file now loads.
- The Intel macOS CI job moved off the retired `macos-13` runner.

### Security
- Electron 42.4 → 42.11.18, music-metadata 11.13 → 11.16.1, and node-llama-cpp 3.18 → 3.22.4.
- Build scripts exclude dev-only files (`debug.log`, `.bak` backups, `.github/`, `docs/`, `test/`) from packages.
- A warning is logged when OS encryption is unavailable and a secret must be stored in plaintext.

### Added
- Unit tests (`npm test`). Lint now covers every JavaScript file.
- The hidden audio engine's console is copied to `debug.log` to help diagnose silent playback.

## [2.0.0] - 2026-07-12

### Added
- macOS support, plus a GitHub Actions workflow that builds Apple Silicon and Intel apps.
- Discord Rich Presence and Last.fm scrobbling (optional).
- Optional Lyric Mood AI, using a local Qwen model or the Anthropic API.
- Crisis-aware custom mood prompts.
- A distinct "Uplifting" mood.
- MP3 damage detection and safe repair, which keeps the original as a `.bak` backup.

### Changed
- BPM, key, and mood analysis moved from an LLM guessing from metadata to real audio analysis
  with Essentia.js. The license changed from MIT to AGPL-3.0 to match Essentia.js.
  See [docs/MIGRATION_NOTES.md](docs/MIGRATION_NOTES.md).

### Security
- Secrets are encrypted at rest with `safeStorage`.
- Sign-in callback servers listen on loopback only and check a `state` value.
- Windows are sandboxed and cannot open pop-ups or navigate away from the app.

## [1.1.0] - 2026-05-23
- Early public releases.

[Unreleased]: https://github.com/ShaneWWatson/Your-Own-Personal-DJ/compare/main...HEAD
[2.1.0]: https://github.com/ShaneWWatson/Your-Own-Personal-DJ/compare/5cdcf26...main
[2.0.1]: https://github.com/ShaneWWatson/Your-Own-Personal-DJ/compare/04914c4...5cdcf26
[2.0.0]: https://github.com/ShaneWWatson/Your-Own-Personal-DJ/commits/04914c4
