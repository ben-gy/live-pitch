// Synthesised stadium sound: crowd bed that swells near goal, roar on goals,
// "ooh" on near misses, and the referee's whistle. No audio files needed.

let ac = null, master = null, crowdGain = null, crowdFilter = null, noiseBuf = null;
let enabled = false;
let volume = 0.6;

function brownNoise(seconds) {
  const len = ac.sampleRate * seconds;
  const buf = ac.createBuffer(2, len, ac.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
  }
  return buf;
}

function ensure() {
  if (ac) return;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  master = ac.createGain();
  master.gain.value = volume;
  master.connect(ac.destination);
  noiseBuf = brownNoise(4);
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  crowdFilter = ac.createBiquadFilter();
  crowdFilter.type = 'bandpass';
  crowdFilter.frequency.value = 520;
  crowdFilter.Q.value = 0.5;
  crowdGain = ac.createGain();
  crowdGain.gain.value = 0;
  src.connect(crowdFilter).connect(crowdGain).connect(master);
  src.start();
}

export function setSound(on, vol) {
  enabled = on;
  if (vol !== undefined) volume = vol;
  if (on) ensure();
  if (!ac) return;
  if (on && ac.state === 'suspended') ac.resume();
  master.gain.setTargetAtTime(on ? volume : 0, ac.currentTime, 0.1);
}

// danger: 0 (ball in midfield) .. 1 (ball in the box); paused mutes the bed.
export function crowd(danger, playing) {
  if (!enabled || !ac) return;
  const level = playing ? 0.1 + danger * 0.22 : 0.03;
  crowdGain.gain.setTargetAtTime(level, ac.currentTime, 0.6);
  crowdFilter.frequency.setTargetAtTime(480 + danger * 260, ac.currentTime, 0.6);
}

function burst({ freq, q = 0.7, peak, attack, hold, release, sweepTo }) {
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ac.createGain();
  const t = ac.currentTime;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + attack);
  g.gain.setValueAtTime(peak, t + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
  if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + attack + hold + release);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 3);
  src.stop(t + attack + hold + release + 0.1);
}

export function roar() {
  if (!enabled || !ac) return;
  burst({ freq: 850, q: 0.6, peak: 0.9, attack: 0.25, hold: 2.5, release: 5 });
  burst({ freq: 300, q: 0.5, peak: 0.6, attack: 0.4, hold: 2.5, release: 4 });
}

export function ooh() {
  if (!enabled || !ac) return;
  burst({ freq: 560, q: 2.5, peak: 0.55, attack: 0.25, hold: 0.3, release: 1.4, sweepTo: 260 });
}

export function cheer() {
  if (!enabled || !ac) return;
  burst({ freq: 700, q: 0.8, peak: 0.35, attack: 0.15, hold: 0.4, release: 1.2 });
}

function blast(at, length) {
  const o = ac.createOscillator();
  o.type = 'sine';
  o.frequency.value = 2850;
  const lfo = ac.createOscillator();
  lfo.frequency.value = 28;
  const lfoGain = ac.createGain();
  lfoGain.gain.value = 70;
  lfo.connect(lfoGain).connect(o.frequency);
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(0.16, at + 0.02);
  g.gain.setValueAtTime(0.16, at + length);
  g.gain.linearRampToValueAtTime(0, at + length + 0.05);
  o.connect(g).connect(master);
  o.start(at); lfo.start(at);
  o.stop(at + length + 0.1); lfo.stop(at + length + 0.1);
}

// kind: 'short' (foul, offside), 'start', 'half' (two long), 'full' (three)
export function whistle(kind = 'short') {
  if (!enabled || !ac) return;
  const t = ac.currentTime + 0.02;
  if (kind === 'short') blast(t, 0.22);
  else if (kind === 'start') blast(t, 0.5);
  else if (kind === 'half') { blast(t, 0.45); blast(t + 0.6, 0.9); }
  else { blast(t, 0.35); blast(t + 0.5, 0.35); blast(t + 1.0, 1.0); }
}
