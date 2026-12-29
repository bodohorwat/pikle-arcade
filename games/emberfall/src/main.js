// Bootstrap: asset loading, DOM overlays, engine wiring, touch controls, QA hooks.
import { loadAssets } from './assets.js';
import { Input } from './input.js';
import { AudioEngine } from './audio.js';
import { FX } from './particles.js';
import { Renderer } from './renderer.js';
import { Engine } from './engine.js';
import { formatTime } from './math.js';

const $ = (id) => document.getElementById(id);

function isCoarsePointer() {
  return (
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
    (typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0)
  );
}

async function boot() {
  const loadingFill = $('loading-fill');
  const assets = await loadAssets((done, total) => {
    if (loadingFill) loadingFill.style.width = `${Math.round((done / total) * 100)}%`;
  });

  const canvas = $('game');
  const input = new Input();
  const audio = new AudioEngine();
  const fx = new FX();
  const renderer = new Renderer(canvas, assets);

  const settings = { muted: false, reducedMotion: false };
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) settings.reducedMotion = true;
    const m = localStorage.getItem('emberfall.muted');
    const r = localStorage.getItem('emberfall.reducedMotion');
    if (m === '1') settings.muted = true;
    if (r !== null) settings.reducedMotion = r === '1';
  } catch (err) {
    /* storage unavailable — defaults */
  }

  let touchUI = isCoarsePointer();
  let engine = null;

  // ---------------- overlay state ----------------
  function fillResult(outcome, result) {
    const win = outcome === 'victory';
    $('result-kicker').textContent = win ? '전투 종료 — 승리' : '전투 종료 — 패배';
    const title = $('result-title');
    title.textContent = win ? '승리' : '패배';
    title.className = win ? 'win' : 'lose';
    $('result-sub').textContent = win
      ? '재의 왕관이 불씨 앞에 무너졌다.'
      : '불씨가 꺼졌다. 호흡을 고르고 다시 일어서라.';
    $('stat-time').textContent = formatTime(result.time);
    $('stat-rate').textContent = `${Math.round(result.parryRate * 100)}% (${result.parries}/${result.strikesResolved})`;
    $('stat-perfect').textContent = `${result.perfectParries}회`;
    $('stat-combo').textContent = `${result.maxCombo}연격`;
    $('stat-exec').textContent = `${result.executions}회`;
    $('stat-hits').textContent = `${result.hitsTaken}회`;
  }

  function refreshOverlays() {
    const name = engine ? engine.gameState : 'title';
    $('title-screen').classList.toggle('hidden', name !== 'title');
    $('pause-screen').classList.toggle('hidden', name !== 'paused');
    const showResult = name === 'victory' || name === 'defeat';
    $('result-screen').classList.toggle('hidden', !showResult);
    const playingOrPaused = name === 'playing' || name === 'paused';
    $('touch-controls').classList.toggle('hidden', !(touchUI && playingOrPaused));
    const portrait = window.innerHeight > window.innerWidth;
    $('rotate-hint').classList.toggle('hidden', !(touchUI && playingOrPaused && portrait));
    document.body.dataset.state = name;
    document.body.classList.toggle('touch-ui', touchUI);
  }

  function handleState(name, result) {
    if ((name === 'victory' || name === 'defeat') && result) fillResult(name, result);
    if (name === 'paused' && engine) {
      $('pause-sub').textContent = engine.mode === 'practice' ? '연습 모드 · 호흡을 고르는 중…' : '호흡을 고르는 중…';
    }
    refreshOverlays();
  }

  engine = new Engine({ canvas, assets, input, audio, renderer, fx, onStateChange: handleState });
  engine.setReducedMotion(settings.reducedMotion);
  engine.setShowTouch(touchUI);

  // ---------------- audio unlock ----------------
  input.onGesture = () => audio.unlock();
  window.addEventListener('pointerdown', () => audio.unlock(), { passive: true });
  audio.setMuted(settings.muted);

  // ---------------- toggles ----------------
  function syncToggleLabels() {
    const soundLabel = settings.muted ? '소리 · 꺼짐' : '소리 · 켜짐';
    const motionLabel = settings.reducedMotion ? '모션 · 줄이기' : '모션 · 기본';
    for (const id of ['btn-sound', 'btn-sound2']) {
      const el = $(id);
      if (el) el.textContent = soundLabel;
    }
    for (const id of ['btn-motion', 'btn-motion2']) {
      const el = $(id);
      if (el) el.textContent = motionLabel;
    }
  }
  function setMuted(muted) {
    settings.muted = !!muted;
    audio.setMuted(settings.muted);
    try {
      localStorage.setItem('emberfall.muted', settings.muted ? '1' : '0');
    } catch (err) {
      /* ignore */
    }
    syncToggleLabels();
  }
  function setReducedMotion(reduced) {
    settings.reducedMotion = !!reduced;
    engine.setReducedMotion(settings.reducedMotion);
    try {
      localStorage.setItem('emberfall.reducedMotion', settings.reducedMotion ? '1' : '0');
    } catch (err) {
      /* ignore */
    }
    syncToggleLabels();
  }
  syncToggleLabels();

  // ---------------- actions ----------------
  function startGame(mode) {
    audio.unlock();
    audio.uiConfirm();
    engine.startGame(mode);
  }
  function retry() {
    startGame(engine.mode || 'game');
  }
  function toTitle() {
    audio.uiClick();
    engine.toTitle();
  }
  function toggleSound() {
    audio.unlock();
    setMuted(!settings.muted);
    audio.uiClick();
  }
  function toggleMotion() {
    setReducedMotion(!settings.reducedMotion);
    audio.uiClick();
  }

  const bind = (id, fn) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      el.blur();
      fn();
    });
  };
  bind('btn-start', () => startGame('game'));
  bind('btn-practice', () => startGame('practice'));
  bind('btn-sound', toggleSound);
  bind('btn-motion', toggleMotion);
  bind('btn-sound2', toggleSound);
  bind('btn-motion2', toggleMotion);
  bind('btn-resume', () => {
    audio.uiClick();
    engine.resume();
  });
  bind('btn-restart', () => startGame(engine.mode || 'game'));
  bind('btn-pause-title', toTitle);
  bind('btn-retry', retry);
  bind('btn-result-title', toTitle);
  bind('btn-pause', () => engine.togglePause());

  // ---------------- touch buttons ----------------
  document.querySelectorAll('.tbtn[data-action]').forEach((btn) => {
    const action = btn.dataset.action;
    const down = (ev) => {
      ev.preventDefault();
      btn.classList.add('down');
      input.setVirtual(action, true);
    };
    const up = (ev) => {
      ev.preventDefault();
      btn.classList.remove('down');
      input.setVirtual(action, false);
    };
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('pointerleave', up);
    btn.addEventListener('contextmenu', (ev) => ev.preventDefault());
  });

  // first real touch also enables the on-screen buttons (hybrid devices)
  window.addEventListener(
    'touchstart',
    () => {
      if (!touchUI) {
        touchUI = true;
        engine.setShowTouch(true);
        refreshOverlays();
      }
    },
    { passive: true, once: true },
  );

  // ---------------- UI keyboard ----------------
  window.addEventListener('keydown', (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.repeat) return;
    const name = engine.gameState;
    if (ev.code === 'Escape' || ev.code === 'KeyP') {
      if (name === 'playing' || name === 'paused') {
        ev.preventDefault();
        engine.togglePause();
        audio.uiClick();
      }
      return;
    }
    if (ev.code === 'Enter' || ev.code === 'NumpadEnter') {
      if (name === 'title') {
        ev.preventDefault();
        startGame('game');
      } else if (name === 'paused') {
        ev.preventDefault();
        engine.resume();
      } else if (name === 'victory' || name === 'defeat') {
        ev.preventDefault();
        retry();
      }
      return;
    }
    if (ev.code === 'KeyM') {
      toggleSound();
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && engine.gameState === 'playing') engine.pause();
  });
  window.addEventListener('resize', refreshOverlays);
  window.addEventListener('orientationchange', () => window.setTimeout(refreshOverlays, 120));

  // ---------------- go ----------------
  $('loading').classList.add('hidden');
  refreshOverlays();
  engine.start();

  // QA / Playwright hooks (safe, read-only except explicit debug actions)
  window.Emberfall = {
    engine,
    input,
    audio,
    fx,
    renderer,
    start: (mode = 'game') => startGame(mode),
    info: () => engine.debugInfo(),
    state: () => engine.state,
    attack: (id) => engine.debugAttack(id),
    setBoss: (o) => engine.debugSetBoss(o),
    skipIntro: () => engine.debugSkipIntro(),
    holdFrame: (v) => engine.debugHold(v),
    hold: (action, down) => input.setVirtual(action, down),
    tap: (action) => input.tap(action, 60),
    pause: () => engine.pause(),
    resume: () => engine.resume(),
    title: () => engine.toTitle(),
    setMuted: (v) => setMuted(v),
    setReducedMotion: (v) => setReducedMotion(v),
  };
}

boot().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('EMBERFALL boot failed', err);
  const loading = document.getElementById('loading');
  if (loading) {
    loading.innerHTML =
      '<div class="loading-box"><div class="loading-title">EMBERFALL</div><div class="loading-sub">불을 지피지 못했습니다 — 다시 불러와 주세요.</div></div>';
  }
});
