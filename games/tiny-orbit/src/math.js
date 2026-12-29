// TINY ORBIT — pure vector math helpers (plain arrays [x, y, z], no engine dependency).
// Kept DOM/Three-free so the spherical-gravity simulation is deterministic and testable in Node.

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;

export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
export const addScaled = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len2 = (a) => a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
export const len = (a) => Math.sqrt(len2(a));
export const dist = (a, b) => len(sub(a, b));
export const lerp3 = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

export function norm(a) {
  const l = len(a);
  if (l < 1e-12) return [0, 1, 0];
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** a * (1-t) + b * t, re-normalised — unit direction interpolation with optional angle limit. */
export function nlerpDir(a, b, t) {
  return norm(lerp3(a, b, t));
}

/** Spherical linear interpolation between two unit directions. */
export function slerpDir(a, b, t) {
  if (t <= 0) return norm(a);
  if (t >= 1) return norm(b);
  const d = clamp(dot(a, b), -1, 1);
  const theta = Math.acos(d);
  if (theta < 1e-5) return nlerpDir(a, b, t);
  const s = Math.sin(theta);
  if (s < 1e-7) return norm(lerp3(a, b, t));
  const wa = Math.sin((1 - t) * theta) / s;
  const wb = Math.sin(t * theta) / s;
  return norm([a[0] * wa + b[0] * wb, a[1] * wa + b[1] * wb, a[2] * wa + b[2] * wb]);
}

export function angleBetween(a, b) {
  return Math.acos(clamp(dot(a, b), -1, 1));
}

/** Rotate unit direction `a` toward unit direction `b` by at most `maxAngle` radians (continuous, no sign flips). */
export function moveTowardDir(a, b, maxAngle) {
  if (maxAngle <= 0) return norm(a);
  const ang = angleBetween(a, b);
  if (ang <= maxAngle || ang < 1e-7) return norm(b);
  return slerpDir(a, b, maxAngle / ang);
}

/** Component of `v` perpendicular to unit vector `axis`. */
export function projectOnPlane(v, axis) {
  return sub(v, scale(axis, dot(v, axis)));
}

/** Rotate `v` around unit axis `k` by angle (radians) — Rodrigues. */
export function rotateAroundAxis(v, k, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kv = cross(k, v);
  const kd = dot(k, v);
  return [
    v[0] * c + kv[0] * s + k[0] * kd * (1 - c),
    v[1] * c + kv[1] * s + k[1] * kd * (1 - c),
    v[2] * c + kv[2] * s + k[2] * kd * (1 - c),
  ];
}

/** Any unit vector tangent to `up` (used as a stable fallback). */
export function anyTangent(up) {
  const ref = Math.abs(up[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  const t = cross(ref, up);
  if (len(t) < 1e-6) return [1, 0, 0];
  return norm(t);
}

/** Signed angle from tangent vector a to tangent vector b around `up` (radians, -π..π). */
export function signedAngleAround(a, b, up) {
  return Math.atan2(dot(cross(a, b), up), dot(a, b));
}

export const smoothstep = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
};
export const smootherstep = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
export const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
export const easeOutBack = (t) => {
  const x = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};
/** Frame-rate independent exponential approach factor. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/** Deterministic 32-bit PRNG (mulberry32) for decoration scatter. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Uniformly distributed unit vector from a PRNG (deterministic). */
export function randomDir(rng) {
  const z = rng() * 2 - 1;
  const a = rng() * Math.PI * 2;
  const r = Math.sqrt(Math.max(0, 1 - z * z));
  return [r * Math.cos(a), z, r * Math.sin(a)];
}

// ---- Quadratic Bezier helpers (orbit bridge / transit arc) ----
export function bezier3(p0, p1, p2, t) {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0],
    u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1],
    u * u * p0[2] + 2 * u * t * p1[2] + t * t * p2[2],
  ];
}
export function bezier3Tangent(p0, p1, p2, t) {
  const u = 1 - t;
  return [
    2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]),
    2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1]),
    2 * u * (p1[2] - p0[2]) + 2 * t * (p2[2] - p1[2]),
  ];
}
