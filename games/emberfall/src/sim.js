// Simulation orchestrator — pure logic (no DOM). Deterministic for a given
// seed + input sequence. The renderer/audio engine consume the emitted events.
import { BOSS, PLAYER, FLASH_DECAY, TRAUMA_DECAY, STEP } from './config.js';
import { mulberry32, clamp } from './math.js';
import { createPlayer, updatePlayer, bufferPress } from './player.js';
import { createBoss, updateBoss } from './boss.js';
import {
  startExecution,
  endExecution,
  resolvePlayerMelee,
  updateProjectiles,
} from './combat.js';

export const DEFAULT_SEED = 20261229;

export function createGame(mode = 'game', seed = DEFAULT_SEED) {
  return {
    mode,
    seed,
    rng: mulberry32(seed),
    time: 0,

    player: createPlayer(),
    boss: createBoss(),
    projectiles: [],

    combo: { count: 0, max: 0, timer: 0 },
    stats: {
      parries: 0,
      perfectParries: 0,
      guards: 0,
      hitsTaken: 0,
      waveHits: 0,
      strikesResolved: 0,
      damageDealt: 0,
      executions: 0,
      parryAttempts: 0,
    },

    freeze: 0,
    trauma: 0,
    flash: 0,
    flashColor: '#fff3d9',
    flashTint: 'white',

    slowmo: 0,
    slowmoScale: 1,
    execution: null,
    phaseFx: 0,

    hintTimer: mode === 'game' ? 8 : 0,

    pendingResult: null,
    outcomeTimer: 0,
    result: null,
  };
}

export function normalizeInput(input) {
  const i = input || {};
  return {
    left: !!i.left,
    right: !!i.right,
    jumpPressed: !!i.jumpPressed,
    jumpHeld: !!(i.jumpHeld || i.jumpPressed),
    jumpReleased: !!i.jumpReleased,
    lightPressed: !!i.lightPressed,
    heavyPressed: !!i.heavyPressed,
    parryPressed: !!i.parryPressed,
    parryHeld: !!(i.parryHeld || i.parryPressed),
    dashPressed: !!i.dashPressed,
  };
}

function finishResult(state, events) {
  const outcome = state.pendingResult;
  const s = state.stats;
  const parryRate = s.strikesResolved > 0 ? s.parries / s.strikesResolved : 0;
  state.result = {
    outcome,
    mode: state.mode,
    time: state.time,
    parryRate,
    parries: s.parries,
    perfectParries: s.perfectParries,
    guards: s.guards,
    hitsTaken: s.hitsTaken,
    strikesResolved: s.strikesResolved,
    maxCombo: state.combo.max,
    damageDealt: s.damageDealt,
    executions: s.executions,
    parryAttempts: s.parryAttempts,
  };
  events.push({ type: outcome === 'victory' ? 'victory' : 'defeat', result: state.result });
}

/**
 * Advance the whole fight by one fixed real-time step.
 * @param {object} state  created by createGame()
 * @param {object} input  edge/held flags for this step (see normalizeInput)
 * @param {number} dtReal real seconds (normally STEP)
 * @param {Array}  events output array; event objects are appended for FX/audio
 * @returns the result object once the fight has ended, otherwise null
 */
export function stepSim(state, input, dtReal, events = []) {
  if (state.result) return state.result;

  state.time += dtReal;

  // Slow motion shortens combat time only (effects, HUD and cut-in stay real-time).
  let dtCombat = dtReal;
  if (state.slowmo > 0) {
    state.slowmo = Math.max(0, state.slowmo - dtReal);
    dtCombat = dtReal * state.slowmoScale;
    if (state.slowmo <= 0) state.slowmoScale = 1;
  }

  state.trauma = Math.max(0, state.trauma - TRAUMA_DECAY * dtReal);
  state.flash = Math.max(0, state.flash - FLASH_DECAY * dtReal);
  if (state.hintTimer > 0) state.hintTimer = Math.max(0, state.hintTimer - dtReal);

  const p = state.player;
  const b = state.boss;

  if (state.combo.count > 0) {
    state.combo.timer = Math.max(0, state.combo.timer - dtCombat);
    if (state.combo.timer <= 0) state.combo.count = 0;
  }

  // Hitstop: only the two fighters freeze; input buffer, camera, FX and UI run on.
  if (p.freeze > 0) p.freeze = Math.max(0, p.freeze - dtReal);
  if (b.freeze > 0) b.freeze = Math.max(0, b.freeze - dtReal);
  const pFrozen = p.freeze > 0;
  const bFrozen = b.freeze > 0;

  // Execution cut-in clock runs in real time.
  if (state.execution) {
    state.execution.t += dtReal;
    if (state.execution.t >= state.execution.duration) endExecution(state, events);
  }

  const frame = normalizeInput(input);

  if (!pFrozen) updatePlayer(p, state, frame, dtCombat, events);
  else bufferPress(p, frame); // presses during hitstop are stored on the fighter clock
  if (!bFrozen && !state.execution) updateBoss(b, state, dtCombat, events);
  if (!pFrozen) resolvePlayerMelee(state, events);

  // Projectiles (shockwaves, reflected embers) belong to combat time and pause during hitstop.
  if (!pFrozen && !bFrozen) updateProjectiles(state, dtCombat, events);

  // Posture break → execution cut-in.
  if (b.state === 'broken' && b.stateTime >= BOSS.BROKEN_TIME - 1e-9) {
    startExecution(state, events);
  }

  // Phase transition visual progress (0..1 while the ink storm runs).
  state.phaseFx = b.state === 'phase' ? clamp(b.stateTime / BOSS.PHASE_TRANSITION_TIME, 0, 1) : 0;

  // Victory / defeat are declared after the death animation window.
  if (state.pendingResult && !state.result) {
    state.outcomeTimer += dtReal;
    const limit = state.pendingResult === 'victory' ? BOSS.DEATH_TIME : PLAYER.DEATH_TIME;
    if (state.outcomeTimer >= limit) finishResult(state, events);
  }

  return state.result;
}

/** Run `steps` fixed steps with the same input (test convenience). */
export function runSteps(state, steps, input = {}, events = []) {
  for (let i = 0; i < steps; i += 1) {
    stepSim(state, input, STEP, events);
    if (state.result) break;
  }
  return events;
}
