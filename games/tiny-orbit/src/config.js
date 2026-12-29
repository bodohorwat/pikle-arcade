// TINY ORBIT — single source of truth for tuning numbers and world layout.
// All distances in world units (≈ 1 unit = gardener height), times in seconds, fixed 60 Hz step.

export const STEP = 1 / 60;

export const PLAYER = {
  eyeHeight: 0.5, // body centre above feet (seed-collect / camera look target)
  walkSpeed: 4.4,
  groundAccel: 34,
  groundFriction: 30,
  airAccel: 15,
  airDrag: 0.35, // fraction of airAccel when there is no input
  gravity: 22,
  jumpSpeed: 7.4,
  doubleJumpSpeed: 6.2,
  jumpCut: 0.5, // on early release, radial velocity is multiplied by this
  coyoteTime: 0.11, // requirement: 0.11 s
  jumpBuffer: 0.12, // requirement: 0.12 s
  maxFallSpeed: 16,
  upSlerpRate: 12, // 1/s — camera/up smoothing toward surface normal
  maxUpTurnRate: 4.0, // rad/s cap on smoothed up vector
  camHeadingRate: 2.2, // rad/s, only while forward-dominant input steers
  seedCollectRadius: 1.05,
  seedHover: 0.85, // floating height of a Star Seed above its ground point
  planterRadius: 1.2, // arc distance (units) where planting auto-triggers
  ringRadius: 0.95, // standing inside the gravity-jump ring starts the dwell
  ringReach: 2.2, // E/F reaches the ring from here
  ringDwell: 0.4, // seconds standing in the ring before auto-launch
  stepUp: 0.34, // ledges up to this height are stepped over; taller act as walls
  footstepStride: 2.3, // ground distance between footstep events
};

export const TRANSIT = {
  duration: 2.35, // seconds for the root-bridge orbit jump
  slowmo: 0.34, // real seconds of launch slow-motion
  slowmoScale: 0.34,
  arcLift: 0.34, // sideways bulge as a fraction of the planet-centre distance
  landSpeed: 2.6, // tangential speed kept after landing
  maxUpTurnRate: 3.2, // rad/s cap on camera up during transit
  camHeadingRate: 2.6,
};

export const HITSTOP = {
  seed: 0.05, // 3 frames
  plant: 0.13, // 8 frames
  bloom: 0.08,
};

export const WIN_DELAY = 1.55; // real seconds between final bloom and victory screen
export const BRIDGE_GROW_TIME = 1.15;
export const BLOOM_GROW_TIME = 1.0;

export const PLANET_COUNT = 3;
export const TOTAL_SEEDS = 6;
