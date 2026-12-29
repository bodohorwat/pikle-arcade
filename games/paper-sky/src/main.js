// PAPER SKY — bootstrap: fixed-step loop, DOM overlays (title / HUD / pause / victory),
// touch controls, Web Audio hookup and the window.PaperSky QA hook.

import * as V from './math.js';
import { STEP, SHIP, GATE, TOWER, TOTAL_GATES, STAGE_COUNT } from './config.js';
import { createGame, stepGame, resetStage, gateOpenness, forwardFrom } from './sim.js';
import { laneX, laneYaw } from './world.js';
import { createRenderer } from './renderer3d.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import { createBot, botInput, chooseGoal } from './bot.js';

const $ = (id) => document.getElementById(id);
const audio = createAudio();

let renderer = null;
let input = null;
let state = null;
let screen = 'loading'; // loading | title | playing | paused | victory
let paused = false;
let autopilot = false;
let bot = createBot();
let timeScale = 1;
let holdFrameFlag = false;
let reducedMotion = false;
let accumulator = 0;
let lastTime = 0;
let fps = 0;
let fpsFrames = 0;
let fpsTime = 0;
let victoryShown = false;
let wasBoosting = false;

const counters = {
  gatePass: 0, gateClean: 0, gatePerfect: 0, gateClipped: 0, gateBump: 0,
  towerLight: 0, landingStart: 0, updraft: 0, routeOpen: 0, victory: 0,
  tooFast: 0, cloudBounce: 0,
};
const hudCache = {};

const RANK_TEXT = {
  S: '종이 바람의 달인',
  A: '노련한 조타수',
  B: '초보 항해사',
};

function hasTouch() {
  return (typeof window !== 'undefined' && ('ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0)) || false;
}

function setScreen(next) {
  screen = next;
  document.body.dataset.state = next;
  $('title-screen').classList.toggle('hidden', next !== 'title');
  $('loading').classList.toggle('hidden', next !== 'loading');
  $('hud').classList.toggle('hidden', !(next === 'playing' || next === 'paused' || next === 'victory'));
  $('pause-screen').classList.toggle('hidden', next !== 'paused');
  $('victory-screen').classList.toggle('hidden', next !== 'victory');
  const showTouch = hasTouch() && next === 'playing';
  $('touch-controls').classList.toggle('hidden', !showTouch);
  document.body.classList.toggle('touch-device', hasTouch());
}

function fmtTime(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------------------------
function setText(id, text) {
  if (hudCache[id] !== text) {
    hudCache[id] = text;
    const el = $(id);
    if (el) el.textContent = text;
  }
}

function hintText() {
  const st = state.stages[state.stageIndex];
  const ship = state.ship;
  if (state.phase === 'landing') return '사뿐히 안착 중…';
  if (state.phase === 'lantern') return '등불이 환하게 밝아졌어요!';
  if (state.prompt === 'too-fast') return '너무 빨라요! 바람 가속(Space)을 끄고 패드에 내려앉으세요';
  if (state.prompt === 'cloud') return '구름 바다가 부드럽게 받쳐 줬어요';
  if (state.prompt === 'updraft') return '상승기류! 바람을 타고 솟아오르는 중';
  const nextGate = st.gates.find((g) => g.status === 'idle');
  if (nextGate) {
    const d = V.dist(ship.pos, nextGate.pos);
    if (d < 46) {
      const o = gateOpenness(nextGate, state.time);
      return o >= GATE.openThreshold ? '지금이에요 — 종이 문이 활짝 열렸어요!' : '종이 문이 접히는 중… 활짝 열릴 때 통과!';
    }
    const left = st.gates.filter((g) => g.status === 'idle').length;
    return `종이 문을 향해 날아가세요 · 남은 문 ${left}개`;
  }
  const dT = Math.hypot(ship.pos[0] - st.tower.pad[0], ship.pos[2] - st.tower.pad[2]);
  if (dT < 85) {
    return ship.boosting ? '등불 탑이 가까워요 — 가속(Space)을 끄고 패드로!' : '등불 탑 착륙 패드로 사뿐히 내려앉으세요';
  }
  return '등불 탑을 향해 날아가세요';
}

function updateHud() {
  const st = state.stages[state.stageIndex];
  setText('hud-stage-num', `섬 ${state.stageIndex + 1} / ${state.stages.length}`);
  setText('hud-stage-name', st.name);
  setText('hud-stage-tag', st.tagline);
  const lit = state.stages.filter((s) => s.tower.lit).length;
  setText('hud-lanterns', `${lit}/${state.stages.length}`);
  for (let i = 0; i < STAGE_COUNT; i += 1) {
    const dot = $(`hud-dot-${i}`);
    if (dot) dot.classList.toggle('on', state.stages[i].tower.lit);
  }
  setText('hud-gates', `${state.stats.gatesTotal}/${TOTAL_GATES}`);
  setText('hud-score', String(state.score));
  setText('hud-time', fmtTime(state.time));
  const sp = state.ship.speed;
  setText('hud-speed', String(Math.round(sp)));
  const fill = $('hud-speed-fill');
  if (fill) {
    fill.style.width = `${Math.max(2, Math.min(100, ((sp - 6) / (46 - 6)) * 100)).toFixed(1)}%`;
    fill.classList.toggle('boost', state.ship.boosting);
    fill.classList.toggle('over', sp > TOWER.maxLandSpeed);
  }
  setText('hud-hint', hintText());
}

function updateFlash() {
  const f = renderer ? renderer.flash : 0;
  const el = $('flash');
  if (el) el.style.opacity = (f * (reducedMotion ? 0.15 : 0.5)).toFixed(3);
}

// ---------------------------------------------------------------------------------------------
// Sound / motion toggles
// ---------------------------------------------------------------------------------------------
function refreshToggleLabels() {
  const soundLabel = audio.muted ? '소리 · 꺼짐' : '소리 · 켜짐';
  ['btn-sound', 'btn-sound2'].forEach((id) => {
    const b = $(id);
    if (b) b.textContent = soundLabel;
  });
  const motionLabel = reducedMotion ? '모션 · 줄이기' : '모션 · 기본';
  ['btn-motion', 'btn-motion2'].forEach((id) => {
    const b = $(id);
    if (b) b.textContent = motionLabel;
  });
}

function toggleMute() {
  audio.resume();
  audio.setMuted(!audio.muted);
  refreshToggleLabels();
}

function toggleMotion() {
  reducedMotion = !reducedMotion;
  if (renderer) renderer.setReducedMotion(reducedMotion);
  document.body.classList.toggle('reduced-motion', reducedMotion);
  refreshToggleLabels();
}

// ---------------------------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------------------------
function showTitle() {
  paused = false;
  victoryShown = false;
  state = createGame();
  bot = createBot();
  accumulator = 0;
  if (renderer) renderer.setTitle(true);
  setScreen('title');
}

function startGame() {
  audio.resume();
  audio.startAmbience();
  audio.sfx.ui();
  state = createGame();
  bot = createBot();
  paused = false;
  victoryShown = false;
  wasBoosting = false;
  accumulator = 0;
  Object.keys(counters).forEach((k) => {
    counters[k] = 0;
  });
  lastTime = performance.now();
  Object.keys(hudCache).forEach((k) => delete hudCache[k]);
  if (renderer) {
    renderer.setTitle(false);
    renderer.trauma = 0;
    renderer.flash = 0;
  }
  setScreen('playing');
  updateHud();
}

function pauseGame() {
  if (screen !== 'playing') return;
  paused = true;
  setScreen('paused');
}

function resumeGame() {
  if (screen !== 'paused') return;
  paused = false;
  accumulator = 0;
  lastTime = performance.now();
  setScreen('playing');
}

function doReset() {
  if (screen !== 'playing') return;
  const ev = [];
  if (resetStage(state, ev)) {
    renderer.handleEvents(ev, state);
    audio.sfx.reset();
    accumulator = 0;
  }
}

function onVictory() {
  if (victoryShown) return;
  victoryShown = true;
  $('victory-time').textContent = fmtTime(state.finalTime || state.time);
  $('victory-gates').textContent = `${state.stats.gatesClean} / ${TOTAL_GATES}`;
  $('victory-perfect').textContent = String(state.stats.gatesPerfect);
  $('victory-lanterns').textContent = `${state.stages.filter((s) => s.tower.lit).length} / ${STAGE_COUNT}`;
  $('victory-score').textContent = String(state.score);
  const rank = state.rank || 'B';
  $('victory-rank').textContent = rank;
  $('victory-rank-text').textContent = RANK_TEXT[rank] || '';
  $('victory-rank').dataset.rank = rank;
  setScreen('victory');
}

// ---------------------------------------------------------------------------------------------
// Events → audio counters
// ---------------------------------------------------------------------------------------------
function handleAudioEvents(events) {
  for (const e of events) {
    switch (e.type) {
      case 'gate-pass':
        counters.gatePass += 1;
        if (e.clean) {
          counters.gateClean += 1;
          if (e.perfect) counters.gatePerfect += 1;
          audio.sfx.gateClean(e.perfect);
        } else {
          counters.gateClipped += 1;
          audio.sfx.gateClipped();
        }
        break;
      case 'gate-bump':
        counters.gateBump += 1;
        audio.sfx.gateBump();
        break;
      case 'updraft-enter':
        counters.updraft += 1;
        audio.sfx.updraftEnter();
        break;
      case 'landing-start':
        counters.landingStart += 1;
        audio.sfx.land(e.speed || 6);
        break;
      case 'tower-light':
        counters.towerLight += 1;
        audio.sfx.lantern(e.stage);
        break;
      case 'route-open':
        counters.routeOpen += 1;
        audio.sfx.stageOpen();
        break;
      case 'victory':
        counters.victory += 1;
        audio.sfx.victory();
        break;
      case 'too-fast':
        counters.tooFast += 1;
        audio.sfx.tooFast();
        break;
      case 'cloud-bounce':
        counters.cloudBounce += 1;
        audio.sfx.cloud();
        break;
      default:
        break;
    }
  }
}

function handleUi(action) {
  if (action === 'pause') {
    if (screen === 'playing') pauseGame();
    else if (screen === 'paused') resumeGame();
  } else if (action === 'reset') {
    doReset();
  } else if (action === 'mute') {
    toggleMute();
  } else if (action === 'confirm') {
    if (screen === 'title' || screen === 'victory') startGame();
    else if (screen === 'paused') resumeGame();
  }
}

function bindButtons() {
  const on = (id, fn) => {
    const el = $(id);
    if (el) el.addEventListener('click', fn);
  };
  on('btn-start', () => startGame());
  on('btn-sound', () => toggleMute());
  on('btn-motion', () => toggleMotion());
  on('btn-sound2', () => toggleMute());
  on('btn-motion2', () => toggleMotion());
  on('btn-resume', () => resumeGame());
  on('btn-reset', () => {
    resumeGame();
    doReset();
  });
  on('btn-pause-title', () => showTitle());
  on('btn-again', () => startGame());
  on('btn-victory-title', () => showTitle());
  on('btn-pause-hud', () => pauseGame());
}

// ---------------------------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------------------------
function loop(now) {
  requestAnimationFrame(loop);
  if (!renderer) return;
  if (!lastTime) lastTime = now;
  let dt = (now - lastTime) / 1000;
  lastTime = now;
  if (dt > 0.1) dt = 0.1;
  if (dt <= 0) dt = 0.0001;

  fpsFrames += 1;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    fps = Math.round((fpsFrames / fpsTime) * 10) / 10;
    fpsFrames = 0;
    fpsTime = 0;
  }

  if (holdFrameFlag) {
    renderer.frameDt = 0;
    renderer.render(state);
    return;
  }

  if (screen === 'playing' && !paused && state) {
    accumulator += dt * timeScale;
    let steps = 0;
    const events = [];
    while (accumulator >= STEP && steps < 8) {
      let frameInput;
      if (autopilot) {
        frameInput = botInput(state, bot);
        input.clearEdges();
      } else {
        frameInput = input.frame();
      }
      stepGame(state, frameInput, STEP, events);
      accumulator -= STEP;
      steps += 1;
      if (state.state !== 'playing') break;
    }
    if (steps >= 8) accumulator = 0;
    if (events.length) {
      renderer.handleEvents(events, state);
      handleAudioEvents(events);
      if (events.some((e) => e.type === 'victory')) onVictory();
    }
    if (state.state === 'playing') updateHud();
    else if (state.state === 'victory' && screen === 'playing') onVictory();

    // boost whoosh on boost start
    if (state.ship.boosting && !wasBoosting) audio.sfx.boostStart();
    wasBoosting = state.ship.boosting;
    // wind ambience follows airspeed / updraft
    const inUp = state.updraftId !== null ? 1 : 0;
    audio.setFlightState({ speed: state.ship.speed, updraft: inUp, boost: state.ship.boost });
  } else {
    input.clearEdges();
    accumulator = 0;
  }

  renderer.frameDt = dt;
  renderer.update(state, dt);
  updateFlash();
  renderer.render(state);
}

// ---------------------------------------------------------------------------------------------
// QA hook (window.PaperSky)
// ---------------------------------------------------------------------------------------------
function installQaHooks() {
  window.PaperSky = {
    info() {
      const st = state.stages[state.stageIndex];
      return {
        screen,
        gameState: state.state,
        phase: state.phase,
        stage: state.stageIndex,
        stageName: st.name,
        lit: state.stages.filter((s) => s.tower.lit).length,
        gatesTotal: state.stats.gatesTotal,
        gatesClean: state.stats.gatesClean,
        gatesPerfect: state.stats.gatesPerfect,
        gatesClipped: state.stats.gatesClipped,
        gatesMissed: state.stats.gatesMissed,
        score: state.score,
        rank: state.rank,
        time: Math.round(state.time * 100) / 100,
        speed: Math.round(state.ship.speed * 10) / 10,
        boost: Math.round(state.ship.boost * 100) / 100,
        yaw: Math.round(state.ship.yaw * 1000) / 1000,
        pitch: Math.round(state.ship.pitch * 1000) / 1000,
        altitude: Math.round(state.ship.pos[1] * 100) / 100,
        updraft: state.updraftId,
        prompt: state.prompt,
        fps,
        autopilot,
        timeScale,
        renderer: renderer ? renderer.info() : null,
        counters: { ...counters },
        reducedMotion,
        muted: audio.muted,
        hud: {
          stage: $('hud-stage-name').textContent,
          lanterns: $('hud-lanterns').textContent,
          gates: $('hud-gates').textContent,
          score: $('hud-score').textContent,
          time: $('hud-time').textContent,
          speed: $('hud-speed').textContent,
          hint: $('hud-hint').textContent,
        },
      };
    },
    state: () => state,
    rendererInfo: () => renderer.info(),
    start: () => startGame(),
    pause: () => pauseGame(),
    resume: () => resumeGame(),
    toTitle: () => showTitle(),
    restart: () => startGame(),
    resetStage: () => doReset(),
    setMuted: (v) => {
      audio.setMuted(!!v);
      refreshToggleLabels();
    },
    setReducedMotion: (v) => {
      reducedMotion = !!v;
      renderer.setReducedMotion(reducedMotion);
      document.body.classList.toggle('reduced-motion', reducedMotion);
      refreshToggleLabels();
    },
    setAutopilot: (v) => {
      autopilot = !!v;
      bot = createBot();
    },
    setTimeScale: (n) => {
      timeScale = Math.max(0.1, Math.min(8, Number(n) || 1));
    },
    holdFrame: (v) => {
      holdFrameFlag = !!v;
    },
    /** Teleport the ship for staged screenshots: kind = gate | updraft | tower | spawn */
    placeNear: (kind = 'gate', index = 0) => {
      const st = state.stages[state.stageIndex];
      const ship = state.ship;
      let pos = [...st.spawn.pos];
      let yaw = st.spawn.yaw;
      let speed = 24.6;
      if (kind === 'gate') {
        const g = st.gates[Math.min(index, st.gates.length - 1)];
        pos = [g.pos[0], g.pos[1], g.pos[2] + 30];
        yaw = Math.atan2(g.pos[0] - pos[0], -(g.pos[2] - pos[2]));
        speed = 24.6;
      } else if (kind === 'updraft') {
        const u = st.updrafts[Math.min(index, st.updrafts.length - 1)];
        pos = [u.pos[0], Math.min(u.yTop - 8, u.yBottom + 10), u.pos[2] + 7];
        yaw = 0;
        speed = 22;
      } else if (kind === 'tower') {
        const tw = st.tower;
        pos = [tw.pad[0], tw.pad[1] + 5.5, tw.pad[2] + 26];
        yaw = Math.atan2(tw.pad[0] - pos[0], -(tw.pad[2] - pos[2]));
        speed = 22;
      }
      state.phase = 'flying';
      state.landing = null;
      state.freeze = 0;
      ship.pos = [...pos];
      ship.prevPos = [...pos];
      ship.yaw = yaw;
      ship.pitch = 0;
      ship.roll = 0;
      ship.rollTarget = 0;
      ship.boost = 0;
      ship.boosting = false;
      ship.vel = V.scale(forwardFrom(yaw, 0), speed);
      ship.speed = speed;
      state.camera.yaw = yaw;
      state.updraftId = null;
      state.prompt = null;
      if (renderer) renderer.snapCamera();
      return true;
    },
    project: (pos) => (renderer ? renderer.projectToScreen(pos) : null),
    cameraBasis: () => (renderer ? renderer.cameraBasis() : null),
    goal: () => chooseGoal(state)?.key || null,
    _r: () => renderer,
  };
}

// ---------------------------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------------------------
async function boot() {
  bindButtons();
  try {
    reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch (e) {
    reducedMotion = false;
  }
  try {
    renderer = await createRenderer($('scene'), {
      onProgress: (f, label) => {
        const fill = $('loading-fill');
        if (fill) fill.style.width = `${Math.round(Math.min(1, f) * 100)}%`;
        const lb = $('loading-label');
        if (lb && label) lb.textContent = label;
      },
    });
  } catch (err) {
    const lb = $('loading-label');
    if (lb) lb.textContent = `렌더러 초기화 실패: ${err && err.message ? err.message : err}`;
    document.body.dataset.error = String(err && err.message ? err.message : err);
    throw err;
  }
  renderer.setReducedMotion(reducedMotion);
  document.body.classList.toggle('reduced-motion', reducedMotion);
  refreshToggleLabels();
  state = createGame();
  renderer.buildWorld(state);
  renderer.resize();
  renderer.setTitle(true);
  window.addEventListener('resize', () => renderer.resize());
  input = createInput({
    joystickEl: $('joystick'),
    boostBtn: $('tbtn-boost'),
    onUiAction: handleUi,
  });
  installQaHooks();
  setScreen('title');
  updateFlash();
  lastTime = performance.now();
  requestAnimationFrame(loop);
}

boot().catch((err) => {
  console.error('PAPER SKY boot failed:', err);
});
