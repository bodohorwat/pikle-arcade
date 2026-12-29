// Player controller — pure logic (no DOM). 60 Hz fixed step, deterministic.
import { PLAYER, INPUT, VIEW, BOSS, STEP } from './config.js';
import { clamp, approach } from './math.js';

/** Store a newly pressed action in the buffer without draining the buffer clock. */
export function bufferPress(p, input) {
  const press = pickPress(input);
  if (press) {
    p.buffer = press;
    p.bufferTime = INPUT.BUFFER_TIME;
  }
}

export function createPlayer() {
  return {
    x: 300,
    y: VIEW.GROUND_Y,
    vx: 0,
    vy: 0,
    facing: 1,
    moveDir: 0,

    hp: PLAYER.MAX_HP,
    maxHp: PLAYER.MAX_HP,

    state: 'idle',
    stateTime: 0,
    grounded: true,
    coyote: 0,
    jumpCut: false,

    buffer: null,
    bufferTime: 0,

    parryTimer: 0,
    parryElapsed: 0,
    parryLock: 0,
    guarding: false,

    dashCd: 0,
    dashDir: 1,
    invuln: 0,
    hitstun: 0,

    freeze: 0,
    flash: 0,
    tremble: 0,
    landTimer: 0,

    attackHit: false,
    swing: 0,
    comboStep: 0,

    dead: false,
    cutin: false,
  };
}

function pickPress(input) {
  if (input.parryPressed) return 'parry';
  if (input.dashPressed) return 'dash';
  if (input.jumpPressed) return 'jump';
  if (input.heavyPressed) return 'heavy';
  if (input.lightPressed) return 'light';
  return null;
}

function clampPlayerX(p, state) {
  const right = Math.max(VIEW.ARENA_LEFT + 1, state.boss.x - BOSS.MIN_PLAYER_GAP);
  p.x = clamp(p.x, VIEW.ARENA_LEFT, right);
}

function applyGravity(p, input, dt) {
  if (p.grounded) return;
  let g = p.vy < 0 && input.jumpHeld ? PLAYER.GRAVITY_RISE : PLAYER.GRAVITY_FALL;
  if (Math.abs(p.vy) < PLAYER.APEX_THRESHOLD) g = Math.min(g, PLAYER.GRAVITY_APEX);
  p.vy = Math.min(PLAYER.MAX_FALL, p.vy + g * dt);
}

function moveAndGround(p, state, dt, events) {
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  if (p.y >= VIEW.GROUND_Y) {
    const wasAir = !p.grounded;
    p.y = VIEW.GROUND_Y;
    p.vy = 0;
    if (wasAir) {
      p.grounded = true;
      p.landTimer = 0.12;
      p.jumpCut = false;
      events.push({ type: 'land', x: p.x });
    }
    p.coyote = INPUT.COYOTE_TIME;
  } else {
    p.grounded = false;
  }
  clampPlayerX(p, state);
}

function startJump(p, events) {
  p.vy = PLAYER.JUMP_VELOCITY;
  p.grounded = false;
  p.coyote = 0;
  p.jumpCut = false;
  p.state = 'air';
  p.stateTime = 0;
  p.buffer = null;
  p.bufferTime = 0;
  events.push({ type: 'jump', x: p.x, y: p.y });
}

function startDash(p, events) {
  p.dashDir = p.moveDir !== 0 ? p.moveDir : p.facing;
  p.state = 'dash';
  p.stateTime = 0;
  p.vx = p.dashDir * PLAYER.DASH.SPEED;
  p.vy = 0;
  p.dashCd = PLAYER.DASH.COOLDOWN;
  p.invuln = Math.max(p.invuln, PLAYER.DASH.IFRAME);
  p.guarding = false;
  p.parryTimer = 0;
  p.buffer = null;
  p.bufferTime = 0;
  events.push({ type: 'dash', x: p.x, y: p.y, dir: p.dashDir });
}

function startParry(p, state, events) {
  p.state = 'parry';
  p.stateTime = 0;
  p.parryTimer = PLAYER.PARRY.WINDOW;
  p.parryElapsed = 0;
  p.guarding = false;
  p.vx *= 0.15;
  p.buffer = null;
  p.bufferTime = 0;
  state.stats.parryAttempts += 1;
  events.push({ type: 'parry-start', x: p.x, y: p.y });
}

function startAttack(p, mode, events) {
  p.state = mode;
  p.stateTime = 0;
  p.attackHit = false;
  p.comboStep += 1;
  p.swing = p.comboStep % 2 === 1 ? 1 : -1;
  p.guarding = false;
  p.parryTimer = 0;
  p.buffer = null;
  p.bufferTime = 0;
  events.push({
    type: mode === 'light' ? 'slash-light' : 'slash-heavy',
    x: p.x,
    y: p.y,
    facing: p.facing,
    swing: p.swing,
  });
}

function executeAction(p, state, input, action, events) {
  switch (action) {
    case 'parry':
      if (p.parryLock > 0 || !p.grounded) return false;
      startParry(p, state, events);
      return true;
    case 'dash':
      if (p.dashCd > 0) return false;
      startDash(p, events);
      return true;
    case 'jump':
      if (!(p.grounded || p.coyote > 0)) return false;
      startJump(p, events);
      return true;
    case 'light':
      startAttack(p, 'light', events);
      return true;
    case 'heavy':
      startAttack(p, 'heavy', events);
      return true;
    default:
      return false;
  }
}

function tryBuffered(p, state, input, events, allowed) {
  if (!p.buffer) return false;
  if (!allowed.includes(p.buffer)) return false;
  return executeAction(p, state, input, p.buffer, events);
}

/**
 * Advance the player by dt (combat time). The caller skips this call while
 * `player.freeze > 0` (hitstop pauses only the fighters, not the input buffer clock).
 */
export function updatePlayer(p, state, input, dt, events) {
  const boss = state.boss;

  p.invuln = Math.max(0, p.invuln - dt);
  p.dashCd = Math.max(0, p.dashCd - dt);
  p.parryLock = Math.max(0, p.parryLock - dt);
  p.flash = Math.max(0, p.flash - dt);
  p.landTimer = Math.max(0, p.landTimer - dt);
  p.stateTime += dt;

  p.facing = boss.x >= p.x ? 1 : -1;
  p.moveDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  // ---- input buffer (flows on the fighter's own clock) ----
  const press = pickPress(input);
  if (press) {
    p.buffer = press;
    p.bufferTime = INPUT.BUFFER_TIME;
  } else if (p.buffer) {
    p.bufferTime -= dt;
    if (p.bufferTime <= 0) {
      p.buffer = null;
      p.bufferTime = 0;
    }
  }

  if (p.dead) {
    p.state = 'dead';
    p.vx = approach(p.vx, 0, 1400 * dt);
    p.vy = Math.min(PLAYER.MAX_FALL, p.vy + PLAYER.GRAVITY_FALL * dt);
    moveAndGround(p, state, dt, events);
    return;
  }

  if (p.cutin) {
    p.vx = 0;
    return;
  }

  // ---- hitstun ----
  if (p.hitstun > 0) {
    if (p.state !== 'hit') {
      p.state = 'hit';
      p.stateTime = 0;
    }
    p.hitstun = Math.max(0, p.hitstun - dt);
    p.vx = approach(p.vx, 0, 1500 * dt);
    applyGravity(p, input, dt);
    moveAndGround(p, state, dt, events);
    if (p.hitstun <= 0) {
      p.state = p.grounded ? 'idle' : 'air';
      p.stateTime = 0;
    }
    return;
  }
  if (p.state === 'hit') {
    p.state = p.grounded ? 'idle' : 'air';
    p.stateTime = 0;
  }

  // ---- state-specific handling ----
  if (p.state === 'dash') {
    p.vx = p.dashDir * PLAYER.DASH.SPEED;
    p.x += p.vx * dt;
    clampPlayerX(p, state);
    if (p.stateTime >= PLAYER.DASH.TIME - 1e-9) {
      p.vx = p.dashDir * PLAYER.MOVE_SPEED * 0.5;
      p.state = p.grounded ? 'idle' : 'air';
      p.stateTime = 0;
    } else if (p.stateTime >= PLAYER.DASH.CANCEL_TIME - 1e-9) {
      tryBuffered(p, state, input, events, ['light', 'heavy', 'jump', 'parry']);
    }
    return;
  }

  if (p.state === 'light' || p.state === 'heavy') {
    const cfg = p.state === 'light' ? PLAYER.LIGHT : PLAYER.HEAVY;
    const frames = p.stateTime * 60;
    if (frames >= cfg.LUNGE_START - 1e-6 && frames <= cfg.LUNGE_END + 1e-6) p.vx = p.facing * cfg.LUNGE;
    else p.vx = approach(p.vx, 0, (p.grounded ? 2600 : 1200) * dt);
    applyGravity(p, input, dt);
    moveAndGround(p, state, dt, events);

    if (frames >= cfg.CANCEL_START - 1e-6) {
      const allowed = ['light', 'heavy', 'dash', 'parry'];
      if (tryBuffered(p, state, input, events, allowed)) return;
    }
    if (p.state === 'light' || p.state === 'heavy') {
      if (p.stateTime >= cfg.FRAMES / 60 - 1e-9) {
        p.state = p.grounded ? 'idle' : 'air';
        p.stateTime = 0;
      }
    }
    return;
  }

  if (p.state === 'parry') {
    p.parryTimer = Math.max(0, p.parryTimer - dt);
    p.parryElapsed += dt;
    p.vx = approach(p.vx, 0, 3600 * dt);
    p.x += p.vx * dt;
    clampPlayerX(p, state);
    if (p.parryTimer <= 0) {
      if (input.parryHeld) {
        p.state = 'guard';
        p.stateTime = 0;
        p.guarding = true;
        events.push({ type: 'guard-start', x: p.x, y: p.y });
      } else {
        p.state = p.grounded ? 'idle' : 'air';
        p.stateTime = 0;
        p.parryLock = PLAYER.PARRY.LOCK;
      }
    }
    return;
  }

  if (p.state === 'guard') {
    p.guarding = true;
    p.vx = approach(p.vx, 0, 3600 * dt);
    p.x += p.vx * dt;
    clampPlayerX(p, state);
    if (!input.parryHeld) {
      p.state = 'idle';
      p.stateTime = 0;
      p.guarding = false;
      p.parryLock = 0.05;
    }
    return;
  }

  // ---- actionable states: idle / run / air ----
  if (!p.grounded) {
    p.coyote = Math.max(0, p.coyote - dt);
    if (input.jumpReleased && p.vy < 0 && !p.jumpCut) {
      p.vy *= PLAYER.JUMP_CUT;
      p.jumpCut = true;
    }
  }

  // Buffered jump fires immediately when grounded / within the coyote window.
  if (p.buffer === 'jump' && (p.grounded || p.coyote > 0)) {
    startJump(p, events);
  } else if (p.buffer) {
    const action = p.buffer;
    if (action === 'parry' || action === 'dash' || action === 'light' || action === 'heavy') {
      if (executeAction(p, state, input, action, events)) return;
    }
  }

  const accel = p.grounded ? PLAYER.GROUND_ACCEL : PLAYER.AIR_ACCEL;
  const friction = p.grounded ? PLAYER.GROUND_FRICTION : PLAYER.AIR_FRICTION;
  if (p.moveDir !== 0) p.vx = approach(p.vx, p.moveDir * PLAYER.MOVE_SPEED, accel * dt);
  else p.vx = approach(p.vx, 0, friction * dt);

  applyGravity(p, input, dt);
  moveAndGround(p, state, dt, events);

  // A jump buffered just before touchdown executes on the landing frame itself.
  if (p.buffer === 'jump' && (p.grounded || p.coyote > 0)) startJump(p, events);

  const next = p.grounded ? (Math.abs(p.vx) > 24 ? 'run' : 'idle') : 'air';
  if (next !== p.state) {
    p.state = next;
    p.stateTime = 0;
  }
}

/** Frames elapsed in the current action (helper for tests/readers). */
export function actionFrames(p) {
  return Math.round(p.stateTime / STEP);
}
