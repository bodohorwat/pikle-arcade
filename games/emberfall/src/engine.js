// Fixed-step game loop (60 Hz simulation, render interpolation-free, real-time FX)
// and the title → playing → paused → victory/defeat state machine.
import { STEP, BOSS } from './config.js';
import { createGame, stepSim } from './sim.js';
import { startBossAttack } from './boss.js';

export class Engine {
  constructor({ canvas, assets, input, audio, renderer, fx, onStateChange }) {
    this.canvas = canvas;
    this.assets = assets;
    this.input = input;
    this.audio = audio;
    this.renderer = renderer;
    this.fx = fx;
    this.onStateChange = onStateChange || (() => {});

    this.gameState = 'title'; // title | playing | paused | victory | defeat
    this.mode = 'game';
    this.state = null;
    this.reducedMotion = false;
    this.showTouch = false;
    this.t = 0;
    this.last = 0;
    this.acc = 0;
    this.events = [];
    this.frameTimes = [];
    this.fps = 60;
    this.holdRender = false; // QA photo-mode: keeps rendering the current frame without advancing time
    this._raf = null;
    this._bound = this.frame.bind(this);
  }

  start() {
    if (this._raf) return;
    this.last = typeof performance !== 'undefined' ? performance.now() : 0;
    this._raf = requestAnimationFrame(this._bound);
  }

  setReducedMotion(v) {
    this.reducedMotion = !!v;
  }

  setShowTouch(v) {
    this.showTouch = !!v;
  }

  setGameState(next, result) {
    this.gameState = next;
    this.onStateChange(next, result || null);
  }

  startGame(mode = 'game', seed) {
    this.mode = mode;
    this.state = createGame(mode, seed);
    this.fx.reset();
    const r = this.renderer;
    if (r) {
      r.scarf.ready = false;
      r.cape.forEach((c) => {
        c.ready = false;
      });
      r.ghosts.length = 0;
    }
    this.events.length = 0;
    this.acc = 0;
    this.last = typeof performance !== 'undefined' ? performance.now() : 0;
    this.setGameState('playing', null);
  }

  toTitle() {
    this.state = null;
    this.fx.reset();
    this.setGameState('title', null);
  }

  pause() {
    if (this.gameState !== 'playing') return;
    this.input.releaseAll();
    this.setGameState('paused', null);
  }

  resume() {
    if (this.gameState !== 'paused') return;
    this.acc = 0;
    this.last = typeof performance !== 'undefined' ? performance.now() : 0;
    this.setGameState('playing', null);
  }

  togglePause() {
    if (this.gameState === 'playing') this.pause();
    else if (this.gameState === 'paused') this.resume();
  }

  frame(now) {
    this._raf = requestAnimationFrame(this._bound);
    const rawDt = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(0.1, Math.max(0, rawDt || 0));
    if (this.holdRender) {
      this.renderer.render({
        gameState: this.gameState,
        state: this.state,
        fx: this.fx,
        t: this.t,
        dt: 0,
        reducedMotion: this.reducedMotion,
        showTouch: this.showTouch,
      });
      return;
    }
    this.t += dt;

    if (dt > 0) {
      this.frameTimes.push(dt);
      if (this.frameTimes.length > 90) this.frameTimes.shift();
      const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
      this.fps = avg > 0 ? 1 / avg : 60;
    }

    if (this.gameState === 'playing' && this.state) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP && steps < 5) {
        const inputFrame = this.input.consumeFrame();
        this.events.length = 0;
        stepSim(this.state, inputFrame, STEP, this.events);
        if (this.events.length) {
          this.fx.handle(this.events, this.state);
          this.audio.handle(this.events, this.state);
        }
        this.acc -= STEP;
        steps += 1;
      }
      if (steps === 5) this.acc = 0; // drop the backlog instead of spiralling
      if (this.state.result) {
        const outcome = this.state.result.outcome;
        if (this.gameState === 'playing') this.setGameState(outcome, this.state.result);
      }
    }

    this.fx.update(dt, this.state, this.gameState, this.t);
    this.audio.update(dt, this.t, this.gameState, this.state);
    this.renderer.render({
      gameState: this.gameState,
      state: this.state,
      fx: this.fx,
      t: this.t,
      dt,
      reducedMotion: this.reducedMotion,
      showTouch: this.showTouch,
    });
  }

  // -------------------------------------------------------------------------
  // QA / Playwright hooks (also handy for demos)
  // -------------------------------------------------------------------------
  debugAttack(id) {
    if (!this.state) return false;
    const b = this.state.boss;
    if (['dead', 'phase', 'execution', 'broken'].includes(b.state) || this.state.execution) return false;
    b.state = 'windup';
    b.stateTime = 0;
    b.freeze = 0;
    b.invuln = false;
    startBossAttack(this.state, id, [], 1);
    return true;
  }

  debugSkipIntro() {
    if (!this.state) return;
    const b = this.state.boss;
    if (b.state === 'intro') {
      b.state = 'idle';
      b.stateTime = 0;
      b.idleDuration = 999;
      b.invuln = false;
    }
  }

  debugSetBoss({ hp, posture, phase, x } = {}) {
    if (!this.state) return;
    const b = this.state.boss;
    if (typeof hp === 'number') b.hp = Math.max(1, Math.min(b.maxHp, hp));
    if (typeof posture === 'number') b.posture = Math.max(0, Math.min(b.maxPosture, posture));
    if (typeof phase === 'number') b.phase = phase;
    if (typeof x === 'number') b.x = x;
  }

  debugHold(v) {
    this.holdRender = !!v;
    this.last = typeof performance !== 'undefined' ? performance.now() : 0;
    this.acc = 0;
  }

  debugInfo() {
    const s = this.state;
    const sorted = [...this.frameTimes].sort((a, b) => a - b);
    const p99 = sorted.length ? sorted[Math.floor(sorted.length * 0.99)] : 0;
    return {
      gameState: this.gameState,
      mode: this.mode,
      fps: Math.round(this.fps * 10) / 10,
      frameP99Ms: Math.round(p99 * 1000 * 10) / 10,
      time: s ? Math.round(s.time * 100) / 100 : 0,
      phase: s ? s.boss.phase : 0,
      bossState: s ? s.boss.state : '',
      bossHp: s ? s.boss.hp : 0,
      bossPosture: s ? s.boss.posture : 0,
      bossAttack: s ? s.boss.attackId : null,
      playerHp: s ? s.player.hp : 0,
      playerState: s ? s.player.state : '',
      parryTimer: s ? s.player.parryTimer : 0,
      freeze: s ? s.freeze : 0,
      trauma: s ? s.trauma : 0,
      slowmo: s ? s.slowmo : 0,
      execution: !!(s && s.execution),
      stats: s ? { ...s.stats } : null,
      combo: s ? { ...s.combo } : null,
      result: s ? s.result : null,
      projectiles: s ? s.projectiles.length : 0,
      assetsLoaded: this.assets ? Object.keys(this.assets).filter((k) => !!this.assets[k]) : [],
      assetsMissing: this.assets ? Object.keys(this.assets).filter((k) => !this.assets[k]) : [],
      spriteArt: !!(this.assets && this.assets.heroIdle && this.assets.bossBody && this.assets.bossArm),
    };
  }
}

export const ENGINE_CONSTANTS = { STEP, MAX_HP: BOSS.MAX_HP };
