// PAPER SKY — single source of truth for tuning numbers and world rules.
// Distance in world units (metres), time in seconds, fixed 60 Hz step.

export const STEP = 1 / 60;

export const SHIP = {
  startSpeed: 20,
  cruiseThrust: 11.5, // m/s² along heading (terminal cruise ≈ √(thrust/dragK) ≈ 24.6 m/s)
  boostThrust: 22.5, // Space / Shift "바람 가속" (terminal ≈ 35.5 m/s)
  dragK: 0.019, // quadratic drag: a = dragK · v²
  liftK: 0.0162, // wing lift: a = liftK · v² (balances gravity at cruise speed 24.6)
  gravity: 9.8,
  alignRate: 4.2, // 1/s — velocity direction chases the heading (glide inertia)
  yawRate: 1.7, // rad/s
  pitchRate: 1.1, // rad/s
  maxPitch: 0.72, // rad (~41°)
  pitchReturn: 0.6, // 1/s — nose eases back to level when no pitch input
  minSpeed: 6,
  maxSpeed: 46,
  rollGain: 0.62, // visual bank angle at full yaw input (rad)
  rollReturn: 5.0, // 1/s
  boostRamp: 7.0, // 1/s — thrust moves between cruise and boost
  gateBoost: 5.5, // m/s impulse on a clean paper-gate pass
  clippedLoss: 0.86, // speed multiplier when clipping closed gate leaves
  bumpLoss: 0.8, // speed multiplier when hitting the paper frame
  hitstopGate: 0.07, // s — 4 frames freeze on a clean gate pass
  hitstopClipped: 0.035,
  hitstopBump: 0.05,
};

export const WORLD = {
  cloudSeaY: 5.0, // soft cloud cushion floor (you bounce instead of crashing)
  cloudCushionAccel: 26,
  ceilingY: 78,
  laneHalfWidth: 30, // soft lateral wind lane around laneX(z)
  lanePushAccel: 0.9, // per metre beyond the lane edge
  lanePushMax: 26,
  backWallPastTower: 16, // metres past the tower before the headwind pushes back
  backPushAccel: 0.8,
  backPushMax: 22,
};

export const GATE = {
  innerRadius: 4.3, // paper opening the ship must fly through
  frameHalf: 6.6, // outer half-width of the folded paper frame
  cycle: 2.4, // seconds per open/close fold cycle
  openThreshold: 0.5, // openness ≥ 0.5 → clean pass (leaves folded open)
  perfectThreshold: 0.82, // openness ≥ 0.82 → perfect pass
  scoreClean: 100,
  scorePerfect: 150,
  scoreClipped: 20,
};

export const TOWER = {
  padRadius: 4.8, // horizontal capture radius of the landing pad
  approachTop: 9.0, // capture cylinder height above the pad
  maxLandSpeed: 29.0, // release boost before landing (cruise ≈ 24.6, boost terminal ≈ 34.4)
  maxLandVy: 3.5, // must not be climbing steeply when captured
  landDuration: 0.7, // s easing onto the pad
  restHeight: 0.55, // ship sits this far above the pad
  lanternCutscene: 2.3, // s at the lit tower before the route opens / victory
  score: 250,
};

export const UPDRAFT = {
  accel: 26, // m/s² upward inside the column
  edgeFalloff: 0.35, // strength at the column edge (1.0 at the core)
};

export const RANK = {
  sTime: 85,
  aTime: 130,
  sClean: 7, // clean-or-better gates out of 9
  aClean: 5,
};

export const STAGE_COUNT = 3;
export const GATES_PER_STAGE = 3;
export const TOTAL_GATES = STAGE_COUNT * GATES_PER_STAGE;
