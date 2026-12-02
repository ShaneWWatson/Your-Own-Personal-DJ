# Contributing to Your Own Personal DJ

Thanks for your interest in improving the app. This guide covers setup, the workflow,
and what a pull request needs before it can be merged.

## 1. Set up

Requirements: **Node.js 22.12 or newer** and Git.

```bash
git clone https://github.com/ShaneWWatson/Your-Own-Personal-DJ.git
cd Your-Own-Personal-DJ
npm install
npm start
```

## 2. Make a change

1. Create a branch from `main`: `git checkout -b fix/short-description`.
2. Keep each pull request focused on one fix or feature.
3. Run the checks locally before pushing:
   ```bash
   npm run lint
   npm test
   ```
4. If you changed playback, scanning, or tagging, start the app (`npm start`) and play at least
   one song. Lint and unit tests cannot catch silent audio.

## 3. Open a pull request

- Fill in the pull request template.
- Add a line under **[Unreleased]** in [CHANGELOG.md](CHANGELOG.md) for anything a user would notice.
- CI (lint, tests, `npm audit`) must pass.

## Code style

- ESLint enforces the rules; `npm run lint` must be clean.
- New source files start with an `@file` header and the `@license AGPL-3.0-or-later` notice.
- Document non-obvious functions with JSDoc (`@param`, `@returns`).
- Never weaken the Electron security settings (`contextIsolation`, `sandbox`,
  `nodeIntegration: false`). New IPC channels must be added explicitly to `preload.js`.

## Commit messages

Use a short imperative summary line (under ~72 characters), e.g. `Fix BPM tag not saved to MP3s`.
Add a body when the *why* is not obvious.

## Reporting bugs and requesting features

Use the issue templates on GitHub. For security problems, follow [SECURITY.md](SECURITY.md)
instead of opening a public issue.

## License

By contributing, you agree that your contributions are licensed under the
**GNU Affero General Public License v3.0 or later**, the same license as the project
(see [LICENSE](LICENSE)).

Please also follow our [Code of Conduct](CODE_OF_CONDUCT.md).
