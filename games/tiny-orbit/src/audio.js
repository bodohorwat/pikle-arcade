// TINY ORBIT — procedural Web Audio SFX & space ambience (zero audio files).
// Footsteps change tone per planet; seeds are pentatonic arpeggios; the bloom is a warm chord.

const BASE_FREQ = [294, 220, 440]; // moss (D4, leafy) · dusk (A3, warm) · core (A4, crystalline)

export function createAudio() {
  let ctx = null;
  let master = null;
  let comp = null;
  let muted = false;
  let ambience = null;
  let noiseBuffer = null;

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.85;
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.12;
    master.connect(comp);
    comp.connect(ctx.destination);
    const len = Math.floor(ctx.sampleRate * 1.2);
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
    return ctx;
  }

  function resume() {
    ensure();
    if (ctx && ctx.state === 'suspended') ctx.resume();
  }

  function setMuted(v) {
    muted = !!v;
    if (master && ctx) master.gain.setTargetAtTime(muted ? 0 : 0.85, ctx.currentTime, 0.03);
  }

  function tone({ type = 'triangle', f0 = 440, f1 = null, dur = 0.12, gain = 0.1, delay = 0, detune = 0, attack = 0.005 }) {
    const c = ensure();
    if (!c) return;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    const p = 0.95 + Math.random() * 0.1;
    osc.frequency.setValueAtTime(Math.max(1, f0 * p), t);
    if (f1) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1 * p), t + dur);
    if (detune) osc.detune.value = detune;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  function noise({ dur = 0.08, gain = 0.15, f0 = 1800, f1 = null, q = 0.9, type = 'bandpass', delay = 0 }) {
    const c = ensure();
    if (!c) return;
    const t = c.currentTime + delay;
    const src = c.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const filter = c.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(f0, t);
    if (f1) filter.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    filter.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.03);
  }

  const sfx = {
    ui() {
      tone({ type: 'triangle', f0: 620, f1: 760, dur: 0.05, gain: 0.06 });
    },
    footstep(planet = 0) {
      const base = BASE_FREQ[planet] || 294;
      tone({ type: 'triangle', f0: base * 2, f1: base * 1.6, dur: 0.05, gain: 0.035 });
      noise({ dur: 0.045, gain: 0.028, f0: base * 6, q: 1.2 });
    },
    jump(planet = 0) {
      const base = BASE_FREQ[planet] || 294;
      tone({ type: 'square', f0: base, f1: base * 2.4, dur: 0.11, gain: 0.06 });
    },
    doubleJump(planet = 0) {
      const base = (BASE_FREQ[planet] || 294) * 1.5;
      tone({ type: 'triangle', f0: base, f1: base * 2, dur: 0.14, gain: 0.07 });
      tone({ type: 'sine', f0: base * 3, f1: base * 4, dur: 0.18, gain: 0.035, delay: 0.03 });
    },
    land(planet = 0, impact = 5) {
      const base = BASE_FREQ[planet] || 294;
      const k = Math.min(1, impact / 12);
      noise({ dur: 0.08, gain: 0.05 + 0.1 * k, f0: 420, q: 0.7 });
      tone({ type: 'sine', f0: 92, f1: 52, dur: 0.09, gain: 0.06 + 0.08 * k });
      tone({ type: 'triangle', f0: base * 0.5, dur: 0.07, gain: 0.03 });
    },
    seed() {
      // pentatonic rising arpeggio (seed collect)
      const base = [660, 742, 880, 990, 1320];
      base.forEach((f, i) => {
        tone({ type: 'triangle', f0: f, f1: f * 1.01, dur: 0.13, gain: 0.075, delay: i * 0.055 });
        tone({ type: 'sine', f0: f * 2, dur: 0.09, gain: 0.022, delay: i * 0.055 });
      });
    },
    bloom(planet = 0) {
      const base = BASE_FREQ[planet] || 294;
      // warm open-fifth-to-major chord swelling up
      const chord = [1, 1.25, 1.5, 2, 2.5, 3];
      chord.forEach((r, i) => {
        tone({ type: 'sawtooth', f0: base * r, dur: 1.5, gain: 0.035, delay: i * 0.045, attack: 0.06 });
        tone({ type: 'sine', f0: base * r, dur: 1.6, gain: 0.05, delay: i * 0.045, attack: 0.04 });
      });
      tone({ type: 'sine', f0: base * 0.5, dur: 1.4, gain: 0.09, attack: 0.05 });
      noise({ dur: 0.9, gain: 0.035, f0: 5200, f1: 9000, q: 1.4, delay: 0.05 });
      for (let i = 0; i < 6; i += 1) {
        tone({ type: 'triangle', f0: base * (4 + i * 0.5), dur: 0.22, gain: 0.03, delay: 0.35 + i * 0.07 });
      }
    },
    orbitStart(planet = 0) {
      const base = BASE_FREQ[planet] || 294;
      noise({ dur: 0.95, gain: 0.16, f0: 280, f1: 3200, q: 0.8 });
      noise({ dur: 0.6, gain: 0.09, f0: 3000, f1: 700, q: 1.2, delay: 0.35 });
      tone({ type: 'sine', f0: base * 0.75, f1: base * 3, dur: 0.8, gain: 0.09 });
      tone({ type: 'triangle', f0: base * 1.5, f1: base * 4.5, dur: 0.6, gain: 0.05, delay: 0.08 });
      tone({ type: 'sine', f0: base * 0.5, dur: 0.5, gain: 0.08, delay: 0.55 });
    },
    orbitLand(planet = 0) {
      const base = BASE_FREQ[planet] || 294;
      noise({ dur: 0.12, gain: 0.16, f0: 360, q: 0.6 });
      tone({ type: 'sine', f0: 110, f1: 48, dur: 0.16, gain: 0.14 });
      tone({ type: 'triangle', f0: base * 2, f1: base * 3, dur: 0.3, gain: 0.05, delay: 0.05 });
      tone({ type: 'sine', f0: base * 3, dur: 0.5, gain: 0.035, delay: 0.12 });
    },
    victory() {
      const notes = [523, 659, 784, 1047, 1319, 1568];
      notes.forEach((f, i) => {
        tone({ type: 'triangle', f0: f, dur: 0.4, gain: 0.07, delay: i * 0.11 });
        tone({ type: 'sine', f0: f / 2, dur: 0.5, gain: 0.04, delay: i * 0.11 });
      });
      [523, 659, 784, 1047].forEach((f) => tone({ type: 'sine', f0: f, dur: 2.2, gain: 0.04, delay: 0.7, attack: 0.1 }));
      noise({ dur: 1.4, gain: 0.03, f0: 6000, f1: 9500, q: 1.2, delay: 0.2 });
    },
    reset() {
      tone({ type: 'sine', f0: 520, f1: 260, dur: 0.18, gain: 0.06 });
    },
  };

  function startAmbience() {
    const c = ensure();
    if (!c || ambience) return;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(0.5, c.currentTime + 1.5);
    g.connect(master);

    // cosmic wind: looping filtered noise with slow LFO
    const wind = c.createBufferSource();
    wind.buffer = noiseBuffer;
    wind.loop = true;
    const wf = c.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = 480;
    wf.Q.value = 0.55;
    const wg = c.createGain();
    wg.gain.value = 0.055;
    wind.connect(wf);
    wf.connect(wg);
    wg.connect(g);
    wind.start();
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoG = c.createGain();
    lfoG.gain.value = 0.028;
    lfo.connect(lfoG);
    lfoG.connect(wg.gain);
    lfo.start();

    // warm drone pad
    const droneG = c.createGain();
    droneG.gain.value = 0.045;
    droneG.connect(g);
    [55, 82.5, 110.25, 164.8].forEach((f, i) => {
      const o = c.createOscillator();
      o.type = i % 2 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.detune.value = (i - 1.5) * 4;
      const og = c.createGain();
      og.gain.value = i === 3 ? 0.25 : 0.5;
      const lfo2 = c.createOscillator();
      lfo2.frequency.value = 0.05 + i * 0.013;
      const lg2 = c.createGain();
      lg2.gain.value = 0.18;
      lfo2.connect(lg2);
      lg2.connect(og.gain);
      lfo2.start();
      o.connect(og);
      og.connect(droneG);
      o.start();
    });
    ambience = { g };
  }

  function setPlanetMood(planet = 0) {
    if (!ctx || !ambience) return;
    // subtle brightness shift of the pad filter per planet (kept simple)
    void planet;
  }

  return { ensure, resume, setMuted, sfx, startAmbience, setPlanetMood, get muted() { return muted; } };
}
