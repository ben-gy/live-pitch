// Shared state and user settings.

export const PW = 105;
export const PH = 68;

export const S = {
  event: null,
  rec: null,
  match: null,
  home: null,
  away: null,
  info: new Map(),      // playerId -> player info
  plays: [],
  kf: [],               // ball keyframes
  poss: [],             // possession timeline
  pev: new Map(),       // playerId -> on-ball events (team frame + abs)
  subs: [],
  reds: [],
  cards: [],
  injuries: [],
  offsides: [],
  setPieces: [],
  goals: [],
  windows: { key: [], extended: [] },
  markers: [],
  cum: [],              // cumulative team stats per play index
  momentum: [],
  var: [],
  disp: new Map(),      // displayed player positions (m)
  // playback
  T: 0,                 // match time being shown (wall clock ms of the real match)
  mode: 'live',         // 'live' | 'replay'
  playing: true,
  firstT: 0,
  latestT: 0,
  delay: 0,
  replay: null,         // { t, from, to, speed, label, returnT }
  pendingReplay: null,
  snap: true,
  selected: null,       // selected player id
  pinned: new Set(),    // players whose names stay on (Ctrl/Alt-click)
  sig: '',
  error: null,
};

export const DEFAULTS = {
  names: 'all',          // all | carrier | off
  numbers: true,
  ratings: false,
  condition: false,
  cards: true,
  camera: 'full',        // full | follow
  zoom: 2.1,             // follow-camera zoom
  directions: true,      // facing arrows on the discs
  plainCommentary: false,
  flashGoals: true,
  hideScores: false,     // no spoilers in fixtures, scores and the timeline
  trail: true,
  passLines: true,
  stripes: true,
  highlights: 'full',    // full | custom | comprehensive | extended | key | commentary
  myHighlights: ['goals', 'onTarget', 'reds'], // what "My highlights" plays
  hlBefore: 12,          // seconds of build-up before each moment
  hlAfter: 4,            // seconds after it
  goalReplays: true,
  replaySpeed: 0.6,
  celebrations: true,
  sound: false,
  volume: 0.7,
  alerts: false,
  markerSize: 1,
  speed: 1,
  sidebarTab: 'stats',
};

export const settings = (() => {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('livePitch.settings') || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
})();

const listeners = new Set();
export function onSettings(fn) { listeners.add(fn); }
export function setSetting(key, value) {
  settings[key] = value;
  localStorage.setItem('livePitch.settings', JSON.stringify(settings));
  for (const fn of listeners) fn(key, value);
}

export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const lerpP = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const ease = (t) => t * t * (3 - 2 * t);
export const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Last index in a time-sorted array with item.t <= T (or -1).
export function lastAt(arr, T, key = 't') {
  let lo = 0, hi = arr.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid][key] <= T) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export function fmtLag(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(sec / 60), s = sec % 60;
  return m ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}
