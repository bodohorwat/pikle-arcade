// Procedural Web Audio: all SFX are synthesized (zero audio files).
// Master chain: sum → DynamicsCompressor → master gain → destination.
// AudioContext is created/resumed on the first user gesture.

function randPitch() {
  return 0.95 + Math.random() * 0.1;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.comp = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.ambient = null;
    this.drumTimer = 0;
    this.drumFlip = 0;
    this.phase = 1;
    this.intensity = 0;
    this.voices = 0;
  }

  ensure() {
    if (this.ctx) return this.ctx;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    try {
      this.ctx = new AC();
    } catch (err) {
      this.ctx = null;
      return null;
    }
    const ctx = this.ctx;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -12;
    this.comp.knee.value = 18;
    this.comp.ratio.value = 6;
    this.comp.attack.value = 0.003;
    this.comp.release.value = 0.18;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0.0001 : 0.85;
    this.comp.connect(this.master);
    this.master.connect(ctx.destination);

    // 2s white-noise buffer shared by all noise sources
    const len = Math.floor(ctx.sampleRate * 2);
    this.noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;

    this.buildAmbient();
    return ctx;
  }

  unlock() {
    const ctx = this.ensure();
    if (ctx && ctx.state !== 'running') {
      ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0.0001 : 0.85, this.ctx.currentTime, 0.03);
    }
  }

  buildAmbient() {
    const ctx = this.ctx;
    // wind: looping noise → bandpass with slow LFO-ish gain modulation in update()
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 460;
    bp.Q.value = 0.55;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.045;
    wind.connect(bp).connect(windGain).connect(this.comp);
    wind.start();

    // low drones
    const mkDrone = (freq, gain) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = gain;
      o.connect(g).connect(this.comp);
      o.start();
      return g;
    };
    this.ambient = {
      windGain,
      bp,
      drone1: mkDrone(55, 0.03),
      drone2: mkDrone(82.4, 0.016),
      drone3: mkDrone(110.4, 0.008),
    };
  }

  // -------------------------------------------------------------------------
  // primitives
  // -------------------------------------------------------------------------
  tone({ type = 'triangle', f0 = 440, f1 = f0, dur = 0.12, gain = 0.1, delay = 0, attack = 0.005, detune = 0 }) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const p = randPitch();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, f0 * p), t);
    if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1 * p), t + dur);
    if (detune) osc.detune.value = detune;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.comp);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  noise({ dur = 0.06, gain = 0.2, freq = 1800, freqTo = null, q = 0.8, type = 'bandpass', delay = 0, lowpass = null }) {
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    const len = Math.max(1, Math.ceil(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      const env = 1 - i / len;
      data[i] = (Math.random() * 2 - 1) * env * env;
    }
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = lowpass ? 'lowpass' : type;
    filter.frequency.setValueAtTime(freq, t);
    if (freqTo) filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t + dur);
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter).connect(g).connect(this.comp);
    src.start(t);
  }

  // -------------------------------------------------------------------------
  // event mapping
  // -------------------------------------------------------------------------
  handle(events, state) {
    if (!this.ctx) return;
    for (const e of events) {
      if (this.muted) break;
      switch (e.type) {
        case 'slash-light':
          this.noise({ dur: 0.07, gain: 0.13, freq: 2600, freqTo: 1100, q: 1.1 });
          this.tone({ type: 'triangle', f0: 540, f1: 260, dur: 0.08, gain: 0.04 });
          break;
        case 'slash-heavy':
          this.noise({ dur: 0.18, gain: 0.2, freq: 1150, freqTo: 360, q: 0.7 });
          this.tone({ type: 'triangle', f0: 190, f1: 80, dur: 0.18, gain: 0.085 });
          break;
        case 'jump':
          this.tone({ type: 'square', f0: 185, f1: 520, dur: 0.1, gain: 0.055 });
          break;
        case 'land':
          this.noise({ dur: 0.08, gain: 0.15, freq: 420, q: 0.7 });
          this.tone({ type: 'sine', f0: 76, f1: 52, dur: 0.08, gain: 0.12 });
          break;
        case 'dash':
          this.noise({ dur: 0.16, gain: 0.14, freq: 650, freqTo: 3900, q: 0.8 });
          break;
        case 'parry-start':
          this.tone({ type: 'triangle', f0: 900, f1: 1320, dur: 0.06, gain: 0.05 });
          this.noise({ dur: 0.05, gain: 0.05, freq: 4200, q: 2 });
          break;
        case 'parry':
          if (e.perfect) this.sfxParryPerfect();
          else this.sfxParryNormal();
          break;
        case 'guard':
          this.noise({ dur: 0.1, gain: 0.22, freq: 330, q: 0.9 });
          this.tone({ type: 'sine', f0: 122, f1: 64, dur: 0.12, gain: 0.2 });
          break;
        case 'hit-boss':
          if (e.heavy) {
            this.noise({ dur: 0.11, gain: 0.24, freq: 1300, freqTo: 500, q: 0.8 });
            this.tone({ type: 'sine', f0: 105, f1: 44, dur: 0.15, gain: 0.24 });
          } else {
            this.noise({ dur: 0.05, gain: 0.17, freq: 2300, q: 1.2 });
            this.tone({ type: 'sine', f0: 150, f1: 70, dur: 0.055, gain: 0.13 });
          }
          break;
        case 'hit-taken':
          this.noise({ dur: 0.13, gain: 0.24, freq: 760, freqTo: 300, q: 0.7 });
          this.tone({ type: 'sawtooth', f0: 200, f1: 60, dur: 0.2, gain: 0.14 });
          break;
        case 'reflect':
          this.noise({ dur: 0.2, gain: 0.11, freq: 800, freqTo: 3600, q: 1.2 });
          this.tone({ type: 'triangle', f0: 660, f1: 1320, dur: 0.14, gain: 0.06 });
          break;
        case 'reflect-hit':
          this.noise({ dur: 0.09, gain: 0.2, freq: 1500, q: 0.9 });
          this.tone({ type: 'sine', f0: 110, f1: 50, dur: 0.14, gain: 0.18 });
          this.tone({ type: 'triangle', f0: 1560, f1: 1560, dur: 0.1, gain: 0.05, delay: 0.01 });
          break;
        case 'shockwave':
          this.noise({ dur: 0.36, gain: 0.26, freq: 260, lowpass: true, q: 0.4 });
          this.tone({ type: 'sine', f0: 64, f1: 38, dur: 0.32, gain: 0.22 });
          break;
        case 'boss-telegraph':
          this.tone({ type: 'sawtooth', f0: 120, f1: 210, dur: 0.26, gain: 0.045 });
          this.tone({ type: 'triangle', f0: 700, f1: 620, dur: 0.05, gain: 0.035, delay: 0.16 });
          this.tone({ type: 'triangle', f0: 700, f1: 620, dur: 0.05, gain: 0.035, delay: 0.24 });
          break;
        case 'boss-strike':
          if (e.kind === 'slam' || e.kind === 'plunge') {
            this.noise({ dur: 0.4, gain: 0.32, freq: 240, lowpass: true, q: 0.4 });
            this.tone({ type: 'sine', f0: 78, f1: 30, dur: 0.42, gain: 0.34 });
          } else if (e.result === 'perfect-parry' || e.result === 'parry' || e.result === 'guard' || e.result === 'hit') {
            // contact sound is handled by the parry / guard / hit-taken events
          } else {
            this.noise({ dur: 0.16, gain: 0.16, freq: 950, freqTo: 280, q: 0.7 });
          }
          break;
        case 'posture-break':
          this.noise({ dur: 0.07, gain: 0.2, freq: 5200, q: 1.6 });
          this.tone({ type: 'triangle', f0: 1560, f1: 1180, dur: 0.22, gain: 0.1 });
          this.tone({ type: 'sine', f0: 84, f1: 40, dur: 0.28, gain: 0.28 });
          break;
        case 'execution-start':
          this.sfxExecution();
          break;
        case 'execution-end':
          this.tone({ type: 'triangle', f0: 660, f1: 330, dur: 0.2, gain: 0.05 });
          break;
        case 'phase-2':
          this.sfxPhase2();
          break;
        case 'boss-death':
          this.sfxBossDeath();
          break;
        case 'player-death':
          this.tone({ type: 'triangle', f0: 330, f1: 110, dur: 0.7, gain: 0.16 });
          this.tone({ type: 'triangle', f0: 220, f1: 82, dur: 0.8, gain: 0.13, delay: 0.1 });
          break;
        case 'victory':
          this.sfxVictory();
          break;
        case 'defeat':
          this.tone({ type: 'triangle', f0: 220, f1: 165, dur: 0.6, gain: 0.13 });
          this.tone({ type: 'triangle', f0: 174, f1: 130, dur: 0.8, gain: 0.12, delay: 0.22 });
          break;
        case 'combo':
          if (e.count % 2 === 0) this.tone({ type: 'triangle', f0: 1320, f1: 1320, dur: 0.03, gain: 0.03, delay: 0.02 });
          break;
        case 'dodged':
          this.tone({ type: 'sine', f0: 900, f1: 420, dur: 0.08, gain: 0.025 });
          break;
        default:
          break;
      }
    }
  }

  sfxParryPerfect() {
    // bright bell (two tones a fifth apart) + metallic shimmer + low thock
    this.tone({ type: 'triangle', f0: 1240, f1: 1240, dur: 0.24, gain: 0.17 });
    this.tone({ type: 'triangle', f0: 1860, f1: 1860, dur: 0.2, gain: 0.11 });
    this.tone({ type: 'triangle', f0: 2480, f1: 2480, dur: 0.12, gain: 0.05, delay: 0.005 });
    this.tone({ type: 'sine', f0: 3120, f1: 3000, dur: 0.42, gain: 0.022, delay: 0.01 });
    this.noise({ dur: 0.035, gain: 0.16, freq: 5200, q: 1.4 });
    this.tone({ type: 'sine', f0: 190, f1: 110, dur: 0.07, gain: 0.14 });
  }

  sfxParryNormal() {
    this.tone({ type: 'triangle', f0: 980, f1: 980, dur: 0.14, gain: 0.12 });
    this.tone({ type: 'triangle', f0: 1470, f1: 1470, dur: 0.11, gain: 0.07 });
    this.noise({ dur: 0.028, gain: 0.1, freq: 4200, q: 1.3 });
  }

  sfxExecution() {
    const ctx = this.ctx;
    // deep boom
    this.tone({ type: 'sine', f0: 82, f1: 28, dur: 0.95, gain: 0.5 });
    this.noise({ dur: 0.5, gain: 0.32, freq: 210, lowpass: true, q: 0.4 });
    this.tone({ type: 'sawtooth', f0: 60, f1: 240, dur: 0.5, gain: 0.07 });
    this.tone({ type: 'triangle', f0: 1320, f1: 1320, dur: 0.35, gain: 0.07, delay: 0.08 });
    this.tone({ type: 'triangle', f0: 1980, f1: 1980, dur: 0.28, gain: 0.04, delay: 0.1 });
    if (ctx) this.tone({ type: 'sine', f0: 48, f1: 36, dur: 1.2, gain: 0.2, delay: 0.05 });
  }

  sfxPhase2() {
    this.noise({ dur: 1.4, gain: 0.24, freq: 180, freqTo: 2600, q: 0.6 });
    this.tone({ type: 'sine', f0: 74, f1: 30, dur: 1.1, gain: 0.4 });
    this.tone({ type: 'triangle', f0: 660, f1: 660, dur: 0.6, gain: 0.06, delay: 0.2 });
    this.tone({ type: 'triangle', f0: 990, f1: 990, dur: 0.5, gain: 0.04, delay: 0.28 });
    this.tone({ type: 'sawtooth', f0: 55, f1: 110, dur: 1.2, gain: 0.06 });
  }

  sfxBossDeath() {
    this.tone({ type: 'sine', f0: 92, f1: 24, dur: 1.5, gain: 0.5 });
    this.noise({ dur: 0.9, gain: 0.3, freq: 240, lowpass: true, q: 0.4 });
    this.tone({ type: 'triangle', f0: 880, f1: 220, dur: 0.9, gain: 0.08 });
    this.tone({ type: 'triangle', f0: 1320, f1: 520, dur: 0.7, gain: 0.05, delay: 0.12 });
  }

  sfxVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.tone({ type: 'triangle', f0: f, f1: f, dur: 0.55, gain: 0.085, delay: i * 0.13 });
      this.tone({ type: 'sine', f0: f * 2, f1: f * 2, dur: 0.3, gain: 0.02, delay: i * 0.13 });
    });
  }

  uiClick() {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'triangle', f0: 520, f1: 480, dur: 0.035, gain: 0.05 });
  }

  uiConfirm() {
    if (!this.ctx || this.muted) return;
    this.tone({ type: 'triangle', f0: 660, f1: 660, dur: 0.06, gain: 0.06 });
    this.tone({ type: 'triangle', f0: 990, f1: 990, dur: 0.09, gain: 0.05, delay: 0.06 });
  }

  // -------------------------------------------------------------------------
  // ambience + procedural war-drum pulse (called every real frame)
  // -------------------------------------------------------------------------
  update(dt, t, gameState, state) {
    if (!this.ctx || !this.ambient) return;
    const a = this.ambient;
    const wind = 0.03 + 0.02 * (0.5 + 0.5 * Math.sin(t * 0.35)) + 0.012 * (0.5 + 0.5 * Math.sin(t * 0.9 + 1.7));
    a.windGain.gain.setTargetAtTime(wind, this.ctx.currentTime, 0.2);

    const playing = gameState === 'playing' && state;
    const phase2 = playing && (state.boss.phase === 2 || state.boss.state === 'phase');
    a.drone1.gain.setTargetAtTime(phase2 ? 0.045 : 0.028, this.ctx.currentTime, 0.4);
    a.drone2.gain.setTargetAtTime(phase2 ? 0.03 : 0.015, this.ctx.currentTime, 0.4);
    a.drone3.gain.setTargetAtTime(phase2 ? 0.02 : 0.006, this.ctx.currentTime, 0.4);

    if (!playing || this.muted) {
      this.drumTimer = 0;
      return;
    }
    const interval = phase2 ? 0.34 : 0.7;
    this.drumTimer += dt;
    if (this.drumTimer >= interval) {
      this.drumTimer -= interval;
      this.scheduleDrum(this.drumFlip % 4 === 0, phase2);
      this.drumFlip += 1;
    }
  }

  scheduleDrum(accent, phase2) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + 0.01;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(accent ? 104 : 78, t);
    osc.frequency.exponentialRampToValueAtTime(accent ? 44 : 36, t + 0.22);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(accent ? 0.24 : 0.14, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    osc.connect(g).connect(this.comp);
    osc.start(t);
    osc.stop(t + 0.34);
    if (phase2 && !accent) {
      // off-beat wooden tick for phase-2 tension
      const o2 = ctx.createOscillator();
      const g2 = ctx.createGain();
      o2.type = 'triangle';
      o2.frequency.setValueAtTime(1300, t + 0.085);
      g2.gain.setValueAtTime(0.0001, t + 0.085);
      g2.gain.exponentialRampToValueAtTime(0.02, t + 0.09);
      g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
      o2.connect(g2).connect(this.comp);
      o2.start(t + 0.085);
      o2.stop(t + 0.15);
    }
  }
}
