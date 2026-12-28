# Security Policy

## Supported Versions

Security fixes are released for the latest minor version of each supported major line.

| Version | Supported          |
| ------- | ------------------ |
| 2.1.x   | :white_check_mark: |
| 2.0.x   | :white_check_mark: (until 2.2.0 ships) |
| < 2.0   | :x:                |

## Reporting a Vulnerability

**Please do not open a public issue for security problems.**

Report privately by either:

1. **GitHub private reporting** — on the repository's **Security** tab, choose **Report a vulnerability** (if enabled), or
2. **Email** — shadowhawkxtech@gmail.com with the subject line `SECURITY: Your Own Personal DJ`.

Please include:

- The app version (shown in `package.json` or the window title) and your OS.
- Steps to reproduce, or a proof of concept.
- What an attacker could do with it (impact).
- Any relevant lines from `debug.log` (remove personal paths if you prefer).

### What to expect

| Step | Target time |
| ---- | ----------- |
| Acknowledge your report | within 7 days |
| Initial assessment | within 14 days |
| Fix or mitigation for confirmed high/critical issues | within 30 days |

This is a one-person project, so timelines are best-effort. You will be credited in the
[CHANGELOG](CHANGELOG.md) unless you ask not to be.

## Scope

In scope:

- The Electron main process, preload bridge, and renderer pages in this repository.
- The `app-media://` protocol handler (file access outside the scanned music folders).
- Storage of integration secrets (API keys, Discord / Last.fm tokens).
- The local OAuth callback servers used for Discord and Last.fm.

Out of scope:

- Vulnerabilities in third-party services (Anthropic, Discord, Last.fm) themselves.
- Issues that require an attacker to already control your user account or machine.
- Unsupported versions (see table above).

## Security Design (summary)

- Renderers run with `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`.
- The renderer ↔ main boundary is an explicit `contextBridge` allowlist in `preload.js`.
- Windows cannot open popups or navigate away from bundled app pages.
- `app-media://` only serves audio file types (plus embedded album art) outside the app directory.
- Tag writing and MP3 repair only modify files inside the music folders the user added.
- Secrets are encrypted at rest with Electron `safeStorage`.
- OAuth callback servers bind to `127.0.0.1`, use a per-attempt `state` token, and time out.
- Dependencies are watched by Dependabot, and CI runs `npm audit` on every pull request.
