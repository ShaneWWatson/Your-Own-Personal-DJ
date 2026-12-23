/**
 * @file renderer.js — Main UI renderer process.
 *
 * Responsibilities: library state and IndexedDB persistence, the heuristic
 * DJ selection engine (Sonic DNA), background processors (Essentia analysis,
 * album-art repair, file-health), MusicBrainz enrichment, and all dashboard
 * UI interactions. Audio playback itself lives in audio-renderer.js.
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 */

// State Management
let state = {
  library: [],
  queue: [],
  history: [],
  mood: 'chill', // default
  customMoodPrompt: '',

  // Lyric Mood AI master switch (mirrors the on-screen toggle, persisted to
  // localStorage). Defaults OFF — picks come from Sonic DNA / BPM / key alone
  // until the user opts in. When false, the lyric model is never called and any
  // cached verdicts are ignored.
  lyricAiEnabled: false,

  // Lyric Mood AI: "<moodKey>::<path>" → true/false (does the lyric fit?).
  // In-memory only; rebuilt on demand per mood. moodKey is the mood name, or
  // "custom::<prompt>" for custom vibes, so verdicts never leak across moods.
  lyricVerdicts: new Map(),
  currentTrack: null,
  isPlaying: false,
  isScanning: false,
  folders: [],
  engineStatus: 'checking', // checking, connected, fallback, offline
  engineModel: null,
  isEnrichmentEnabled: true,
  
  // DJ Settings
  crossfadeDuration: 10, // must match the audio-renderer default and the settings slider value
  isCrossfading: false,
  masterVolume: 0.8,
  outputDeviceId: 'default',
  isDraggingSlider: false,
  currentTime: 0,
  duration: 0
};

// Base64 encoded generic record label to ensure it loads reliably across all systems
const GENERIC_LABEL_SVG = `data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMDAiIGhlaWdodD0iMTAwIiB2aWV3Qm94PSIwIDAgMTAwIDEwMCI+PGRlZnM+PGxpbmVhckdyYWRpZW50IGlkPSJncmFkIiB4MT0iMCUiIHkxPSIwJSIgeDI9IjEwMCUiIHkyPSIxMDAlIj48c3RvcCBvZmZzZXQ9IjAlIiBzdG9wLWNvbG9yPSIjOGI1Y2Y2IiAvPjxzdG9wIG9mZnNldD0iMTAwJSIgc3RvcC1jb2xvcj0iI2VjNDg5OSIgLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48Y2lyY2xlIGN4PSI1MCIgY3k9IjUwIiByPSI1MCIgZmlsbD0idXJsKCNncmFkKSIgLz48Y2lyY2xlIGN4PSI1MCIgY3k9IjUwIiByPSI0NCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJyZ2JhKDI1NSwyNTUsMjU1LDAuMjUpIiBzdHJva2Utd2lkdGg9IjEuNSIgLz48Y2lyY2xlIGN4PSI1MCIgY3k9IjUwIiByPSIzOCIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJyZ2JhKDI1NSwyNTUsMjU1LDAuMTUpIiBzdHJva2Utd2lkdGg9IjEiIC8+PGNpcmNsZSBjeD0iNTAiIGN5PSI1MCIgcj0iMjgiIGZpbGw9Im5vbmUiIHN0cm9rZT0icmdiYSgyNTUsMjU1LDI1NSwwLjEpIiBzdHJva2Utd2lkdGg9IjEiIC8+PGNpcmNsZSBjeD0iNTAiIGN5PSI1MCIgcj0iOSIgZmlsbD0ibm9uZSIgc3Ryb2tlPSJyZ2JhKDI1NSwyNTUsMjU1LDAuMykiIHN0cm9rZS13aWR0aD0iMSIgLz48dGV4dCB4PSI1MCIgeT0iMzgiIGZvbnQtZmFtaWx5PSJzeXN0ZW0tdWksIC1hcHBsZS1zeXN0ZW0sIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMTIiIGZvbnQtd2VpZ2h0PSI5MDAiIGZpbGw9IiNmZmZmZmYiIHRleHQtYW5jaG9yPSJtaWRkbGUiIGxldHRlci1zcGFjaW5nPSIxIj5ZT1A8L3RleHQ+PHRleHQgeD0iNTAiIHk9IjcwIiBmb250LWZhbWlseT0ic3lzdGVtLXVpLCAtYXBwbGUtc3lzdGVtLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjEyIiBmb250LXdlaWdodD0iOTAwIiBmaWxsPSIjZmZmZmZmIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBsZXR0ZXItc3BhY2luZz0iMSI+REo8L3RleHQ+PHRleHQgeD0iNTAiIHk9IjIyIiBmb250LWZhbWlseT0ic3lzdGVtLXVpLCAtYXBwbGUtc3lzdGVtLCBzYW5zLXNlcmlmIiBmb250LXNpemU9IjQiIGZvbnQtd2VpZ2h0PSI3MDAiIGZpbGw9InJnYmEoMjU1LDI1NSwyNTUsMC44KSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgbGV0dGVyLXNwYWNpbmc9IjIiPlBFUlNPTkFMIE1JWDwvdGV4dD48dGV4dCB4PSI1MCIgeT0iODIiIGZvbnQtZmFtaWx5PSJzeXN0ZW0tdWksIC1hcHBsZS1zeXN0ZW0sIHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iNCIgZm9udC13ZWlnaHQ9IjcwMCIgZmlsbD0icmdiYSgyNTUsMjU1LDI1NSwwLjgpIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIiBsZXR0ZXItc3BhY2luZz0iMiI+QUkgTVVTSUMgRU5HSU5FPC90ZXh0Pjwvc3ZnPg==`;

// DOM Elements
const foldersList = document.getElementById('folders-list');
const btnAddFolder = document.getElementById('btn-add-folder');
const btnStartScan = document.getElementById('btn-start-scan');
const scanProgressContainer = document.getElementById('scan-progress-container');
const scanProgressBar = document.getElementById('scan-progress-bar');
const scanStatusText = document.getElementById('scan-status-text');
const scanPercentage = document.getElementById('scan-percentage');

const analysisProgressContainer = document.getElementById('analysis-progress-container');
const analysisProgressBar = document.getElementById('analysis-progress-bar');
const analysisStatusText = document.getElementById('analysis-status-text');
const analysisPercentage = document.getElementById('analysis-percentage');

const aiStatusBadge = document.getElementById('ai-status-badge');
const aiStatusText = document.getElementById('ai-status-text');
const aiModelName = document.getElementById('ai-model-name');
const aiConsole = document.getElementById('ai-console');

const moodsContainer = document.getElementById('moods-container');
const customMoodContainer = document.getElementById('custom-mood-container');
const customMoodInput = document.getElementById('custom-mood-input');
const btnApplyCustomMood = document.getElementById('btn-apply-custom-mood');

// Lyric Mood AI + crisis support modal
const lyricAiStatusBadge = document.getElementById('lyric-ai-status-badge');
const lyricAiProviderSelect = document.getElementById('lyric-ai-provider-select');
const anthropicConfigFields = document.getElementById('anthropic-config-fields');
const anthropicKeyInput = document.getElementById('anthropic-key-input');
const anthropicModelSelect = document.getElementById('anthropic-model-select');
const btnSaveAiConfig = document.getElementById('btn-save-ai-config');
const crisisModal = document.getElementById('crisis-modal');
const btnCrisis988 = document.getElementById('btn-crisis-988');
const btnCrisisContinue = document.getElementById('btn-crisis-continue');
const btnCrisisCancel = document.getElementById('btn-crisis-cancel');

const trackTitle = document.getElementById('track-title');
const trackArtist = document.getElementById('track-artist');
const trackAlbum = document.getElementById('track-album');
const albumArt = document.getElementById('album-art');
albumArt.onerror = () => {
  if (!albumArt.src.startsWith('data:image/svg+xml')) {
    albumArt.src = GENERIC_LABEL_SVG;
  }
};
const vinylDisc = document.getElementById('vinyl-disc');
const canvas = document.getElementById('waveform-visualizer');

const trackDurationCurrent = document.getElementById('track-duration-current');
const trackDurationTotal = document.getElementById('track-duration-total');
const progressSlider = document.getElementById('progress-slider');

const btnPrev = document.getElementById('btn-prev');
const btnPlay = document.getElementById('btn-play');
const btnNext = document.getElementById('btn-next');
const btnMute = document.getElementById('btn-mute');
const volumeSlider = document.getElementById('volume-slider');

const comingUpList = document.getElementById('coming-up-list');
const toggleEnrichment = document.getElementById('toggle-enrichment');
const enrichmentContent = document.getElementById('enrichment-content');

const libraryTableBody = document.getElementById('library-table-body');
const librarySearch = document.getElementById('library-search');

const popupNotification = document.getElementById('popup-notification');
const popupTitle = document.getElementById('popup-title');
const popupMessage = document.getElementById('popup-message');
const btnPopupClose = document.getElementById('btn-popup-close');

const genreBadge = document.getElementById('genre-badge');
const bpmBadge = document.getElementById('bpm-badge');
const keyBadge = document.getElementById('key-badge');
const moodBadge = document.getElementById('mood-badge');

const svgPlay = document.getElementById('svg-play');
const svgPause = document.getElementById('svg-pause');
const svgVolume = document.getElementById('svg-volume');

// Settings Elements
const btnSettings = document.getElementById('btn-settings');
const btnSettingsClose = document.getElementById('btn-settings-close');
const settingsModal = document.getElementById('settings-modal');
const selectOutputDevice = document.getElementById('select-output-device');
const crossfadeSlider = document.getElementById('crossfade-slider');
const crossfadeValue = document.getElementById('crossfade-value');

// Initialize visualizer context
const ctx = canvas.getContext('2d');
canvas.width = canvas.parentElement.clientWidth;
canvas.height = 48;

// --- IndexedDB Database Persistence ---
const DB_NAME = 'YourOwnPersonalDJ_DB';
const DB_VERSION = 2;

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains('folders')) {
        db.createObjectStore('folders', { keyPath: 'path' });
      }
      if (!db.objectStoreNames.contains('tracks')) {
        const trackStore = db.createObjectStore('tracks', { keyPath: 'path' });
        trackStore.createIndex('mood', 'mood', { unique: false });
        trackStore.createIndex('bpm', 'bpm', { unique: false });
      }
      if (!db.objectStoreNames.contains('playHistory')) {
        const histStore = db.createObjectStore('playHistory', { autoIncrement: true });
        histStore.createIndex('playedAt', 'playedAt', { unique: false });
      }
    };
    request.onsuccess = (event) => resolve(event.target.result);
    request.onerror = (event) => reject(event.target.error);
  });
}

async function dbSaveHistoryEntry(entry) {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('playHistory', 'readwrite');
      const store = transaction.objectStore('playHistory');
      store.add(entry);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (err) {
    console.error('Error saving history entry:', err);
  }
}

async function dbLoadHistory() {
  try {
    const db = await openDB();
    const all = await new Promise((resolve, reject) => {
      const tx = db.transaction('playHistory', 'readonly');
      const req = tx.objectStore('playHistory').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    const cutoff = Date.now() - (2 * 60 * 60 * 1000);
    return all.filter(h => h.playedAt > cutoff);
  } catch (err) {
    console.error('Error loading history:', err);
    return [];
  }
}

async function dbPruneHistory() {
  try {
    const db = await openDB();
    const cutoff = Date.now() - (2 * 60 * 60 * 1000);
    await new Promise((resolve) => {
      const tx = db.transaction('playHistory', 'readwrite');
      const index = tx.objectStore('playHistory').index('playedAt');
      index.openCursor(IDBKeyRange.upperBound(cutoff, true)).onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) { cursor.delete(); cursor.continue(); }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (err) {
    console.error('Error pruning history:', err);
  }
}

async function dbGetFolders() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('folders', 'readonly');
    const store = transaction.objectStore('folders');
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result.map(f => f.path));
    request.onerror = () => reject(request.error);
  });
}

async function dbAddFolder(path) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('folders', 'readwrite');
    const store = transaction.objectStore('folders');
    const request = store.put({ path });
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function dbRemoveFolder(path) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('folders', 'readwrite');
    const store = transaction.objectStore('folders');
    const request = store.delete(path);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function dbGetTracks() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('tracks', 'readonly');
    const store = transaction.objectStore('tracks');
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function dbSaveTrack(track) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('tracks', 'readwrite');
    const store = transaction.objectStore('tracks');
    const request = store.put(track);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function dbSaveTracksBatch(tracks) {
  if (tracks.length === 0) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('tracks', 'readwrite');
    const store = transaction.objectStore('tracks');
    tracks.forEach(t => store.put(t));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

async function dbDeleteTracksBatch(paths) {
  if (paths.length === 0) return;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('tracks', 'readwrite');
    const store = transaction.objectStore('tracks');
    paths.forEach(p => store.delete(p));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
  });
}

// --- local AI Web Worker Manager ---
let aiWorker = null;
const pendingWorkerRequests = new Map();
let workerRequestId = 0;

async function initAIWorker() {
  state.engineStatus = 'checking';
  updateAIStatusUI();
  logConsole('Initializing local AI Web Worker thread...', 'system');

  aiWorker = new Worker('audio-analysis-worker.js?v=' + Date.now(), { type: 'module' });

  aiWorker.onmessage = (event) => {
    const { type, id, data, error } = event.data;

    if (type === 'status-update') {
      const { status, model, log, logType } = data;
      if (status) {
        state.engineStatus = status;
        updateAIStatusUI();
      }
      if (model) {
        state.engineModel = model;
        updateAIStatusUI();
      }
      if (log) {
        logConsole(log, logType || 'system');
      }
      if (data.detail && window.api.logDebug) {
        window.api.logDebug(`[engine-detail] ${data.detail}`);
      }
    } else {
      const pending = pendingWorkerRequests.get(id);
      if (pending) {
        pendingWorkerRequests.delete(id);
        if (error) {
          pending.reject(new Error(error));
        } else {
          pending.resolve(data);
        }
      }
    }
  };

  aiWorker.onerror = (err) => {
    console.error('AI Web Worker Error:', err);
    if (window.api.logDebug) window.api.logDebug(`[worker-error] ${err.message || 'unknown worker error'}`);
    logConsole('The audio analysis engine ran into a problem — analysis will continue with a simpler method. (Details saved to debug.log.)', 'danger');
  };

  // Essentia.js WebAssembly ships bundled with the app — no model download needed.
  sendWorkerRequest('init');
}

function sendWorkerRequest(action, payload = {}, transfer = []) {
  return new Promise((resolve, reject) => {
    const id = ++workerRequestId;
    pendingWorkerRequests.set(id, { resolve, reject });
    aiWorker.postMessage({ action, id, payload }, transfer);
  });
}

// --- Audio Process Communication Manager ---
function sendAudioCommand(command, payload = {}) {
  window.api.sendToAudio({ command, payload });
}

function setupAudioEvents() {
  window.api.onAudioEvent((data) => {
    const { event, data: payload } = data;

    switch (event) {
      case 'timeupdate':
        state.currentTime = payload.currentTime;
        state.duration = payload.duration;
        if (!state.isDraggingSlider) {
          progressSlider.value = (payload.currentTime / payload.duration) * 100;
          trackDurationCurrent.innerText = formatDuration(payload.currentTime);
        }
        break;

      case 'play':
        state.isPlaying = true;
        vinylDisc.classList.add('playing');
        vinylDisc.classList.remove('paused');
        svgPlay.classList.add('hidden');
        svgPause.classList.remove('hidden');
        startSimulatedVisualizer();
        break;

      case 'pause':
        state.isPlaying = false;
        vinylDisc.classList.remove('playing');
        vinylDisc.classList.add('paused');
        svgPlay.classList.remove('hidden');
        svgPause.classList.add('hidden');
        break;

      case 'loadedmetadata':
        state.duration = payload.duration;
        trackDurationTotal.innerText = formatDuration(payload.duration);
        break;

      case 'ended':
        logConsole('Track finished. Transitioning...', 'info');
        skipTrack();
        break;

      case 'request-next-track':
        playNextTrackFromQueue();
        break;

      case 'crossfade-start':
        handleCrossfadeStart(payload.track);
        break;

      case 'crossfade-end':
        handleCrossfadeEnd();
        break;

      case 'seeked':
        state.isDraggingSlider = false;
        break;

      case 'log':
        logConsole(payload.message, payload.type);
        break;

      case 'error':
        logConsole(payload.message, 'danger');
        break;
    }
  });
}

function handleCrossfadeStart(track) {
  // Sync state
  state.currentTrack = track;
  state.isCrossfading = true; // Set crossfading state temporarily during switch
  updateNowPlayingUI();

  // Save history
  const histEntry = { path: track.path, artist: track.artist, playedAt: Date.now() };
  state.history.push(histEntry);
  dbSaveHistoryEntry(histEntry);
  if (state.history.length > 100) state.history.shift();

  if (state.isEnrichmentEnabled) {
    enrichMetadata(track.artist, track.title);
  }
}

async function handleCrossfadeEnd() {
  state.isCrossfading = false;
  await fillQueue();
}

// Initialize App & Database
window.addEventListener('load', async () => {
  logConsole('Initializing Your Own Personal DJ...', 'system');
  
  // Set up audio events bridge
  setupAudioEvents();
  
  // Load folders and library from IndexedDB (with legacy auto-migration)
  let foldersListDB = [];
  let tracksDB = [];
  
  try {
    foldersListDB = await dbGetFolders();
    tracksDB = await dbGetTracks();
  } catch (err) {
    console.error('IndexedDB load error:', err);
    logConsole(`Database initialization error: ${err.message}`, 'danger');
  }
  
  if (foldersListDB.length > 0 || tracksDB.length > 0) {
    state.library = tracksDB.map(t => {
      t.path = normalizePath(t.path);
      delete t.sonicProfile; // force re-classification with updated rules
      return sanitizeLibraryTrack(t);
    });
    state.folders = foldersListDB.map(normalizePath);
    logConsole(`Loaded ${state.library.length} tracks from IndexedDB cache.`, 'success');
  } else {
    // Database is empty. Check if we need to migrate from legacy library.md
    logConsole('Checking for legacy library.md database for migration...', 'system');
    const migrated = await window.api.loadLibrary();
    if (migrated) {
      state.folders = (migrated.folders || []).map(normalizePath);
      state.library = (migrated.library || []).map(t => {
        t.path = normalizePath(t.path);
        return sanitizeLibraryTrack(t);
      });
      
      // Save folders and tracks to IndexedDB
      for (const f of state.folders) {
        await dbAddFolder(f);
      }
      await dbSaveTracksBatch(state.library);
      logConsole(`Successfully migrated ${state.library.length} tracks from library.md to IndexedDB.`, 'success');
      showNotification('Migration Complete', 'Successfully imported legacy music library to IndexedDB.');
    } else {
      // Attempt to load system default music folder
      const systemMusic = await window.api.getSystemMusicFolder();
      if (systemMusic) {
        const normSystemMusic = normalizePath(systemMusic);
        state.folders.push(normSystemMusic);
        await dbAddFolder(normSystemMusic);
      }
    }
  }

  // Tell the main process which folders are in use, so tag writing and
  // repair stay limited to them (see folder-access.js).
  try {
    await window.api.syncMusicFolders(state.folders);
  } catch (err) {
    console.error('Failed to sync music folders:', err);
  }

  // Show the real app version (from package.json) in Settings.
  window.api.getAppVersion()
    .then(v => { const el = document.getElementById('app-version'); if (el && v) el.textContent = v; })
    .catch(() => {});

  // Restore play history so cooldowns survive close/reopen
  try {
    const savedHistory = await dbLoadHistory();
    state.history = savedHistory;
    if (savedHistory.length > 0) {
      logConsole(`Restored ${savedHistory.length} recent play history entries.`, 'system');
    }
    dbPruneHistory(); // fire-and-forget cleanup of entries older than 2 hours
  } catch (err) {
    console.error('Failed to load play history:', err);
  }

  renderFoldersList();
  renderLibraryTable();
  checkScanButtonState();
  updateAnalysisProgress();

  // Set up settings triggers
  setUpSettings();

  // Set up tabs triggers
  setUpTabs();

  // Set up mood selector
  setUpMoodSelector();

  // Set up Lyric Mood AI settings + crisis support modal
  setUpAiSettings();
  setUpLyricAiToggle();
  setUpDiscordSettings();
  setUpLastfmSettings();
  setUpCrisisModal();

  // Set up audio player triggers (UI side)
  setUpAudioPlayerControls();

  // Initialize local AI engine in Worker
  initAIWorker();

  // Start background metadata processor
  setInterval(backgroundMetadataProcessor, 6000);

  // Start background album-art inspector/repairer (staggered so the two
  // processors and MusicBrainz requests don't pile up)
  setInterval(backgroundArtProcessor, 9000);

  // Start background file-health inspector (damage detection + MP3 repair)
  setInterval(backgroundHealthProcessor, 10000);
});

window.addEventListener('resize', () => {
  canvas.width = canvas.parentElement.clientWidth;
});

/**
 * Append a line to the on-screen console and mirror it into debug.log.
 * Auto-scroll only happens when the user is already at the bottom of the log.
 * @param {string} message - Human-readable message (already user-friendly).
 * @param {'system'|'info'|'success'|'warning'|'danger'|'ai'} [type='system']
 */
function logConsole(message, type = 'system') {
  const line = document.createElement('div');
  line.className = `console-line ${type}`;

  const now = new Date();
  const timeStr = now.toTimeString().split(' ')[0];
  line.innerText = `[${timeStr}] ${message}`;

  // Only follow the newest message if the user is already at (or near) the
  // bottom of the log. If they have scrolled up to read something, leave
  // their view exactly where it is.
  const wasAtBottom = (aiConsole.scrollHeight - aiConsole.scrollTop - aiConsole.clientHeight) < 24;
  aiConsole.appendChild(line);
  if (wasAtBottom) {
    aiConsole.scrollTop = aiConsole.scrollHeight;
  }

  // Mirror every console line into debug.log (written next to the executable)
  if (window.api.logDebug) {
    window.api.logDebug(`[${type}] ${message}`);
  }
}

// Custom Notification Dialog
let notificationTimeoutId = null;

function showNotification(title, message) {
  popupTitle.innerText = title;
  popupMessage.innerText = message;
  popupNotification.classList.remove('hidden');

  if (notificationTimeoutId) {
    clearTimeout(notificationTimeoutId);
  }
  notificationTimeoutId = setTimeout(() => {
    popupNotification.classList.add('hidden');
    notificationTimeoutId = null;
  }, 5000);
}

btnPopupClose.addEventListener('click', () => {
  if (notificationTimeoutId) {
    clearTimeout(notificationTimeoutId);
    notificationTimeoutId = null;
  }
  popupNotification.classList.add('hidden');
});

// --- Settings Section & Audio Output Device ---
function setUpSettings() {
  btnSettings.addEventListener('click', () => {
    settingsModal.classList.remove('hidden');
    updateOutputDevices();
    updateModelStatusUI();
  });
  
  btnSettingsClose.addEventListener('click', () => {
    settingsModal.classList.add('hidden');
  });

  // Close modal when clicking on the overlay backdrop
  settingsModal.addEventListener('click', (e) => {
    if (e.target === settingsModal) {
      settingsModal.classList.add('hidden');
    }
  });

  crossfadeSlider.addEventListener('input', (e) => {
    const val = parseInt(e.target.value);
    state.crossfadeDuration = val;
    crossfadeValue.innerText = `${val}s`;
    sendAudioCommand('set-crossfade-duration', { duration: val });
  });

  selectOutputDevice.addEventListener('change', async (e) => {
    const deviceId = e.target.value;
    state.outputDeviceId = deviceId;
    sendAudioCommand('set-output-device', { deviceId });
  });

  // Internet Metadata enrichment on/off switch
  toggleEnrichment.addEventListener('change', (e) => {
    state.isEnrichmentEnabled = e.target.checked;
    logConsole(`Internet metadata enrichment ${state.isEnrichmentEnabled ? 'enabled' : 'disabled'}.`, 'info');
    if (state.isEnrichmentEnabled && state.currentTrack) {
      enrichMetadata(state.currentTrack.artist, state.currentTrack.title);
    } else if (!state.isEnrichmentEnabled) {
      enrichmentContent.innerHTML = `
        <div class="enrichment-placeholder">
          <p>Internet Metadata is turned off. Flip the switch to pull details from MusicBrainz.</p>
        </div>
      `;
    }
  });
}

async function updateModelStatusUI() {
  // Essentia.js is bundled with the application; there is no separate model to
  // download. Just reflect a "Bundled" ready state on the badge if present.
  try {
    const badge = document.getElementById('model-status-badge');
    if (!badge) return;
    badge.innerText = 'Bundled';
    badge.style.background = 'rgba(16, 185, 129, 0.15)';
    badge.style.color = 'var(--success)';
    badge.style.borderColor = 'rgba(16, 185, 129, 0.2)';
  } catch (err) {
    console.error('Error updating engine status UI:', err);
  }
}

async function updateOutputDevices() {
  try {
    // Chromium only reveals output-device names after an audio permission
    // grant. Ask once, then stop the tracks at once so the microphone is never
    // left open.
    try {
      const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
      probe.getTracks().forEach(track => track.stop());
    } catch {
      // Permission denied or no input device: device names stay generic.
    }
    
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioOutputs = devices.filter(device => device.kind === 'audiooutput');
    
    selectOutputDevice.innerHTML = '';
    
    if (audioOutputs.length === 0) {
      const option = document.createElement('option');
      option.value = 'default';
      option.innerText = 'Default Device';
      selectOutputDevice.appendChild(option);
      return;
    }

    audioOutputs.forEach(device => {
      const option = document.createElement('option');
      option.value = device.deviceId;
      option.innerText = device.label || `Output Device (${device.deviceId.slice(0, 5)}...)`;
      selectOutputDevice.appendChild(option);
    });

    if (state.outputDeviceId && audioOutputs.some(d => d.deviceId === state.outputDeviceId)) {
      selectOutputDevice.value = state.outputDeviceId;
    } else {
      selectOutputDevice.value = 'default';
    }
  } catch (err) {
    console.error('Error listing output devices:', err);
  }
}

// --- Folder Management & Library Scanning ---
btnAddFolder.addEventListener('click', async () => {
  const folderPath = await window.api.selectFolder();
  if (folderPath) {
    const normalizedFolder = normalizePath(folderPath);
    if (!state.folders.includes(normalizedFolder)) {
      state.folders.push(normalizedFolder);
      renderFoldersList();
      
      await dbAddFolder(normalizedFolder);
      checkScanButtonState();
      logConsole(`Added directory: ${normalizedFolder}`, 'system');
    }
  }
});

function updateAIStatusUI() {
  const statusMap = {
    checking: { label: 'Checking...', cls: 'fallback' },
    connected: { label: 'Connected', cls: 'connected' },
    fallback: { label: 'Heuristic Mode', cls: 'fallback' },
    offline: { label: 'Offline', cls: 'offline' }
  };
  const s = statusMap[state.engineStatus] || statusMap.checking;
  aiStatusBadge.className = `ai-status-badge ${s.cls}`;
  aiStatusText.innerText = s.label;
  aiModelName.innerText = state.engineModel || 'Loading local model...';
}

function renderLibraryTable() {
  const query = (librarySearch.value || '').toLowerCase().trim();
  const tracks = query
    ? state.library.filter(t =>
        (t.title || '').toLowerCase().includes(query) ||
        (t.artist || '').toLowerCase().includes(query) ||
        (t.genre || '').toLowerCase().includes(query)
      )
    : state.library;

  if (tracks.length === 0) {
    libraryTableBody.innerHTML = `<tr><td colspan="9" class="text-center">${
      query ? 'No tracks match your search.' : 'No tracks in library yet. Add folders and scan.'
    }</td></tr>`;
    return;
  }

  libraryTableBody.innerHTML = tracks.map(track => {
    const isPlaying = state.currentTrack && state.currentTrack.path === track.path;
    const mood = track.mood ? track.mood.charAt(0).toUpperCase() + track.mood.slice(1) : '—';
    return `<tr class="${isPlaying ? 'playing' : ''}" data-path="${escapeHtml(track.path)}" style="cursor:pointer">
      <td>${escapeHtml(track.title || '—')}</td>
      <td>${escapeHtml(track.artist || '—')}</td>
      <td>${escapeHtml(track.album || '—')}</td>
      <td>${escapeHtml(track.genre || '—')}</td>
      <td>${track.bpm ? track.bpm : '—'}</td>
      <td>${escapeHtml(track.key || '—')}</td>
      <td>${escapeHtml(mood)}</td>
      <td>${formatDuration(track.duration || 0)}</td>
      <td>${escapeHtml((track.format || '').toUpperCase())}</td>
    </tr>`;
  }).join('');

  libraryTableBody.querySelectorAll('tr[data-path]').forEach(row => {
    row.addEventListener('click', () => {
      const track = state.library.find(t => t.path === row.dataset.path);
      if (track) playTrack(track);
    });
  });
}

if (librarySearch) {
  librarySearch.addEventListener('input', () => renderLibraryTable());
}

function renderFoldersList() {
  foldersList.innerHTML = '';
  state.folders.forEach((folder, idx) => {
    const item = document.createElement('div');
    item.className = 'folder-item';
    
    const pathSpan = document.createElement('span');
    pathSpan.className = 'folder-path';
    pathSpan.innerText = folder;
    pathSpan.title = folder;
    
    const btnRemove = document.createElement('button');
    btnRemove.className = 'btn-icon';
    btnRemove.innerHTML = `
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M18 6 6 18M6 6l12 12"></path>
      </svg>
    `;
    btnRemove.addEventListener('click', async () => {
      state.folders.splice(idx, 1);
      renderFoldersList();
      
      await dbRemoveFolder(normalizePath(folder));
      window.api.syncMusicFolders(state.folders).catch(() => {});
      checkScanButtonState();
      logConsole(`Removed directory: ${folder}`, 'system');
    });

    item.appendChild(pathSpan);
    item.appendChild(btnRemove);
    foldersList.appendChild(item);
  });
}

function checkScanButtonState() {
  if (state.folders.length > 0) {
    btnStartScan.removeAttribute('disabled');
    btnStartScan.classList.remove('disabled');
  } else {
    btnStartScan.setAttribute('disabled', 'true');
    btnStartScan.classList.add('disabled');
  }
}

btnStartScan.addEventListener('click', async () => {
  if (state.isScanning) return;
  
  logConsole('Starting full library re-analysis for accuracy...', 'info');

  // Reset metadata for ALL tracks to ensure accuracy across classification, loudness, and art.
  for (const track of state.library) {
    track.path = normalizePath(track.path);
    track.bpm = null;
    track.key = null;
    track.mood = null;
    track.beatOffset = null;
    track.loudness = null;
    track.undecodable = false;
    delete track.isHeuristic;
    delete track.endingCold;
    delete track.artCheckedAt;
    delete track.healthCheckedAt;
    delete track.health;
    // Rescan amnesty: give parked/cooling-down tracks a fresh analysis budget
    clearAnalysisFailure(track);

    // We only clear albumArt if it's NOT a high-quality external URL or long base64 string
    // to give the system a chance to re-fetch/embed it if it was missing or low-res.
    if (!track.albumArt || track.albumArt.length < 500) {
      track.albumArt = null;
    }

    await dbSaveTrack(track);
  }

  logConsole(`Reset ${state.library.length} tracks for full Essentia & Vibe re-analysis.`, 'success');
  renderLibraryTable();
  updateAnalysisProgress();

  state.isScanning = true;
  btnStartScan.setAttribute('disabled', 'true');
  btnStartScan.classList.add('disabled');
  
  scanProgressContainer.classList.remove('hidden');
  scanProgressBar.style.width = '0%';
  scanPercentage.innerText = '0%';
  scanStatusText.innerText = 'Reading directories...';
  
  state.scannedPaths = new Set();
  
  logConsole('Starting asynchronous library scan...', 'info');
  window.api.startScan(state.folders);
});

let libraryRenderTimeout = null;

window.api.onScanProgress(async (data) => {
  const { current, total, track } = data;
  const percent = Math.round((current / total) * 100);
  
  scanProgressBar.style.width = `${percent}%`;
  scanPercentage.innerText = `${percent}%`;
  scanStatusText.innerText = `Scanned ${current}/${total} files`;

  track.path = normalizePath(track.path);

  if (state.scannedPaths) {
    state.scannedPaths.add(track.path);
  }

  const existingIdx = state.library.findIndex(t => t.path === track.path);
  if (existingIdx !== -1) {
    if (track.bpm === null && state.library[existingIdx].bpm !== null) {
      track.bpm = state.library[existingIdx].bpm;
    }
    if (track.key === null && state.library[existingIdx].key !== null) {
      track.key = state.library[existingIdx].key;
    }
    if ((track.mood === undefined || track.mood === null) && state.library[existingIdx].mood) {
      track.mood = state.library[existingIdx].mood;
    }
    if ((track.beatOffset === undefined || track.beatOffset === null) && state.library[existingIdx].beatOffset !== null && state.library[existingIdx].beatOffset !== undefined) {
      track.beatOffset = state.library[existingIdx].beatOffset;
    }
    if (state.library[existingIdx].undecodable) {
      track.undecodable = true;
    }
    if (!isAlbumArtValid(track.albumArt) && isAlbumArtValid(state.library[existingIdx].albumArt)) {
      track.albumArt = state.library[existingIdx].albumArt;
    }
    if (state.library[existingIdx].endingCold !== undefined) {
      track.endingCold = state.library[existingIdx].endingCold;
    }
    state.library[existingIdx] = track;
  } else {
    state.library.push(track);
  }

  // Save the single track directly to IndexedDB
  await dbSaveTrack(track);

  if (!libraryRenderTimeout) {
    libraryRenderTimeout = setTimeout(() => {
      renderLibraryTable();
      libraryRenderTimeout = null;
    }, 300);
  }
});

window.api.onScanComplete(async (data) => {
  state.isScanning = false;
  checkScanButtonState();
  scanProgressContainer.classList.add('hidden');
  
  // Clean up dead/deleted paths that were not found in the scan.
  // Skip cleanup entirely if the scan errored or found nothing — otherwise a
  // disconnected drive or failed scan would wipe the whole library.
  if (data.error || data.total === 0) {
    delete state.scannedPaths;
    if (data.error) logConsole(`Scan failed: ${data.error}. Library left untouched.`, 'danger');
  } else if (state.scannedPaths) {
    const deadTracks = state.library.filter(t => !state.scannedPaths.has(normalizePath(t.path)));
    const deadPaths = deadTracks.map(t => normalizePath(t.path));
    
    await dbDeleteTracksBatch(deadPaths);
    state.library = state.library.filter(t => state.scannedPaths.has(normalizePath(t.path)));
    delete state.scannedPaths;
  }
  
  if (libraryRenderTimeout) {
    clearTimeout(libraryRenderTimeout);
    libraryRenderTimeout = null;
  }
  renderLibraryTable();
  updateAnalysisProgress();
  
  logConsole(`Library scan complete. Found ${data.total} audio files.`, 'success');
  showNotification('Scanning Completed', `Successfully scanned and cataloged ${data.total} music tracks.`);
});

// --- Shared analysis / repair helpers ---

/**
 * Translate technical errors into plain language for the console.
 * The raw technical message is always preserved in debug.log.
 */
function friendlyError(err, context) {
  const raw = (err && err.message) ? err.message : String(err);
  if (window.api.logDebug) window.api.logDebug(`[error-detail] ${context}: ${raw}`);
  const msg = raw.toLowerCase();

  if (msg.includes('decod')) {
    return 'This file could not be read as audio — it may be damaged or in a format the player does not support.';
  }
  if (msg.includes('fetch failed') || msg.includes('404') || msg.includes('not found')) {
    return 'The file could not be opened — it may have been moved, renamed, or deleted.';
  }
  if (msg.includes('not active') || msg.includes('not ready')) {
    return 'The audio analysis engine is still warming up — this song will be retried automatically.';
  }
  if (msg.includes('memory') || msg.includes('allocation') || msg.includes('abort') || msg.includes('wasm') || msg.includes('out of bounds')) {
    return 'The analysis engine hit a snag on this song — switching to a simpler method.';
  }
  if (msg.includes('network') || msg.includes('failed to fetch') || msg.includes('offline')) {
    // "Failed to fetch" during local analysis is the app-media:// file read failing,
    // not a network problem. Same if the OS reports we're online.
    const localContexts = ['essentia-analysis', 'transient-analysis', 'health-check'];
    if (localContexts.includes(context)) {
      // For local analysis, "Failed to fetch" is the app-media:// file read
      // failing — not a network problem.
      return 'This file could not be read for analysis — it may be locked, moved, or too large.';
    }
    if (navigator.onLine === false) {
      return 'No internet connection right now — online features will retry later.';
    }
    // Online, but a genuinely network-bound request (e.g. MusicBrainz art
    // lookup) failed — the service is unreachable, busy, or rate-limiting.
    return 'Couldn’t reach the online music database (it may be busy or rate-limiting) — will retry later.';
  }
  return 'Something unexpected went wrong with this song (technical details were saved to debug.log).';
}

// --- Bounded analysis retries ---
// A track that repeatedly fails analysis is retried with escalating cooldowns,
// then permanently parked until the user runs a manual rescan.
const ANALYSIS_MAX_ATTEMPTS = 3;
const ANALYSIS_BACKOFF_MS = [60 * 1000, 5 * 60 * 1000, 30 * 60 * 1000];
const ART_NET_RETRY_MS = 60 * 60 * 1000; // retry failed art fetches in ~1 hour

function recordAnalysisFailure(track, err) {
  track.analysisFailures = (track.analysisFailures || 0) + 1;
  const msg = ((err && err.message) ? err.message : String(err)).toLowerCase();
  const nonRetryable = msg.includes('too large');

  if (nonRetryable || track.analysisFailures >= ANALYSIS_MAX_ATTEMPTS) {
    track.analysisGaveUp = true;
    delete track.analysisCooldownUntil;
    logConsole(`Giving up on analyzing "${track.title}" after ${track.analysisFailures} attempt(s) — a manual rescan will retry it.`, 'warning');
  } else {
    const idx = Math.min(track.analysisFailures - 1, ANALYSIS_BACKOFF_MS.length - 1);
    track.analysisCooldownUntil = Date.now() + ANALYSIS_BACKOFF_MS[idx];
  }
}

function clearAnalysisFailure(track) {
  delete track.analysisFailures;
  delete track.analysisCooldownUntil;
  delete track.analysisGaveUp;
}

// detectColdEnding(), MBID_UUID_RE, and isAlbumArtValid() come from lib/dj-engine.js (loaded first).

/**
 * Look a track up on MusicBrainz and fetch its cover art from the Cover Art
 * Archive. Returns a base64 data URL, or null if nothing usable was found.
 */
async function fetchArtFromMusicBrainz(track) {
  const artistClean = (track.artist || '').replace(/feat\..*/i, '').replace(/ft\..*/i, '').trim();
  const query = `artist:"${artistClean}" AND recording:"${track.title}"`;
  const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json`;

  // No custom headers here: a User-Agent on a cross-origin fetch triggers a
  // CORS preflight the MusicBrainz API rejects. The polite UA is injected at
  // the session layer in main.js instead.
  const response = await fetch(url);
  if (!response.ok) return null;

  const data = await response.json();
  const recordings = data.recordings || [];
  if (recordings.length === 0 || !recordings[0].releases || recordings[0].releases.length === 0) return null;

  const releaseId = recordings[0].releases[0].id;
  if (!MBID_UUID_RE.test(releaseId)) return null;
  const imgResp = await fetch(`https://coverartarchive.org/release/${releaseId}/front-250`);
  if (!imgResp.ok) return null;

  const blob = await imgResp.blob();
  const dataUrl = await new Promise(resolve => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.readAsDataURL(blob);
  });

  return isAlbumArtValid(dataUrl) ? dataUrl : null;
}

// --- Background Album Art Repair ---
// Independently inspects the library for missing or corrupt artwork and
// repairs it from MusicBrainz: saved to the database, and embedded into the
// file's ID3 tags for MP3s. Unfixable tracks are rechecked after 7 days.
let isFetchingArt = false;
const ART_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;

async function backgroundArtProcessor() {
  if (isFetchingArt || isProcessingMetadata || state.isScanning || state.library.length === 0) return;

  const track = state.library.find(t =>
    !isAlbumArtValid(t.albumArt) &&
    (!t.artCheckedAt || (Date.now() - t.artCheckedAt) > ART_RECHECK_MS)
  );
  if (!track) return;

  isFetchingArt = true;
  try {
    const hadCorrupt = !!track.albumArt;
    if (hadCorrupt) {
      logConsole(`Album art for "${track.title}" looks corrupt — replacing it from MusicBrainz...`, 'info');
      track.albumArt = null;
    } else {
      logConsole(`Album art missing for "${track.title}" — searching MusicBrainz...`, 'info');
    }

    const dataUrl = await fetchArtFromMusicBrainz(track);
    if (dataUrl) {
      track.albumArt = dataUrl;
      delete track.artCheckedAt;

      if ((track.format || '').toLowerCase() === 'mp3' && !track.undecodable) {
        const res = await window.api.writeTags(track.path, track.bpm, track.key, dataUrl);
        if (!res.success && window.api.logDebug) {
          window.api.logDebug(`[art-embed] Could not embed art into ${track.path}: ${res.error}`);
        }
      }

      logConsole(`Album art repaired for "${track.title}" (saved to database${(track.format || '').toLowerCase() === 'mp3' ? ' and file tags' : ''}).`, 'success');

      if (state.currentTrack && state.currentTrack.path === track.path) {
        state.currentTrack.albumArt = dataUrl;
        albumArt.src = dataUrl;
      }
    } else {
      track.artCheckedAt = Date.now(); // nothing found — recheck in a week
      logConsole(`No album art found online for "${track.title}" — will check again later.`, 'system');
    }

    await dbSaveTrack(track);
  } catch (err) {
    logConsole(`Album art lookup paused: ${friendlyError(err, 'art-repair')}`, 'warning');
    const isNetworkErr = /failed to fetch|network/i.test(err.message || '') || navigator.onLine === false;
    if (isNetworkErr) {
      // Transient network problem — backdate so retry happens in ~1 hour, not 7 days
      track.artCheckedAt = Date.now() - ART_RECHECK_MS + ART_NET_RETRY_MS;
    } else {
      track.artCheckedAt = Date.now(); // hard failure — full 7-day cooldown
    }
    try { await dbSaveTrack(track); } catch { /* non-fatal */ }
  } finally {
    isFetchingArt = false;
  }
}

// --- Background File Health Processor ---
// Inspects each file once for structural damage. MP3s with repairable damage
// are rebuilt automatically (the original is kept as a .bak backup); other
// formats are flagged so the user knows to replace them. Repaired files are
// sent back through audio analysis from scratch.
let isCheckingHealth = false;

async function backgroundHealthProcessor() {
  if (isCheckingHealth || isProcessingMetadata || isFetchingArt || state.isScanning || state.library.length === 0) return;

  // Files that failed to decode get checked first; then everything else, once
  const track = state.library.find(t => t.undecodable && !t.healthCheckedAt) ||
                state.library.find(t => !t.healthCheckedAt);
  if (!track) return;

  isCheckingHealth = true;
  try {
    track.path = normalizePath(track.path);
    const report = await window.api.checkFileHealth(track.path);

    if (!report || report.error) {
      track.healthCheckedAt = Date.now();
      track.health = 'unknown';
      if (report && report.error && window.api.logDebug) {
        window.api.logDebug(`[health] ${track.path}: ${report.error}`);
      }
      await dbSaveTrack(track);
      return;
    }

    if (report.healthy) {
      track.healthCheckedAt = Date.now();
      track.health = 'good';
      if (track.undecodable) {
        // NOTE: deliberately log-only. Resetting `undecodable` here would
        // ping-pong with the metadata processor: it re-fails the decode,
        // re-marks the track, and this branch un-marks it again — forever.
        logConsole(`"${track.title}" couldn't be decoded earlier, but its file structure looks intact — the encoding may simply be unsupported.`, 'info');
      }
      await dbSaveTrack(track);
      return;
    }

    if (!report.scannable) {
      // Structure unreadable — only alarming if playback/decoding also failed
      track.healthCheckedAt = Date.now();
      track.health = track.undecodable ? 'damaged' : 'unverified';
      if (track.undecodable) {
        logConsole(`"${track.title}" appears badly damaged — almost no readable audio was found, and it can't be repaired safely. Re-ripping or re-downloading it is the best fix.`, 'warning');
      }
      await dbSaveTrack(track);
      return;
    }

    // Damage found
    const issueText = (report.issues || []).join('; ');

    if (report.repairable) {
      // Never rewrite the song that is currently playing — retry later
      if (state.currentTrack && state.currentTrack.path === track.path) {
        return;
      }

      logConsole(`Found damage in "${track.title}" (${issueText}) — repairing now. The original is being saved as a backup.`, 'warning');
      const result = await window.api.repairFile(track.path);
      track.healthCheckedAt = Date.now();

      if (result && result.success) {
        track.health = 'repaired';
        track.undecodable = false;
        // Re-analyze the repaired audio from scratch. The file content
        // changed, so the analysis failure budget resets too (bounded:
        // healthCheckedAt prevents a second repair cycle).
        clearAnalysisFailure(track);
        track.bpm = null;
        track.key = null;
        track.mood = null;
        track.beatOffset = null;
        track.loudness = null;
        delete track.endingCold;
        logConsole(`Repaired "${track.title}": removed ${result.junkRemoved} bytes of corrupted data${result.removedCorruptTag ? ' and a broken tag block' : ''}, kept all ${result.framesKept} good audio frames. Original saved as ${result.backupName}.`, 'success');
      } else if (result && (result.code === 'EBUSY' || result.code === 'EPERM' || result.code === 'EACCES')) {
        delete track.healthCheckedAt; // file in use / locked — retry later
        logConsole(`"${track.title}" is currently in use — repair will be retried later.`, 'info');
      } else {
        track.health = 'damaged';
        logConsole(`Could not repair "${track.title}" safely — the file was left untouched. ${result && result.reason ? result.reason : ''}`, 'warning');
      }
    } else {
      track.healthCheckedAt = Date.now();
      track.health = 'damaged';
      const fmt = (track.format || 'this').toUpperCase();
      logConsole(`"${track.title}" appears damaged (${issueText}). ${fmt} files can't be auto-repaired — re-ripping or re-downloading it is the safest fix.`, 'warning');
    }

    await dbSaveTrack(track);
  } catch (err) {
    logConsole(`File health check paused: ${friendlyError(err, 'health-check')}`, 'warning');
    // Mark as checked so a throwing health check doesn't re-run every cycle
    track.healthCheckedAt = Date.now();
    track.health = 'unknown';
    try { await dbSaveTrack(track); } catch { /* non-fatal */ }
  } finally {
    isCheckingHealth = false;
  }
}

// --- Background Metadata Processor (BPM, Key, Mood & beat offset via Essentia.js) ---
let isProcessingMetadata = false;

function updateAnalysisProgress() {
  if (state.library.length === 0) {
    analysisProgressContainer.classList.add('hidden');
    return;
  }

  const total = state.library.length;
  // A track is "completed" if it has metadata OR is marked as undecodable
  // OR analysis has permanently given up on it (parked until rescan)
  const completed = state.library.filter(t =>
    t.undecodable || t.analysisGaveUp || (
      t.bpm !== null &&
      t.key !== null &&
      t.mood !== undefined &&
      t.mood !== null &&
      t.beatOffset !== undefined &&
      t.beatOffset !== null &&
      t.loudness !== undefined && t.loudness !== null &&
      t.endingCold !== undefined
    )
  ).length;
  const remaining = total - completed;

  if (remaining > 0) {
    analysisProgressContainer.classList.remove('hidden');
    const percent = Math.round((completed / total) * 100);
    analysisProgressBar.style.width = `${percent}%`;
    analysisPercentage.innerText = `${percent}%`;
    
    const engineType = state.engineStatus === 'connected' ? 'Essentia' : 'Heuristics';
    analysisStatusText.innerText = `Analyzing metadata & transients (${engineType}): ${completed}/${total} files`;
  } else {
    analysisProgressContainer.classList.add('hidden');
  }
}

/**
 * Background analysis pipeline (runs on an interval). Picks one unanalyzed
 * track per tick and fills in: BPM, key, mood, beat offset, loudness, and
 * ending type via Essentia — with heuristic and transient-detector fallbacks —
 * then fetches missing album art and writes ID3 tags back to MP3 files.
 * Guarded by `isProcessingMetadata`; always releases the lock via finally.
 * @returns {Promise<void>}
 */
async function backgroundMetadataProcessor() {
  updateAnalysisProgress();

  if (isProcessingMetadata || state.library.length === 0) return;
  
  // Find a track that hasn't been analyzed, isn't marked as undecodable,
  // isn't permanently parked, and isn't in a failure-backoff cooldown.
  const track = state.library.find(t =>
    !t.undecodable &&
    !t.analysisGaveUp &&
    (!t.analysisCooldownUntil || t.analysisCooldownUntil <= Date.now()) && (
      t.bpm === null ||
      t.key === null ||
      t.mood === undefined ||
      t.mood === null ||
      t.beatOffset === undefined ||
      t.beatOffset === null ||
      t.loudness === undefined ||
      t.loudness === null ||
      t.endingCold === undefined
    )
  );
  if (!track) return;

  isProcessingMetadata = true;
  try {
  track.path = normalizePath(track.path);

  let bpm = track.bpm;
  let key = track.key;
  let mood = track.mood;
  let beatOffset = track.beatOffset;

  const needsAnalysis = (bpm === null || key === null || mood === undefined || mood === null || beatOffset === undefined || beatOffset === null ||
    track.loudness === undefined || track.loudness === null || track.endingCold === undefined);

  if (needsAnalysis) {
    let essentiaSuccess = false;
    let analysisErr = null;
    let allocFailed = false;

    if (track.undecodable) {
      logConsole(`Skipping audio analysis for undecodable track "${track.title}" (using heuristics)`, 'info');
    } else if (aiWorker) {
      logConsole(`Analyzing "${track.title}" with Essentia.js audio analysis...`, 'info');
      try {
        const decoded = await decodeTrackToMono(track.path);

        // Inspect the song's ending BEFORE the samples are transferred away:
        // loud right up to the last second = "cold" ending (no fade-out).
        track.endingCold = detectColdEnding(decoded.samples, decoded.sampleRate);

        const result = await sendWorkerRequest(
          'analyze',
          { samples: decoded.samples, sampleRate: decoded.sampleRate },
          [decoded.samples.buffer] // transfer for zero-copy speed
        );

        if (result.bpm) bpm = result.bpm;
        if (result.key) key = result.key;
        if (result.mood) mood = result.mood;
        if (result.beatOffset !== undefined && result.beatOffset !== null) beatOffset = result.beatOffset;
        if (result.rms !== undefined) track.loudness = result.rms;

        essentiaSuccess = true;
        logConsole(`Essentia analyzed "${track.title}": BPM ${bpm}, Key ${key}, Mood ${mood} (beat offset ${beatOffset}s)`, 'ai');
      } catch (err) {
        logConsole(`Couldn't fully analyze "${track.title}": ${friendlyError(err, 'essentia-analysis')}`, 'warning');
        analysisErr = err;
        allocFailed = /allocation|out of memory/i.test(err.message);
        // Mark as undecodable so we don't get stuck on this file in the background processor
        if (err.message.includes('decoding failed') || err.message.includes('decode')) {
          track.undecodable = true;
        }
      }
    }

    const markedHeuristic = !essentiaSuccess;

    // 2. Heuristic fallback for any field Essentia couldn't determine.
    if (bpm === null || key === null || mood === undefined || mood === null) {
      const fallback = getHeuristicMetadata(track);
      if (bpm === null) bpm = fallback.bpm;
      if (key === null) key = fallback.key;
      if (mood === undefined || mood === null) mood = fallback.mood;
      logConsole(`Heuristic fallback for "${track.title}": BPM ${bpm}, Key ${key}, Mood ${mood}`, 'system');
    }

    // 3. If beat offset is still missing (Essentia unavailable), use the
    //    built-in Web Audio transient detector as a last resort.
    if (beatOffset === undefined || beatOffset === null) {
      if (track.undecodable || allocFailed) {
        // Under memory pressure, don't fetch+decode the whole file a second time
        beatOffset = 0;
      } else {
        logConsole(`Running fallback transient beat detection for "${track.title}"...`, 'info');
        try {
          const audioAnalysis = await runTransientAnalysis(track.path, bpm);
          beatOffset = audioAnalysis.beatOffset;
          if (audioAnalysis.bpm && (!bpm || bpm === 100)) {
            bpm = audioAnalysis.bpm;
          }
        } catch (err) {
          logConsole(`Beat detection didn't work for "${track.title}": ${friendlyError(err, 'transient-analysis')}`, 'warning');
          analysisErr = analysisErr || err;
          if (err.message.includes('decoding failed') || err.message.includes('decode')) {
            track.undecodable = true;
          }
          beatOffset = 0;
        }
      }
    }

    if (markedHeuristic) {
      track.isHeuristic = true;
    } else {
      delete track.isHeuristic;
    }

    // Track repeated failures so a bad file is retried with backoff and
    // eventually parked instead of looping every tick.
    if (analysisErr) {
      recordAnalysisFailure(track, analysisErr);
    } else if (essentiaSuccess) {
      clearAnalysisFailure(track);
    }
  }

  // Update track
  track.bpm = bpm;
  track.key = key;
  track.mood = mood;
  track.beatOffset = beatOffset;

  // Loudness must always end up set — Essentia can succeed yet return no rms,
  // and sanitizeLibraryTrack nulls non-positive values on load. A null here
  // re-selects the track every tick forever.
  if (track.loudness === undefined || track.loudness === null || track.loudness <= 0) {
    track.loudness = 0.10; // Default neutral loudness
  }

  // If the ending couldn't be inspected (decode failed), assume a normal
  // fade-out so the DJ keeps its default crossfade behavior.
  if (track.endingCold === undefined) track.endingCold = false;
  
  // 4. Background Album Art Fetching (if missing or corrupt, and not cooling down)
  let artworkToEmbed = null;
  if (!isAlbumArtValid(track.albumArt) &&
      (!track.artCheckedAt || (Date.now() - track.artCheckedAt) > ART_RECHECK_MS)) {
    try {
      logConsole(`Fetching ${track.albumArt ? 'replacement' : 'missing'} album art for "${track.title}" from MusicBrainz...`, 'info');
      track.albumArt = null; // drop corrupt data so the protocol fallback works meanwhile
      const dataUrl = await fetchArtFromMusicBrainz(track);
      if (dataUrl) {
        track.albumArt = dataUrl;  // store as base64 — no redirect needed for display
        artworkToEmbed = dataUrl;
        delete track.artCheckedAt;
        logConsole(`Found album art for "${track.title}" on MusicBrainz/CAA.`, 'success');
      } else {
        track.artCheckedAt = Date.now(); // nothing available — recheck in a week
      }
    } catch (err) {
      console.warn(`Art fetch failed for ${track.title}:`, err);
      if (window.api.logDebug) window.api.logDebug(`[art-fetch] ${track.title}: ${err.message}`);
      // Backdate so the fetch becomes eligible again in ~1 hour, not every tick
      track.artCheckedAt = Date.now() - ART_RECHECK_MS + ART_NET_RETRY_MS;
    }
  }

  // Write ID3 tags back to file in main process (if MP3)
  if ((track.format || '').toLowerCase() === 'mp3' && !track.undecodable) {
    const res = await window.api.writeTags(track.path, bpm, key, artworkToEmbed);
    if (res.success) {
      logConsole(`Successfully wrote tags (and art) to file: ${track.title}`, 'success');
    } else {
      const isLocked = res.code === 'EBADF' || res.code === 'EBUSY' || res.code === 'EPERM' || (res.error && res.error.includes('descriptor'));
      if (isLocked) {
        logConsole(`Could not write ID3 tags directly (file is currently in use): ${track.title}`, 'info');
      } else {
        logConsole(`Failed to write tags: ${res.error}`, 'warning');
      }
    }
  }

  await dbSaveTrack(track);
  renderLibraryTable();
  updateAnalysisProgress();
  
  if (state.currentTrack && state.currentTrack.path === track.path) {
    state.currentTrack = track;
    updateNowPlayingUI();
    // Push updated loudness/replaygain to audio-renderer so gain is corrected live
    sendAudioCommand('update-normalization', { track });
  }

  // Attempt to optimize the current queue with this freshly analyzed track
  tryQueueOptimization(track);
  } catch (err) {
    console.error('Background metadata processor error:', err);
    logConsole(`Background analysis error for a track: ${err.message}`, 'danger');
    // Errors that escape the inner handlers must also count toward the
    // retry budget, or this track loops every tick.
    recordAnalysisFailure(track, err);
    try { await dbSaveTrack(track); } catch (saveErr) { console.error('Failed to persist failure state:', saveErr); }
  } finally {
    // Always release the lock so one bad track can't halt the whole pipeline
    isProcessingMetadata = false;
  }
}

/**
 * Proactively improves the queue as new tracks are scanned and analyzed.
 * If the new track is a significantly better match than a track currently in the
 * lookahead queue, it swaps them out to ensure the highest quality mix.
 */
function tryQueueOptimization(newTrack) {
  if (state.queue.length === 0 || !state.currentTrack) return;

  // 1. Basic eligibility checks
  if (state.queue.some(q => q.path === newTrack.path)) return; // Already in queue
  if (!doesTrackMatchMood(newTrack, state.mood, { customMoodPrompt: state.customMoodPrompt, lyricVerdict: getLyricVerdict(newTrack) })) return;
  if (!isArtistAllowed(newTrack.artist) || !isSongAllowed(newTrack.path)) return;

  const currentBpm = state.currentTrack?.bpm || 100;
  const currentGenre = state.currentTrack?.genre || 'unknown';
  const currentKey = state.currentTrack?.key || 'C Maj';

  const newScore = getHeuristicScore(newTrack, currentBpm, currentGenre, currentKey, {
    mood: state.mood,
    customMoodPrompt: state.customMoodPrompt,
    lyricVerdict: getLyricVerdict(newTrack),
    referenceTrack: state.currentTrack,
    history: state.history
  });

  // 2. Find the lowest scoring track currently in the queue
  let lowestScore = Infinity;
  let lowestIdx = -1;

  for (let i = 0; i < state.queue.length; i++) {
    const qItem = state.queue[i];
    const qTrack = state.library.find(t => t.path === qItem.path);
    if (!qTrack) continue;

    const qScore = getHeuristicScore(qTrack, currentBpm, currentGenre, currentKey, {
      mood: state.mood,
      customMoodPrompt: state.customMoodPrompt,
      lyricVerdict: getLyricVerdict(qTrack),
      referenceTrack: state.currentTrack,
      history: state.history
    });
    if (qScore < lowestScore) {
      lowestScore = qScore;
      lowestIdx = i;
    }
  }

  // 3. If new track is a "Better Match" (threshold: +100 points)
  if (lowestIdx !== -1 && newScore > (lowestScore + 100)) {
    const oldTrack = state.library.find(t => t.path === state.queue[lowestIdx].path);
    logConsole(`Mix Optimized: Freshly scanned "${newTrack.title}" is a better fit than "${oldTrack?.title || 'queued track'}". Swapping...`, 'ai');

    let reason = `Discovered a superior ${newTrack.genre} transition for the ${state.mood} vibe.`;
    const bpmDiff = Math.abs((newTrack.bpm || 100) - currentBpm);
    if (bpmDiff < 10) {
      reason = `Spotted a closer tempo match at ${newTrack.bpm} BPM with "${newTrack.title}".`;
    } else if (newTrack.key === currentKey) {
      reason = `Optimized harmonic flow with "${newTrack.title}" in ${newTrack.key}.`;
    }

    state.queue[lowestIdx] = {
      path: newTrack.path,
      reason: reason
    };
    renderQueue();
  }
}

// --- Lyric Mood AI (Anthropic) ---------------------------------------------
// When configured with an API key (Settings), songs with embedded lyrics are
// judged by Claude against the active mood — especially custom vibes. Verdicts
// are cached per (mood, track) for the session. Tracks without lyrics keep
// using the sonic/keyword pipeline unchanged.

let aiStatus = { provider: 'local', configured: false, model: null, localModelReady: false, downloading: false };
let lyricAnalysisToken = 0; // invalidates in-flight runs when the mood changes

const MOOD_LYRIC_DESCRIPTIONS = {
  chill: 'calm, relaxed, mellow, soothing — easygoing themes, nothing aggressive or emotionally heavy',
  focus: 'steady and unobtrusive, suitable for deep concentration or studying — no jarring or distressing themes',
  energy: 'high energy, intense, driving, motivating — themes of power, speed, adrenaline, or determination',
  party: 'fun, celebratory, danceable, feel-good — themes of partying, dancing, friends, and good times',
  // Uplifting is about lyrical content and overall feel, NOT tempo or loudness.
  // A quiet hymn can be uplifting; a loud aggressive track is not.
  uplifting: 'positive, hopeful, encouraging, inspiring — themes of hope, triumph, faith, gratitude, perseverance, love, or joy that leave the listener feeling lifted and reassured, regardless of how fast or loud the music is. Angry, bleak, despairing, or purely aggressive lyrics do NOT fit, even at high energy.',
};

/** Cache key prefix for the currently active mood (custom prompts get their own space). */
function lyricMoodKey() {
  return state.mood === 'custom' ? `custom::${state.customMoodPrompt}` : state.mood;
}

function lyricMoodDescription() {
  return state.mood === 'custom'
    ? state.customMoodPrompt
    : (MOOD_LYRIC_DESCRIPTIONS[state.mood] || null);
}

/** @returns {boolean|undefined} true/false when Claude has judged this track for the active mood. */
function getLyricVerdict(track) {
  if (!state.lyricAiEnabled) return undefined; // master switch off → no lyric influence
  return state.lyricVerdicts.get(`${lyricMoodKey()}::${track.path}`);
}

async function refreshAiStatus() {
  try {
    aiStatus = await window.api.aiGetStatus();
  } catch {
    aiStatus = { provider: 'local', configured: false, model: null, localModelReady: false, downloading: false };
  }
  updateAiSettingsUI();
}

function updateAiSettingsUI() {
  if (!lyricAiStatusBadge) return;
  if (aiStatus.downloading) {
    lyricAiStatusBadge.innerText = 'Downloading…';
  } else if (!aiStatus.configured) {
    lyricAiStatusBadge.innerText = aiStatus.provider === 'local' ? 'Needs download' : 'Needs key';
  } else {
    lyricAiStatusBadge.innerText = aiStatus.provider === 'local' ? 'Local' : 'Claude';
  }
  if (lyricAiProviderSelect) lyricAiProviderSelect.value = aiStatus.provider;
  if (aiStatus.model && anthropicModelSelect) anthropicModelSelect.value = aiStatus.model;
  if (anthropicConfigFields) {
    anthropicConfigFields.style.display = aiStatus.provider === 'anthropic' ? 'flex' : 'none';
  }
}

// --- Lyric Mood AI on/off toggle (main screen, under the engine console) ---
const LYRIC_AI_PREF_KEY = 'yopdj.lyricAiEnabled';

function updateLyricAiToggleHint() {
  const hint = document.getElementById('lyric-ai-toggle-hint');
  if (!hint) return;
  hint.innerText = state.lyricAiEnabled
    ? 'Judging lyrics to refine mood picks'
    : 'Off — matching by sound only';
}

function setUpLyricAiToggle() {
  const toggle = document.getElementById('toggle-lyric-ai');
  if (!toggle) return;

  // Restore the persisted preference (defaults to OFF the first run; once the
  // user opts in, the choice persists across sessions).
  let stored = null;
  try { stored = localStorage.getItem(LYRIC_AI_PREF_KEY); } catch { /* localStorage unavailable */ }
  state.lyricAiEnabled = stored === null ? false : stored === 'true';
  toggle.checked = state.lyricAiEnabled;
  updateLyricAiToggleHint();

  toggle.addEventListener('change', () => {
    state.lyricAiEnabled = toggle.checked;
    try { localStorage.setItem(LYRIC_AI_PREF_KEY, String(state.lyricAiEnabled)); } catch { /* localStorage unavailable */ }
    updateLyricAiToggleHint();
    logConsole(`Lyric Mood AI ${state.lyricAiEnabled ? 'enabled' : 'disabled'}.`, 'info');

    // Re-evaluate the queue now so the change takes effect immediately.
    state.queue = [];
    fillQueue();
    if (state.lyricAiEnabled) runLyricMoodAnalysis();
  });
}

/**
 * Ask Claude (via the main process) whether each lyric-bearing track fits the
 * active mood, then refresh the queue so verdicts take effect. No-op without
 * an API key. Re-entrant safe: a mood change mid-flight discards stale results.
 */
async function runLyricMoodAnalysis() {
  if (!state.lyricAiEnabled) return; // master switch off
  if (!aiStatus.configured || state.library.length === 0) return;

  // A genre custom mood ("trance", "metal", …) is matched on sound, not lyrics —
  // the lyric judge has no say, so don't spend the model on it.
  if (state.mood === 'custom') {
    const genreMood = detectGenreMood(state.customMoodPrompt);
    if (genreMood) {
      logConsole(`Custom mood "${state.customMoodPrompt}" recognized as a genre (${genreMood.genre}) — matching by sound, skipping lyric analysis.`, 'info');
      return;
    }
  }

  const moodKey = lyricMoodKey();
  const description = lyricMoodDescription();
  if (!description) return;

  const pending = state.library.filter(t => !state.lyricVerdicts.has(`${moodKey}::${t.path}`));
  if (pending.length === 0) return;

  const token = ++lyricAnalysisToken;
  logConsole(`Lyric AI: judging lyrics against "${description}"...`, 'ai');

  let response;
  try {
    response = await window.api.aiAnalyzeLyrics({
      tracks: pending.map(t => ({ path: t.path, title: t.title, artist: t.artist })),
      moodDescription: description,
      moodKey,
    });
  } catch (err) {
    logConsole(`Lyric AI failed: ${friendlyError(err, 'lyric-ai')}`, 'warning');
    return;
  }

  if (response.error === 'invalid-api-key') {
    logConsole('Lyric AI: the API key was rejected — check Settings.', 'danger');
    return;
  }
  if (response.error === 'model-downloading') {
    logConsole('Lyric AI: the local model is still downloading — lyrics will be judged once it finishes.', 'info');
    return;
  }
  if (response.error === 'model-not-ready') {
    logConsole('Lyric AI: local model not downloaded yet — open Settings and hit Save to fetch it (~1 GB, one time).', 'warning');
    return;
  }
  if (response.error === 'rate-limited') {
    logConsole('Lyric AI: rate limited by the API — applying partial results.', 'warning');
  }

  for (const r of (response.results || [])) {
    state.lyricVerdicts.set(`${moodKey}::${r.path}`, r.fits);
  }

  // Mood changed while we were waiting — keep the cache, skip the refill.
  if (token !== lyricAnalysisToken || moodKey !== lyricMoodKey()) return;

  if (response.analyzed > 0) {
    const fitCount = (response.results || []).filter(r => r.fits).length;
    logConsole(`Lyric AI: ${fitCount}/${response.analyzed} lyric-bearing songs fit this vibe (${response.skippedNoLyrics} without lyrics use the sonic engine).`, 'ai');
    state.queue = [];
    fillQueue();
  }
}

function setUpAiSettings() {
  refreshAiStatus();

  // Show/hide the Claude fields live as the provider dropdown changes
  lyricAiProviderSelect.addEventListener('change', () => {
    anthropicConfigFields.style.display =
      lyricAiProviderSelect.value === 'anthropic' ? 'flex' : 'none';
  });

  btnSaveAiConfig.addEventListener('click', async () => {
    const config = { provider: lyricAiProviderSelect.value };
    if (config.provider === 'anthropic') {
      config.model = anthropicModelSelect.value;
      const apiKey = anthropicKeyInput.value.trim();
      if (apiKey) config.apiKey = apiKey; // blank field = keep the stored key
    }
    const result = await window.api.aiSetConfig(config);
    if (result && result.ok) {
      aiStatus = result;
      anthropicKeyInput.value = '';
      updateAiSettingsUI();
      if (aiStatus.configured) {
        logConsole(`Lyric Mood AI enabled (${aiStatus.provider === 'local' ? 'local model — private, no cost' : aiStatus.model}).`, 'info');
        runLyricMoodAnalysis();
      } else if (aiStatus.provider === 'local') {
        logConsole('Lyric Mood AI: downloading the local model (~1 GB, one time)...', 'info');
      } else {
        logConsole('Lyric Mood AI: no API key set yet.', 'info');
      }
    } else {
      logConsole(`Couldn't save Lyric AI settings: ${(result && result.error) || 'unknown error'}`, 'warning');
    }
  });

  window.api.onAiAnalyzeProgress(({ done, total }) => {
    logConsole(`Lyric AI: ${done}/${total} songs checked...`, 'ai');
  });

  let lastLoggedPct = -10;
  window.api.onAiModelDownloadProgress((data) => {
    if (data.error) {
      aiStatus.downloading = false;
      updateAiSettingsUI();
      logConsole(`Lyric AI model download failed: ${data.error}`, 'warning');
      return;
    }
    if (data.done) {
      lastLoggedPct = -10;
      refreshAiStatus().then(() => {
        logConsole('Lyric AI: local model ready — lyrics now stay 100% on this PC.', 'ai');
        runLyricMoodAnalysis();
      });
      return;
    }
    aiStatus.downloading = true;
    if (lyricAiStatusBadge) lyricAiStatusBadge.innerText = `Downloading ${data.pct}%`;
    if (data.pct >= lastLoggedPct + 10) { // log every ~10% to avoid console spam
      lastLoggedPct = data.pct;
      logConsole(`Lyric AI: downloading local model... ${data.pct}%`, 'info');
    }
  });
}

// --- Discord Rich Presence Settings -------------------------------------------

let discordStatus = { enabled: false, clientId: '', username: '', connected: false };

async function refreshDiscordStatus() {
  try {
    const status = await window.api.discordGetStatus();
    discordStatus = status;
    updateDiscordSettingsUI();
  } catch (err) {
    console.error('Failed to get Discord status:', err);
  }
}

function updateDiscordSettingsUI() {
  const discordStatusBadge = document.getElementById('discord-status-badge');
  const discordEnabledToggle = document.getElementById('discord-enabled-toggle');
  const discordClientIdInput = document.getElementById('discord-client-id-input');
  const discordClientSecretInput = document.getElementById('discord-client-secret-input');
  const btnDiscordDisconnect = document.getElementById('btn-discord-disconnect');
  const discordUserInfo = document.getElementById('discord-user-info');
  const discordUsernameDisplay = document.getElementById('discord-username-display');

  if (!discordStatusBadge) return;

  // Toggle state
  discordEnabledToggle.checked = discordStatus.enabled;

  // Status Badge
  if (discordStatus.enabled && discordStatus.connected) {
    discordStatusBadge.innerText = 'Connected';
    discordStatusBadge.style.background = 'rgba(16, 185, 129, 0.2)';
    discordStatusBadge.style.color = '#10b981';
  } else if (discordStatus.enabled) {
    discordStatusBadge.innerText = 'Enabled';
    discordStatusBadge.style.background = 'rgba(245, 158, 11, 0.2)';
    discordStatusBadge.style.color = '#f59e0b';
  } else {
    discordStatusBadge.innerText = 'Off';
    discordStatusBadge.style.background = 'rgba(255, 255, 255, 0.1)';
    discordStatusBadge.style.color = 'var(--text-muted)';
  }

  // Populate inputs
  if (document.activeElement !== discordClientIdInput) {
    discordClientIdInput.value = discordStatus.clientId || '';
  }
  if (document.activeElement !== discordClientSecretInput) {
    discordClientSecretInput.value = discordStatus.clientSecret || '';
  }

  // Connected user profile info
  if (discordStatus.username) {
    discordUsernameDisplay.innerText = discordStatus.username;
    discordUserInfo.style.display = 'flex';
    btnDiscordDisconnect.classList.remove('hidden');
  } else {
    discordUsernameDisplay.innerText = 'Not connected';
    discordUserInfo.style.display = 'none';
    btnDiscordDisconnect.classList.add('hidden');
  }
}

function setUpDiscordSettings() {
  const discordEnabledToggle = document.getElementById('discord-enabled-toggle');
  const discordClientIdInput = document.getElementById('discord-client-id-input');
  const discordClientSecretInput = document.getElementById('discord-client-secret-input');
  const btnDiscordDisconnect = document.getElementById('btn-discord-disconnect');
  const btnDiscordSave = document.getElementById('btn-discord-save');
  const btnDiscordAuthorize = document.getElementById('btn-discord-authorize');
  const linkDiscordPortal = document.getElementById('link-discord-portal');

  refreshDiscordStatus();

  // Handle Enable toggle changes
  discordEnabledToggle.addEventListener('change', async () => {
    const config = {
      enabled: discordEnabledToggle.checked,
      clientId: discordClientIdInput.value.trim(),
      clientSecret: discordClientSecretInput.value.trim()
    };
    const result = await window.api.discordSetConfig(config);
    if (result && result.ok) {
      discordStatus = result;
      updateDiscordSettingsUI();
      logConsole(`Discord Rich Presence ${discordStatus.enabled ? 'enabled' : 'disabled'}.`, 'info');
    }
  });

  // Handle Save Configuration button click
  btnDiscordSave.addEventListener('click', async () => {
    const config = {
      enabled: discordEnabledToggle.checked,
      clientId: discordClientIdInput.value.trim(),
      clientSecret: discordClientSecretInput.value.trim()
    };
    
    btnDiscordSave.innerText = 'Saving...';
    btnDiscordSave.disabled = true;
    
    try {
      const result = await window.api.discordSetConfig(config);
      if (result && result.ok) {
        discordStatus = result;
        updateDiscordSettingsUI();
        logConsole('Discord configuration saved.', 'success');
      } else {
        logConsole('Failed to save Discord configuration.', 'warning');
      }
    } catch (err) {
      logConsole(`Error saving Discord configuration: ${err.message}`, 'warning');
    } finally {
      btnDiscordSave.innerText = 'Save Configuration';
      btnDiscordSave.disabled = false;
    }
  });

  // Handle Connect & Authorize button click
  btnDiscordAuthorize.addEventListener('click', async () => {
    const config = {
      enabled: discordEnabledToggle.checked,
      clientId: discordClientIdInput.value.trim(),
      clientSecret: discordClientSecretInput.value.trim()
    };

    if (!config.clientId || !config.clientSecret) {
      logConsole('Discord Connection: both Client ID and Client Secret are required for OAuth.', 'warning');
      return;
    }

    btnDiscordAuthorize.innerText = 'Connecting...';
    btnDiscordAuthorize.disabled = true;
    logConsole('Discord Auth: loopback server started. Please check your browser to authorize.', 'info');

    try {
      const result = await window.api.discordAuthorize(config);
      if (result && result.ok) {
        discordStatus.username = result.username;
        discordStatus.connected = result.connected;
        discordStatus.enabled = true; // Auto-enable on successful auth
        updateDiscordSettingsUI();
        logConsole(`Discord Auth: successfully linked account ${result.username}!`, 'success');
      } else {
        logConsole(`Discord Auth failed: ${result.error || 'unknown error'}`, 'warning');
      }
    } catch (err) {
      logConsole(`Discord Auth error: ${err.message}`, 'warning');
    } finally {
      btnDiscordAuthorize.innerText = 'Connect & Authorize';
      btnDiscordAuthorize.disabled = false;
      refreshDiscordStatus();
    }
  });

  // Handle Disconnect button click
  btnDiscordDisconnect.addEventListener('click', async () => {
    try {
      const result = await window.api.discordDisconnect();
      if (result && result.ok) {
        discordStatus.username = '';
        discordStatus.connected = false;
        updateDiscordSettingsUI();
        logConsole('Discord account unlinked.', 'info');
      }
    } catch (err) {
      logConsole(`Error disconnecting from Discord: ${err.message}`, 'warning');
    }
  });

  // Open Discord Developer Portal link externally
  linkDiscordPortal.addEventListener('click', (e) => {
    e.preventDefault();
    window.api.openExternal('https://discord.com/developers/applications');
  });
}

// --- Last.fm Scrobbling Settings ---------------------------------------------

let lastfmStatus = { enabled: false, apiKey: '', apiSecret: '', sessionKey: '', username: '' };

async function refreshLastfmStatus() {
  try {
    const status = await window.api.lastfmGetStatus();
    lastfmStatus = status;
    updateLastfmSettingsUI();
  } catch (err) {
    console.error('Failed to get Last.fm status:', err);
  }
}

function updateLastfmSettingsUI() {
  const lastfmStatusBadge = document.getElementById('lastfm-status-badge');
  const lastfmEnabledToggle = document.getElementById('lastfm-enabled-toggle');
  const lastfmApiKeyInput = document.getElementById('lastfm-api-key-input');
  const lastfmApiSecretInput = document.getElementById('lastfm-api-secret-input');
  const btnLastfmDisconnect = document.getElementById('btn-lastfm-disconnect');
  const lastfmUserInfo = document.getElementById('lastfm-user-info');
  const lastfmUsernameDisplay = document.getElementById('lastfm-username-display');

  if (!lastfmStatusBadge) return;

  lastfmEnabledToggle.checked = lastfmStatus.enabled;

  // A session key means the account is linked and ready to scrobble.
  const linked = Boolean(lastfmStatus.sessionKey);

  if (lastfmStatus.enabled && linked) {
    lastfmStatusBadge.innerText = 'Connected';
    lastfmStatusBadge.style.background = 'rgba(16, 185, 129, 0.2)';
    lastfmStatusBadge.style.color = '#10b981';
  } else if (lastfmStatus.enabled) {
    lastfmStatusBadge.innerText = 'Enabled';
    lastfmStatusBadge.style.background = 'rgba(245, 158, 11, 0.2)';
    lastfmStatusBadge.style.color = '#f59e0b';
  } else {
    lastfmStatusBadge.innerText = 'Off';
    lastfmStatusBadge.style.background = 'rgba(255, 255, 255, 0.1)';
    lastfmStatusBadge.style.color = 'var(--text-muted)';
  }

  // Don't clobber a field the user is currently editing.
  if (document.activeElement !== lastfmApiKeyInput) {
    lastfmApiKeyInput.value = lastfmStatus.apiKey || '';
  }
  if (document.activeElement !== lastfmApiSecretInput) {
    lastfmApiSecretInput.value = lastfmStatus.apiSecret || '';
  }

  if (lastfmStatus.username) {
    lastfmUsernameDisplay.innerText = lastfmStatus.username;
    lastfmUserInfo.style.display = 'flex';
    btnLastfmDisconnect.classList.remove('hidden');
  } else {
    lastfmUsernameDisplay.innerText = 'Not connected';
    lastfmUserInfo.style.display = 'none';
    btnLastfmDisconnect.classList.add('hidden');
  }
}

function setUpLastfmSettings() {
  const lastfmEnabledToggle = document.getElementById('lastfm-enabled-toggle');
  const lastfmApiKeyInput = document.getElementById('lastfm-api-key-input');
  const lastfmApiSecretInput = document.getElementById('lastfm-api-secret-input');
  const btnLastfmDisconnect = document.getElementById('btn-lastfm-disconnect');
  const btnLastfmSave = document.getElementById('btn-lastfm-save');
  const btnLastfmAuthorize = document.getElementById('btn-lastfm-authorize');
  const linkLastfmPortal = document.getElementById('link-lastfm-portal');

  refreshLastfmStatus();

  // Toggle enable/disable
  lastfmEnabledToggle.addEventListener('change', async () => {
    const config = {
      enabled: lastfmEnabledToggle.checked,
      apiKey: lastfmApiKeyInput.value.trim(),
      apiSecret: lastfmApiSecretInput.value.trim()
    };
    const result = await window.api.lastfmSetConfig(config);
    if (result && result.ok) {
      lastfmStatus = result;
      updateLastfmSettingsUI();
      logConsole(`Last.fm scrobbling ${lastfmStatus.enabled ? 'enabled' : 'disabled'}.`, 'info');
    }
  });

  // Save configuration without launching the auth flow
  btnLastfmSave.addEventListener('click', async () => {
    const config = {
      enabled: lastfmEnabledToggle.checked,
      apiKey: lastfmApiKeyInput.value.trim(),
      apiSecret: lastfmApiSecretInput.value.trim()
    };

    btnLastfmSave.innerText = 'Saving...';
    btnLastfmSave.disabled = true;
    try {
      const result = await window.api.lastfmSetConfig(config);
      if (result && result.ok) {
        lastfmStatus = result;
        updateLastfmSettingsUI();
        logConsole('Last.fm configuration saved.', 'success');
      } else {
        logConsole('Failed to save Last.fm configuration.', 'warning');
      }
    } catch (err) {
      logConsole(`Error saving Last.fm configuration: ${err.message}`, 'warning');
    } finally {
      btnLastfmSave.innerText = 'Save Configuration';
      btnLastfmSave.disabled = false;
    }
  });

  // Launch the browser auth flow to obtain a session key
  btnLastfmAuthorize.addEventListener('click', async () => {
    const config = {
      enabled: lastfmEnabledToggle.checked,
      apiKey: lastfmApiKeyInput.value.trim(),
      apiSecret: lastfmApiSecretInput.value.trim()
    };

    if (!config.apiKey || !config.apiSecret) {
      logConsole('Last.fm Connection: both API Key and Shared Secret are required to authorize.', 'warning');
      return;
    }

    btnLastfmAuthorize.innerText = 'Connecting...';
    btnLastfmAuthorize.disabled = true;
    logConsole('Last.fm Auth: redirect server started. Please check your browser to authorize.', 'info');

    try {
      const result = await window.api.lastfmAuthorize(config);
      if (result && result.ok) {
        lastfmStatus.username = result.username;
        lastfmStatus.enabled = true; // Auto-enable on successful auth
        updateLastfmSettingsUI();
        logConsole(`Last.fm Auth: successfully linked account ${result.username}!`, 'success');
      } else {
        logConsole(`Last.fm Auth failed: ${result.error || 'unknown error'}`, 'warning');
      }
    } catch (err) {
      logConsole(`Last.fm Auth error: ${err.message}`, 'warning');
    } finally {
      btnLastfmAuthorize.innerText = 'Connect & Authorize';
      btnLastfmAuthorize.disabled = false;
      refreshLastfmStatus();
    }
  });

  // Unlink the account (clears the session key)
  btnLastfmDisconnect.addEventListener('click', async () => {
    try {
      const result = await window.api.lastfmDisconnect();
      if (result && result.ok) {
        lastfmStatus.username = '';
        lastfmStatus.sessionKey = '';
        updateLastfmSettingsUI();
        logConsole('Last.fm account unlinked.', 'info');
      }
    } catch (err) {
      logConsole(`Error disconnecting from Last.fm: ${err.message}`, 'warning');
    }
  });

  // Open the Last.fm API account creation page externally
  linkLastfmPortal.addEventListener('click', (e) => {
    e.preventDefault();
    window.api.openExternal('https://www.last.fm/api/account/create');
  });
}

// CRISIS_PATTERNS and detectCrisisContent() come from lib/dj-engine.js (loaded first).

let crisisContinueAction = null;

/** Show the support modal; [onContinue] runs only if the user chooses to proceed. */
function showCrisisModal(onContinue) {
  crisisContinueAction = onContinue;
  crisisModal.classList.remove('hidden');
}

function setUpCrisisModal() {
  btnCrisisContinue.addEventListener('click', () => {
    crisisModal.classList.add('hidden');
    const action = crisisContinueAction;
    crisisContinueAction = null;
    if (action) action();
  });
  btnCrisisCancel.addEventListener('click', () => {
    crisisModal.classList.add('hidden');
    crisisContinueAction = null;
  });
  btnCrisis988.addEventListener('click', () => {
    window.api.openExternal('https://988lifeline.org');
  });
}

// Sonic DNA, mood routing, and primary-artist helpers come from lib/dj-engine.js (loaded first).

function isArtistAllowed(artist) {
  if (!artist || artist === 'Unknown Artist') return true;
  const primary = getPrimaryArtist(artist);

  // Block if the currently playing track shares the same primary artist
  if (state.currentTrack && getPrimaryArtist(state.currentTrack.artist) === primary) return false;

  // Block if already in the queue under the same primary artist
  const inQueue = state.queue.some(q => {
    const t = state.library.find(t => t.path === q.path);
    return t && getPrimaryArtist(t.artist) === primary;
  });
  if (inQueue) return false;

  // Block if the artist played at all within the rolling 20-minute window.
  // (The old threshold of "2+ plays" let an artist return after only ~3
  // songs: one play didn't trip the cooldown, and only the current-track
  // and 3-slot queue checks stood in the way.)
  const twentyMin = 20 * 60 * 1000;
  const cutoff = Date.now() - twentyMin;
  return !state.history.some(h => getPrimaryArtist(h.artist) === primary && h.playedAt > cutoff);
}

function isSongAllowed(path) {
  const oneHour = 60 * 60 * 1000;
  const cutoff = Date.now() - oneHour;
  return !state.history.some(h => h.path === path && h.playedAt > cutoff);
}

const QUEUE_LOOKAHEAD = 3;

async function fillQueue() {
  if (state.library.length === 0) return;
  while (state.queue.length < QUEUE_LOOKAHEAD) {
    const next = await getNextDJTrack();
    if (!next) break;
    state.queue.push(next);
  }
  renderQueue();
}

/**
 * The DJ brain: pick the next track using a nine-tier candidate funnel that
 * progressively relaxes constraints (mood DNA → cooldowns → genre
 * compatibility) so a song is always found, then weights the final pick by
 * heuristic score.
 * @returns {Promise<{path: string, reason: string}|null>} Queue entry, or
 *   null when the library is empty.
 */
async function getNextDJTrack() {
  const mood = state.mood;
  // Compare transitions against the track this pick will actually follow:
  // the tail of the queue when refilling several slots at once, falling back
  // to the playing track. Comparing every pick against the playing track let
  // mutually-incompatible tracks (e.g. TRADITIONAL between DANCE_FLOOR and
  // BIG_BEAT) land side by side in the queue.
  const queueTail = state.queue.length > 0
    ? state.library.find(t => t.path === state.queue[state.queue.length - 1].path)
    : null;
  const currentTrack = queueTail || state.currentTrack;

  // Pre-filter library to valid candidates for this mood to save time
  const moodCandidates = state.library.filter(t => doesTrackMatchMood(t, mood, {
    customMoodPrompt: state.customMoodPrompt,
    lyricVerdict: getLyricVerdict(t)
  }));
  const hasMoodMatches = moodCandidates.length > 0;

  // Candidate evaluation tiers
  const getCandidates = (requireExplicit = false, respectArtistCooldown = true, respectGenreCompatibility = true) => {
    return (hasMoodMatches ? moodCandidates : state.library).filter(track => {
      // 1. Basic unique checks
      if (state.queue.some(q => q.path === track.path)) return false;
      if (currentTrack && currentTrack.path === track.path) return false;

      // 2. DNA Logic
      if (requireExplicit && !track.mood) return false;

      // 3. Flow Logic
      if (respectArtistCooldown && !isArtistAllowed(track.artist)) return false;
      if (!isSongAllowed(track.path)) return false;

      if (currentTrack && respectGenreCompatibility) {
        if (!areGenresCompatible(currentTrack.genre, track.genre, currentTrack, track)) return false;
      }

      return true;
    });
  };

  // Tier 1: Perfect DNA match (Analyzed, Cooldowns, Compatible)
  let candidates = getCandidates(true, true, true);

  // Tier 2: Vibe match (Any, Cooldowns, Compatible)
  if (candidates.length === 0) candidates = getCandidates(false, true, true);

  // Tier 3: Relaxed compatibility (Any, Cooldowns, ignore Genre check)
  if (candidates.length === 0) candidates = getCandidates(false, true, false);

  // Tier 4: Relaxed cooldowns (Any, ignore Artist check, ignore Genre check)
  if (candidates.length === 0) candidates = getCandidates(false, false, false);

  // Tier 5: Respect mood + song cooldown, drop all other filters
  if (candidates.length === 0) candidates = (hasMoodMatches ? moodCandidates : state.library).filter(t =>
    !state.queue.some(q => q.path === t.path) && isSongAllowed(t.path)
  );

  // Tier 6: Respect mood, drop all cooldowns
  if (candidates.length === 0) candidates = (hasMoodMatches ? moodCandidates : state.library).filter(t =>
    !state.queue.some(q => q.path === t.path)
  );

  // Tier 7: Drop mood but keep genre compatibility — prevents jarring style jumps (e.g. Bob Bennett next to Beanbag)
  if (candidates.length === 0) candidates = state.library.filter(t =>
    !state.queue.some(q => q.path === t.path) &&
    isSongAllowed(t.path) &&
    areGenresCompatible(currentTrack?.genre, t.genre, currentTrack, t)
  );

  // Tier 8: Genre compatible, drop cooldowns too
  if (candidates.length === 0) candidates = state.library.filter(t =>
    !state.queue.some(q => q.path === t.path) &&
    areGenresCompatible(currentTrack?.genre, t.genre, currentTrack, t)
  );

  // Tier 9: Absolute last resort — ignore everything, just avoid the queue
  if (candidates.length === 0) candidates = state.library.filter(t => !state.queue.some(q => q.path === t.path));

  if (candidates.length === 0) return null;

  // Score and pick
  const currentBpm = currentTrack?.bpm || 100;
  const currentGenre = currentTrack?.genre || 'unknown';
  const currentKey = currentTrack?.key || 'C Maj';

  const scoredCandidates = candidates.map(c => ({
    track: c,
    score: getHeuristicScore(c, currentBpm, currentGenre, currentKey, {
      mood: state.mood,
      customMoodPrompt: state.customMoodPrompt,
      lyricVerdict: getLyricVerdict(c),
      referenceTrack: currentTrack,
      history: state.history
    })
  }));

  const best = weightedRandomPick(scoredCandidates);
  if (!best) return null;

  let reason = `Transitioning into a smooth ${best.genre} vibe with "${best.title}" by ${best.artist}.`;
  if (currentTrack) {
    const bpmDiff = Math.abs((best.bpm || 100) - currentBpm);
    if (bpmDiff < 10) reason = `Matching the tempo at ${best.bpm} BPM, here is "${best.title}" by ${best.artist}.`;
    else if (best.key === currentKey) reason = `Keeping the harmonic key of ${best.key} going with "${best.title}".`;
  }

  logConsole(`DJ selected: "${best.title}" by ${best.artist} (DNA: ${getSonicProfile(best)})`, 'system');
  return { path: best.path, reason };
}

// getHeuristicScore(), getHeuristicMetadata(), and areGenresCompatible() come from lib/dj-engine.js (loaded first).

// --- Tabs navigation setup ---
function setUpTabs() {
  const tabDashboard = document.getElementById('tab-dashboard');
  const tabLibrary = document.getElementById('tab-library');
  const contentDashboard = document.getElementById('content-dashboard');
  const contentLibrary = document.getElementById('content-library');

  if (tabDashboard && tabLibrary && contentDashboard && contentLibrary) {
    tabDashboard.addEventListener('click', () => {
      tabDashboard.classList.add('active');
      tabLibrary.classList.remove('active');
      contentDashboard.classList.add('active');
      contentLibrary.classList.remove('active');
    });

    tabLibrary.addEventListener('click', () => {
      tabLibrary.classList.add('active');
      tabDashboard.classList.remove('active');
      contentLibrary.classList.add('active');
      contentDashboard.classList.remove('active');
      renderLibraryTable();
    });
  }
}

function setUpMoodSelector() {
  moodsContainer.querySelectorAll('.mood-card').forEach(card => {
    card.addEventListener('click', () => {
      moodsContainer.querySelectorAll('.mood-card').forEach(c => c.classList.remove('active'));
      card.classList.add('active');
      state.mood = card.dataset.mood;

      if (state.mood === 'custom') {
        customMoodContainer.classList.remove('hidden');
      } else {
        customMoodContainer.classList.add('hidden');
        state.customMoodPrompt = '';
        customMoodInput.value = '';
        logConsole(`Mood changed to: ${state.mood}`, 'info');
        state.queue = [];
        fillQueue();
        runLyricMoodAnalysis();
      }
    });
  });

  btnApplyCustomMood.addEventListener('click', () => {
    const prompt = customMoodInput.value.trim();
    if (!prompt) return;

    const applyVibe = () => {
      state.customMoodPrompt = prompt;
      logConsole(`Custom mood applied: "${prompt}"`, 'info');
      state.queue = [];
      fillQueue();
      runLyricMoodAnalysis();
    };

    // Local-only screen: if the vibe touches on suicide/self-harm, surface
    // crisis resources first. The request is still honored on Continue.
    if (detectCrisisContent(prompt)) {
      showCrisisModal(applyVibe);
    } else {
      applyVibe();
    }
  });

  customMoodInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') btnApplyCustomMood.click();
  });
}

// --- Player controls setup ---
function setUpAudioPlayerControls() {
  btnPlay.addEventListener('click', () => {
    if (state.library.length === 0) {
      logConsole('No music in library. Please select a folder and scan first.', 'warning');
      return;
    }
    if (!state.currentTrack) {
      playNextFromQueue();
    } else {
      sendAudioCommand('toggle-playback');
    }
  });

  btnNext.addEventListener('click', () => {
    skipTrack();
  });

  btnPrev.addEventListener('click', () => {
    if (state.currentTime > 3 || state.history.length <= 1) {
      sendAudioCommand('seek', { time: 0 });
    } else {
      const prev = state.history[state.history.length - 2];
      const track = prev && state.library.find(t => t.path === prev.path);
      if (track) {
        // Pop current and previous only after confirming the previous track still exists
        state.history.pop();
        state.history.pop();
        state.isCrossfading = false;
        playTrack(track);
      } else {
        sendAudioCommand('seek', { time: 0 });
      }
    }
  });

  volumeSlider.addEventListener('input', (e) => {
    const vol = e.target.value / 100;
    state.masterVolume = vol;
    if (vol > 0) state.isMuted = false;
    sendAudioCommand('set-volume', { volume: vol });
    updateVolumeIcon(vol);
  });

  btnMute.addEventListener('click', () => {
    // Mute/Unmute command triggers volume toggle in audio process
    // Let's implement mute by sending a zero volume, or simple toggle mute
    // Here we can just toggle muted state locally and send command
    state.isMuted = !state.isMuted;
    sendAudioCommand('set-volume', { volume: state.isMuted ? 0 : state.masterVolume });
    
    if (state.isMuted) {
      svgVolume.innerHTML = `<path d="M11 5 6 9H2v6h4l5 4V5zm2 5 4 4m0-4-4 4" stroke="currentColor" stroke-width="2"></path>`;
    } else {
      updateVolumeIcon(state.masterVolume);
    }
  });

  progressSlider.addEventListener('mousedown', () => {
    if (!state.currentTrack || state.isCrossfading) return;
    state.isDraggingSlider = true;
  });

  progressSlider.addEventListener('touchstart', () => {
    if (!state.currentTrack || state.isCrossfading) return;
    state.isDraggingSlider = true;
  });

  progressSlider.addEventListener('input', (e) => {
    if (!state.currentTrack || state.isCrossfading) return;
    state.isDraggingSlider = true;
    const seekTime = (e.target.value / 100) * state.duration;
    trackDurationCurrent.innerText = formatDuration(seekTime);
  });

  progressSlider.addEventListener('change', (e) => {
    if (!state.currentTrack || state.isCrossfading) return;
    const seekTime = (e.target.value / 100) * state.duration;
    sendAudioCommand('seek', { time: seekTime });

    // Safety fallback: if for some reason the 'seeked' event doesn't
    // arrive, we reset the dragging flag after 1 second anyway.
    setTimeout(() => {
      state.isDraggingSlider = false;
    }, 1000);
  });

  const endDragSafety = () => {
    // If the user clicked but didn't move (no 'change' event),
    // ensure we resume slider updates.
    if (state.isDraggingSlider) {
      setTimeout(() => {
        state.isDraggingSlider = false;
      }, 200);
    }
  };

  progressSlider.addEventListener('mouseup', endDragSafety);
  progressSlider.addEventListener('touchend', endDragSafety);
}

function renderQueue() {
  if (state.queue.length === 0) {
    comingUpList.innerHTML = '<div class="empty-queue-text">No tracks queued. Add music and hit Play.</div>';
    return;
  }
  comingUpList.innerHTML = state.queue.map((item, idx) => {
    const track = state.library.find(t => t.path === item.path);
    if (!track) return '';
    return `<div class="queue-item" data-index="${idx}">
      <div class="queue-info">
        <div class="queue-title">${escapeHtml(track.title || '—')}</div>
        <div class="queue-artist">${escapeHtml(track.artist || '—')}</div>
        ${item.reason ? `<div class="queue-reason">${escapeHtml(item.reason)}</div>` : ''}
      </div>
      <button class="btn-icon queue-remove-btn" title="Remove">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M18 6 6 18M6 6l12 12"></path>
        </svg>
      </button>
    </div>`;
  }).join('');

  comingUpList.querySelectorAll('.queue-remove-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeFromQueue(parseInt(btn.closest('[data-index]').dataset.index));
    });
  });
}

function updateVolumeIcon(vol) {
  if (vol === 0) {
    svgVolume.innerHTML = `<path d="M11 5 6 9H2v6h4l5 4V5zm2 5 4 4m0-4-4 4" stroke="currentColor" stroke-width="2"></path>`;
  } else if (vol < 0.5) {
    svgVolume.innerHTML = `<path d="M11 5 6 9H2v6h4l5 4V5zm4 3a5 5 0 0 1 0 8" stroke="currentColor" stroke-width="2"></path>`;
  } else {
    svgVolume.innerHTML = `<path d="M11 5 6 9H2v6h4l5 4V5zm4 3a5 5 0 0 1 0 8m2.5-12a9 9 0 0 1 0 16" stroke="currentColor" stroke-width="2"></path>`;
  }
}

let isTransitioning = false;

async function playTrack(track) {
  if (!track || isTransitioning) return;
  isTransitioning = true;
  
  try {
    state.currentTrack = track;
    state.isCrossfading = false;

    // Instruct audio process to play
    sendAudioCommand('play-track', { track });
    updateNowPlayingUI();

    await fillQueue();
  } finally {
    isTransitioning = false;
  }
}

async function playNextFromQueue() {
  if (isTransitioning) return;
  await fillQueue();
  if (state.queue.length > 0) {
    const nextItem = state.queue.shift();
    const track = state.library.find(t => t.path === nextItem.path);
    renderQueue();
    if (!track) return;
    await playTrack(track);
  }
}

async function skipTrack() {
  if (isTransitioning) return;
  isTransitioning = true;

  try {
    await fillQueue();
    if (state.queue.length > 0) {
      const nextItem = state.queue.shift();
      const track = state.library.find(t => t.path === nextItem.path);
      renderQueue();
      if (!track) return;

      if (state.currentTrack) {
        sendAudioCommand('start-crossfade', { nextTrack: track });
      } else {
        await playTrack(track);
      }
    }
  } finally {
    // Release the lock after a short delay to prevent accidental double-clicks
    setTimeout(() => {
      isTransitioning = false;
    }, 500);
  }
}

async function playNextTrackFromQueue() {
  // If we are already handling a transition (manual or auto), ignore this request
  if (isTransitioning) return;
  isTransitioning = true;

  try {
    if (state.queue.length === 0) {
      await fillQueue();
    }
    if (state.queue.length > 0) {
      const nextItem = state.queue.shift();
      const track = state.library.find(t => t.path === nextItem.path);
      renderQueue();
      if (!track) return;
      sendAudioCommand('start-crossfade', { nextTrack: track });
    }
  } finally {
    setTimeout(() => {
      isTransitioning = false;
    }, 500);
  }
}

async function removeFromQueue(index) {
  if (index >= 0 && index < state.queue.length) {
    const removed = state.queue.splice(index, 1)[0];
    const track = state.library.find(t => t.path === removed.path);
    logConsole(`Removed from queue: "${track ? track.title : 'Unknown'}"`, 'info');
    renderQueue();
    await fillQueue(); // Maintain lookahead buffer
  }
}

function updateNowPlayingUI() {
  if (!state.currentTrack) return;
  trackTitle.innerText = state.currentTrack.title;
  trackArtist.innerText = state.currentTrack.artist;
  trackAlbum.innerText = state.currentTrack.album || 'Unknown Album';

  genreBadge.innerText = state.currentTrack.genre;
  bpmBadge.innerText = state.currentTrack.bpm ? `${state.currentTrack.bpm} BPM` : '-- BPM';
  keyBadge.innerText = state.currentTrack.key || 'Key';
  moodBadge.innerText = state.currentTrack.mood ? state.currentTrack.mood.charAt(0).toUpperCase() + state.currentTrack.mood.slice(1) : 'Unknown Mood';
  trackDurationTotal.innerText = formatDuration(state.currentTrack.duration);

  if (state.currentTrack.albumArt && (state.currentTrack.albumArt.startsWith('http') || state.currentTrack.albumArt.length > 500)) {
    // If it's an external URL (MusicBrainz) or a long data URL, use it directly.
    albumArt.src = state.currentTrack.albumArt;
  } else {
    // Pull from the file itself via the high-performance art protocol
    // Using triple-slash, encoding, and a timestamp to force refresh on track change
    const artUrl = `${artUrlForPath(state.currentTrack.path)}?v=${Date.now()}`;
    albumArt.src = artUrl;
  }

  const rows = libraryTableBody.querySelectorAll('tr');
  rows.forEach(row => {
    if (row.dataset.path === state.currentTrack.path) {
      row.classList.add('playing');
    } else {
      row.classList.remove('playing');
    }
  });
}

function formatDuration(sec) {
  if (isNaN(sec) || sec === Infinity) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

// --- Simulated Glowing Canvas Visualizer ---
let animFrameId = null;

function startSimulatedVisualizer() {
  if (animFrameId) cancelAnimationFrame(animFrameId);
  drawSimulatedVisualizer();
}

function drawSimulatedVisualizer() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!state.isPlaying) {
    animFrameId = null;
    return;
  }

  animFrameId = requestAnimationFrame(drawSimulatedVisualizer);

  const time = Date.now() * 0.003;
  const numBars = 48;
  const barWidth = canvas.width / numBars;
  
  for (let i = 0; i < numBars; i++) {
    const speedMultiplier = 1 + (i % 3) * 0.5;
    const waveValue = Math.sin(time * speedMultiplier + i * 0.15) * 0.5 + 0.5;
    const noise = Math.random() * 0.15;
    
    const barHeight = Math.max(4, (waveValue + noise) * canvas.height * 0.9);
    const x = i * barWidth;
    
    const grad = ctx.createLinearGradient(0, canvas.height, 0, 0);
    grad.addColorStop(0, '#0d9488');
    grad.addColorStop(0.6, '#8b5cf6');
    grad.addColorStop(1, '#ec4899');

    ctx.fillStyle = grad;
    ctx.fillRect(x + 2, canvas.height - barHeight, barWidth - 4, barHeight);
  }
}

// --- MusicBrainz Internet Metadata Enrichment ---
async function enrichMetadata(artist, title) {
  if (!state.isEnrichmentEnabled) return;

  enrichmentContent.innerHTML = `
    <div class="enrichment-placeholder">
      <div class="pulse-dot"></div>
      <p style="margin-top: 8px;">Querying MusicBrainz Database...</p>
    </div>
  `;

  try {
    const artistClean = artist.replace(/feat\..*/i, '').replace(/ft\..*/i, '').trim();
    const query = `artist:"${artistClean}" AND recording:"${title}"`;
    const url = `https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(query)}&fmt=json`;
    
    // UA is injected at the session layer (main.js); setting it here would
    // force a CORS preflight that MusicBrainz rejects.
    const response = await fetch(url);

    if (!response.ok) throw new Error('MusicBrainz response was not ok');

    const data = await response.json();
    const recordings = data.recordings || [];

    if (recordings.length === 0) {
      enrichmentContent.innerHTML = `
        <div class="enrichment-placeholder">
          <p>No additional metadata found on MusicBrainz for this track.</p>
        </div>
      `;
      return;
    }

    const rec = recordings[0];
    const releases = rec.releases || [];
    const tags = rec.tags || [];
    
    const albumName = releases.length > 0 ? releases[0].title : 'Unknown Album';
    const releaseDate = releases.length > 0 ? (releases[0].date || 'Unknown') : 'Unknown';
    const country = releases.length > 0 ? (releases[0].country || 'Unknown') : 'Unknown';
    const tagsList = tags.slice(0, 4).map(t => t.name).join(', ') || 'None';

    const cleanTitle = escapeHtml(rec.title);
    const cleanArtistCredit = escapeHtml(rec['artist-credit']?.[0]?.name || artist);
    const cleanAlbum = escapeHtml(albumName);
    const cleanReleaseDate = escapeHtml(releaseDate);
    const cleanCountry = escapeHtml(country);
    const cleanTags = escapeHtml(tagsList);

    enrichmentContent.innerHTML = `
      <div style="display:flex; flex-direction:column; gap: 8px;">
        <div style="font-size:0.9rem; font-weight:700; color:white;">${cleanTitle}</div>
        <div style="font-size:0.78rem; color:var(--primary-hover); margin-bottom: 4px;">by ${cleanArtistCredit}</div>
        
        <div class="enriched-data-grid">
          <div class="enriched-tag">
            <strong>Album</strong>
            ${cleanAlbum}
          </div>
          <div class="enriched-tag">
            <strong>Release Date</strong>
            ${cleanReleaseDate}
          </div>
          <div class="enriched-tag">
            <strong>Country</strong>
            ${cleanCountry}
          </div>
          <div class="enriched-tag">
            <strong>Tags / Genres</strong>
            ${cleanTags}
          </div>
        </div>
      </div>
    `;
    
    // Attempt Cover Art Archive fetch if no embedded cover art
    if (state.currentTrack && state.currentTrack.artist === artist && state.currentTrack.title === title) {
      if (!state.currentTrack.albumArt && releases.length > 0 && releases[0].id && MBID_UUID_RE.test(releases[0].id)) {
        const releaseId = releases[0].id;
        const caaUrl = `https://coverartarchive.org/release/${releaseId}/front-250`;

        try {
          const imgResp = await fetch(caaUrl);
          if (imgResp.ok) {
            const blob = await imgResp.blob();
            const dataUrl = await new Promise(resolve => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(reader.result);
              reader.readAsDataURL(blob);
            });
            if (isAlbumArtValid(dataUrl)) {
              state.currentTrack.albumArt = dataUrl;
              albumArt.src = dataUrl;

              const libTrack = state.library.find(t => t.path === state.currentTrack.path);
              if (libTrack) libTrack.albumArt = dataUrl;

              await dbSaveTrack(state.currentTrack);
              renderLibraryTable();
            }
          }
        } catch (err) {
          console.warn('Cover art fetch failed in enrichMetadata:', err);
        }
      }
    }
  } catch (err) {
    console.error('Internet Enrichment error:', err);
    enrichmentContent.innerHTML = `
      <div class="enrichment-placeholder">
        <p>Offline / Could not connect to MusicBrainz database.</p>
      </div>
    `;
  }
}

// stripId3v2() comes from lib/dj-engine.js (loaded first).

// Windows is the only platform whose paths need canonicalizing (backslashes,
// uppercase drive letter). POSIX paths (macOS/Linux) are already canonical
// and must not be rewritten.
const IS_WINDOWS = window.api.platform === 'win32';

function normalizePath(filePath) {
  if (!filePath) return '';
  if (!IS_WINDOWS) return filePath;
  let normalized = filePath.replace(/\//g, '\\');
  if (normalized.length >= 2 && normalized[1] === ':') {
    normalized = normalized[0].toUpperCase() + normalized.slice(1);
  }
  return normalized;
}

// mediaUrlForPath() and artUrlForPath() come from media-url.js (loaded first).

// sanitizeLibraryTrack() comes from lib/dj-engine.js (loaded first).

// Always create a fresh OfflineAudioContext per decode — reusing a single
// context causes abort() crashes on some tracks (e.g. after a failed decode).
function createFreshAudioCtx() {
  return new (window.OfflineAudioContext || window.AudioContext)(1, 44100, 44100);
}

// Safe wrapper around decodeAudioData that falls back to the original buffer if the tag-stripped buffer fails.
// No backup copy is needed: stripId3v2 returns a DISTINCT buffer when a tag exists
// (so the original is never detached by the first decode), and when no tag exists
// a fallback decode of identical bytes would fail identically anyway.
async function decodeAudioDataWithFallback(arrayBuffer) {
  const ctx = createFreshAudioCtx(); // fresh every time
  const cleanBuffer = stripId3v2(arrayBuffer);

  if (cleanBuffer === arrayBuffer) {
    // No ID3 tag — single attempt, nothing different to fall back to
    return await ctx.decodeAudioData(arrayBuffer);
  }

  try {
    return await ctx.decodeAudioData(cleanBuffer);
  } catch (stripErr) {
    // Under memory pressure a second full decode only makes things worse
    if (/allocation|out of memory/i.test(stripErr.message || '')) throw stripErr;
    console.warn('Tag-stripped decode failed; falling back to original buffer...', stripErr);
    const ctx2 = createFreshAudioCtx(); // fresh again — don't reuse a context that already errored
    return await ctx2.decodeAudioData(arrayBuffer);
  }
}

// Files above this size are skipped by analysis (decoded PCM would be several
// GB); they get heuristic metadata instead.
const MAX_ANALYSIS_FILE_BYTES = 100 * 1024 * 1024;

/**
 * Decode an audio file to a mono Float32Array for Essentia analysis.
 * Decoding uses OfflineAudioContext (renderer-only); the resulting samples
 * are then transferred (zero-copy) to the Essentia worker.
 * @param {string} trackPath - Absolute path of the audio file.
 * @returns {Promise<{samples: Float32Array, sampleRate: number}>}
 * @throws {Error} When the file cannot be fetched or decoded.
 */
async function decodeTrackToMono(trackPath) {
  const secureUrl = mediaUrlForPath(trackPath);
  const response = await fetch(secureUrl);
  if (!response.ok) throw new Error(`Fetch failed with status ${response.status}`);

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_ANALYSIS_FILE_BYTES) {
    // "too large" routes through recordAnalysisFailure as non-retryable
    throw new Error(`file too large for analysis (${Math.round(arrayBuffer.byteLength / 1024 / 1024)} MB)`);
  }
  const audioBuffer = await decodeAudioDataWithFallback(arrayBuffer);

  const sampleRate = audioBuffer.sampleRate;
  const channels = audioBuffer.numberOfChannels;
  const len = audioBuffer.length;
  const mono = new Float32Array(len);

  if (channels === 1) {
    mono.set(audioBuffer.getChannelData(0));
  } else {
    for (let c = 0; c < channels; c++) {
      const data = audioBuffer.getChannelData(c);
      for (let i = 0; i < len; i++) {
        mono[i] += data[i] / channels;
      }
    }
  }

  return { samples: mono, sampleRate };
}

/** Largest file the fallback beat detector will load into memory. */
const MAX_TRANSIENT_ANALYSIS_BYTES = 256 * 1024 * 1024;

/**
 * Fallback beat detector: Web Audio envelope peak analysis used when
 * Essentia is unavailable. Estimates BPM (if unknown) and the downbeat
 * offset by scoring candidate beat-grid phases against detected transients.
 * @param {string} trackPath - Absolute path of the audio file.
 * @param {number|null} knownBpm - BPM from tags/Essentia, if already known.
 * @returns {Promise<{bpm: number, beatOffset: number}>}
 * @throws {Error} When the file cannot be fetched or decoded.
 */
async function runTransientAnalysis(trackPath, knownBpm) {
  const secureUrl = mediaUrlForPath(trackPath);
  const response = await fetch(secureUrl);
  if (!response.ok) throw new Error(`Fetch failed with status ${response.status}`);
  // Decoding needs the whole file in memory (several times its size once
  // decoded), so refuse very large files instead of exhausting RAM.
  const declaredSize = Number(response.headers.get('content-length')) || 0;
  if (declaredSize > MAX_TRANSIENT_ANALYSIS_BYTES) {
    throw new Error(`File too large for fallback beat analysis (${Math.round(declaredSize / 1048576)} MB)`);
  }
  
  const arrayBuffer = await response.arrayBuffer();
  const audioBuffer = await decodeAudioDataWithFallback(arrayBuffer);
  
  const sampleRate = audioBuffer.sampleRate;
  const channelData = audioBuffer.getChannelData(0);
  const duration = Math.min(audioBuffer.duration, 30);
  
  const stepSeconds = 0.01;
  const stepSamples = Math.floor(sampleRate * stepSeconds);
  const numSteps = Math.floor(duration / stepSeconds);
  
  const envelope = new Float32Array(numSteps);
  for (let i = 0; i < numSteps; i++) {
    const startSample = i * stepSamples;
    let sum = 0;
    const endSample = Math.min(startSample + stepSamples, channelData.length);
    for (let j = startSample; j < endSample; j++) {
      sum += Math.abs(channelData[j]);
    }
    envelope[i] = sum / (endSample - startSample || 1);
  }
  
  const peakTimes = [];
  const peakAmplitudes = [];
  const movingAverageWindow = 15;
  
  for (let i = movingAverageWindow; i < numSteps - movingAverageWindow; i++) {
    let localSum = 0;
    for (let j = i - movingAverageWindow; j <= i + movingAverageWindow; j++) {
      localSum += envelope[j];
    }
    const localAvg = localSum / (2 * movingAverageWindow + 1);
    
    if (envelope[i] > localAvg * 1.3 && 
        envelope[i] > envelope[i - 1] && 
        envelope[i] > envelope[i + 1] &&
        envelope[i] > envelope[i - 2] &&
        envelope[i] > envelope[i + 2]) {
      peakTimes.push(i * stepSeconds);
      peakAmplitudes.push(envelope[i]);
    }
  }
  
  if (peakTimes.length === 0) {
    return { bpm: knownBpm || 100, beatOffset: 0 };
  }
  
  let bpm = knownBpm;
  if (!bpm) {
    const intervals = [];
    for (let i = 0; i < peakTimes.length; i++) {
      for (let j = i + 1; j < Math.min(i + 10, peakTimes.length); j++) {
        const interval = peakTimes[j] - peakTimes[i];
        if (interval >= 0.3 && interval <= 1.2) {
          intervals.push(interval);
        }
      }
    }
    
    if (intervals.length > 0) {
      const bpmCandidates = intervals.map(inv => 60 / inv);
      let bestBpm = 100;
      let maxCount = 0;
      
      for (let targetBpm = 60; targetBpm <= 180; targetBpm++) {
        let count = 0;
        for (const cand of bpmCandidates) {
          if (Math.abs(cand - targetBpm) <= 1.5) {
            count++;
          }
          if (Math.abs(cand * 2 - targetBpm) <= 1.5) {
            count += 0.5;
          }
          if (Math.abs(cand / 2 - targetBpm) <= 1.5) {
            count += 0.5;
          }
        }
        if (count > maxCount) {
          maxCount = count;
          bestBpm = targetBpm;
        }
      }
      bpm = bestBpm;
    } else {
      bpm = 100;
    }
  }
  
  const T = 60 / bpm;
  let bestOffset = 0;
  let maxScore = -1;
  const numCandidates = 100;
  const sigma = 0.03;
  
  for (let c = 0; c < numCandidates; c++) {
    const candidateOffset = (c / numCandidates) * T;
    let score = 0;
    
    for (let p = 0; p < peakTimes.length; p++) {
      const peakTime = peakTimes[p];
      const amp = peakAmplitudes[p];

      const rem = (peakTime - candidateOffset) % T;
      const dist = Math.min(Math.abs(rem), T - Math.abs(rem));

      score += amp * Math.exp(-(dist * dist) / (2 * sigma * sigma));
    }

    if (score > maxScore) {
      maxScore = score;
      bestOffset = candidateOffset;
    }
  }

  return { bpm, beatOffset: parseFloat(bestOffset.toFixed(3)) };
}