// TINY ORBIT — deterministic spherical-gravity simulation (pure logic, no DOM / Three.js).
// Fixed 60 Hz step. All world positions are [x, y, z] arrays; every planet has its own centre,
// radius and "up" normal that the player walks, jumps and orbits around.

import * as V from './math.js';
import { PLAYER as P, TRANSIT, HITSTOP, WIN_DELAY, BLOOM_GROW_TIME, BRIDGE_GROW_TIME, STEP } from './config.js';
import { buildLayout, supportRadius, groundPoint, surfacePoint, tangentToward, bridgeArc } from './planets.js';

export { supportRadius, groundPoint, surfacePoint };

const HITSTOP_MAX = 0.2;

export function createGame({ seed = 1 } = {}) {
  const layout = buildLayout();
  const planets = layout.planets.map((p) => ({ ...p, bloomed: false, bloomProgress: 0, bloomedAt: -1 }));
  const seeds = layout.seeds.map((s) => ({ ...s, status: 'idle', collectedAt: -1 }));
  const bridges = layout.bridges.map((b) => ({ ...b, active: false, progress: 0, activatedAt: -1 }));

  const p0 = planets[0];
  const spawnPos = groundPoint(p0, p0.spawnDir);
  const heading = tangentToward(p0.spawnDir, p0.seedDirs[0]);

  return {
    seed,
    time: 0,
    state: 'playing', // 'playing' | 'victory'
    planetIndex: 0,
    seedsHeld: 0,
    bloomedCount: 0,
    planets,
    seeds,
    bridges,
    layout,
    player: {
      pos: spawnPos,
      vel: [0, 0, 0],
      up: p0.spawnDir,
      upSmooth: p0.spawnDir,
      grounded: true,
      coyote: P.coyoteTime,
      jumpBuffer: 0,
      canDoubleJump: true,
      airTime: 0,
      squash: 1,
      stride: 0,
    },
    camera: { heading, up: p0.spawnDir },
    transit: null,
    freeze: 0,
    slowmo: 0,
    victoryTimer: 0,
    ringDwell: 0,
    prompt: null,
    stats: { jumps: 0, doubleJumps: 0, seedsCollected: 0, orbitJumps: 0, landed: 0, distance: 0 },
  };
}

/** Tangent basis used for camera-relative movement: forward = where the camera looks, right = screen right. */
export function cameraBasis(state) {
  const up = state.player.up;
  let f = V.projectOnPlane(state.camera.heading, up);
  let l = V.len(f);
  if (l < 0.2) {
    const vt = V.projectOnPlane(state.player.vel, up);
    const vl = V.len(vt);
    f = vl > 0.2 ? V.scale(vt, 1 / vl) : V.anyTangent(up);
  } else {
    f = V.scale(f, 1 / l);
  }
  // screen right of a camera that looks along `forward` with `up` as its up vector: right = forward × up
  const r = V.norm(V.cross(f, up));
  return { forward: f, right: r, up };
}

function approach(current, target, maxDelta) {
  const d = V.sub(target, current);
  const l = V.len(d);
  if (l <= maxDelta || l < 1e-9) return target;
  return V.add(current, V.scale(d, maxDelta / l));
}

function blockingTerrace(planet, dir, rNow) {
  for (const t of planet.terraces || []) {
    if (V.angleBetween(dir, t.dir) <= t.angularRadius && planet.radius + t.height > rNow + P.stepUp) return t;
  }
  return null;
}

export function squashForImpact(impact) {
  return V.clamp(1 - impact * 0.021, 0.66, 0.95);
}

/**
 * Advance the simulation by one fixed step.
 * input: { moveX, moveY, jumpPressed, jumpReleased, interactPressed }
 */
export function stepGame(state, input = {}, dt = STEP, out = null) {
  const ev = out || [];
  if (state.state !== 'playing') return ev;
  state.time += dt;
  const p = state.player;

  // ---- hitstop: freezes the player's clock only; camera up smoothing keeps running ----
  if (state.freeze > 0) {
    state.freeze = Math.max(0, state.freeze - dt);
    updateUpSmooth(state, dt);
    return ev;
  }

  // ---- orbit-launch slow-motion scales the simulation step ----
  let timeScale = 1;
  if (state.slowmo > 0) {
    timeScale = TRANSIT.slowmoScale;
    state.slowmo = Math.max(0, state.slowmo - dt);
  }
  const sdt = dt * timeScale;

  p.jumpBuffer = input.jumpPressed ? P.jumpBuffer : Math.max(0, p.jumpBuffer - sdt);

  if (state.transit) {
    p.coyote = 0;
    stepTransit(state, sdt, dt, ev);
    advanceGrowth(state, dt);
    return ev;
  }

  p.coyote = p.grounded ? P.coyoteTime : Math.max(0, p.coyote - sdt);

  stepSurface(state, input, sdt, ev);
  advanceGrowth(state, dt);
  stepInteractions(state, input, sdt, ev);
  updateUpSmooth(state, dt);
  updateCameraHeading(state, input, dt);

  if (state.victoryTimer > 0) {
    state.victoryTimer -= dt;
    if (state.victoryTimer <= 0) {
      state.victoryTimer = 0;
      state.state = 'victory';
      p.vel = [0, 0, 0];
      ev.push({ type: 'victory' });
    }
  }
  return ev;
}

function stepSurface(state, input, sdt, ev) {
  const p = state.player;
  const pl = state.planets[state.planetIndex];
  const C = pl.center;
  const up = V.norm(V.sub(p.pos, C));
  p.up = up;

  const moveX = input.moveX || 0;
  const moveY = input.moveY || 0;
  const hasMove = Math.abs(moveX) + Math.abs(moveY) > 0.01;

  // ---- jump: buffered + coyote window; one press = one jump ----
  let jumped = false;
  if (p.jumpBuffer > 0 && (p.grounded || p.coyote > 0)) {
    const vt0 = V.projectOnPlane(p.vel, up);
    p.vel = V.add(vt0, V.scale(up, P.jumpSpeed));
    p.grounded = false;
    p.coyote = 0;
    p.jumpBuffer = 0;
    p.airTime = 0;
    state.stats.jumps += 1;
    ev.push({ type: 'jump', planet: state.planetIndex });
    jumped = true;
  } else if (!p.grounded && p.jumpBuffer > 0 && p.canDoubleJump) {
    // star-float: second air jump
    const vr0 = V.dot(p.vel, up);
    const boost = Math.max(0, P.doubleJumpSpeed - vr0);
    p.vel = V.add(p.vel, V.scale(up, boost));
    p.canDoubleJump = false;
    p.jumpBuffer = 0;
    state.stats.doubleJumps += 1;
    ev.push({ type: 'double-jump', planet: state.planetIndex });
  }

  let vr = V.dot(p.vel, up);
  let vt = V.projectOnPlane(p.vel, up);

  // variable jump height: releasing early cuts the upward speed
  if (input.jumpReleased && !p.grounded && vr > 1.2) vr *= P.jumpCut;

  // wish direction: camera-relative input projected on the local tangent plane
  let wish = [0, 0, 0];
  if (hasMove) {
    const { forward, right } = cameraBasis(state);
    const raw = V.add(V.scale(forward, moveY), V.scale(right, moveX));
    const proj = V.projectOnPlane(raw, up);
    if (V.len2(proj) > 1e-8) wish = V.norm(proj);
  }

  if (p.grounded && !jumped) {
    // ---------- walking on the sphere ----------
    const target = V.scale(wish, P.walkSpeed);
    vt = approach(vt, target, (hasMove ? P.groundAccel : P.groundFriction) * sdt);
    const rNow = V.len(V.sub(p.pos, C));
    let candidate = V.add(p.pos, V.scale(vt, sdt));
    let dirC = V.norm(V.sub(candidate, C));
    let rC = supportRadius(pl, dirC);

    if (rC > rNow + P.stepUp) {
      // terrace side wall: strip the velocity going into the wall and slide along it
      const blocker = blockingTerrace(pl, dirC, rNow);
      if (blocker) {
        let w = V.projectOnPlane(V.sub(dirC, V.scale(blocker.dir, V.dot(dirC, blocker.dir))), dirC);
        if (V.len(w) > 1e-6) {
          w = V.norm(w);
          const into = V.dot(vt, w);
          if (into > 0) vt = V.sub(vt, V.scale(w, into));
        }
      }
      candidate = V.add(p.pos, V.scale(vt, sdt));
      dirC = V.norm(V.sub(candidate, C));
      rC = supportRadius(pl, dirC);
      if (rC > rNow + P.stepUp) {
        candidate = p.pos;
        dirC = up;
        rC = rNow;
      }
    }

    if (rC < rNow - 1e-4) {
      // walked off a terrace edge → airborne; the coyote window is already armed
      p.pos = V.addScaled(C, dirC, rNow);
      p.up = dirC;
      p.vel = V.projectOnPlane(vt, dirC);
      p.grounded = false;
      p.airTime = 0;
    } else {
      const prevPos = p.pos;
      p.pos = V.addScaled(C, dirC, rC);
      p.up = dirC;
      // re-project onto the tangent plane of the new surface point → velocity stays exactly tangent
      vt = V.projectOnPlane(vt, dirC);
      p.vel = vt;
      const moved = V.dist(p.pos, prevPos);
      if (moved > 1e-6) {
        p.stride += moved;
        state.stats.distance += moved;
        if (p.stride >= P.footstepStride) {
          p.stride -= P.footstepStride;
          ev.push({ type: 'footstep', planet: state.planetIndex, speed: V.len(vt) });
        }
      }
    }
    p.squash = V.lerp(p.squash, 1, V.damp(12, sdt));
    return;
  }

  // ---------- airborne: spherical gravity toward the planet centre ----------
  vr -= P.gravity * sdt;
  const target = V.scale(wish, P.walkSpeed);
  vt = approach(vt, target, (hasMove ? P.airAccel : P.airAccel * P.airDrag) * sdt);
  vr = Math.max(vr, -P.maxFallSpeed);

  const newPos = V.add(p.pos, V.scale(V.add(vt, V.scale(up, vr)), sdt));
  const rel = V.sub(newPos, C);
  const rNew = V.len(rel);
  const dirNew = V.norm(rel);
  const rSup = supportRadius(pl, dirNew);

  if (rNew <= rSup && vr < 0.0001) {
    // landing
    const impact = Math.max(0, -vr);
    p.pos = V.addScaled(C, dirNew, rSup);
    p.up = dirNew;
    p.vel = vt;
    p.grounded = true;
    p.coyote = P.coyoteTime;
    p.canDoubleJump = true;
    p.airTime = 0;
    p.squash = squashForImpact(impact);
    state.stats.landed += 1;
    ev.push({ type: 'land', planet: state.planetIndex, impact });
    if (p.jumpBuffer > 0) {
      // buffered jump fires on the landing frame itself (window = jumpBuffer, not jumpBuffer - one frame)
      p.vel = V.add(vt, V.scale(dirNew, P.jumpSpeed));
      p.grounded = false;
      p.coyote = 0;
      p.jumpBuffer = 0;
      p.airTime = 0;
      state.stats.jumps += 1;
      ev.push({ type: 'jump', planet: state.planetIndex, buffered: true });
    }
  } else {
    p.pos = newPos;
    p.up = dirNew;
    p.vel = V.add(vt, V.scale(up, vr));
    p.airTime += sdt;
    p.squash = V.lerp(p.squash, 1, V.damp(9, sdt));
  }
}

function advanceGrowth(state, dt) {
  for (const pl of state.planets) {
    if (pl.bloomed && pl.bloomProgress < 1) pl.bloomProgress = Math.min(1, pl.bloomProgress + dt / BLOOM_GROW_TIME);
  }
  for (const b of state.bridges) {
    if (b.active && b.progress < 1) b.progress = Math.min(1, b.progress + dt / BRIDGE_GROW_TIME);
  }
}

function stepInteractions(state, input, sdt, ev) {
  const p = state.player;
  const pl = state.planets[state.planetIndex];
  let prompt = null;

  // ---- Star Seeds: collect on contact ----
  const body = V.addScaled(p.pos, p.up, P.eyeHeight);
  for (const s of state.seeds) {
    if (s.planet !== state.planetIndex || s.status !== 'idle') continue;
    if (V.dist(body, s.pos) <= P.seedCollectRadius) {
      s.status = 'held';
      s.collectedAt = state.time;
      state.seedsHeld += 1;
      state.stats.seedsCollected += 1;
      state.freeze = Math.min(HITSTOP_MAX, Math.max(state.freeze, HITSTOP.seed));
      ev.push({ type: 'seed-collect', id: s.id, planet: state.planetIndex });
    }
  }

  // ---- Planter: auto-plant when enough seeds are carried ----
  const dPlanter = V.angleBetween(p.up, pl.planter.dir) * pl.radius;
  if (!pl.bloomed && p.grounded && dPlanter <= P.planterRadius) {
    if (state.seedsHeld >= pl.seedsRequired) {
      plantSeeds(state, ev);
      return;
    }
    prompt = 'need-seeds';
  }

  // ---- Gravity-jump ring (active once this planet's garden bloomed) ----
  if (pl.bloomed && pl.ring) {
    const dRing = V.angleBetween(p.up, pl.ring.dir) * pl.radius;
    const inRing = p.grounded && dRing <= P.ringRadius;
    if (inRing) {
      state.ringDwell += sdt;
      if (state.ringDwell >= P.ringDwell || input.interactPressed) {
        if (startTransit(state, ev)) return;
      }
      prompt = 'orbit-dwell';
    } else {
      state.ringDwell = Math.max(0, state.ringDwell - sdt * 2);
      if (p.grounded && dRing <= P.ringReach) {
        if (input.interactPressed && startTransit(state, ev)) return;
        prompt = 'orbit';
      }
    }
  }

  state.prompt = prompt;
}

function plantSeeds(state, ev) {
  const idx = state.planetIndex;
  const pl = state.planets[idx];
  let need = pl.seedsRequired;
  // spend the seeds that were gathered on this planet first
  for (const s of state.seeds) {
    if (need > 0 && s.planet === idx && s.status === 'held') {
      s.status = 'planted';
      state.seedsHeld -= 1;
      need -= 1;
    }
  }
  for (const s of state.seeds) {
    if (need > 0 && s.status === 'held') {
      s.status = 'planted';
      state.seedsHeld -= 1;
      need -= 1;
    }
  }
  pl.bloomed = true;
  pl.bloomedAt = state.time;
  state.bloomedCount += 1;
  state.freeze = Math.min(HITSTOP_MAX, Math.max(state.freeze, HITSTOP.plant));
  ev.push({ type: 'bloom', planet: idx, index: state.bloomedCount });

  const bridge = state.bridges[idx];
  if (bridge) {
    bridge.active = true;
    bridge.activatedAt = state.time;
    ev.push({ type: 'bridge-open', bridge: idx });
  }
  if (idx === state.planets.length - 1) {
    state.victoryTimer = WIN_DELAY;
  }
  state.prompt = null;
}

function startTransit(state, ev) {
  const from = state.planetIndex;
  const to = from + 1;
  if (to >= state.planets.length) return false;
  const p = state.player;
  const arc = bridgeArc(state.planets, from);
  const upA = p.upSmooth;
  state.transit = {
    from,
    to,
    t: 0,
    duration: TRANSIT.duration,
    p0: V.addScaled(arc.p0, upA, 0.22),
    p1: arc.p1,
    p2: arc.p2,
    upA,
    upB: state.planets[to].spawnDir,
  };
  p.grounded = false;
  p.vel = [0, 0, 0];
  p.jumpBuffer = 0;
  p.coyote = 0;
  p.airTime = 0;
  state.slowmo = TRANSIT.slowmo;
  state.ringDwell = 0;
  state.prompt = null;
  state.stats.orbitJumps += 1;
  ev.push({ type: 'orbit-start', from, to });
  return true;
}

function stepTransit(state, sdt, dt, ev) {
  const tr = state.transit;
  const p = state.player;
  tr.t += sdt / tr.duration;
  const t = Math.min(1, tr.t);
  const u = V.smootherstep(t);

  p.pos = V.bezier3(tr.p0, tr.p1, tr.p2, u);

  // camera up follows a continuous slerp from launch normal to landing normal (rate-capped, never flips)
  const desiredUp = V.slerpDir(tr.upA, tr.upB, V.smoothstep(t));
  p.upSmooth = V.moveTowardDir(p.upSmooth, desiredUp, TRANSIT.maxUpTurnRate * sdt);
  p.up = p.upSmooth;
  state.camera.up = p.upSmooth;
  p.squash = V.lerp(p.squash, 1, V.damp(10, sdt));

  const tang = V.norm(V.bezier3Tangent(tr.p0, tr.p1, tr.p2, u));
  p.vel = V.scale(tang, 6.0);

  // camera heading swings to follow the arc tangent, projected on the smoothed tangent plane
  const proj = V.projectOnPlane(tang, p.upSmooth);
  const plen = V.len(proj);
  if (plen > 0.05) {
    const tgt = V.scale(proj, 1 / plen);
    const cur = V.projectOnPlane(state.camera.heading, p.upSmooth);
    const curN = V.len(cur) > 1e-4 ? V.norm(cur) : tgt;
    const a = V.signedAngleAround(curN, tgt, p.upSmooth);
    const maxStep = TRANSIT.camHeadingRate * dt;
    const stepA = Math.max(-maxStep, Math.min(maxStep, a));
    state.camera.heading = V.norm(V.rotateAroundAxis(curN, p.upSmooth, stepA));
  }

  if (tr.t >= 1) {
    const pn = state.planets[tr.to];
    state.planetIndex = tr.to;
    p.pos = tr.p2;
    p.up = tr.upB;
    p.upSmooth = tr.upB;
    const tangEnd = V.norm(V.bezier3Tangent(tr.p0, tr.p1, tr.p2, 1));
    const projEnd = V.projectOnPlane(tangEnd, tr.upB);
    const ht = V.len(projEnd) > 0.05 ? V.norm(projEnd) : V.anyTangent(tr.upB);
    p.vel = V.scale(ht, TRANSIT.landSpeed);
    p.grounded = true;
    p.coyote = P.coyoteTime;
    p.canDoubleJump = true;
    p.jumpBuffer = 0;
    p.airTime = 0;
    p.stride = 0;
    p.squash = 0.8;
    state.camera.heading = ht;
    state.camera.up = tr.upB;
    state.transit = null;
    state.ringDwell = 0;
    state.stats.landed += 1;
    ev.push({ type: 'orbit-land', planet: tr.to });
    ev.push({ type: 'land', planet: tr.to, impact: 9, orbit: true });
    // arrival facing: point the camera toward the first seed of the new planet
    void pn;
  }
}

function updateUpSmooth(state, dt) {
  const p = state.player;
  if (state.transit) return;
  const pl = state.planets[state.planetIndex];
  const target = V.norm(V.sub(p.pos, pl.center));
  const ang = V.angleBetween(p.upSmooth, target);
  if (ang > 1e-7) {
    const step = Math.min(ang * V.damp(P.upSlerpRate, dt), P.maxUpTurnRate * dt, ang);
    p.upSmooth = V.moveTowardDir(p.upSmooth, target, step);
  }
  state.camera.up = p.upSmooth;
}

function updateCameraHeading(state, input, dt) {
  const p = state.player;
  if (state.transit) return;
  const up = p.up;
  let cur = V.projectOnPlane(state.camera.heading, up);
  if (V.len(cur) < 0.2) {
    const vt0 = V.projectOnPlane(p.vel, up);
    state.camera.heading = V.len(vt0) > 0.2 ? V.norm(vt0) : V.anyTangent(up);
    cur = state.camera.heading;
  } else {
    cur = V.norm(cur);
  }
  const vt = V.projectOnPlane(p.vel, up);
  const sp = V.len(vt);
  const forwardInput = input.moveY || 0;
  if (sp > 0.6 && forwardInput > 0.05) {
    const tgt = V.scale(vt, 1 / sp);
    const a = V.signedAngleAround(cur, tgt, up);
    const maxStep = P.camHeadingRate * dt * Math.min(1, forwardInput + 0.25);
    const step = Math.max(-maxStep, Math.min(maxStep, a));
    state.camera.heading = V.norm(V.rotateAroundAxis(cur, up, step));
  } else {
    state.camera.heading = cur;
  }
}

/** R — reset the current planet: respawn at the arrival point, un-collect held seeds of an unbloomed garden. */
export function resetPlanet(state, out = null) {
  const ev = out || [];
  if (state.state !== 'playing' || state.transit) return false;
  const idx = state.planetIndex;
  const pl = state.planets[idx];
  const p = state.player;
  if (!pl.bloomed) {
    for (const s of state.seeds) {
      if (s.planet === idx && s.status === 'held') {
        s.status = 'idle';
        state.seedsHeld = Math.max(0, state.seedsHeld - 1);
      }
    }
  }
  p.pos = groundPoint(pl, pl.spawnDir);
  p.up = pl.spawnDir;
  p.upSmooth = pl.spawnDir;
  p.vel = [0, 0, 0];
  p.grounded = true;
  p.coyote = P.coyoteTime;
  p.canDoubleJump = true;
  p.jumpBuffer = 0;
  p.airTime = 0;
  p.stride = 0;
  p.squash = 1;
  state.camera.heading = tangentToward(pl.spawnDir, pl.seedDirs[0]);
  state.camera.up = pl.spawnDir;
  state.ringDwell = 0;
  state.freeze = 0;
  state.slowmo = 0;
  state.prompt = null;
  ev.push({ type: 'reset', planet: idx });
  return true;
}

/** Arc-length distance (units) along the surface between the player's up and a direction. */
export function arcDistance(state, dir) {
  return V.angleBetween(state.player.up, dir) * state.planets[state.planetIndex].radius;
}
