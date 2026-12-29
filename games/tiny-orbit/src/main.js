// TINY ORBIT — bootstrap: fixed-step loop, DOM overlays (title / HUD / pause / victory),
// touch controls, Web Audio hookup and the window.TinyOrbit QA hook.

import * as V from './math.js';
import { STEP, PLAYER as P, TOTAL_SEEDS } from './config.js';
import { createGame, stepGame, resetPlanet, supportRadius, groundPoint } from './sim.js';
import { tangentToward } from './planets.js';
import { createRenderer } from './renderer3d.js';
import { createAudio } from './audio.js';
import { createInput } from './input.js';
import { createBot, botInput } from './bot.js';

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

const counters = { seedCollect: 0, bloom: 0, orbitStart: 0, orbitLand: 0, victory: 0, jumps: 0, doubleJumps: 0 };
const hudCache = {};

function hasTouch() {
  return (typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) || false;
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
    $(id).textContent = text;
  }
}

function updateHud() {
  const pl = state.planets[state.planetIndex];
  setText('hud-planet-num', `행성 ${state.planetIndex + 1} / ${state.planets.length}`);
  setText('hud-planet-name', pl.name);
  setText('hud-planet-tag', pl.tagline);
  setText('hud-bloom', `${state.bloomedCount}/${state.planets.length}`);
  setText('hud-seeds', String(state.seedsHeld));
  setText('hud-seeds-max', ` / ${pl.seedsRequired}`);
  setText('hud-time', fmtTime(state.time));
  for (let i = 0; i < 3; i += 1) {
    const dot = $(`hud-dot-${i}`);
    if (dot) dot.classList.toggle('on', state.planets[i].bloomed);
  }
  let hint;
  if (state.transit) hint = '빛뿌리 다리를 타고 날아가는 중…';
  else if (state.prompt === 'need-seeds') hint = `마른 별씨앗이 ${Math.max(0, pl.seedsRequired - state.seedsHeld)}개 더 필요해요`;
  else if (state.prompt === 'orbit') hint = 'E · 빛뿌리 다리로 궤도 도약';
  else if (state.prompt === 'orbit-dwell') hint = '중력 도약 링이 별빛을 모으는 중…';
  else if (!pl.bloomed) hint = state.seedsHeld > 0 ? '씨앗 구덩이에 심어 정원을 깨우세요' : '마른 별씨앗을 찾아 모으세요';
  else if (pl.ring) hint = '빛뿌리 다리 끝 · 중력 도약 링으로 가세요';
  else hint = '정원이 모두 깨어났어요!';
  setText('hud-hint', hint);
  $('hud-seeds-box').classList.toggle('full', state.seedsHeld >= pl.seedsRequired && !pl.bloomed);
}

function updateFlash() {
  const f = renderer ? renderer.flash : 0;
  const el = $('flash');
  el.style.opacity = (f * (reducedMotion ? 0.15 : 0.5)).toFixed(3);
}

// ---------------------------------------------------------------------------------------------
// Sound toggles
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
    renderer.trail.points.length = 0;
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
  if (resetPlanet(state, ev)) {
    renderer.handleEvents(ev, state);
    audio.sfx.reset();
    accumulator = 0;
  }
}

function onVictory() {
  if (victoryShown) return;
  victoryShown = true;
  $('victory-time').textContent = fmtTime(state.time);
  $('victory-seeds').textContent = `${state.stats.seedsCollected} / ${TOTAL_SEEDS}`;
  $('victory-jumps').textContent = String(state.stats.jumps);
  $('victory-double').textContent = String(state.stats.doubleJumps);
  $('victory-orbit').textContent = String(state.stats.orbitJumps);
  setScreen('victory');
}

// ---------------------------------------------------------------------------------------------
// Events → audio
// ---------------------------------------------------------------------------------------------
function handleAudioEvents(events) {
  for (const e of events) {
    switch (e.type) {
      case 'footstep':
        audio.sfx.footstep(e.planet);
        break;
      case 'jump':
        audio.sfx.jump(e.planet ?? state.planetIndex);
        counters.jumps += 1;
        break;
      case 'double-jump':
        audio.sfx.doubleJump(state.planetIndex);
        counters.doubleJumps += 1;
        break;
      case 'land':
        audio.sfx.land(e.planet ?? state.planetIndex, e.impact || 4);
        break;
      case 'seed-collect':
        audio.sfx.seed();
        counters.seedCollect += 1;
        break;
      case 'bloom':
        audio.sfx.bloom(e.planet);
        counters.bloom += 1;
        break;
      case 'orbit-start':
        audio.sfx.orbitStart(e.from);
        counters.orbitStart += 1;
        break;
      case 'orbit-land':
        audio.sfx.orbitLand(e.planet);
        counters.orbitLand += 1;
        break;
      case 'victory':
        audio.sfx.victory();
        counters.victory += 1;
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
// QA hook (window.TinyOrbit) — same idea as window.Emberfall in EMBERFALL.
// ---------------------------------------------------------------------------------------------
function installQaHooks() {
  window.TinyOrbit = {
    info() {
      const pl = state.planets[state.planetIndex];
      return {
        screen,
        gameState: state.state,
        planet: state.planetIndex,
        planetName: pl.name,
        bloomed: state.bloomedCount,
        seedsHeld: state.seedsHeld,
        grounded: state.player.grounded,
        isTransit: !!state.transit,
        transitT: state.transit ? Math.round(state.transit.t * 1000) / 1000 : 0,
        prompt: state.prompt,
        time: Math.round(state.time * 100) / 100,
        fps,
        autopilot,
        timeScale,
        gardener: renderer ? renderer.gardenerSource : null,
        renderer: renderer ? renderer.info() : null,
        counters: { ...counters },
        reducedMotion,
        muted: audio.muted,
        hud: {
          planet: $('hud-planet-name').textContent,
          bloom: $('hud-bloom').textContent,
          seeds: $('hud-seeds').textContent,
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
    resetPlanet: () => doReset(),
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
    placeNear: (kind = 'seed', index = 0) => {
      const pi = state.planetIndex;
      const pl = state.planets[pi];
      const p = state.player;
      let dir = pl.spawnDir;
      let lookDir = pl.seedDirs[0];
      if (kind === 'seed') {
        const seeds = state.seeds.filter((s) => s.planet === pi);
        dir = seeds[Math.min(index, seeds.length - 1)].dir;
        lookDir = pl.planterDir;
      } else if (kind === 'planter') {
        dir = pl.planterDir;
        lookDir = pl.ringDir || pl.seedDirs[0];
      } else if (kind === 'ring') {
        dir = pl.ringDir || pl.planterDir;
        lookDir = pl.ringDir || pl.planterDir;
      } else if (kind === 'orbit-dir') {
        // stand a couple of units short of the seed so the gardener can be seen running to it
        const seeds = state.seeds.filter((s) => s.planet === pi);
        const base = seeds[Math.min(index, seeds.length - 1)].dir;
        dir = V.slerpDir(base, pl.spawnDir, 0.12);
        lookDir = base;
      }
      state.transit = null;
      state.freeze = 0;
      state.slowmo = 0;
      state.ringDwell = 0;
      state.prompt = null;
      state.victoryTimer = 0;
      p.pos = groundPoint(pl, dir);
      p.up = dir;
      p.upSmooth = dir;
      p.vel = [0, 0, 0];
      p.grounded = true;
      p.coyote = P.coyoteTime;
      p.canDoubleJump = true;
      p.jumpBuffer = 0;
      p.airTime = 0;
      p.stride = 0;
      p.squash = 1;
      state.camera.heading = tangentToward(dir, lookDir);
      if (kind === 'orbit-dir') {
        // swing the camera ~54° so the seed sits beside the gardener instead of behind its head
        state.camera.heading = V.norm(V.rotateAroundAxis(state.camera.heading, dir, 0.95));
      }
      state.camera.up = dir;
      return true;
    },
    seedPositions: () => state.seeds.map((s) => ({ id: s.id, status: s.status, pos: s.pos })),
    project: (pos) => (renderer ? renderer.projectToScreen(pos) : null),
    cameraBasis: () => (renderer ? renderer.cameraBasis() : null),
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
    renderer = await createRenderer(canvasEl(), {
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
    jumpBtn: $('tbtn-jump'),
    interactBtn: $('tbtn-interact'),
    onUiAction: handleUi,
  });
  installQaHooks();
  setScreen('title');
  updateFlash();
  lastTime = performance.now();
  requestAnimationFrame(loop);
}

function canvasEl() {
  return $('scene');
}

boot().catch((err) => {
  console.error('TINY ORBIT boot failed:', err);
});
