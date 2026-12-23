/**
 * @file lib/dj-engine.js — Pure DJ selection engine (Sonic DNA), mood routing,
 * scoring, cold-ending detection, ID3v2 stripping, album-art validation, and
 * library track sanitization.
 *
 * Shared by Node tests / main (`require`) and the renderer page (loaded as a
 * classic `<script>` after `lib/metadata.js`, exposing these symbols as globals).
 *
 * @license AGPL-3.0-or-later
 * @copyright 2026 Shane W Watson
 *
 * This program is free software: you can redistribute it and/or modify it
 * under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or (at your
 * option) any later version. See the LICENSE file for details.
 */

const _djMetadata = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
  ? require('./metadata')
  : globalThis;

// --- Crisis support guardrail ------------------------------------------------
// Runs locally on the custom mood prompt — nothing is sent anywhere to detect
// this. The request is honored either way; we just make sure help info is seen
// first. Patterns target suicide/self-harm phrasing, not general sad themes.

const CRISIS_PATTERNS = [
  /suicid/i,
  /self[\s-]?harm/i,
  /self[\s-]?injur/i,
  /kill(ing)?\s+(myself|me|yourself|himself|herself|themselves)/i,
  /end(ing)?\s+(my|your|it)\s*(all|life)/i,
  /take\s+my\s+(own\s+)?life/i,
  /want(ing)?\s+to\s+die/i,
  /wanna\s+die/i,
  /wish\s+i\s+(was|were)\s+dead/i,
  /better\s+off\s+dead/i,
  /no\s+reason\s+to\s+live/i,
  /cut(ting)?\s+(myself|my\s+(arms?|wrists?|legs?))/i,
  /hurt(ing)?\s+myself/i,
  /overdos/i,
  /unaliv/i,
];

/**
 * Test whether text matches any local suicide/self-harm crisis pattern.
 * @param {string} text - Custom mood prompt text.
 * @returns {boolean} True when crisis phrasing is detected.
 */
function detectCrisisContent(text) {
  return CRISIS_PATTERNS.some(re => re.test(text));
}

// --- Sonic DNA Framework ---
// This framework groups music into "Vibe Tiers" to prevent Contextual Whiplash.
const SONIC_PROFILES = {
  INTIMATE: {
    artists: ['bob bennett', 'bebo norman', 'eli', 'fernando ortega', 'leigh nash', 'grant-lee phillips', 'margaret cho'],
    keywords: ['acoustic', 'ballad', 'piano', 'soft', 'peace', 'sparrow', 'still', 'solo', 'storyteller'],
    allowedMoods: ['chill', 'focus'],
    compatibility: ['INTIMATE', 'STEADY_CCM']
  },
  STEADY_CCM: {
    artists: ['chris tomlin', 'lauren daigle', 'brian doerksen', 'sixpence', 'barlowgirl', 'lenny leblanc', 'don moen'],
    keywords: ['worship', 'praise', 'noel', 'hark', 'herald', 'angels', 'cathedral', 'psalm', 'hymn'],
    allowedMoods: ['focus', 'uplifting'],
    compatibility: ['INTIMATE', 'STEADY_CCM', 'CLASSIC_POP']
  },
  CLASSIC_POP: {
    artists: ['the police', 'kansas', 'u2', 'r.e.m.', 'talking heads', 'dire straits', 'fleetwood mac', 'bryan duncan', 'vigilantes of love', 'blue oyster cult', 'b.o.c.', 'little richard', 'smalltown poets'],
    keywords: ['new wave', 'pop rock', 'classic rock', 'every breath', 'gold', 'heart', 'day'],
    // 'uplifting' is intentionally NOT here: it is a lyric/feel judgment, not a
    // sonic-energy one (see doesTrackMatchMood's dedicated uplifting branch).
    // Coupling it with 'energy' is what put aggressive rock next to gentle hymns.
    allowedMoods: ['energy'],
    compatibility: ['STEADY_CCM', 'CLASSIC_POP', 'DRIVING_ALT']
  },
  DRIVING_ALT: {
    artists: ['all star united', 'paramore', 'boys like girls', 'powderfinger', 'shaded red', 'margaret becker', 'echoing green', 'beanbag'],
    keywords: ['alternative', 'emo', 'pop-punk', 'grunge', 'thunder', 'misery', 'caught', 'scene'],
    allowedMoods: ['energy', 'party'],
    compatibility: ['CLASSIC_POP', 'DRIVING_ALT', 'HEAVY_ROCK']
  },
  HEAVY_ROCK: {
    artists: ['petra', 'guardian', 'mastedon', 'whiteheart', 'creed', 'blindside'],
    keywords: ['hard rock', 'metal', 'angel of light', 'state of mine', 'replay', 'arms wide open'],
    allowedMoods: ['energy'],
    compatibility: ['DRIVING_ALT', 'HEAVY_ROCK', 'BUSY_INDUSTRIAL']
  },
  BUSY_INDUSTRIAL: {
    artists: ['ap2', 'frank klepacki', 'antidote', 'jarrid mendelson', 'battlecross'],
    keywords: ['industrial', 'mechanical', 'rage', 'fight', 'boss', 'valve', 'gloom', 'destroy', 'carbine', 'unmoved mover'],
    allowedMoods: ['energy'],
    compatibility: ['HEAVY_ROCK', 'BUSY_INDUSTRIAL', 'BIG_BEAT']
  },
  BIG_BEAT: {
    artists: ['midival punditz', 'the crystal method', 'prodigy', 'chemical brothers', 'world wide message tribe', 'seafield', 'ultrabeat', 'beastie boys'],
    keywords: ['techno', 'electronica', 'atomizer', 'jumping', 'house of god', 'manchester', 'truth is out there', 'hip hop', 'rap'],
    allowedMoods: ['party', 'energy'],
    compatibility: ['BUSY_INDUSTRIAL', 'BIG_BEAT', 'DANCE_FLOOR']
  },
  DANCE_FLOOR: {
    artists: ['dj remy', 'kaskade', 'ultrabeat', 'robert miles', 'situation', 'matthew dear'],
    keywords: ['trance', 'house', 'dance', 'club', 'children', 'backstabber'],
    allowedMoods: ['party'],
    compatibility: ['BIG_BEAT', 'DANCE_FLOOR']
  },
  TRADITIONAL: {
    artists: ['folk like us', 'benny goodman', 'vivaldi', 'sibelius', 'london philharmonic', 'carola'],
    keywords: ['jig', 'reel', 'polka', 'hornpipe', 'swing', 'big band', 'spring', 'four seasons', 'allegro', 'finlandia', 'carol'],
    // 'party' is intentionally NOT a blanket mood here: only fast trad (>130 BPM
    // jigs/reels/swing) qualifies, via the elasticity rule in doesTrackMatchMood.
    // Blanket 'party' put 98-BPM blues/country-tagged rock next to club tracks.
    allowedMoods: ['uplifting'],
    compatibility: ['TRADITIONAL', 'CLASSIC_POP']
  }
};

/**
 * Test whether a term appears as a whole word (or phrase) in text.
 * Escapes regex special characters so artist/keyword strings are safe.
 * @param {string} text - Haystack text.
 * @param {string} term - Word or phrase to search for.
 * @returns {boolean} True when matched on word boundaries.
 */
function wordMatch(text, term) {
  try {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('\\b' + escaped + '\\b', 'i').test(text);
  } catch {
    return text.includes(term);
  }
}

/**
 * Determine the Sonic Profile of a track based on artist, keywords, and genre.
 * Caches the result on `track.sonicProfile` for performance.
 * @param {object} track - Library track object.
 * @returns {string} Sonic Profile key from `SONIC_PROFILES`.
 */
function getSonicProfile(track) {
  if (track.sonicProfile) return track.sonicProfile;

  const artist = (track.artist || '').toLowerCase();
  const trackTitle = (track.title || '').toLowerCase();
  const genre = (track.genre || '').toLowerCase();
  const text = (artist + ' ' + trackTitle + ' ' + genre).toLowerCase();

  let foundKey = 'CLASSIC_POP'; // Default fallback

  // 1. Artist Match (Highest Priority) — whole-word to avoid 'eli' matching 'melissa'
  for (const [key, profile] of Object.entries(SONIC_PROFILES)) {
    if (profile.artists.some(a => wordMatch(artist, a))) {
      foundKey = key;
      break;
    }
  }

  if (foundKey === 'CLASSIC_POP') {
    // 2. Keyword Match — whole-word to prevent 'day'→'monday', 'heart'→'sweetheart', etc.
    for (const [key, profile] of Object.entries(SONIC_PROFILES)) {
      if (profile.keywords.some(k => wordMatch(text, k))) {
        foundKey = key;
        break;
      }
    }
  }

  if (foundKey === 'CLASSIC_POP') {
    // 3. Genre / text fallback — expanded to cover folk, ambient, jazz, etc.
    if (wordMatch(text, 'metal') || wordMatch(text, 'hardcore') || wordMatch(text, 'hard rock')) {
      foundKey = 'HEAVY_ROCK';
    } else if (wordMatch(text, 'worship') || wordMatch(text, 'christian') || wordMatch(text, 'gospel') || wordMatch(text, 'hymn') || wordMatch(text, 'praise')) {
      foundKey = 'STEADY_CCM';
    } else if (wordMatch(text, 'folk') || wordMatch(text, 'acoustic') || wordMatch(text, 'singer-songwriter') || wordMatch(text, 'ambient') || wordMatch(text, 'new age')) {
      foundKey = 'INTIMATE';
    } else if (wordMatch(text, 'southern rock') || wordMatch(text, 'blues rock') || wordMatch(text, 'blues-rock') || wordMatch(text, 'rock and roll') || wordMatch(text, 'rock & roll') || wordMatch(text, "rock 'n' roll")) {
      // Rock hybrids stay rock — a bare 'blues'/'country' match below would
      // misfile them as TRADITIONAL (e.g. Lynyrd Skynyrd next to club tracks).
      foundKey = 'CLASSIC_POP';
    } else if (wordMatch(text, 'jazz') || wordMatch(text, 'blues') || wordMatch(text, 'swing') || wordMatch(text, 'big band') || wordMatch(text, 'classical') || wordMatch(text, 'orchestral')) {
      foundKey = 'TRADITIONAL';
    } else if (wordMatch(text, 'punk') || wordMatch(text, 'alternative') || wordMatch(text, 'alt-rock') || wordMatch(text, 'emo') || wordMatch(text, 'country rock')) {
      foundKey = 'DRIVING_ALT';
    } else if (wordMatch(text, 'trance') || wordMatch(text, 'house') || wordMatch(text, 'club') || wordMatch(text, 'edm')) {
      foundKey = 'DANCE_FLOOR';
    } else if (wordMatch(text, 'electronic') || wordMatch(text, 'techno') || wordMatch(text, 'hip hop') || wordMatch(text, 'hip-hop') || wordMatch(text, 'rap')) {
      foundKey = 'BIG_BEAT';
    } else if (wordMatch(text, 'country') || wordMatch(text, 'bluegrass') || wordMatch(text, 'celtic') || wordMatch(text, 'irish')) {
      foundKey = 'TRADITIONAL';
    }
  }

  track.sonicProfile = foundKey;
  return foundKey;
}

// --- Custom-mood routing: genre (sonic) vs. feeling (lyrical) ---
// A custom prompt like "trance" or "metal" names a SOUND, not a lyrical theme.
// Judging it by lyrics (Qwen/Claude) is meaningless — a metal track with
// hypnotic lyrics would "fit" trance. So when a custom prompt names a genre, we
// gate on the track's Sonic Profile instead, and skip the lyric judge entirely.
// Each genre maps to the Sonic Profile(s) that embody it (mirroring the
// classifications getSonicProfile assigns), widened only to tightly-adjacent
// profiles so we never cross an energy boundary (e.g. trance never reaches rock).
const GENRE_MOOD_PROFILES = {
  // Electronic / dance family → the two electronic profiles
  'trance': ['DANCE_FLOOR', 'BIG_BEAT'],
  'house': ['DANCE_FLOOR', 'BIG_BEAT'],
  'edm': ['DANCE_FLOOR', 'BIG_BEAT'],
  'dance': ['DANCE_FLOOR', 'BIG_BEAT'],
  'club': ['DANCE_FLOOR', 'BIG_BEAT'],
  'rave': ['DANCE_FLOOR', 'BIG_BEAT'],
  'electronic': ['BIG_BEAT', 'DANCE_FLOOR'],
  'electronica': ['BIG_BEAT', 'DANCE_FLOOR'],
  'techno': ['BIG_BEAT', 'DANCE_FLOOR'],
  // Hip-hop / beats
  'hip hop': ['BIG_BEAT'],
  'hip-hop': ['BIG_BEAT'],
  'rap': ['BIG_BEAT'],
  'trip hop': ['BIG_BEAT'],
  // Industrial
  'industrial': ['BUSY_INDUSTRIAL', 'HEAVY_ROCK'],
  // Metal / hard rock
  'metal': ['HEAVY_ROCK', 'BUSY_INDUSTRIAL'],
  'heavy metal': ['HEAVY_ROCK', 'BUSY_INDUSTRIAL'],
  'hard rock': ['HEAVY_ROCK'],
  'hardcore': ['HEAVY_ROCK', 'BUSY_INDUSTRIAL'],
  // Alternative / punk
  'punk': ['DRIVING_ALT', 'HEAVY_ROCK'],
  'pop-punk': ['DRIVING_ALT'],
  'pop punk': ['DRIVING_ALT'],
  'emo': ['DRIVING_ALT'],
  'grunge': ['DRIVING_ALT', 'HEAVY_ROCK'],
  'alternative': ['DRIVING_ALT'],
  'alt-rock': ['DRIVING_ALT'],
  // Rock (broad) / pop
  'rock': ['CLASSIC_POP', 'DRIVING_ALT', 'HEAVY_ROCK'],
  'classic rock': ['CLASSIC_POP'],
  'new wave': ['CLASSIC_POP'],
  'pop': ['CLASSIC_POP'],
  // Worship / CCM
  'worship': ['STEADY_CCM', 'INTIMATE'],
  'praise': ['STEADY_CCM'],
  'hymn': ['STEADY_CCM'],
  'gospel': ['STEADY_CCM'],
  'ccm': ['STEADY_CCM', 'INTIMATE'],
  // Acoustic / intimate
  'acoustic': ['INTIMATE'],
  'singer-songwriter': ['INTIMATE'],
  'ambient': ['INTIMATE'],
  'new age': ['INTIMATE'],
  'folk': ['INTIMATE', 'TRADITIONAL'],
  // Traditional / jazz / classical / country
  'jazz': ['TRADITIONAL'],
  'swing': ['TRADITIONAL'],
  'big band': ['TRADITIONAL'],
  'blues': ['TRADITIONAL', 'CLASSIC_POP'],
  'classical': ['TRADITIONAL'],
  'orchestral': ['TRADITIONAL'],
  'country': ['TRADITIONAL'],
  'bluegrass': ['TRADITIONAL'],
  'celtic': ['TRADITIONAL'],
  'irish': ['TRADITIONAL'],
};

/**
 * If a custom-mood prompt names a recognized genre/sonic style, return the
 * matching Sonic Profile(s) to gate on; otherwise null (treat as a lyrical/feel
 * vibe). Longer keys are tested first so "hard rock" wins over a bare "rock".
 * @param {string} prompt - Custom mood prompt.
 * @returns {{genre: string, profiles: string[]}|null}
 */
function detectGenreMood(prompt) {
  const p = (prompt || '').toLowerCase().trim();
  if (!p) return null;
  const entries = Object.entries(GENRE_MOOD_PROFILES).sort((a, b) => b[0].length - a[0].length);
  for (const [genre, profiles] of entries) {
    if (wordMatch(p, genre)) return { genre, profiles };
  }
  return null;
}

/**
 * Decide whether a track fits the requested mood, using its Sonic DNA
 * profile plus BPM-based elasticity rules for adjacent styles.
 * @param {object} track - Library track.
 * @param {string} mood - Active mood ('chill'|'focus'|'energy'|'party'|'uplifting'|'custom').
 * @param {object} [opts] - Optional mood routing context.
 * @param {string} [opts.customMoodPrompt] - Prompt text when `mood === 'custom'`.
 * @param {boolean} [opts.lyricVerdict] - Cached Lyric AI verdict for this track/mood.
 * @returns {boolean}
 */
function doesTrackMatchMood(track, mood, opts = {}) {
  if (!track) return false;
  const { customMoodPrompt = '', lyricVerdict } = opts || {};
  const sMood = (mood || '').toLowerCase();

  // Custom mood: a Claude lyric verdict (when available) is authoritative;
  // tracks without lyrics or before analysis completes fall back to keyword search.
  if (sMood === 'custom') {
    if (!customMoodPrompt) return true;

    // Genre/sonic prompts ("trance", "metal", "acoustic") are about SOUND.
    // Gate on the track's Sonic Profile and ignore the lyric judge entirely.
    const genreMood = detectGenreMood(customMoodPrompt);
    if (genreMood) {
      return genreMood.profiles.includes(getSonicProfile(track));
    }

    // Feeling/thematic prompts ("rainy Sunday", "songs about heartbreak") stay
    // on the lyric path: the AI verdict is authoritative, keyword as fallback.
    if (lyricVerdict !== undefined) return lyricVerdict;
    const promptWords = customMoodPrompt.toLowerCase().split(' ');
    const searchArea = `${track.title} ${track.artist} ${track.genre} ${track.mood || ''}`.toLowerCase();
    return promptWords.some(w => w.length > 2 && searchArea.includes(w));
  }

  const profileKey = getSonicProfile(track);
  const profile = SONIC_PROFILES[profileKey];

  // Uplifting is a lyric/feel mood, deliberately independent of the sonic
  // energy path. The Lyric AI verdict is authoritative when available. Without
  // it (no lyrics, AI off, or analysis pending) we fall back conservatively:
  // only warm, non-aggressive profiles in a major key — we never *assume* loud
  // or aggressive music is uplifting just because it's energetic.
  if (sMood === 'uplifting') {
    if (lyricVerdict !== undefined) return lyricVerdict;
    const UPLIFTING_FALLBACK_PROFILES = ['INTIMATE', 'STEADY_CCM', 'TRADITIONAL', 'CLASSIC_POP'];
    if (!UPLIFTING_FALLBACK_PROFILES.includes(profileKey)) return false;
    return !(track.key || '').toLowerCase().includes('min'); // major key only
  }

  // Rule: Profile must explicitly allow the mood
  if (profile.allowedMoods.includes(sMood)) return true;

  // Elasticity: Allow cross-over for adjacent styles
  if (sMood === 'chill') {
    if (profileKey === 'STEADY_CCM') return true;
    if (profileKey === 'TRADITIONAL') return true;                        // mellow folk/classical
    if (profileKey === 'CLASSIC_POP' && (track.bpm || 999) < 90) return true; // slow classics
  }
  if (sMood === 'focus') {
    if (profileKey === 'INTIMATE') return true;
    if (profileKey === 'TRADITIONAL') return true;                        // classical for studying
    if (profileKey === 'STEADY_CCM') return true;
  }
  if (sMood === 'party') {
    if (profileKey === 'CLASSIC_POP' && (track.bpm || 0) > 120) return true;
    if (profileKey === 'TRADITIONAL' && (track.bpm || 0) > 130) return true; // fast jigs/reels
  }
  if (sMood === 'energy') {
    if (profileKey === 'DRIVING_ALT') return true;
    if (profileKey === 'CLASSIC_POP' && (track.bpm || 0) > 140) return true;
  }

  return false;
}

/**
 * Normalize an artist string down to its primary artist for cooldown checks.
 * Strips featuring/collaboration suffixes (`feat.`, `ft.`, `with`, `&`, `vs.`, `and`).
 * @param {string} artist - Raw artist tag.
 * @returns {string} Lowercased primary artist name.
 */
function getPrimaryArtist(artist) {
  if (!artist) return '';
  return artist.split(/\s+(?:feat\.?|ft\.?|with|&|vs\.?|and)\s+/i)[0].trim().toLowerCase();
}

/**
 * Pick a track randomly from scored candidates weighted by shifted scores.
 * Shifts scores so the minimum candidate always has weight 1.
 * @param {Array<{track: object, score: number}>} scoredCandidates - Scored candidates.
 * @param {() => number} [rng=Math.random] - Random number generator returning `[0, 1)`.
 * @returns {object|null} Selected track, or null if input is empty.
 */
function weightedRandomPick(scoredCandidates, rng = Math.random) {
  if (!scoredCandidates || scoredCandidates.length === 0) return null;
  // Shift scores so the minimum is 1, then use as weights
  const minScore = Math.min(...scoredCandidates.map(c => c.score));
  const shifted = scoredCandidates.map(c => ({ track: c.track, weight: Math.max(1, c.score - minScore + 1) }));
  const total = shifted.reduce((sum, c) => sum + c.weight, 0);
  let rand = rng() * total;
  for (const c of shifted) {
    rand -= c.weight;
    if (rand <= 0) return c.track;
  }
  return shifted[shifted.length - 1].track;
}

/**
 * Check whether two tracks sit in adjacent/compatible Sonic DNA tiers.
 * @param {string} genre1 - Reference genre (unused fallback parameter).
 * @param {string} genre2 - Candidate genre (unused fallback parameter).
 * @param {object} track1 - Reference track object.
 * @param {object} track2 - Candidate track object.
 * @returns {boolean} True when compatible (or when either track is missing).
 */
function areGenresCompatible(genre1, genre2, track1, track2) {
  // If we don't have track objects, we can't check profiles, so allow it as a fallback
  if (!track1 || !track2) return true;

  const profile1 = getSonicProfile(track1);
  const profile2 = getSonicProfile(track2);

  // Rule: The two profiles must be explicitly compatible (adjacent tiers)
  const isCompatible = SONIC_PROFILES[profile1].compatibility.includes(profile2);

  if (!isCompatible) {
    console.log(`[DJ Logic] Blocked jump from ${profile1} to ${profile2}`);
  }

  return isCompatible;
}

/**
 * Score a candidate track for transition quality against the current track:
 * mood match, genre-tier compatibility, BPM proximity, harmonic key,
 * major/minor continuity, loudness-contrast guardrails, and repeat penalties.
 * @param {object} track - Candidate track.
 * @param {number} currentBpm - BPM of the reference track (or 100 default).
 * @param {string} currentGenre - Genre of the reference track.
 * @param {string} currentKey - Musical key of the reference track.
 * @param {object} [ctx] - Optional scoring context.
 * @param {string} [ctx.mood] - Active mood name.
 * @param {string} [ctx.customMoodPrompt] - Prompt text when `mood === 'custom'`.
 * @param {boolean} [ctx.lyricVerdict] - Cached Lyric AI verdict for this track/mood.
 * @param {object} [ctx.referenceTrack] - Track the candidate would follow.
 * @param {object[]} [ctx.history] - Recent play history entries (`{ path, artist, playedAt }`).
 * @param {number} [ctx.now] - Current timestamp in ms (defaults to `Date.now()`).
 * @returns {number} Score (higher = better transition).
 */
function getHeuristicScore(track, currentBpm, currentGenre, currentKey, ctx = {}) {
  const {
    mood = '',
    customMoodPrompt = '',
    lyricVerdict,
    referenceTrack = null,
    history = [],
    now = Date.now()
  } = ctx || {};

  let score = 0;

  // 1. Mood Matching (Primary Factor)
  if (mood === 'custom') {
    const genreMood = detectGenreMood(customMoodPrompt);
    if (genreMood) {
      // Genre prompt: score on Sonic Profile, not lyrics. doesTrackMatchMood
      // already gates candidacy; this just orders the survivors.
      if (genreMood.profiles.includes(getSonicProfile(track))) score += 500;
      else score -= 1000;
    } else {
      // Feeling prompt: keyword hits + lyric verdict, as before.
      const promptWords = customMoodPrompt.toLowerCase().split(' ');
      const searchArea = `${track.title} ${track.artist} ${track.genre} ${track.mood || ''}`.toLowerCase();
      let matches = 0;
      promptWords.forEach(w => {
        if (w.length > 2 && searchArea.includes(w)) matches++;
      });
      score += matches * 100;

      // Claude lyric verdict dominates keyword hits when present
      if (lyricVerdict === true) score += 400;
      else if (lyricVerdict === false) score -= 400;
    }
  } else if (mood) {
    // Stricter checking for the active mood
    const isMoodMatch = doesTrackMatchMood(track, mood, { customMoodPrompt, lyricVerdict });
    if (isMoodMatch) {
      score += 500; // Massive boost for actual matches
    } else {
      score -= 1000; // Heavy penalty for tracks that don't pass the guardrails
    }

    if (track.mood && track.mood.toLowerCase() === mood.toLowerCase()) {
      score += 200;
    } else if (track.mood) {
      const tMood = track.mood.toLowerCase();
      // Expanded mood cross-compatibility for scoring
      if (mood === 'energy' && (tMood.includes('intense') || tMood.includes('heavy') || tMood.includes('aggressive') || tMood.includes('fast') || tMood.includes('driving'))) {
        score += 150;
      } else if (mood === 'chill' && (tMood.includes('mellow') || tMood.includes('relax') || tMood.includes('ambient') || tMood.includes('calm') || tMood.includes('soft') || tMood.includes('quiet') || tMood.includes('peaceful'))) {
        score += 150;
      } else if (mood === 'focus' && (tMood.includes('study') || tMood.includes('concentration') || tMood.includes('steady') || tMood.includes('instrumental') || tMood.includes('minimal'))) {
        score += 150;
      } else if (mood === 'party' && (tMood.includes('dance') || tMood.includes('groove') || tMood.includes('funky') || tMood.includes('upbeat') || tMood.includes('club'))) {
        score += 150;
      } else if (mood === 'uplifting' && (tMood.includes('uplift') || tMood.includes('hopeful') || tMood.includes('triumph') || tMood.includes('worship') || tMood.includes('praise') || tMood.includes('inspir') || tMood.includes('joy'))) {
        score += 150;
      }
    }

    // Claude lyric verdict for standard moods: a scoring signal, not a gate —
    // sonics still decide candidacy, lyrics nudge the pick.
    if (lyricVerdict === true) score += 150;
    else if (lyricVerdict === false) score -= 150;
  }

  // 2. Transitions, BPM, and Key (Secondary Factors)
  if (referenceTrack) {
    if (areGenresCompatible(currentGenre, track.genre, referenceTrack, track)) {
      score += 10;
    } else {
      score -= 250; // Heavily penalize incompatible genre transitions
    }

    if (track.bpm) {
      const bpmDiff = Math.abs(track.bpm - currentBpm);
      if (bpmDiff < 10) score += 20;
      else if (bpmDiff < 20) score += 10;
      else score -= 15;
    }

    if (track.key && track.key === currentKey) {
      score += 10;
    }

    // 3. Emotional / Valence Continuity (prevent Happy to Sad jumps)
    // Major to Major or Minor to Minor is preferred.
    const currentIsMinor = currentKey.toLowerCase().includes('min');
    const nextIsMinor = (track.key || '').toLowerCase().includes('min');
    if (currentIsMinor === nextIsMinor) {
      score += 30; // Bonus for staying in the same emotional lane
    } else {
      score -= 50; // Penalty for jarring emotional shifts
    }

    // 4. Dynamic Contrast Guardrail (prevent Energy to Sparse jumps)
    // If outgoing track was loud/energetic, avoid tracks known to have quiet intros.
    const currentLoudness = referenceTrack?.loudness || 0.15;
    const isNextPianoLed = (track.title || '').toLowerCase().includes('piano') ||
                           (track.genre || '').toLowerCase().includes('ballad') ||
                           ['barlowgirl', 'leigh nash', 'lenny leblanc'].some(a => (track.artist || '').toLowerCase().includes(a));

    if (currentLoudness > 0.18 && isNextPianoLed) {
      score -= 100; // Strong penalty for dropping from high energy into a thin piano intro
    }
  }

  // 3. Repeat and Artist Penalty (Soft cooldown for fallback/small-library scenarios)
  // (a) Song Repeat Penalty: penalize up to -300 points for plays within 60 minutes
  const recentPlays = history.filter(h => h.path === track.path);
  if (recentPlays.length > 0) {
    const lastPlayed = Math.max(...recentPlays.map(h => h.playedAt));
    const timeSincePlayed = now - lastPlayed;
    const oneHour = 60 * 60 * 1000;
    if (timeSincePlayed < oneHour) {
      const penalty = -300 * (1 - (timeSincePlayed / oneHour));
      score += penalty;
    }
  }

  // (b) Artist Repeat Penalty: heavily penalize artist plays within the same
  // rolling 20 minutes (up to -250, decaying). This is the backstop for the
  // fallback tiers that drop the hard isArtistAllowed check on small
  // libraries — a repeat should be a last resort, not a 3-song cycle.
  // Compare by primary artist so "X feat. Y" still counts as X.
  if (track.artist && track.artist !== 'Unknown Artist') {
    const primary = getPrimaryArtist(track.artist);
    const recentArtistPlays = history.filter(h => getPrimaryArtist(h.artist) === primary);
    if (recentArtistPlays.length > 0) {
      const lastPlayed = Math.max(...recentArtistPlays.map(h => h.playedAt));
      const timeSincePlayed = now - lastPlayed;
      const twentyMin = 20 * 60 * 1000;
      if (timeSincePlayed < twentyMin) {
        const penalty = -250 * (1 - (timeSincePlayed / twentyMin));
        score += penalty;
      }
    }
  }

  return score;
}

/**
 * Derive fallback BPM, key, and mood metadata from a track's Sonic Profile.
 * @param {object} track - Library track object (must have `title`).
 * @returns {{bpm: number, key: string, mood: string}}
 */
function getHeuristicMetadata(track) {
  const profileKey = getSonicProfile(track);
  const profile = SONIC_PROFILES[profileKey];

  let bpm = 110;
  let mood = profile.allowedMoods[0];

  switch (profileKey) {
    case 'INTIMATE': bpm = 75; break;
    case 'STEADY_CCM': bpm = 95; break;
    case 'CLASSIC_POP': bpm = 118; break;
    case 'DRIVING_ALT': bpm = 125; break;
    case 'HEAVY_ROCK': bpm = 135; break;
    case 'BUSY_INDUSTRIAL': bpm = 140; break;
    case 'BIG_BEAT': bpm = 132; break;
    case 'DANCE_FLOOR': bpm = 128; break;
    case 'TRADITIONAL': bpm = 145; break;
  }

  const keys = ['C Maj', 'A Min', 'G Maj', 'E Min', 'D Maj', 'B Min', 'A Maj', 'F# Min', 'F Maj', 'D Min', 'Bb Maj', 'G Min'];
  const charCodeSum = track.title.split('').reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  const key = keys[charCodeSum % keys.length];

  return { bpm, key, mood };
}

/**
 * Detect a "cold" (abrupt) song ending by comparing the loudness of the final
 * second against the loudness of the preceding ~15 seconds. Songs that are
 * still loud right up to the last moment end cold; songs that taper off were
 * mastered with a fade-out.
 * @param {Float32Array} samples - Mono PCM samples.
 * @param {number} sampleRate - Sample rate in Hz.
 * @returns {boolean} True when the track ends abruptly.
 */
function detectColdEnding(samples, sampleRate) {
  const n = samples.length;
  if (!n || n < sampleRate * 5) return false;

  const rmsOf = (start, end) => {
    let sum = 0, count = 0;
    for (let i = Math.max(0, start); i < Math.min(n, end); i += 4) {
      sum += samples[i] * samples[i];
      count++;
    }
    return Math.sqrt(sum / (count || 1));
  };

  const tail = rmsOf(n - Math.floor(sampleRate * 1.0), n);
  const body = rmsOf(n - Math.floor(sampleRate * 16), n - Math.floor(sampleRate * 1.0));
  if (body <= 0.0001) return false;

  return (tail / body) > 0.5;
}

const MBID_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Validate stored album art. Catches missing art, stub-length data URLs, and
 * corrupt base64 whose decoded bytes are not a real image (JPEG/PNG/GIF/WebP/BMP).
 * @param {*} art - Candidate album-art URL or data URL.
 * @returns {boolean} True when usable as cover art.
 */
function isAlbumArtValid(art) {
  if (!art) return false;
  const s = String(art);
  if (s.startsWith('https://')) return true;
  if (!s.startsWith('data:image/')) return false;

  const comma = s.indexOf(',');
  if (comma === -1 || s.length - comma < 500) return false;

  try {
    const head = atob(s.slice(comma + 1, comma + 25));
    const b = [];
    for (let i = 0; i < head.length; i++) b.push(head.charCodeAt(i));

    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return true;            // JPEG
    if (b[0] === 0x89 && head.slice(1, 4) === 'PNG') return true;                // PNG
    if (head.startsWith('GIF8')) return true;                                    // GIF
    if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return true;    // WebP
    if (head.startsWith('BM')) return true;                                      // BMP
    return false;
  } catch {
    return false; // base64 itself is corrupt
  }
}

/**
 * Strip a leading ID3v2 tag block from an audio buffer, which trips up
 * decodeAudioData on some files. Returns the original buffer when no valid
 * tag is present.
 * @param {ArrayBuffer} arrayBuffer - Raw file bytes.
 * @returns {ArrayBuffer}
 */
function stripId3v2(arrayBuffer) {
  const uint8 = new Uint8Array(arrayBuffer);
  // Check if it starts with "ID3" (hex: 49 44 33)
  if (uint8[0] === 0x49 && uint8[1] === 0x44 && uint8[2] === 0x33) {
    const byte6 = uint8[6];
    const byte7 = uint8[7];
    const byte8 = uint8[8];
    const byte9 = uint8[9];

    // Synchsafe integer size bytes must be < 128
    if (byte6 < 128 && byte7 < 128 && byte8 < 128 && byte9 < 128) {
      const size = (byte6 << 21) | (byte7 << 14) | (byte8 << 7) | byte9;
      let totalSize = 10 + size;

      // If footer is present (flags bit 4 is set)
      if ((uint8[5] & 0x10) !== 0) {
        totalSize += 10;
      }

      if (totalSize < arrayBuffer.byteLength) {
        return arrayBuffer.slice(totalSize);
      }
    }
  }
  return arrayBuffer;
}

/**
 * Repair corrupted metadata values that may have been stored in IndexedDB by
 * earlier versions of the app (before scan-time sanitization was added):
 * BPM range, key format, text fields, genre dumps, album art validity,
 * ReplayGain bounds, and loudness bounds.
 * @param {object} track - Track as loaded from IndexedDB (mutated in place).
 * @returns {object} The same track, sanitized.
 */
function sanitizeLibraryTrack(track) {
  // BPM: must be a whole number in a realistic musical range
  if (track.bpm !== null && track.bpm !== undefined) {
    const n = parseInt(track.bpm, 10);
    track.bpm = (!isNaN(n) && n >= 20 && n <= 300) ? n : null;
  }

  // Key: normalise to "Note Maj/Min" via shared helper in lib/metadata.js
  if (track.key) {
    track.key = _djMetadata.normalizeKey(track.key);
  }

  // Text fields: strip null bytes and collapse blank values to sensible defaults
  const textDefaults = { title: null, artist: 'Unknown Artist', album: 'Unknown Album', genre: 'Unknown' };
  Object.keys(textDefaults).forEach(field => {
    if (track[field] !== undefined) {
      let cleaned = String(track[field] ?? '').replace(/\0/g, '').trim();

      // Normalise the genre through the shared rules: collapse multi-genre tag
      // dumps to the first listed genre, discard raw numeric codes and
      // non-music labels (podcast/audiobook/etc.), and cap runaway lengths.
      // Tracks whose genre carries no signal fall back to audio analysis and
      // the Sonic Profile keyword/artist matching for classification.
      if (field === 'genre' && cleaned) {
        const g = _djMetadata.cleanGenre(cleaned);
        cleaned = (g === 'Unknown') ? '' : g;
      }

      track[field] = cleaned || textDefaults[field] ||
        (field === 'title' ? track.path.split(/[\\/]/).pop().replace(/\.[^.]+$/, '') : '');
    }
  });

  // albumArt: must be valid, decodable image data (or an https URL).
  // Corrupt/stub art is cleared here so the background art repairer can
  // re-fetch it from MusicBrainz.
  if (track.albumArt != null && !isAlbumArtValid(track.albumArt)) {
    track.albumArt = null;
  }

  // ReplayGain: validate dB gain (−51 to +51) and linear peak (0 to 2)
  if (track.replaygainTrackGain != null) {
    const n = parseFloat(track.replaygainTrackGain);
    track.replaygainTrackGain = (!isNaN(n) && n > -51 && n < 51) ? parseFloat(n.toFixed(2)) : null;
  }
  if (track.replaygainTrackPeak != null) {
    const n = parseFloat(track.replaygainTrackPeak);
    track.replaygainTrackPeak = (!isNaN(n) && n > 0 && n <= 2) ? parseFloat(n.toFixed(6)) : null;
  }

  // loudness (RMS): must be a positive number, typically < 1
  if (track.loudness != null) {
    const n = parseFloat(track.loudness);
    track.loudness = (!isNaN(n) && n > 0 && n <= 1) ? parseFloat(n.toFixed(4)) : null;
  }

  return track;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SONIC_PROFILES,
    GENRE_MOOD_PROFILES,
    CRISIS_PATTERNS,
    MBID_UUID_RE,
    wordMatch,
    getSonicProfile,
    detectGenreMood,
    detectCrisisContent,
    getPrimaryArtist,
    areGenresCompatible,
    doesTrackMatchMood,
    getHeuristicScore,
    getHeuristicMetadata,
    weightedRandomPick,
    detectColdEnding,
    stripId3v2,
    isAlbumArtValid,
    sanitizeLibraryTrack
  };
}
