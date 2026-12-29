// PAPER SKY — deterministic 2.5D flight simulation (pure logic, no DOM / Three.js).
// Fixed 60 Hz step. The ship flies forward along its heading; pitch/yaw steer, boost adds thrust.
// Forces: thrust, quadratic drag, wing lift (∝ v²) vs gravity, updraft columns, soft wind lane,
// cloud-sea cushion and a headwind beyond each island's tower. Paper gates and lantern towers are
// resolved analytically from the previous/current position so everything is reproducible.

import * as V from './math.js';
import { SHIP, WORLD, GATE, TOWER, UPDRAFT, RANK, STEP } from './config.js';
import { buildStages, laneX } from './world.js';

/** Openness of a paper gate (0 = leaves closed, 1 = leaves folded wide open) at game time `time`. */
export function gateOpenness(gate, time) {
  const p = V.frac(time / gate.cycle + gate.phase);
  return 0.5 - 0.5 * Math.cos(p * Math.PI * 2);
}

/** Forward unit vector from yaw (0 = −Z, + turns right/+X) and pitch (+ = nose up). */
export function forwardFrom(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

export function createGame({ seed = 1 } = {}) {
  const stages = buildStages();
  const state = {
    seed,
    time: 0,
    state: 'playing', // 'playing' | 'victory'
    phase: 'flying', // 'flying' | 'landing' | 'lantern' | 'victory'
    stageIndex: 0,
    stages,
    ship: {
      pos: [0, 0, 0],
      prevPos: [0, 0, 0],
      vel: [0, 0, 0],
      yaw: 0,
      pitch: 0,
      roll: 0,
      rollTarget: 0,
      boost: 0,
      boosting: false,
      speed: SHIP.startSpeed,
      accel: [0, 0, 0],
    },
    camera: { yaw: 0 },
    freeze: 0,
    landing: null,
    lanternTimer: 0,
    updraftId: null,
    prompt: null,
    tooFastCooldown: 0,
    cloudCooldown: 0,
    score: 0,
    rank: null,
    finalTime: 0,
    stats: {
      gatesTotal: 0,
      gatesClean: 0,
      gatesPerfect: 0,
      gatesClipped: 0,
      gatesMissed: 0,
      updrafts: 0,
      cloudBounces: 0,
      towerTimes: [],
      stageTimes: [],
    },
  };
  placeShipAtStageStart(state, stages[0]);
  return state;
}

function placeShipAtStageStart(state, stage) {
  const ship = state.ship;
  const sp = stage.spawn;
  ship.pos = [sp.pos[0], sp.pos[1], sp.pos[2]];
  ship.prevPos = [sp.pos[0], sp.pos[1], sp.pos[2]];
  ship.yaw = sp.yaw;
  ship.pitch = 0;
  ship.roll = 0;
  ship.rollTarget = 0;
  ship.boost = 0;
  ship.boosting = false;
  ship.vel = V.scale(forwardFrom(sp.yaw, 0), SHIP.startSpeed);
  ship.speed = SHIP.startSpeed;
  ship.accel = [0, 0, 0];
  state.camera.yaw = sp.yaw;
  state.prompt = null;
  state.freeze = 0;
  state.tooFastCooldown = 0;
  state.cloudCooldown = 0;
  state.updraftId = null;
}

/**
 * Advance the simulation by one fixed step.
 * input: { pitch: -1..1 (up +), yaw: -1..1 (right +), boost: boolean }
 */
export function stepGame(state, input = {}, dt = STEP, out = null) {
  const ev = out || [];
  if (state.state !== 'playing') return ev;
  state.time += dt;

  if (state.phase === 'lantern') {
    state.lanternTimer -= dt;
    if (state.lanternTimer <= 0) advanceStage(state, ev);
    return ev;
  }
  if (state.freeze > 0) {
    state.freeze = Math.max(0, state.freeze - dt);
    return ev;
  }
  if (state.phase === 'landing') {
    stepLanding(state, dt, ev);
    return ev;
  }
  stepFlight(state, input, dt, ev);
  return ev;
}

function stepFlight(state, input, dt, ev) {
  const stage = state.stages[state.stageIndex];
  const ship = state.ship;
  const pitchIn = V.clamp(Number(input.pitch) || 0, -1, 1);
  const yawIn = V.clamp(Number(input.yaw) || 0, -1, 1);
  const boostIn = !!input.boost;
  let prompt = null;

  // ---- steering ----
  ship.yaw = V.wrapAngle(ship.yaw + yawIn * SHIP.yawRate * dt);
  if (Math.abs(pitchIn) > 0.01) {
    ship.pitch = V.clamp(ship.pitch + pitchIn * SHIP.pitchRate * dt, -SHIP.maxPitch, SHIP.maxPitch);
  } else {
    ship.pitch += (0 - ship.pitch) * V.damp(SHIP.pitchReturn, dt);
  }
  ship.rollTarget = -yawIn * SHIP.rollGain;
  ship.roll += (ship.rollTarget - ship.roll) * V.damp(SHIP.rollReturn, dt);
  ship.boosting = boostIn;
  ship.boost += ((boostIn ? 1 : 0) - ship.boost) * V.damp(SHIP.boostRamp, dt);

  const fwd = forwardFrom(ship.yaw, ship.pitch);
  const prevPos = ship.pos;
  let vel = ship.vel;
  let speed = V.len(vel);
  let dir;
  if (speed < 1e-4) {
    speed = SHIP.startSpeed;
    vel = V.scale(fwd, speed);
    dir = fwd;
  } else {
    dir = V.scale(vel, 1 / speed);
  }

  // ---- updraft columns ----
  let inUp = null;
  for (const u of stage.updrafts) {
    const r = Math.hypot(ship.pos[0] - u.pos[0], ship.pos[2] - u.pos[2]);
    if (r <= u.radius && ship.pos[1] >= u.yBottom - 0.5 && ship.pos[1] <= u.yTop) {
      const k = UPDRAFT.edgeFalloff + (1 - UPDRAFT.edgeFalloff) * (1 - r / u.radius);
      if (!inUp || k > inUp.k) inUp = { u, k };
    }
  }
  if (inUp && state.updraftId !== inUp.u.id) {
    state.updraftId = inUp.u.id;
    state.stats.updrafts += 1;
    ev.push({ type: 'updraft-enter', id: inUp.u.id, stage: state.stageIndex });
  } else if (!inUp && state.updraftId !== null) {
    ev.push({ type: 'updraft-exit', id: state.updraftId, stage: state.stageIndex });
    state.updraftId = null;
  }

  // ---- forces ----
  const acc = [0, 0, 0];
  const thrust = V.lerp(SHIP.cruiseThrust, SHIP.boostThrust, ship.boost);
  acc[0] += fwd[0] * thrust;
  acc[1] += fwd[1] * thrust;
  acc[2] += fwd[2] * thrust;
  const drag = SHIP.dragK * speed * speed;
  acc[0] -= dir[0] * drag;
  acc[1] -= dir[1] * drag;
  acc[2] -= dir[2] * drag;
  const lift = SHIP.liftK * speed * speed;
  acc[1] += lift - SHIP.gravity;
  if (inUp) acc[1] += UPDRAFT.accel * inUp.k;

  // soft lateral wind lane
  const cx = laneX(ship.pos[2]);
  const off = ship.pos[0] - cx;
  if (Math.abs(off) > WORLD.laneHalfWidth) {
    const excess = Math.abs(off) - WORLD.laneHalfWidth;
    acc[0] += -Math.sign(off) * Math.min(WORLD.lanePushMax, excess * WORLD.lanePushAccel);
  }
  // headwind beyond this island's lantern tower (turns a missed approach back toward the pad)
  const backZ = stage.tower.pos[2] - WORLD.backWallPastTower;
  if (ship.pos[2] < backZ) {
    acc[2] += Math.min(WORLD.backPushMax, (backZ - ship.pos[2]) * WORLD.backPushAccel);
  }
  // soft cloud-sea cushion
  if (ship.pos[1] < WORLD.cloudSeaY + 1.2) {
    const depth = WORLD.cloudSeaY + 1.2 - ship.pos[1];
    acc[1] += Math.min(WORLD.cloudCushionAccel, depth * 14) * (ship.vel[1] < 2 ? 1 : 0.25);
  }

  // ---- integrate velocity ----
  vel = V.add(vel, V.scale(acc, dt));
  speed = V.len(vel);
  if (speed > SHIP.maxSpeed) {
    vel = V.scale(vel, SHIP.maxSpeed / speed);
    speed = SHIP.maxSpeed;
  }
  if (speed < SHIP.minSpeed) {
    vel = V.scale(V.norm(vel), SHIP.minSpeed);
    speed = SHIP.minSpeed;
  }
  // velocity direction slides toward the heading (glide inertia + steering)
  dir = V.norm(vel);
  const kAl = 1 - Math.exp(-SHIP.alignRate * dt);
  dir = V.norm(V.lerp3(dir, fwd, kAl));
  vel = V.scale(dir, speed);

  // ---- integrate position ----
  ship.pos = V.add(ship.pos, V.scale(vel, dt));
  if (ship.pos[1] < WORLD.cloudSeaY) {
    ship.pos[1] = WORLD.cloudSeaY;
    if (vel[1] < 0) vel[1] = Math.max(vel[1] * -0.15, 2.0);
    prompt = 'cloud';
    if (state.cloudCooldown <= 0) {
      state.cloudCooldown = 1.0;
      state.stats.cloudBounces += 1;
      ev.push({ type: 'cloud-bounce', stage: state.stageIndex });
    }
  }
  if (ship.pos[1] > WORLD.ceilingY) {
    ship.pos[1] = WORLD.ceilingY;
    if (vel[1] > 0) vel[1] = 0;
  }
  ship.vel = vel;
  ship.speed = V.len(vel);
  ship.accel = acc;
  ship.prevPos = prevPos;

  if (state.tooFastCooldown > 0) state.tooFastCooldown = Math.max(0, state.tooFastCooldown - dt);
  if (state.cloudCooldown > 0) state.cloudCooldown = Math.max(0, state.cloudCooldown - dt);

  // ---- paper gates ----
  for (const g of stage.gates) {
    if (g.status !== 'idle') continue;
    const sPrev = V.dot(V.sub(prevPos, g.pos), g.normal);
    const sCur = V.dot(V.sub(ship.pos, g.pos), g.normal);
    if (sPrev < 0 && sCur >= 0) {
      const t = sPrev / (sPrev - sCur);
      const cp = V.lerp3(prevPos, ship.pos, t);
      const rel = V.sub(cp, g.pos);
      const perp = V.sub(rel, V.scale(g.normal, V.dot(rel, g.normal)));
      const rad = V.len(perp);
      if (rad <= GATE.innerRadius) {
        passGate(state, g, gateOpenness(g, state.time), ev);
      } else if (rad <= GATE.frameHalf + 0.5) {
        g.status = 'missed';
        g.passedAt = state.time;
        state.stats.gatesMissed += 1;
        ship.vel = V.scale(ship.vel, SHIP.bumpLoss);
        ship.speed = V.len(ship.vel);
        state.freeze = Math.max(state.freeze, SHIP.hitstopBump);
        ev.push({ type: 'gate-bump', id: g.id, index: g.index, stage: state.stageIndex, radius: rad });
      }
    }
  }

  // ---- lantern towers: gentle landing capture ----
  for (const t of stage.towers) {
    if (t.lit) continue;
    const dh = Math.hypot(ship.pos[0] - t.pad[0], ship.pos[2] - t.pad[2]);
    const dy = ship.pos[1] - t.pad[1];
    if (dh <= TOWER.padRadius && dy >= 0.15 && dy <= TOWER.approachTop) {
      if (ship.speed <= TOWER.maxLandSpeed && ship.vel[1] <= TOWER.maxLandVy) {
        prompt = 'landing';
        startLanding(state, t, ev);
        state.prompt = prompt;
        return;
      }
      prompt = 'too-fast';
      if (state.tooFastCooldown <= 0) {
        state.tooFastCooldown = 1.6;
        ev.push({ type: 'too-fast', tower: t.index, stage: state.stageIndex, speed: ship.speed, vy: ship.vel[1] });
      }
    }
  }

  if (!prompt && inUp) prompt = 'updraft';
  state.prompt = prompt;
}

function passGate(state, g, openness, ev) {
  const ship = state.ship;
  const clean = openness >= GATE.openThreshold;
  const perfect = openness >= GATE.perfectThreshold;
  g.passedAt = state.time;
  g.openAtPass = openness;
  g.status = clean ? (perfect ? 'perfect' : 'clean') : 'clipped';
  state.stats.gatesTotal += 1;
  if (clean) {
    state.stats.gatesClean += 1;
    if (perfect) state.stats.gatesPerfect += 1;
    state.score += perfect ? GATE.scorePerfect : GATE.scoreClean;
    const sp = V.len(ship.vel);
    const ns = Math.min(SHIP.maxSpeed, sp + SHIP.gateBoost);
    ship.vel = V.scale(V.norm(ship.vel), ns);
    ship.speed = ns;
    state.freeze = Math.max(state.freeze, SHIP.hitstopGate);
  } else {
    state.stats.gatesClipped += 1;
    state.score += GATE.scoreClipped;
    ship.vel = V.scale(ship.vel, SHIP.clippedLoss);
    ship.speed = V.len(ship.vel);
    state.freeze = Math.max(state.freeze, SHIP.hitstopClipped);
  }
  ev.push({
    type: 'gate-pass',
    id: g.id,
    index: g.index,
    stage: state.stageIndex,
    clean,
    perfect,
    openness: Math.round(openness * 1000) / 1000,
    score: state.score,
  });
}

function startLanding(state, tower, ev) {
  const ship = state.ship;
  state.phase = 'landing';
  state.landing = {
    t: 0,
    duration: TOWER.landDuration,
    tower: tower.index,
    from: {
      pos: [ship.pos[0], ship.pos[1], ship.pos[2]],
      yaw: ship.yaw,
      pitch: ship.pitch,
      roll: ship.roll,
      speed: ship.speed,
    },
  };
  ship.vel = [0, 0, 0];
  ship.boosting = false;
  ship.boost = 0;
  state.freeze = 0;
  ev.push({ type: 'landing-start', tower: tower.index, stage: state.stageIndex, speed: ship.speed });
}

function stepLanding(state, dt, ev) {
  const L = state.landing;
  const towers = state.stages[state.stageIndex].towers;
  const tower = towers.find((t) => t.index === L.tower) || towers[0];
  const ship = state.ship;
  L.t = Math.min(1, L.t + dt / L.duration);
  const e = V.smootherstep(L.t);
  const goal = [tower.pad[0], tower.pad[1] + TOWER.restHeight, tower.pad[2]];
  ship.pos = V.lerp3(L.from.pos, goal, e);
  ship.pitch = L.from.pitch * (1 - e);
  ship.roll = L.from.roll * (1 - e);
  ship.speed = L.from.speed * (1 - e);
  ship.yaw = L.from.yaw;
  ship.vel = [0, 0, 0];
  if (L.t >= 1) {
    tower.lit = true;
    tower.litAt = state.time;
    state.phase = 'lantern';
    state.lanternTimer = TOWER.lanternCutscene;
    state.landing = null;
    state.score += TOWER.score;
    state.stats.towerTimes.push({
      stage: state.stageIndex,
      tower: tower.index,
      time: Math.round(state.time * 1000) / 1000,
    });
    ev.push({ type: 'tower-light', tower: tower.index, stage: state.stageIndex, time: state.time });
  }
}

export function advanceStage(state, ev = []) {
  const next = state.stageIndex + 1;
  state.stats.stageTimes.push({ stage: state.stageIndex, time: Math.round(state.time * 1000) / 1000 });
  if (next >= state.stages.length) {
    state.state = 'victory';
    state.phase = 'victory';
    state.finalTime = state.time;
    state.rank = computeRank(state);
    ev.push({ type: 'victory', time: state.time, score: state.score, rank: state.rank });
    return;
  }
  state.stageIndex = next;
  state.phase = 'flying';
  placeShipAtStageStart(state, state.stages[next]);
  ev.push({ type: 'route-open', from: next - 1, to: next, stage: next });
  ev.push({ type: 'stage-start', stage: next });
}

/** R — restart the current island: back to its launch point, its gates and tower reset. */
export function resetStage(state, out = null) {
  const ev = out || [];
  if (state.state !== 'playing' || state.phase === 'lantern' || state.phase === 'victory') return false;
  const stage = state.stages[state.stageIndex];
  for (const g of stage.gates) {
    g.status = 'idle';
    g.passedAt = -1;
    g.openAtPass = 0;
  }
  for (const t of stage.towers) {
    t.lit = false;
    t.litAt = -1;
  }
  state.landing = null;
  state.phase = 'flying';
  placeShipAtStageStart(state, stage);
  ev.push({ type: 'reset', stage: state.stageIndex });
  return true;
}

export function computeRank(state) {
  const clean = state.stats.gatesClean;
  if (state.time <= RANK.sTime && clean >= RANK.sClean) return 'S';
  if (state.time <= RANK.aTime && clean >= RANK.aClean) return 'A';
  return 'B';
}

/** Snapshot of the flight variables for tests / QA. */
export function snapshot(state) {
  const s = state.ship;
  const r = (n) => Math.round(n * 1e6) / 1e6;
  return {
    time: r(state.time),
    state: state.state,
    phase: state.phase,
    stageIndex: state.stageIndex,
    score: state.score,
    rank: state.rank,
    ship: { pos: s.pos.map(r), vel: s.vel.map(r), yaw: r(s.yaw), pitch: r(s.pitch), speed: r(s.speed) },
    gates: state.stages.map((st) => st.gates.map((g) => g.status)),
    towers: state.stages.map((st) => st.tower.lit),
    stats: { ...state.stats, towerTimes: state.stats.towerTimes.length, stageTimes: state.stats.stageTimes.length },
  };
}
