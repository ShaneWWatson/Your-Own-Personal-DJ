/**
 * @file ESLint flat configuration for Your Own Personal DJ.
 *
 * The project spans three JavaScript environments, each declared explicitly:
 *  - main.js / preload.js / discord-rpc.js / lastfm.js / folder-access.js / scripts/*.js → Electron main process & build scripts (Node.js, CommonJS)
 *  - media-url.js / lib/*.js     → shared by main (require) and renderers (<script>)
 *  - test/*.js                   → node:test unit tests (Node.js, CommonJS)
 *  - renderer.js / audio-renderer.js → Browser renderer (classic scripts)
 *  - audio-analysis-worker.js / lib/*.mjs → Web Worker / ES modules
 *
 * Run with: npm run lint
 */
import js from '@eslint/js';

export default [
  js.configs.recommended,
  {
    ignores: ['dist/**', 'node_modules/**', 'out/**', '.worktrees/**', '.superpowers/**']
  },
  {
    files: ['main.js', 'preload.js', 'discord-rpc.js', 'lastfm.js', 'folder-access.js', 'scripts/**/*.js', 'test/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'commonjs',
      globals: {
        require: 'readonly',
        module: 'readonly',
        process: 'readonly',
        __dirname: 'readonly',
        Buffer: 'readonly',
        console: 'readonly',
        URL: 'readonly',
        Response: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly'
      }
    }
  },
  {
    files: ['renderer.js', 'audio-renderer.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'script',
      globals: {
        window: 'readonly',
        document: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        localStorage: 'readonly',
        indexedDB: 'readonly',
        IDBKeyRange: 'readonly',
        Worker: 'readonly',
        FileReader: 'readonly',
        navigator: 'readonly',
        atob: 'readonly',
        AudioContext: 'readonly',
        requestAnimationFrame: 'readonly',
        cancelAnimationFrame: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
        Float32Array: 'readonly',
        // from media-url.js, loaded before these scripts
        mediaUrlForPath: 'readonly',
        artUrlForPath: 'readonly',
        // from lib/metadata.js, loaded before these scripts
        escapeHtml: 'readonly',
        cleanGenre: 'readonly',
        normalizeKey: 'readonly',
        NON_MUSIC_GENRES: 'readonly',
        // from lib/dj-engine.js, loaded before renderer.js
        SONIC_PROFILES: 'readonly',
        GENRE_MOOD_PROFILES: 'readonly',
        CRISIS_PATTERNS: 'readonly',
        MBID_UUID_RE: 'readonly',
        wordMatch: 'readonly',
        getSonicProfile: 'readonly',
        detectGenreMood: 'readonly',
        detectCrisisContent: 'readonly',
        getPrimaryArtist: 'readonly',
        areGenresCompatible: 'readonly',
        doesTrackMatchMood: 'readonly',
        getHeuristicScore: 'readonly',
        getHeuristicMetadata: 'readonly',
        weightedRandomPick: 'readonly',
        detectColdEnding: 'readonly',
        stripId3v2: 'readonly',
        isAlbumArtValid: 'readonly',
        sanitizeLibraryTrack: 'readonly',
        // from lib/audio-math.js, loaded before audio-renderer.js
        computeNormalizationGain: 'readonly',
        computeTempoMatchRate: 'readonly',
        computeBeatAlignedCue: 'readonly'
      }
    }
  },
  {
    files: ['media-url.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'script',
      globals: {
        URL: 'readonly',
        module: 'writable'
      }
    }
  },
  {
    files: ['lib/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'script',
      globals: {
        module: 'writable',
        require: 'readonly',
        Buffer: 'readonly',
        atob: 'readonly',
        console: 'readonly',
        Uint8Array: 'readonly',
        globalThis: 'readonly'
      }
    }
  },
  {
    files: ['lib/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        Float32Array: 'readonly'
      }
    }
  },
  {
    files: ['audio-analysis-worker.js', 'audio-decode-worker.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        self: 'readonly',
        postMessage: 'readonly',
        fetch: 'readonly',
        WebAssembly: 'readonly',
        console: 'readonly',
        Float32Array: 'readonly'
      }
    }
  },
  {
    rules: {
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
      'no-empty': ['warn', { allowEmptyCatch: true }]
    }
  }
];
