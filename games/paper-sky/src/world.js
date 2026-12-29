// PAPER SKY — world data: the meandering wind lane, three islands and their paper gates,
// updraft columns and lantern towers. Pure data (no DOM / Three.js).

import { GATE, SHIP } from './config.js';

/** Centre line of the wind lane (x as a function of z). Gentle S-curves along the corridor. */
export function laneX(z) {
  return 7 * Math.sin(z * 0.012) + 3 * Math.sin(z * 0.031 + 1.1);
}

/** Unit travel direction of the lane at z (always pointing toward −Z). */
export function laneForward(z) {
  const d = 0.5;
  const dx = laneX(z - d) - laneX(z + d);
  const l = Math.hypot(dx, 2 * d);
  return [dx / l, 0, (-2 * d) / l];
}

export function laneYaw(z) {
  const f = laneForward(z);
  return Math.atan2(f[0], -f[2]);
}

const STAGE_DEFS = [
  {
    id: 'morning',
    name: '아침 바람의 섬',
    tagline: '첫 등불이 잠든 아침 바람',
    spawnZ: 14,
    spawnY: 15,
    gates: [
      { z: -28, dx: 2.0, y: 15, phase: 0.792 },
      { z: -72, dx: -3.0, y: 21.5, phase: 0.16 },
      { z: -116, dx: 2.5, y: 17, phase: 0.33 },
    ],
    updrafts: [{ z: -68, dx: 0, yBottom: 4, yTop: 27, radius: 10 }],
    tower: { z: -170, dx: 0, padY: 16, islandRadius: 10.5 },
  },
  {
    id: 'apricot',
    name: '살구 구름의 문',
    tagline: '살구빛 구름 사이로 열리는 문',
    spawnZ: -186,
    spawnY: 20,
    gates: [
      { z: -218, dx: -2.5, y: 20, phase: 0.917 },
      { z: -262, dx: 3.0, y: 28.5, phase: 0.163 },
      { z: -306, dx: -2.5, y: 26, phase: 0.632 },
    ],
    updrafts: [
      { z: -258, dx: 0, yBottom: 4, yTop: 36, radius: 10.5 },
      { z: -302, dx: 0, yBottom: 4, yTop: 33, radius: 9 },
    ],
    tower: { z: -360, dx: 0, padY: 29, islandRadius: 11.0 },
  },
  {
    id: 'dusk',
    name: '황혼 등불의 탑',
    tagline: '남색 황혼에 빛나는 마지막 등불',
    spawnZ: -374,
    spawnY: 30,
    gates: [
      { z: -406, dx: 2.5, y: 31, phase: 0.809 },
      { z: -450, dx: -3.0, y: 40.5, phase: 0.32 },
      { z: -494, dx: 2.0, y: 46, phase: 0.792 },
    ],
    updrafts: [
      { z: -446, dx: 0, yBottom: 4, yTop: 50, radius: 11 },
      { z: -490, dx: 0, yBottom: 4, yTop: 54, radius: 10 },
    ],
    tower: { z: -548, dx: 0, padY: 47, islandRadius: 11.5 },
  },
];

/** Build fresh, mutable stage objects (called once per createGame). */
export function buildStages() {
  let gateId = 0;
  return STAGE_DEFS.map((def, si) => {
    const gates = def.gates.map((g, gi) => {
      const x = laneX(g.z) + g.dx;
      return {
        id: gateId++,
        index: gi,
        stage: si,
        pos: [x, g.y, g.z],
        normal: laneForward(g.z),
        cycle: GATE.cycle,
        phase: g.phase,
        status: 'idle', // idle | clean | perfect | clipped | missed
        passedAt: -1,
        openAtPass: 0,
      };
    });
    const updrafts = def.updrafts.map((u, ui) => {
      const x = laneX(u.z) + u.dx;
      return {
        id: si * 10 + ui,
        index: ui,
        stage: si,
        pos: [x, 0, u.z],
        radius: u.radius,
        yBottom: u.yBottom,
        yTop: u.yTop,
      };
    });
    const padX = laneX(def.tower.z) + def.tower.dx;
    const tower = {
      id: si,
      index: si,
      stage: si,
      pos: [padX, def.tower.padY, def.tower.z],
      pad: [padX, def.tower.padY, def.tower.z],
      islandRadius: def.tower.islandRadius,
      lit: false,
      litAt: -1,
    };
    const spawnYaw = laneYaw(def.spawnZ);
    const spawn = {
      pos: [laneX(def.spawnZ), def.spawnY, def.spawnZ],
      yaw: spawnYaw,
    };
    return {
      id: def.id,
      index: si,
      name: def.name,
      tagline: def.tagline,
      spawn,
      gates,
      updrafts,
      tower,
      towers: [tower],
      zStart: def.spawnZ,
      zEnd: def.tower.z,
      startSpeed: SHIP.startSpeed,
    };
  });
}
