/**
 * @file ESLint flat configuration for Your Own Personal DJ.
 *
 * The project spans three JavaScript environments, each declared explicitly:
 *  - main.js / preload.js / discord-rpc.js / lastfm.js / folder-access.js → Electron main process (Node.js, CommonJS)
 *  - media-url.js                → shared by main (require) and renderers (<script>)
 *  - test/*.js                   → node:test unit tests (Node.js, CommonJS)
 *  - renderer.js / audio-renderer.js → Browser renderer (classic scripts)
 *  - audio-analysis-worker.js    → Web Worker (ES module)
 *
 * Run with: npm run lint
 */
import js from '@eslint/js';

export default [
  js.configs.recommended,
  {
    ignores: ['dist/**', 'node_modules/**', 'out/**']
  },
  {
    files: ['main.js', 'preload.js', 'discord-rpc.js', 'lastfm.js', 'folder-access.js', 'test/**/*.js'],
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
        artUrlForPath: 'readonly'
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
