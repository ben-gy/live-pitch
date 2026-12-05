// Stadium sound. Real crowd recordings in docs/audio/ when they load (see
// SAMPLES); the synthesised layers below are the fallback if they don't.
//   bed     - the crowd murmur, louder and brighter as play nears either goal
//   roar    - a goal: a surge of voices, then applause
//   ooh     - a near miss: a rising then falling vowel
//   applause- saves, good chances, half-time and full-time
//   whistle - fouls, offsides, kick-off, half-time, full-time

let ac = null;
let master, bedGain, bedTone, brightGain, noise, claps;
let samples = {};          // name -> [AudioBuffer]
let sampleBed = null;      // { gain, filter } once the recorded bed is playing

// Recorded layers (CC0, see docs/audio/CREDITS.md). Each name can have
// variants; one is picked at random. Both beds play together as the crowd.
const range = (base, n) => Array.from({ length: n }, (_, i) => `audio/${base}-${i + 1}.m4a`);
export const SAMPLES = {
  bed: range('bed', 2),
  roar: range('goal', 2),
  ooh: range('ooh', 5),
  swell: range('swell', 4),
  applause: range('applause', 1),
  whistle: ['audio/whistle.m4a'],
};
let lastSwell = 0;
let prevDanger = 0;
let surgeUntil = 0;
let enabled = false;
let volume = 0.7;
let nextWobble = 0;

function makeNoise(c, seconds) {
  const buf = c.createBuffer(2, Math.floor(c.sampleRate * seconds), c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return buf;
}

// Many hands: short decaying bursts at random times, slightly different per ear.
function makeClaps(c, seconds) {
  const buf = c.createBuffer(2, Math.floor(c.sampleRate * seconds), c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    const count = Math.floor(seconds * 70);
    for (let k = 0; k < count; k++) {
      const at = Math.floor(Math.random() * d.length);
      const len = Math.floor(c.sampleRate * (0.008 + Math.random() * 0.012));
      const amp = 0.25 + Math.random() * 0.35;
      for (let i = 0; i < len && at + i < d.length; i++) d[at + i] += (Math.random() * 2 - 1) * amp * Math.exp(-i / (len / 4));
    }
  }
  return buf;
}

function loop(c, buffer) {
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  src.start(0, Math.random() * buffer.duration);
  return src;
}

function filter(c, type, freq, q = 0.7, gain = 0) {
  const f = c.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q; f.gain.value = gain;
  return f;
}

// Builds the always-on layers on any audio context (also used for offline checks).
export function build(c) {
  noise = makeNoise(c, 3);
  claps = makeClaps(c, 4);
  master = c.createGain();
  master.gain.value = volume;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -10; comp.ratio.value = 4;
  master.connect(comp).connect(c.destination);
  // Bed: voices sit roughly between 200 Hz and 2.5 kHz with an "ah" formant.
  bedGain = c.createGain();
  bedGain.gain.value = 0.0;
  bedTone = filter(c, 'peaking', 650, 1.1, 7);
  loop(c, noise).connect(filter(c, 'highpass', 180)).connect(filter(c, 'lowpass', 2400)).connect(bedTone).connect(bedGain).connect(master);
  // Brighter layer that only comes up near goal.
  brightGain = c.createGain();
  brightGain.gain.value = 0;
  loop(c, noise).connect(filter(c, 'bandpass', 1250, 0.9)).connect(brightGain).connect(master);
  buildBabble(c);
  return master;
}

// Voices: buzzy sources at speaking pitches through moving vowel formants, each
// with its own syllable rhythm and place in the stereo field. Many together read
// as a crowd talking rather than as hiss.
const VOWELS = [[730, 1090], [530, 1840], [270, 2290], [570, 840], [300, 870], [660, 1720], [490, 1350]];
let voices = [];
let babbleGain = null;
function buildBabble(c) {
  babbleGain = c.createGain();
  babbleGain.gain.value = 0;
  babbleGain.connect(master);
  voices = [];
  for (let i = 0; i < 28; i++) {
    const osc = c.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 95 + Math.random() * 140;
    const f1 = filter(c, 'bandpass', 500, 6), f2 = filter(c, 'bandpass', 1500, 8);
    const g = c.createGain();
    g.gain.value = 0;
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    const mix = c.createGain();
    mix.gain.value = 0.9;
    osc.connect(f1); osc.connect(f2);
    f1.connect(mix); f2.connect(mix);
    mix.connect(g);
    if (pan) { pan.pan.value = Math.random() * 2 - 1; g.connect(pan).connect(babbleGain); } else g.connect(babbleGain);
    osc.start();
    voices.push({ osc, f1, f2, g, next: 0, base: osc.frequency.value });
  }
}
// Schedules the next syllable for each voice; called from crowd() every frame.
function talk(t, excitement) {
  for (const v of voices) {
    if (t < v.next) continue;
    const len = 0.12 + Math.random() * 0.25;
    v.next = t + len + (Math.random() < 0.3 ? Math.random() * 0.5 : 0);
    const [a, b] = VOWELS[Math.floor(Math.random() * VOWELS.length)];
    v.f1.frequency.setTargetAtTime(a * (0.9 + Math.random() * 0.2), t, 0.03);
    v.f2.frequency.setTargetAtTime(b * (0.9 + Math.random() * 0.2), t, 0.03);
    v.osc.frequency.setTargetAtTime(v.base * (1 + excitement * 0.5) * (0.92 + Math.random() * 0.16), t, 0.05);
    const loud = (0.25 + Math.random() * 0.75) * (Math.random() < 0.15 ? 0 : 1);
    v.g.gain.setTargetAtTime(loud * 0.05, t, 0.02);
    v.g.gain.setTargetAtTime(0, t + len * 0.8, 0.04);
  }
}

function ensure() {
  if (ac) return;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  build(ac);
  loadSamples();
}

// Matches every recording to the same loudness so they mix predictably.
function normalise(buf, targetRms = 0.12) {
  let sum = 0, n = 0, peak = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i += 4) { sum += d[i] * d[i]; n++; }
    for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; }
  }
  const rms = Math.sqrt(sum / Math.max(1, n)) || 1;
  // Match loudness, but never push a peak past full scale.
  const k = Math.min(8, targetRms / rms, 0.95 / (peak || 1));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= k;
  }
  return buf;
}

// Crossfades the end of a recording into its start so it loops without a seam.
function seamless(buf, fade = 2.5) {
  const sr = buf.sampleRate;
  const f = Math.min(Math.floor(fade * sr), Math.floor(buf.length / 4));
  const len = buf.length - f;
  const out = ac.createBuffer(buf.numberOfChannels, len, sr);
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const src = buf.getChannelData(ch), dst = out.getChannelData(ch);
    dst.set(src.subarray(0, len));
    for (let i = 0; i < f; i++) {
      const k = i / f; // equal-power crossfade of the tail over the head
      dst[i] = src[i] * Math.sin(k * Math.PI / 2) + src[len + i] * Math.cos(k * Math.PI / 2);
    }
  }
  return out;
}

async function loadSamples() {
  await Promise.all(Object.entries(SAMPLES).map(async ([name, files]) => {
    for (const file of files) {
      try {
        const r = await fetch(file);
        if (!r.ok) continue;
        const buf = normalise(await ac.decodeAudioData(await r.arrayBuffer()), name === 'bed' ? 0.1 : 0.16);
        (samples[name] ||= []).push(name === 'bed' ? seamless(buf) : buf);
      } catch (e) {
        console.warn('crowd sample failed', file, e);
      }
    }
  }));
  if (samples.bed?.length) startSampleBed();
}

function startSampleBed() {
  // The two recorded beds loop together. Their lengths differ (72 s and 55 s),
  // so the combination takes about an hour to repeat.
  const gain = ac.createGain();
  gain.gain.value = 0;
  const filter = filter2(ac, 'lowpass', 2200, 0.5);
  gain.connect(master);
  filter.connect(gain);
  samples.bed.forEach((buf) => {
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(filter);
    src.start(0, Math.random() * buf.duration);
  });
  sampleBed = { gain, filter };
  // The synthesised bed steps aside.
  bedGain.gain.setTargetAtTime(0, ac.currentTime, 0.5);
  brightGain.gain.setTargetAtTime(0, ac.currentTime, 0.5);
  babbleGain.gain.setTargetAtTime(0, ac.currentTime, 0.5);
  for (const v of voices) v.osc.stop(ac.currentTime + 1);
  voices = [];
}

function filter2(c, type, freq, q) {
  const f = c.createBiquadFilter();
  f.type = type; f.frequency.value = freq; f.Q.value = q;
  return f;
}

function playSample(name, gain = 1, { offsetMax = 0 } = {}) {
  const list = samples[name];
  if (!list?.length) return false;
  const buf = list[Math.floor(Math.random() * list.length)];
  const src = ac.createBufferSource();
  src.buffer = buf;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(g).connect(master);
  src.start(0, offsetMax ? Math.random() * Math.min(offsetMax, buf.duration * 0.3) : 0);
  return true;
}

export function setSound(on, vol) {
  enabled = on;
  if (vol !== undefined) volume = vol;
  // iPhone mutes Web Audio with the silent switch unless the page plays as media.
  if (on && navigator.audioSession) { try { navigator.audioSession.type = 'playback'; } catch { /* older Safari */ } }
  if (on) ensure();
  if (!ac) return;
  if (on && ac.state !== 'running') ac.resume();
  master.gain.setTargetAtTime(on ? volume : 0, ac.currentTime, 0.15);
}

export const soundOn = () => enabled && !!ac;

// danger: 0 (midfield) .. 1 (in the box). playing false lowers the crowd.
export function crowd(danger, playing) {
  if (!enabled || !ac) return;
  const t = ac.currentTime;
  if (sampleBed) {
    // Muffled and lower in midfield; louder and brighter as play nears goal.
    // After a goal the whole crowd stays up for a while, whatever the ball is doing.
    const level = t < surgeUntil ? 1.05 : playing ? 0.6 + danger * 0.55 : 0.3;
    sampleBed.gain.gain.setTargetAtTime(level, t, t < surgeUntil ? 0.3 : playing ? 0.8 : 0.5);
    sampleBed.filter.frequency.setTargetAtTime(1800 + danger * 7000, t, 0.7);
    // The crowd rises when an attack reaches the box (not too often).
    if (playing && danger > 0.75 && prevDanger <= 0.75 && t - lastSwell > 25) {
      if (playSample('swell', 0.75)) lastSwell = t;
    }
    prevDanger = danger;
    return;
  }
  const target = playing ? 0.1 + danger * 0.18 : 0.05;
  bedGain.gain.setTargetAtTime(target, t, playing ? 0.7 : 0.4);
  brightGain.gain.setTargetAtTime(playing ? danger * danger * 0.12 : 0, t, 0.6);
  babbleGain.gain.setTargetAtTime(playing ? 1.1 + danger * 1.1 : 0.5, t, 0.6);
  talk(t, danger);
  // Crowds breathe: small random swells every second or two.
  if (t > nextWobble) {
    nextWobble = t + 0.9 + Math.random() * 1.6;
    bedTone.frequency.setTargetAtTime(560 + Math.random() * 220 + danger * 180, t, 0.8);
  }
}

function burst({ freq, q = 0.8, peak, attack, hold, release, to, type = 'bandpass', src = noise }) {
  const t = ac.currentTime;
  const s = ac.createBufferSource();
  s.buffer = src;
  s.loop = true;
  const f = filter(ac, type, freq, q);
  if (to) f.frequency.setTargetAtTime(to, t + attack, (hold + release) / 3);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  s.connect(f).connect(g).connect(master);
  s.start(t, Math.random() * (src.duration - 0.1));
  s.stop(t + attack + hold + release + 0.1);
}

export function roar() {
  if (!enabled || !ac) return;
  if (playSample('roar', 1.2)) {
    surgeUntil = ac.currentTime + 9;
    setTimeout(() => applause(0.6, 4), 7000);
    return;
  }
  burst({ freq: 750, q: 0.7, peak: 0.85, attack: 0.25, hold: 2.8, release: 5 });
  burst({ freq: 1600, q: 1.0, peak: 0.45, attack: 0.2, hold: 2.4, release: 4 });
  burst({ freq: 260, q: 0.6, peak: 0.5, attack: 0.4, hold: 2.6, release: 4.5 });
  setTimeout(() => applause(0.9, 5), 1800);
}

export function ooh() {
  if (!enabled || !ac) return;
  if (playSample('ooh', 1.0)) return;
  burst({ freq: 480, q: 4, peak: 0.55, attack: 0.35, hold: 0.35, release: 1.3, to: 280 });
  burst({ freq: 980, q: 3, peak: 0.3, attack: 0.35, hold: 0.35, release: 1.3, to: 620 });
}

export function applause(peak = 0.7, seconds = 2.5) {
  if (!enabled || !ac) return;
  if (playSample('applause', peak * 1.1, { offsetMax: 4 })) return;
  burst({ freq: 1800, type: 'highpass', q: 0.5, peak, attack: 0.25, hold: seconds * 0.4, release: seconds * 0.6, src: claps });
}

function blast(at, length, level = 0.22) {
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.value = 2900;
  const trill = ac.createOscillator();
  trill.frequency.value = 26;
  const depth = ac.createGain();
  depth.gain.value = 90;
  trill.connect(depth).connect(o.frequency);
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(level, at + 0.02);
  g.gain.setValueAtTime(level, at + length);
  g.gain.linearRampToValueAtTime(0, at + length + 0.06);
  o.connect(g).connect(master);
  o.start(at); trill.start(at);
  o.stop(at + length + 0.1); trill.stop(at + length + 0.1);
}

// kind: 'short' (foul, offside), 'start', 'half' (two), 'full' (three)
export function whistle(kind = 'short') {
  if (!enabled || !ac) return;
  if (samples.whistle?.length) {
    const blow = (delay, g) => setTimeout(() => playSample('whistle', g), delay);
    if (kind === 'short') blow(0, 0.55);
    else if (kind === 'start') blow(0, 0.75);
    else if (kind === 'half') { blow(0, 0.7); blow(700, 0.8); setTimeout(() => applause(0.6, 3), 1700); }
    else { blow(0, 0.7); blow(550, 0.7); blow(1100, 0.85); setTimeout(() => applause(0.85, 5), 2300); }
    return;
  }
  const t = ac.currentTime + 0.02;
  if (kind === 'short') blast(t, 0.2);
  else if (kind === 'start') blast(t, 0.55);
  else if (kind === 'half') { blast(t, 0.45); blast(t + 0.65, 0.9); setTimeout(() => applause(0.6, 3), 1700); }
  else { blast(t, 0.35); blast(t + 0.5, 0.35); blast(t + 1.0, 1.1); setTimeout(() => applause(0.85, 5), 2300); }
}

// For offline level checks in devtools (docs/dev).
export const __test = {
  use(c) { ac = c; enabled = true; samples = {}; sampleBed = null; surgeUntil = 0; build(c); return { bedGain, brightGain, master, babbleGain, talk }; },
  async load() { await loadSamples(); return Object.fromEntries(Object.entries(samples).map(([k, v]) => [k, v.map((b) => +b.duration.toFixed(1))])); },
};

// Played when sound is switched on, so it's obvious it works.
export function hello() {
  if (!enabled || !ac) return;
  applause(0.6, 1.6);
}
