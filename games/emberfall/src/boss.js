// Boss AI — 재의 문지기, 회혼 (Ash Gatekeeper, Hoehon).
// Pure logic state machine with deterministic attack selection (state.rng).
import { BOSS, ATTACKS, ATTACK_POOLS, VIEW, PRACTICE_TELEGRAPH_SCALE } from './config.js';
import { clamp } from './math.js';
import { resolveBossStrike, spawnShockwave, addTrauma } from './combat.js';

export function createBoss() {
  return {
    x: 920,
    y: VIEW.GROUND_Y,
    hp: BOSS.MAX_HP,
    maxHp: BOSS.MAX_HP,
    posture: 0,
    maxPosture: BOSS.MAX_POSTURE,
    postureDecayDelay: 0,

    phase: 1,
    state: 'intro', // intro | idle | windup | gap | strike | recovery | broken | execution | stagger | phase | dead
    stateTime: 0,

    attackId: null,
    lastAttackId: null,
    beatIndex: 0,
    beats: [],
    recoveryTime: 0,
    idleDuration: 0.6,

    pendingPhase: false,
    invuln: true,
    flash: 0,
    freeze: 0,
    tremble: 0,

    leap: null, // { fromX, toX } while the plunge is airborne
    plungeX: null,

    killedByExecution: false,
  };
}

function approachVal(cur, target, maxDelta) {
  if (cur < target) return Math.min(cur + maxDelta, target);
  if (cur > target) return Math.max(cur - maxDelta, target);
  return target;
}

function decayPosture(b, dt) {
  if (b.postureDecayDelay > 0) {
    b.postureDecayDelay = Math.max(0, b.postureDecayDelay - dt);
    return;
  }
  b.posture = Math.max(0, b.posture - BOSS.POSTURE_DECAY_RATE * dt);
}

function enterIdle(b, state) {
  b.state = 'idle';
  b.stateTime = 0;
  b.attackId = null;
  b.beats = [];
  b.beatIndex = 0;
  b.leap = null;
  const gap =
    state.mode === 'practice'
      ? BOSS.IDLE_GAP.PRACTICE
      : b.phase === 1
        ? BOSS.IDLE_GAP.P1
        : BOSS.IDLE_GAP.P2;
  b.idleDuration = gap[0] + state.rng() * (gap[1] - gap[0]);
}

/** Start a specific attack immediately (used by AI, practice mode, debug hooks and tests). */
export function startBossAttack(state, attackId, events, scale = 1) {
  const b = state.boss;
  const atk = ATTACKS[attackId];
  if (!atk) throw new Error(`unknown attack: ${attackId}`);

  b.attackId = attackId;
  b.lastAttackId = attackId;
  b.beatIndex = 0;
  b.recoveryTime = atk.recovery;
  b.beats = atk.hits.map((h) => ({ ...h, delay: h.delay * scale }));
  b.plungeX = null;
  b.leap = null;

  if (atk.hits[0].kind === 'plunge') {
    b.plungeX = clamp(state.player.x, VIEW.ARENA_LEFT + 220, 1080);
    b.leap = { fromX: b.x, toX: b.plungeX };
  }

  b.state = 'windup';
  b.stateTime = 0;
  b.invuln = false;
  const first = b.beats[0];
  events.push({
    type: 'boss-telegraph',
    attackId,
    beatIndex: 0,
    duration: first.delay,
    kind: first.kind,
    shape: first.shape,
    plungeX: b.plungeX,
    phase: b.phase,
  });
}

function chooseAttack(state) {
  const b = state.boss;
  const pool =
    state.mode === 'practice'
      ? ATTACK_POOLS.practice
      : ATTACK_POOLS[b.phase] || ATTACK_POOLS[1];
  let index = Math.floor(state.rng() * pool.length);
  if (pool[index] === b.lastAttackId && pool.length > 1) {
    // step to a different attack deterministically (never the same pattern twice in a row)
    const offset = 1 + Math.floor(state.rng() * (pool.length - 1));
    index = (index + offset) % pool.length;
  }
  return pool[index];
}

export function startPhaseTransition(state, events) {
  const b = state.boss;
  b.phase = 2;
  b.pendingPhase = false;
  b.invuln = true;
  b.state = 'phase';
  b.stateTime = 0;
  b.attackId = null;
  b.beats = [];
  b.beatIndex = 0;
  b.leap = null;
  b.posture = 0;
  b.postureDecayDelay = 1.2;

  for (const pr of state.projectiles) {
    if (pr.team === 'boss') pr.alive = false;
  }

  addTrauma(state, 0.7);
  state.flash = Math.max(state.flash, 0.5);
  state.flashColor = '#ff3a1c';
  state.flashTint = 'ember';
  events.push({ type: 'phase-2', x: b.x, y: b.y - 150 });
}

/**
 * Advance the boss by dt (combat time). Caller skips this while `boss.freeze > 0`
 * or while an execution cut-in is active.
 */
export function updateBoss(b, state, dt, events) {
  const p = state.player;
  b.flash = Math.max(0, b.flash - dt);
  b.tremble = Math.max(0, b.tremble - dt);
  b.stateTime += dt;

  switch (b.state) {
    case 'intro': {
      b.invuln = true;
      if (b.stateTime >= BOSS.INTRO_TIME - 1e-9) enterIdle(b, state);
      break;
    }

    case 'idle': {
      b.invuln = false;
      if (b.pendingPhase) {
        startPhaseTransition(state, events);
        break;
      }
      const targetX = clamp(p.x + BOSS.ENGAGE_DISTANCE, 640, 1120);
      const speed =
        state.mode === 'practice'
          ? BOSS.MOVE_SPEED.PRACTICE
          : b.phase === 1
            ? BOSS.MOVE_SPEED.P1
            : BOSS.MOVE_SPEED.P2;
      if (Math.abs(targetX - b.x) > 4) b.x = approachVal(b.x, targetX, speed * dt);
      decayPosture(b, dt);

      if (b.stateTime >= b.idleDuration - 1e-9) {
        if (b.pendingPhase) {
          startPhaseTransition(state, events);
        } else {
          const scale = state.mode === 'practice' ? PRACTICE_TELEGRAPH_SCALE : 1;
          startBossAttack(state, chooseAttack(state), events, scale);
        }
      }
      break;
    }

    case 'windup':
    case 'gap': {
      decayPosture(b, dt);
      const beat = b.beats[b.beatIndex];
      if (!beat) {
        b.state = 'recovery';
        b.stateTime = 0;
        b.recoveryTime = 0.6;
        break;
      }
      // leap tracking for the plunge (renderer interpolates x from fromX to toX)
      if (b.leap) {
        const u = Math.min(1, b.stateTime / beat.delay);
        b.x = b.leap.fromX + (b.leap.toX - b.leap.fromX) * u;
      }

      if (b.stateTime >= beat.delay - 1e-9) {
        let res;
        if (beat.kind === 'slam') {
          spawnShockwave(state, b.x - 96, events);
          res = { result: 'slam' };
        } else if (beat.kind === 'plunge') {
          const landX = Math.max(b.plungeX ?? b.x, p.x + BOSS.MIN_PLAYER_GAP);
          b.x = landX;
          b.plungeX = landX;
          b.leap = null;
          res = resolveBossStrike(state, beat, events);
          addTrauma(state, 0.5);
        } else {
          res = resolveBossStrike(state, beat, events);
        }

        events.push({
          type: 'boss-strike',
          attackId: b.attackId,
          beatIndex: b.beatIndex,
          kind: beat.kind,
          shape: beat.shape,
          result: res.result,
          x: b.x,
          y: b.y,
          plungeX: b.plungeX,
        });

        // A posture break (triggered by a parry inside resolveBossStrike) interrupts the pattern.
        if (b.state !== 'windup' && b.state !== 'gap') break;

        b.state = 'strike';
        b.stateTime = 0;
      }
      break;
    }

    case 'strike': {
      decayPosture(b, dt);
      if (b.stateTime >= 0.1 - 1e-9) {
        if (b.beatIndex + 1 < b.beats.length) {
          b.beatIndex += 1;
          b.state = 'gap';
          b.stateTime = 0;
          const next = b.beats[b.beatIndex];
          events.push({
            type: 'boss-telegraph',
            attackId: b.attackId,
            beatIndex: b.beatIndex,
            duration: next.delay,
            kind: next.kind,
            shape: next.shape,
            phase: b.phase,
          });
        } else {
          b.state = 'recovery';
          b.stateTime = 0;
        }
      }
      break;
    }

    case 'recovery': {
      decayPosture(b, dt);
      if (b.stateTime >= b.recoveryTime - 1e-9) {
        if (b.pendingPhase) startPhaseTransition(state, events);
        else enterIdle(b, state);
      }
      break;
    }

    case 'broken':
      // sim starts the execution once stateTime >= BOSS.BROKEN_TIME
      break;

    case 'execution':
      // sim owns the real-time cut-in clock (state.execution)
      break;

    case 'stagger': {
      if (b.stateTime >= BOSS.STAGGER_TIME - 1e-9) {
        b.invuln = false;
        if (b.pendingPhase) startPhaseTransition(state, events);
        else enterIdle(b, state);
      }
      break;
    }

    case 'phase': {
      b.invuln = true;
      if (b.stateTime >= BOSS.PHASE_TRANSITION_TIME - 1e-9) {
        b.invuln = false;
        enterIdle(b, state);
      }
      break;
    }

    case 'dead':
    default:
      break;
  }
}
