// TINY ORBIT — world layout: three tiny planets, their gardens, seeds and root bridges.
// Pure data + pure functions (no engine dependency) so both the sim and the Three.js renderer
// derive every position from the same definitions.

import * as V from './math.js';
import { PLAYER as P, TRANSIT } from './config.js';

export const PALETTES = {
  moss: {
    deep: '#0c3a2b',
    mid: '#1d7a4e',
    light: '#9fe886',
    rim: '#86ffd0',
    glow: '#ffe27a',
    soil: '#6a4630',
    stone: '#7fa08a',
    leaf: '#63d18b',
    flower: '#ffd76a',
    skyTint: '#0b3b4a',
  },
  dusk: {
    deep: '#5e2a1c',
    mid: '#c76a2c',
    light: '#ffd28a',
    rim: '#ffb35c',
    glow: '#fff0b8',
    soil: '#5a3324',
    stone: '#a07a5a',
    leaf: '#e9a64a',
    flower: '#ff9ecb',
    skyTint: '#3a1630',
  },
  core: {
    deep: '#132c63',
    mid: '#2f6fd0',
    light: '#cfe9ff',
    rim: '#8fd8ff',
    glow: '#e6f6ff',
    soil: '#324a7a',
    stone: '#7f9ac8',
    leaf: '#7fc8ff',
    flower: '#bff0ff',
    skyTint: '#0a1a4a',
  },
};

const DEG = Math.PI / 180;

/** Deterministic tangent frame around `dir` (basis for azimuth placement). */
export function tangentFrame(dir) {
  const ref = Math.abs(dir[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  const t1 = V.norm(V.cross(ref, dir));
  const t2 = V.norm(V.cross(dir, t1));
  return [t1, t2];
}

/** Direction at angular distance `thetaDeg` from `base`, azimuth `azDeg` in base's tangent frame. */
export function orbitDir(base, thetaDeg, azDeg) {
  const [t1, t2] = tangentFrame(base);
  const th = thetaDeg * DEG;
  const az = azDeg * DEG;
  const c = Math.cos(th);
  const s = Math.sin(th);
  const ca = Math.cos(az);
  const sa = Math.sin(az);
  return V.norm([
    base[0] * c + (t1[0] * ca + t2[0] * sa) * s,
    base[1] * c + (t1[1] * ca + t2[1] * sa) * s,
    base[2] * c + (t1[2] * ca + t2[2] * sa) * s,
  ]);
}

/** Ground radius at `dir`: planet radius, raised where a stone garden terrace sits. */
export function supportRadius(planet, dir) {
  let r = planet.radius;
  for (const t of planet.terraces || []) {
    if (V.angleBetween(dir, t.dir) <= t.angularRadius && planet.radius + t.height > r) {
      r = planet.radius + t.height;
    }
  }
  return r;
}

export function groundPoint(planet, dir) {
  return V.addScaled(planet.center, dir, supportRadius(planet, dir));
}

export function surfacePoint(planet, dir, height = 0) {
  return V.addScaled(planet.center, dir, planet.radius + height);
}

/** Tangent direction at `fromDir` pointing along the great circle toward `toDir`. */
export function tangentToward(fromDir, toDir) {
  const t = V.projectOnPlane(toDir, fromDir);
  const l = V.len(t);
  if (l < 1e-5) return V.anyTangent(fromDir);
  return V.scale(t, 1 / l);
}

/** Quadratic Bezier arc used both for the visual root bridge and the orbit-jump transit. */
export function bridgeArc(planets, from) {
  const a = planets[from];
  const b = planets[from + 1];
  const p0 = surfacePoint(a, a.ringDir, 0.18);
  const p2 = groundPoint(b, b.spawnDir);
  const axis = V.norm(V.sub(b.center, a.center));
  const distC = V.len(V.sub(b.center, a.center));
  const ref = [0, 1, 0];
  let perp = V.cross(axis, ref);
  if (V.len(perp) < 1e-3) perp = [0, 0, 1];
  perp = V.norm(perp);
  if (perp[1] < 0) perp = V.scale(perp, -1);
  const mid = V.scale(V.add(p0, p2), 0.5);
  const p1 = V.add(mid, V.scale(perp, distC * TRANSIT.arcLift));
  return { p0, p1, p2 };
}

export function buildLayout() {
  const c0 = [0, 0, 0];
  const c1 = [17.5, 1.2, -3.5];
  const c2 = [33.0, -2.0, 5.0];
  const R = [5.2, 5.8, 6.3];

  // Planet 0 — 이끼 행성: starts facing the dusk planet.
  const f0 = V.norm(V.sub(c1, c0));
  // Planet 1 — 황혼 정원: arrival faces moss, launch ring faces the star core.
  const f1 = V.norm(V.sub(c0, c1));
  const f1next = V.norm(V.sub(c2, c1));
  // Planet 2 — 별의 핵심: arrival faces the dusk planet.
  const f2 = V.norm(V.sub(c1, c2));

  const moss = {
    id: 'moss',
    name: '이끼 행성',
    tagline: '잠든 이끼의 첫 정원',
    index: 0,
    radius: R[0],
    center: c0,
    palette: PALETTES.moss,
    seedsRequired: 2,
    spawnDir: orbitDir(f0, 68, 180),
    ringDir: f0,
    planterDir: orbitDir(f0, 102, 25),
    terrace: { dir: orbitDir(f0, 128, 250), angularRadius: 8.5 * DEG, height: 0.5 },
    seedDirs: [orbitDir(f0, 52, 70), orbitDir(f0, 128, 250)],
    seedOnTerrace: [false, true],
  };

  const dusk = {
    id: 'dusk',
    name: '황혼 정원',
    tagline: '노을빛 꽃이 잠든 정원',
    index: 1,
    radius: R[1],
    center: c1,
    palette: PALETTES.dusk,
    seedsRequired: 2,
    spawnDir: f1,
    ringDir: f1next,
    planterDir: orbitDir(f1, 92, 330),
    terrace: { dir: orbitDir(f1, 118, 30), angularRadius: 8.5 * DEG, height: 0.5 },
    seedDirs: [orbitDir(f1, 48, 60), orbitDir(f1, 118, 30)],
    seedOnTerrace: [false, true],
  };

  const core = {
    id: 'core',
    name: '별의 핵심',
    tagline: '별빛이 태어나는 곳',
    index: 2,
    radius: R[2],
    center: c2,
    palette: PALETTES.core,
    seedsRequired: 2,
    spawnDir: f2,
    ringDir: null,
    planterDir: orbitDir(f2, 108, 20),
    terrace: { dir: orbitDir(f2, 120, 285), angularRadius: 8.5 * DEG, height: 0.5 },
    seedDirs: [orbitDir(f2, 62, 95), orbitDir(f2, 120, 285)],
    seedOnTerrace: [false, true],
  };

  const planets = [moss, dusk, core].map((p) => ({
    ...p,
    terraces: [{ dir: p.terrace.dir, angularRadius: p.terrace.angularRadius, height: p.terrace.height }],
    planter: { dir: p.planterDir },
    ring: p.ringDir ? { dir: p.ringDir } : null,
  }));

  const seeds = [];
  planets.forEach((p) => {
    p.seedDirs.forEach((dir, i) => {
      seeds.push({
        id: `${p.id}-seed-${i + 1}`,
        planet: p.index,
        dir,
        onTerrace: p.seedOnTerrace[i],
        pos: V.addScaled(p.center, dir, supportRadius(p, dir) + P.seedHover),
      });
    });
  });

  const bridges = [];
  for (let i = 0; i < planets.length - 1; i += 1) {
    bridges.push({ from: i, to: i + 1, ...bridgeArc(planets, i) });
  }

  return { planets, seeds, bridges };
}
