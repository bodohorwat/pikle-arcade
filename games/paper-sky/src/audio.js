// PAPER SKY — procedural Web Audio SFX & wind ambience (zero audio files).
// Wind ambience responds to airspeed; the updraft adds a rising hum; clean paper gates ring a
// wind-chime chord; lantern towers swell a warm major chord; landings are a soft paper thud.

export function createAudio() {
  let ctx = null;
  let master = null;
  let comp = null;
  let muted = false;
  let noiseBuffer = null;
  let ambience = null;
  let wind = null;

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
    comp.release.value = 0.14;
    master.connect(comp);
    comp.connect(ctx.destination);
    const len = Math.floor(ctx.sampleRate * 1.5);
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

  function tone({ type = 'triangle', f0 = 440, f1 = null, dur = 0.12, gain = 0.1, delay = 0, attack = 0.006, pan = 0 }) {
    const c = ensure();
    if (!c) return;
    const t = c.currentTime + delay;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    const p = 0.95 + Math.random() * 0.1;
    osc.frequency.setValueAtTime(Math.max(1, f0 * p), t);
    if (f1) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1 * p), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let out = g;
    if (pan && c.createStereoPanner) {
      const panner = c.createStereoPanner();
      panner.pan.value = pan;
      g.connect(panner);
      out = panner;
    }
    osc.connect(g);
    out.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.04);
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
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(master);
    src.start(t, Math.random() * 0.6);
    src.stop(t + dur + 0.04);
  }

  const sfx = {
    ui() {
      tone({ type: 'triangle', f0: 620, f1: 820, dur: 0.06, gain: 0.06 });
    },
    // clean paper gate: bright wind-chime arpeggio (D major pentatonic) + paper whoosh
    gateClean(perfect = false) {
      const notes = perfect ? [1174.7, 1480, 1760, 2349.3] : [1174.7, 1480, 1760];
      notes.forEach((f, i) => {
        tone({ type: 'sine', f0: f, dur: 0.55, gain: 0.075, delay: i * 0.055, attack: 0.004 });
        tone({ type: 'triangle', f0: f * 2, dur: 0.28, gain: 0.026, delay: i * 0.055 });
      });
      tone({ type: 'sine', f0: 587.3, dur: 0.5, gain: 0.06, attack: 0.02 });
      noise({ dur: 0.32, gain: 0.08, f0: 900, f1: 4200, q: 0.8 }); // paper sheets sweeping past
      if (perfect) {
        tone({ type: 'sine', f0: 2960, dur: 0.5, gain: 0.03, delay: 0.18 });
        tone({ type: 'sine', f0: 3520, dur: 0.45, gain: 0.022, delay: 0.24 });
      }
    },
    gateClipped() {
      noise({ dur: 0.16, gain: 0.14, f0: 320, f1: 160, q: 0.7, type: 'lowpass' });
      tone({ type: 'triangle', f0: 180, f1: 120, dur: 0.12, gain: 0.07 });
      noise({ dur: 0.1, gain: 0.05, f0: 1600, q: 1.2, delay: 0.03 });
    },
    gateBump() {
      noise({ dur: 0.2, gain: 0.2, f0: 240, q: 0.6, type: 'lowpass' });
      tone({ type: 'sine', f0: 110, f1: 60, dur: 0.18, gain: 0.12 });
      noise({ dur: 0.12, gain: 0.07, f0: 2200, q: 1.4, delay: 0.02 });
    },
    updraftEnter() {
      noise({ dur: 0.5, gain: 0.11, f0: 320, f1: 1900, q: 0.9 });
      tone({ type: 'sine', f0: 220, f1: 440, dur: 0.45, gain: 0.05 });
    },
    land(impact = 6) {
      const k = Math.min(1, impact / 12);
      tone({ type: 'sine', f0: 160, f1: 78, dur: 0.18, gain: 0.08 + 0.08 * k });
      noise({ dur: 0.14, gain: 0.04 + 0.04 * k, f0: 2600, f1: 1400, q: 0.9, type: 'highpass' });
      tone({ type: 'triangle', f0: 740, dur: 0.3, gain: 0.025, delay: 0.05 });
    },
    lantern(stage = 0) {
      const roots = [293.7, 329.6, 392.0];
      const base = roots[stage] || 293.7;
      const chord = [1, 1.5, 2, 2.5, 3, 4];
      chord.forEach((r, i) => {
        tone({ type: 'sine', f0: base * r, dur: 2.1, gain: 0.05, delay: i * 0.05, attack: 0.04 });
        tone({ type: 'triangle', f0: base * r, dur: 1.7, gain: 0.028, delay: i * 0.05, attack: 0.05 });
      });
      tone({ type: 'sine', f0: base * 0.5, dur: 2.0, gain: 0.08, attack: 0.05 });
      for (let i = 0; i < 6; i += 1) {
        tone({ type: 'sine', f0: base * (4 + i * 0.75), dur: 0.5, gain: 0.028, delay: 0.3 + i * 0.09 });
      }
      noise({ dur: 1.1, gain: 0.04, f0: 5200, f1: 9000, q: 1.3, delay: 0.05 });
    },
    stageOpen() {
      noise({ dur: 0.9, gain: 0.10, f0: 300, f1: 2600, q: 0.8 });
      [587.3, 880, 1174.7].forEach((f, i) => tone({ type: 'sine', f0: f, dur: 0.5, gain: 0.05, delay: 0.1 + i * 0.09 }));
    },
    victory() {
      const notes = [587.3, 740, 880, 1174.7, 1480, 1760];
      notes.forEach((f, i) => {
        tone({ type: 'triangle', f0: f, dur: 0.45, gain: 0.07, delay: i * 0.11 });
        tone({ type: 'sine', f0: f / 2, dur: 0.55, gain: 0.04, delay: i * 0.11 });
      });
      [587.3, 740, 880, 1174.7].forEach((f) => tone({ type: 'sine', f0: f, dur: 2.6, gain: 0.04, delay: 0.75, attack: 0.12 }));
      noise({ dur: 1.6, gain: 0.03, f0: 6000, f1: 9800, q: 1.2, delay: 0.2 });
    },
    reset() {
      tone({ type: 'sine', f0: 520, f1: 260, dur: 0.18, gain: 0.06 });
    },
    boostStart() {
      noise({ dur: 0.35, gain: 0.09, f0: 360, f1: 1800, q: 0.8 });
    },
    cloud() {
      noise({ dur: 0.3, gain: 0.08, f0: 500, f1: 900, q: 0.5, type: 'lowpass' });
      tone({ type: 'sine', f0: 260, f1: 200, dur: 0.2, gain: 0.04 });
    },
    tooFast() {
      tone({ type: 'square', f0: 330, f1: 240, dur: 0.14, gain: 0.045 });
    },
  };

  function startAmbience() {
    const c = ensure();
    if (!c || ambience) return;
    const g = c.createGain();
    g.gain.value = 0.0001;
    g.gain.exponentialRampToValueAtTime(0.55, c.currentTime + 1.6);
    g.connect(master);

    // wind: looping noise through a band-pass whose frequency / gain follow the airspeed
    const windSrc = c.createBufferSource();
    windSrc.buffer = noiseBuffer;
    windSrc.loop = true;
    const wf = c.createBiquadFilter();
    wf.type = 'bandpass';
    wf.frequency.value = 520;
    wf.Q.value = 0.7;
    const wg = c.createGain();
    wg.gain.value = 0.05;
    windSrc.connect(wf);
    wf.connect(wg);
    wg.connect(g);
    windSrc.start();
    const lfo = c.createOscillator();
    lfo.frequency.value = 0.08;
    const lfoG = c.createGain();
    lfoG.gain.value = 90;
    lfo.connect(lfoG);
    lfoG.connect(wf.frequency);
    lfo.start();

    // high rush layer for boosting
    const rushSrc = c.createBufferSource();
    rushSrc.buffer = noiseBuffer;
    rushSrc.loop = true;
    const rf = c.createBiquadFilter();
    rf.type = 'highpass';
    rf.frequency.value = 1500;
    const rg = c.createGain();
    rg.gain.value = 0.0001;
    rushSrc.connect(rf);
    rf.connect(rg);
    rg.connect(g);
    rushSrc.start();

    // updraft hum layer
    const upSrc = c.createBufferSource();
    upSrc.buffer = noiseBuffer;
    upSrc.loop = true;
    const uf = c.createBiquadFilter();
    uf.type = 'bandpass';
    uf.frequency.value = 700;
    uf.Q.value = 1.1;
    const ug = c.createGain();
    ug.gain.value = 0.0001;
    upSrc.connect(uf);
    uf.connect(ug);
    ug.connect(g);
    upSrc.start();

    // warm drone pad (D3 · A3 · D4)
    const droneG = c.createGain();
    droneG.gain.value = 0.03;
    droneG.connect(g);
    [146.8, 220, 293.7, 440].forEach((f, i) => {
      const o = c.createOscillator();
      o.type = i % 2 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.detune.value = (i - 1.5) * 5;
      const og = c.createGain();
      og.gain.value = i === 3 ? 0.18 : 0.4;
      const lfo2 = c.createOscillator();
      lfo2.frequency.value = 0.045 + i * 0.011;
      const lg2 = c.createGain();
      lg2.gain.value = 0.14;
      lfo2.connect(lg2);
      lg2.connect(og.gain);
      lfo2.start();
      o.connect(og);
      og.connect(droneG);
      o.start();
    });

    ambience = { g };
    wind = { wf, wg, rg, uf, ug };
  }

  /** Called every frame with the current flight state: speed 0..46, updraft 0..1, boost 0..1. */
  function setFlightState({ speed = 24, updraft = 0, boost = 0 } = {}) {
    if (!ctx || !wind) return;
    const t = ctx.currentTime;
    const sp = Math.max(0, Math.min(46, speed));
    const k = Math.max(0, Math.min(1, (sp - 12) / 30));
    wind.wf.frequency.setTargetAtTime(380 + k * 1150, t, 0.08);
    wind.wg.gain.setTargetAtTime(0.035 + k * 0.085, t, 0.1);
    wind.rg.gain.setTargetAtTime(0.0001 + boost * 0.05, t, 0.12);
    wind.uf.frequency.setTargetAtTime(560 + updraft * 520 + Math.sin(t * 3) * 60, t, 0.08);
    wind.ug.gain.setTargetAtTime(0.0001 + updraft * 0.085, t, 0.1);
  }

  return { ensure, resume, setMuted, sfx, startAmbience, setFlightState, get muted() { return muted; } };
}
