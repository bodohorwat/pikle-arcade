// TINY ORBIT — deterministic gardener bot used by the Node flow tests and the browser QA autopilot.
// It only produces the same input object a player would: camera-relative move axes + jump presses.

import * as V from './math.js';
import { PLAYER as P } from './config.js';
import { groundPoint } from './planets.js';
import { cameraBasis } from './sim.js';

/** What should the gardener head for next on the current planet? */
export function chooseGoal(state) {
  const pi = state.planetIndex;
  const pl = state.planets[pi];
  if (!pl.bloomed) {
    const idx = state.seeds.findIndex((s) => s.planet === pi && s.status === 'idle');
    if (idx >= 0) {
      const s = state.seeds[idx];
      return { kind: 'seed', index: idx, dir: s.dir, onTerrace: s.onTerrace, pos: s.pos };
    }
    if (state.seedsHeld >= pl.seedsRequired) {
      return { kind: 'planter', dir: pl.planter.dir, pos: groundPoint(pl, pl.planter.dir) };
    }
    return null;
  }
  if (pl.ring) return { kind: 'ring', dir: pl.ring.dir, pos: groundPoint(pl, pl.ring.dir) };
  return { kind: 'idle' };
}

/** Camera-relative input vector that walks toward a world position along the sphere. */
export function steer(state, targetPos) {
  const p = state.player;
  const up = p.up;
  const to = V.sub(targetPos, p.pos);
  const tan = V.projectOnPlane(to, up);
  const l = V.len(tan);
  if (l < 1e-4) return { moveX: 0, moveY: 0 };
  const dir = V.scale(tan, 1 / l);
  const { forward, right } = cameraBasis(state);
  const mx = V.dot(dir, right);
  const my = V.dot(dir, forward);
  const m = Math.hypot(mx, my) || 1;
  return { moveX: mx / m, moveY: my / m };
}

export function createBot() {
  return { stuck: 0, lastPos: null, jumpCooldown: 0 };
}

/** One frame of autopilot input. Call once per fixed step. */
export function botInput(state, bot) {
  const p = state.player;
  if (state.state !== 'playing' || state.transit) {
    bot.stuck = 0;
    bot.lastPos = p.pos;
    return {};
  }
  if (bot.jumpCooldown > 0) bot.jumpCooldown -= 1;

  const pl = state.planets[state.planetIndex];
  const goal = chooseGoal(state);
  if (!goal || goal.kind === 'idle') return {};

  if (goal.kind === 'planter') {
    const dArc = V.angleBetween(p.up, pl.planter.dir) * pl.radius;
    if (p.grounded && dArc <= P.planterRadius * 0.8) return {};
    return steer(state, goal.pos);
  }

  if (goal.kind === 'ring') {
    const dArc = V.angleBetween(p.up, pl.ring.dir) * pl.radius;
    if (p.grounded && dArc <= P.ringRadius * 0.7) return {}; // stand still inside the ring → dwell
    return steer(state, goal.pos);
  }

  // ---- seed ----
  const seed = state.seeds[goal.index];
  const targetPos = groundPoint(pl, seed.dir);
  const dArc = V.angleBetween(p.up, seed.dir) * pl.radius;
  const input = steer(state, targetPos);
  const rNow = V.len(V.sub(p.pos, pl.center));

  // terrace seed: hop when we reach the foot of the stone garden bed
  if (seed.onTerrace && p.grounded && rNow < pl.radius + pl.terraces[0].height - 0.15 && dArc < 2.1 && bot.jumpCooldown <= 0) {
    bot.jumpCooldown = 24;
    bot.stuck = 0;
    bot.lastPos = p.pos;
    return { ...input, jumpPressed: true };
  }

  // generic unstick: if we are trying to move on the ground but not going anywhere, jump
  const moved = bot.lastPos ? V.dist(p.pos, bot.lastPos) : 1;
  bot.lastPos = p.pos;
  if (p.grounded && Math.abs(input.moveX) + Math.abs(input.moveY) > 0.1 && moved < 0.004) {
    bot.stuck += 1;
  } else if (moved > 0.02 || !p.grounded) {
    bot.stuck = 0;
  }
  if (p.grounded && bot.stuck > 10 && bot.jumpCooldown <= 0) {
    bot.stuck = 0;
    bot.jumpCooldown = 24;
    return { ...input, jumpPressed: true };
  }
  return input;
}
