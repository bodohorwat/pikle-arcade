// Combat resolution: parry / guard / hit, posture, execution, projectiles.
// Pure logic (no DOM), deterministic, unit-tested in tests/*.test.mjs.
import { PLAYER, BOSS, VIEW, COMBO_WINDOW } from './config.js';
import { clamp, overlap } from './math.js';

const EPS = 1e-9;

// ---------------------------------------------------------------------------
// Small state helpers
// ---------------------------------------------------------------------------
export function addTrauma(state, amount) {
  state.trauma = Math.min(1, state.trauma + amount);
}

export function freezeBoth(state, seconds) {
  if (seconds <= 0) return;
  state.freeze = Math.max(state.freeze, seconds);
  state.player.freeze = Math.max(state.player.freeze, seconds);
  state.boss.freeze = Math.max(state.boss.freeze, seconds);
}

export function bumpCombo(state, events) {
  state.combo.count += 1;
  state.combo.timer = COMBO_WINDOW;
  if (state.combo.count > state.combo.max) state.combo.max = state.combo.count;
  if (state.combo.count >= 2) events.push({ type: 'combo', count: state.combo.count });
}

export function resetCombo(state) {
  state.combo.count = 0;
  state.combo.timer = 0;
}

function bossTargetable(b) {
  return !b.invuln && !['broken', 'execution', 'phase', 'dead', 'intro'].includes(b.state);
}

// ---------------------------------------------------------------------------
// Boss damage & posture
// ---------------------------------------------------------------------------
export function addPosture(state, amount, events) {
  const b = state.boss;
  if (!bossTargetable(b)) return;
  b.posture = Math.min(b.maxPosture, b.posture + amount);
  b.postureDecayDelay = BOSS.POSTURE_DECAY_DELAY;
  if (b.posture >= b.maxPosture) {
    b.posture = b.maxPosture;
    triggerBreak(state, events);
  }
}

export function triggerBreak(state, events) {
  const b = state.boss;
  b.state = 'broken';
  b.stateTime = 0;
  b.attackId = null;
  b.beats = [];
  b.leap = null;
  b.invuln = true;
  freezeBoth(state, BOSS.HITSTOP.BREAK);
  addTrauma(state, 0.5);
  state.flash = Math.max(state.flash, 0.35);
  state.flashColor = '#ffe9c4';
  state.flashTint = 'white';
  events.push({ type: 'posture-break', x: b.x, y: b.y - 130, posture: b.posture });
}

/**
 * Apply damage (and optional posture) to the boss.
 * Returns true when the hit landed (boss was targetable).
 */
export function damageBoss(state, amount, postureGain, meta, events) {
  const b = state.boss;
  if (!bossTargetable(b)) return false;

  if (state.mode === 'practice') {
    b.hp = b.maxHp; // practice: HP locked, only posture / execution drills
  } else {
    b.hp = Math.max(0, b.hp - amount);
  }
  state.stats.damageDealt += amount;
  b.flash = 0.09;
  b.tremble = 0.06;

  if (state.mode !== 'practice') {
    if (b.hp <= 0) {
      killBoss(state, events, meta);
      return true;
    }
    if (b.phase === 1 && b.pendingPhase !== true && b.hp <= b.maxHp * BOSS.PHASE2_THRESHOLD) {
      b.pendingPhase = true;
      events.push({ type: 'phase-imminent', x: b.x, y: b.y - 150 });
    }
  }
  if (postureGain > 0) addPosture(state, postureGain, events);
  return true;
}

export function killBoss(state, events, meta) {
  const b = state.boss;
  if (b.state === 'dead') return;
  b.hp = 0;
  b.state = 'dead';
  b.stateTime = 0;
  b.invuln = true;
  b.pendingPhase = false;
  b.beats = [];
  b.attackId = null;
  b.leap = null;
  state.pendingResult = 'victory';
  state.outcomeTimer = 0;
  state.slowmo = Math.max(state.slowmo, 1.0);
  state.slowmoScale = 0.28;
  addTrauma(state, 0.9);
  state.flash = Math.max(state.flash, 0.6);
  state.flashColor = '#fff1d6';
  state.flashTint = 'white';
  events.push({ type: 'boss-death', x: b.x, y: b.y - 120, meta: meta ? meta.kind : null });
}

// ---------------------------------------------------------------------------
// Execution (posture break punishment)
// ---------------------------------------------------------------------------
export function startExecution(state, events) {
  const b = state.boss;
  const p = state.player;
  b.state = 'execution';
  b.stateTime = 0;
  b.invuln = true;
  b.attackId = null;
  b.beats = [];
  b.leap = null;

  state.execution = { t: 0, duration: BOSS.EXECUTION_DURATION, damageApplied: true };
  state.slowmo = Math.max(state.slowmo, BOSS.EXECUTION_SLOWMO.TIME);
  state.slowmoScale = BOSS.EXECUTION_SLOWMO.SCALE;

  p.cutin = true;
  p.state = 'cutin';
  p.stateTime = 0;
  p.vx = 0;
  p.guarding = false;
  p.parryTimer = 0;
  p.invuln = Math.max(p.invuln, BOSS.EXECUTION_DURATION + 0.4);

  let damage = 0;
  if (state.mode !== 'practice') {
    damage = Math.min(BOSS.EXECUTION_DAMAGE, b.hp);
    b.hp = Math.max(0, b.hp - BOSS.EXECUTION_DAMAGE);
    state.stats.damageDealt += BOSS.EXECUTION_DAMAGE;
    if (b.hp <= 0) b.killedByExecution = true;
    else if (b.phase === 1 && b.hp <= b.maxHp * BOSS.PHASE2_THRESHOLD) b.pendingPhase = true;
  }
  state.stats.executions += 1;
  addTrauma(state, 0.8);
  state.flash = Math.max(state.flash, 0.5);
  state.flashColor = '#fff3d9';
  events.push({ type: 'execution-start', x: b.x, y: b.y - 150, damage: BOSS.EXECUTION_DAMAGE, applied: damage });
}

export function endExecution(state, events) {
  const b = state.boss;
  const p = state.player;
  state.execution = null;
  p.cutin = false;
  p.state = 'idle';
  p.stateTime = 0;
  p.parryLock = 0;
  events.push({ type: 'execution-end', x: b.x, y: b.y - 140 });
  if (state.mode !== 'practice' && b.hp <= 0) {
    killBoss(state, events, { kind: 'execution' });
    return;
  }
  b.state = 'stagger';
  b.stateTime = 0;
  b.invuln = true;
  b.posture = 0;
  b.postureDecayDelay = 1.0;
  b.killedByExecution = false;
}

// ---------------------------------------------------------------------------
// Boss strikes vs player
// ---------------------------------------------------------------------------
export function resolveBossStrike(state, hit, events) {
  const p = state.player;
  const b = state.boss;
  if (p.dead) return { result: 'none' };

  let inRange;
  if (hit.kind === 'melee') inRange = p.x >= b.x - hit.reach && p.x <= b.x + BOSS.HURTBOX_FRONT;
  else if (hit.kind === 'plunge') inRange = Math.abs(p.x - (b.plungeX ?? b.x)) <= hit.radius;
  else if (hit.kind === 'wave') inRange = true; // the wave already passed its own overlap test
  else return { result: 'slam' };

  if (!inRange) {
    events.push({ type: 'whiff', kind: hit.kind, shape: hit.shape, attackId: b.attackId });
    return { result: 'whiff' };
  }

  // Dash i-frames / post-hit invulnerability.
  if (p.invuln > 0) {
    events.push({ type: 'dodged', kind: hit.kind, shape: hit.shape, attackId: b.attackId });
    return { result: 'dodged' };
  }

  // Active parry window?
  if (p.state === 'parry' && p.parryTimer > 0) {
    const perfect = p.parryElapsed <= PLAYER.PARRY.PERFECT_WINDOW + EPS;
    return onParry(state, hit, perfect, events);
  }
  if (p.state === 'guard') {
    return onGuard(state, hit, events);
  }
  return onPlayerHit(state, hit, events);
}

function onParry(state, hit, perfect, events) {
  const p = state.player;
  const b = state.boss;
  const cfg = perfect
    ? {
        posture: BOSS.PARRY_POSTURE.PERFECT,
        reflect: BOSS.REFLECT.PERFECT,
        hitstop: BOSS.HITSTOP.PERFECT,
        trauma: 0.55,
        flash: 0.62,
      }
    : {
        posture: BOSS.PARRY_POSTURE.NORMAL,
        reflect: BOSS.REFLECT.NORMAL,
        hitstop: BOSS.HITSTOP.NORMAL,
        trauma: 0.3,
        flash: 0.26,
      };

  state.stats.parries += 1;
  if (perfect) state.stats.perfectParries += 1;
  state.stats.strikesResolved += 1;
  bumpCombo(state, events);

  p.state = 'idle';
  p.stateTime = 0;
  p.parryTimer = 0;
  p.parryElapsed = 0;
  p.parryLock = PLAYER.PARRY.SUCCESS_LOCK;
  p.guarding = false;
  p.invuln = Math.max(p.invuln, 0.25); // brief safety net after a successful parry
  p.vx = -p.facing * 90;

  const cx = Math.min(p.x + 46, b.x - 66);
  const cy = p.y - 76;

  freezeBoth(state, cfg.hitstop);
  addTrauma(state, cfg.trauma);
  state.flash = Math.max(state.flash, cfg.flash);
  state.flashColor = perfect ? '#fff3d9' : '#ffd9a8';
  state.flashTint = perfect ? 'white' : 'ember';

  state.projectiles.push({
    team: 'player',
    kind: 'reflect',
    x: p.x + p.facing * 46,
    y: p.y - 78,
    vx: p.facing * cfg.reflect.SPEED,
    radius: 22,
    damage: cfg.reflect.DAMAGE,
    posture: cfg.reflect.POSTURE,
    perfect,
    alive: true,
    age: 0,
  });

  addPosture(state, cfg.posture, events);

  events.push({
    type: 'parry',
    perfect,
    x: cx,
    y: cy,
    hitKind: hit.kind,
    shape: hit.shape,
    attackId: b.attackId ?? null,
    posture: cfg.posture,
    hitstop: cfg.hitstop,
  });
  return { result: perfect ? 'perfect-parry' : 'parry' };
}

function onGuard(state, hit, events) {
  const p = state.player;
  const b = state.boss;

  state.stats.guards += 1;
  state.stats.strikesResolved += 1;
  resetCombo(state);

  const dmg = state.mode === 'practice' ? 0 : Math.max(1, Math.round(hit.damage * PLAYER.PARRY.GUARD_RATIO));
  p.hp = Math.max(0, p.hp - dmg);
  p.vx = -p.facing * 240;
  p.x += -p.facing * PLAYER.PARRY.GUARD_PUSH * 0.5;
  p.invuln = Math.max(p.invuln, PLAYER.PARRY.GUARD_IFRAME);
  p.flash = 0.05;

  freezeBoth(state, BOSS.HITSTOP.GUARD);
  addTrauma(state, 0.2);
  state.flash = Math.max(state.flash, 0.14);
  state.flashColor = '#d8d2c4';
  state.flashTint = 'white';

  events.push({ type: 'guard', x: p.x + p.facing * 34, y: p.y - 72, damage: dmg, attackId: b.attackId ?? null });
  return { result: 'guard' };
}

function onPlayerHit(state, hit, events) {
  const p = state.player;
  const b = state.boss;

  state.stats.hitsTaken += 1;
  state.stats.strikesResolved += 1;
  if (hit.kind === 'wave') state.stats.waveHits += 1;
  resetCombo(state);

  const dmg = state.mode === 'practice' ? 0 : hit.damage;
  p.hp = Math.max(0, p.hp - dmg);
  p.flash = 0.12;
  p.hitstun = PLAYER.HITSTUN;
  p.state = 'hit';
  p.stateTime = 0;
  p.guarding = false;
  p.parryTimer = 0;
  p.invuln = PLAYER.INVULN_AFTER_HIT;
  p.vx = (p.x < b.x ? -1 : 1) * PLAYER.HIT_KNOCKBACK;
  if (p.grounded) {
    p.vy = PLAYER.HIT_POP;
    p.grounded = false;
  }

  freezeBoth(state, BOSS.HITSTOP.PLAYER_HIT);
  addTrauma(state, 0.45);
  state.flash = Math.max(state.flash, 0.2);
  state.flashColor = '#ff4a2a';
  state.flashTint = 'ember';

  events.push({ type: 'hit-taken', x: p.x, y: p.y - 86, damage: dmg, hp: p.hp, kind: hit.kind, attackId: b.attackId ?? null });

  if (p.hp <= 0 && state.mode !== 'practice') {
    p.dead = true;
    p.state = 'dead';
    p.stateTime = 0;
    state.pendingResult = 'defeat';
    state.outcomeTimer = 0;
    state.slowmo = Math.max(state.slowmo, 0.9);
    state.slowmoScale = 0.3;
    events.push({ type: 'player-death', x: p.x, y: p.y - 60 });
  }
  return { result: 'hit' };
}

// ---------------------------------------------------------------------------
// Player melee vs boss
// ---------------------------------------------------------------------------
export function resolvePlayerMelee(state, events) {
  const p = state.player;
  const b = state.boss;
  if (p.state !== 'light' && p.state !== 'heavy') return false;
  if (p.attackHit) return false;

  const cfg = p.state === 'light' ? PLAYER.LIGHT : PLAYER.HEAVY;
  const frames = p.stateTime * 60;
  if (frames < cfg.ACTIVE_START - 1e-6 || frames > cfg.ACTIVE_END + 1e-6) return false;

  const ax0 = p.x + p.facing * 8 - 14;
  const ax1 = p.x + p.facing * cfg.REACH;
  const x0 = Math.min(ax0, ax1);
  const x1 = Math.max(ax0, ax1);
  const y0 = p.y - 152;
  const y1 = p.y + 4;

  const bx0 = b.x - BOSS.HURTBOX.halfW;
  const bx1 = b.x + BOSS.HURTBOX.halfW;
  const by0 = b.y - BOSS.HURTBOX.height;
  const by1 = b.y;

  if (!overlap(x0, y0, x1, y1, bx0, by0, bx1, by1)) return false;
  p.attackHit = true;

  const heavy = p.state === 'heavy';
  const landed = damageBoss(state, cfg.DAMAGE, cfg.POSTURE, { kind: p.state }, events);
  if (!landed) {
    events.push({ type: 'hit-blocked', x: (x1 + bx0) / 2, y: p.y - 96 });
    return false;
  }

  bumpCombo(state, events);
  freezeBoth(state, cfg.HITSTOP_FRAMES / 60);
  addTrauma(state, cfg.TRAUMA);
  state.flash = Math.max(state.flash, heavy ? 0.18 : 0.08);
  state.flashColor = '#ffe6bd';
  state.flashTint = 'white';

  const hx = Math.min(p.x + p.facing * (heavy ? 130 : 104), b.x - 40);
  const hy = p.y - (heavy ? 104 : 112);
  events.push({
    type: 'hit-boss',
    heavy,
    damage: cfg.DAMAGE,
    posture: cfg.POSTURE,
    x: hx,
    y: hy,
    hp: b.hp,
    attack: p.state,
  });
  return true;
}

// ---------------------------------------------------------------------------
// Projectiles: boss shockwaves (jump / parry / guard) and reflected embers
// ---------------------------------------------------------------------------
export function spawnShockwave(state, x, events) {
  state.projectiles.push({
    team: 'boss',
    kind: 'wave',
    x,
    y: VIEW.GROUND_Y,
    vx: -BOSS.WAVE.SPEED,
    halfW: BOSS.WAVE.HALF_W,
    damage: BOSS.WAVE.DAMAGE,
    alive: true,
    age: 0,
  });
  events.push({ type: 'shockwave', x, dir: -1 });
}

export function updateProjectiles(state, dt, events) {
  const p = state.player;
  const b = state.boss;
  const list = state.projectiles;

  for (let i = list.length - 1; i >= 0; i--) {
    const pr = list[i];
    if (!pr.alive) {
      list.splice(i, 1);
      continue;
    }
    pr.age = (pr.age || 0) + dt;
    pr.x += pr.vx * dt;

    if (pr.team === 'boss' && pr.kind === 'wave') {
      if (pr.x < VIEW.ARENA_LEFT - 100) {
        list.splice(i, 1);
        continue;
      }
      if (p.dead) continue;
      const near = Math.abs(p.x - pr.x) <= pr.halfW + 16;
      const jumped = p.y <= VIEW.GROUND_Y - BOSS.WAVE.JUMP_CLEAR;
      if (near && !jumped) {
        pr.alive = false;
        resolveBossStrike(state, { kind: 'wave', damage: pr.damage, shape: 'wave' }, events);
      }
      continue;
    }

    if (pr.team === 'player' && pr.kind === 'reflect') {
      if (pr.x > VIEW.ARENA_RIGHT + 100) {
        list.splice(i, 1);
        continue;
      }
      const bx0 = b.x - BOSS.HURTBOX.halfW;
      const bx1 = b.x + BOSS.HURTBOX.halfW;
      if (pr.x >= bx0 && pr.x <= bx1 + 20) {
        pr.alive = false;
        const landed = damageBoss(state, pr.damage, pr.posture, { kind: 'reflect', perfect: pr.perfect }, events);
        if (landed) {
          bumpCombo(state, events);
          freezeBoth(state, BOSS.HITSTOP.REFLECT);
          addTrauma(state, pr.perfect ? 0.26 : 0.16);
          state.flash = Math.max(state.flash, pr.perfect ? 0.12 : 0.06);
          state.flashColor = '#ffe6bd';
          events.push({
            type: 'reflect-hit',
            x: pr.x,
            y: pr.y,
            damage: pr.damage,
            posture: pr.posture,
            perfect: pr.perfect,
            hp: b.hp,
          });
        } else {
          events.push({ type: 'reflect-fizzle', x: pr.x, y: pr.y });
        }
      }
    }
  }

  // Compact consumed projectiles in place (keeps array identity stable).
  for (let j = list.length - 1; j >= 0; j -= 1) {
    if (!list[j].alive) list.splice(j, 1);
  }
}

export function postureRatio(b) {
  return clamp(b.posture / b.maxPosture, 0, 1);
}
