// PAPER SKY — deterministic autopilot used by the Node flow tests and the browser QA autopilot.
// It only produces the same input object a player would: { pitch, yaw, boost }.

import * as V from './math.js';
import { SHIP, GATE, TOWER } from './config.js';
import { gateOpenness } from './sim.js';

export function createBot() {
  return { boost: true, goalKey: '' };
}

/** The next thing the autopilot heads for: the first unfinished gate, then the lantern tower. */
export function chooseGoal(state) {
  const stage = state.stages[state.stageIndex];
  for (const g of stage.gates) {
    if (g.status === 'idle') return { kind: 'gate', gate: g, key: `g${g.id}` };
  }
  return { kind: 'tower', tower: stage.towers[0], key: `t${stage.index}` };
}

/** Predict the time to cover `dist` metres with 1D thrust/drag, holding or releasing boost. */
export function predictArrival(dist, speed, boosting) {
  let v = Math.max(SHIP.minSpeed, speed);
  let d = 0;
  let t = 0;
  const dt = 0.1;
  const thrust = boosting ? SHIP.boostThrust : SHIP.cruiseThrust;
  for (let i = 0; i < 400 && d < dist; i += 1) {
    const drag = SHIP.dragK * v * v;
    v = Math.min(SHIP.maxSpeed, Math.max(SHIP.minSpeed, v + (thrust - drag) * dt));
    d += v * dt;
    t += dt;
  }
  return t;
}

export function botInput(state, bot) {
  if (state.state !== 'playing' || state.phase !== 'flying') return {};
  const ship = state.ship;
  const goal = chooseGoal(state);
  if (!goal) return {};
  if (goal.key !== bot.goalKey) {
    bot.goalKey = goal.key;
    bot.boost = true;
  }

  const isGate = goal.kind === 'gate';
  const g = goal.gate;
  const target = isGate
    ? g.pos
    : [goal.tower.pad[0], goal.tower.pad[1] + 4.0, goal.tower.pad[2]];

  const dx = target[0] - ship.pos[0];
  const dy = target[1] - ship.pos[1];
  const dz = target[2] - ship.pos[2];

  // ---- yaw toward the target ----
  const desiredYaw = Math.atan2(dx, -dz);
  const yawErr = V.angleDiff(desiredYaw, ship.yaw);
  const yaw = Math.abs(yawErr) < 0.012 ? 0 : V.clamp(yawErr * 3.2, -1, 1);

  // ---- altitude control: choose a vertical speed that converges on the target height ----
  // (pure pursuit dives harder the closer it gets; damping the current vy removes the overshoot)
  const desiredVy = V.clamp(dy * 0.6 - ship.vel[1] * 0.35, -8, 9);
  const maxSin = Math.sin(SHIP.maxPitch);
  const desiredPitch = Math.asin(V.clamp(desiredVy / Math.max(12, ship.speed), -maxSin, maxSin));
  const pitchErr = desiredPitch - ship.pitch;
  const pitch = Math.abs(pitchErr) < 0.012 ? 0 : V.clamp(pitchErr * 3.0, -1, 1);

  // ---- boost: time the gate fold / brake for the landing pad ----
  let boost;
  if (isGate) {
    const dist = Math.hypot(dx, dy, dz);
    if (dist > 120) {
      boost = true;
    } else {
      const tB = predictArrival(dist, ship.speed, true);
      const tC = predictArrival(dist, ship.speed, false);
      const oB = gateOpenness(g, state.time + tB);
      const oC = gateOpenness(g, state.time + tC);
      if (dist < 4) boost = bot.boost;
      else if (bot.boost) boost = oB >= oC - 0.08;
      else boost = oB > oC + 0.08;
    }
  } else {
    const dist = Math.hypot(dx, dy, dz);
    boost = dist > 86;
  }
  bot.boost = boost;
  return { pitch, yaw, boost };
}
