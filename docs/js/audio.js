// Synthesised stadium sound. No audio files: every layer is shaped noise.
//   bed     - the crowd murmur, louder and brighter as play nears either goal
//   roar    - a goal: a surge of voices, then applause
//   ooh     - a near miss: a rising then falling vowel
//   applause- saves, good chances, half-time and full-time
//   whistle - fouls, offsides, kick-off, half-time, full-time

let ac = null;
let master, bedGain, bedTone, brightGain, noise, claps;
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
  return master;
}

function ensure() {
  if (ac) return;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  build(ac);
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
  const target = playing ? 0.22 + danger * 0.28 : 0.08;
  bedGain.gain.setTargetAtTime(target, t, playing ? 0.7 : 0.4);
  brightGain.gain.setTargetAtTime(playing ? danger * danger * 0.22 : 0, t, 0.6);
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
  burst({ freq: 750, q: 0.7, peak: 0.85, attack: 0.25, hold: 2.8, release: 5 });
  burst({ freq: 1600, q: 1.0, peak: 0.45, attack: 0.2, hold: 2.4, release: 4 });
  burst({ freq: 260, q: 0.6, peak: 0.5, attack: 0.4, hold: 2.6, release: 4.5 });
  setTimeout(() => applause(0.9, 5), 1800);
}

export function ooh() {
  if (!enabled || !ac) return;
  burst({ freq: 480, q: 4, peak: 0.55, attack: 0.35, hold: 0.35, release: 1.3, to: 280 });
  burst({ freq: 980, q: 3, peak: 0.3, attack: 0.35, hold: 0.35, release: 1.3, to: 620 });
}

export function applause(peak = 0.7, seconds = 2.5) {
  if (!enabled || !ac) return;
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
  const t = ac.currentTime + 0.02;
  if (kind === 'short') blast(t, 0.2);
  else if (kind === 'start') blast(t, 0.55);
  else if (kind === 'half') { blast(t, 0.45); blast(t + 0.65, 0.9); setTimeout(() => applause(0.6, 3), 1700); }
  else { blast(t, 0.35); blast(t + 0.5, 0.35); blast(t + 1.0, 1.1); setTimeout(() => applause(0.85, 5), 2300); }
}

// For offline level checks in devtools (docs/dev).
export const __test = {
  use(c) { ac = c; enabled = true; build(c); return { bedGain, brightGain, master }; },
};

// Played when sound is switched on, so it's obvious it works.
export function hello() {
  if (!enabled || !ac) return;
  applause(0.6, 1.6);
}
