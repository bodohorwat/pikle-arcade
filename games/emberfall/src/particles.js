// VFX layer — particles, rings, brush arcs, floating combat text, ground cracks
// and verlet ribbons (scarf / cloak). Real-time (never frozen by hitstop).
import { VIEW, BOSS } from './config.js';
import { clamp, lerp, easeOutCubic, easeOutExpo, noise1 } from './math.js';

const TAU = Math.PI * 2;
const FONT_SERIF = '"Noto Serif KR", "Nanum Myeongjo", "AppleMyungjo", "Batang", "Times New Roman", serif';
const FONT_SANS = '"Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';

function makeGlowSprite(rgb, size = 64) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, `rgba(${rgb},1)`);
  gr.addColorStop(0.35, `rgba(${rgb},0.55)`);
  gr.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = gr;
  g.fillRect(0, 0, size, size);
  return c;
}

function makeInkSprite() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gr.addColorStop(0, 'rgba(8,9,12,0.95)');
  gr.addColorStop(0.55, 'rgba(8,9,12,0.75)');
  gr.addColorStop(0.85, 'rgba(8,9,12,0.25)');
  gr.addColorStop(1, 'rgba(8,9,12,0)');
  g.fillStyle = gr;
  // slightly lumpy blob
  g.beginPath();
  const n = 14;
  for (let i = 0; i <= n; i += 1) {
    const a = (i / n) * TAU;
    const r = size * 0.34 + Math.sin(a * 3 + 1.3) * size * 0.05 + Math.sin(a * 5 + 0.4) * size * 0.035;
    const x = size / 2 + Math.cos(a) * r;
    const y = size / 2 + Math.sin(a) * r;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.closePath();
  g.fill();
  return c;
}

// ---------------------------------------------------------------------------
// Verlet ribbon (scarf, cloak tails) — follow-through & overlapping action.
// ---------------------------------------------------------------------------
export class Ribbon {
  constructor(count, seg, opts = {}) {
    this.count = count;
    this.seg = seg;
    this.gravity = opts.gravity ?? 520;
    this.damping = opts.damping ?? 0.9;
    this.iterations = opts.iterations ?? 2;
    this.pts = [];
    this.ready = false;
  }

  reset(x, y) {
    this.pts = [];
    for (let i = 0; i < this.count; i += 1) {
      const px = x + i * this.seg * 0.6;
      this.pts.push({ x: px, y: y + i * 2, px, py: y + i * 2 });
    }
    this.ready = true;
  }

  update(dt, ax, ay, windX, windY = 0) {
    if (!this.ready) this.reset(ax, ay);
    const d = Math.min(dt, 0.033);
    const pts = this.pts;
    pts[0].x = ax;
    pts[0].y = ay;
    pts[0].px = ax;
    pts[0].py = ay;
    for (let i = 1; i < this.count; i += 1) {
      const p = pts[i];
      const vx = (p.x - p.px) * this.damping;
      const vy = (p.y - p.py) * this.damping;
      p.px = p.x;
      p.py = p.y;
      p.x += vx + windX * d * d * 60;
      p.y += vy + (this.gravity + windY) * d * d;
    }
    for (let k = 0; k < this.iterations; k += 1) {
      for (let i = 1; i < this.count; i += 1) {
        const a = pts[i - 1];
        const b = pts[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const diff = (dist - this.seg) / dist;
        b.x -= dx * diff;
        b.y -= dy * diff;
      }
    }
  }

  draw(ctx, colorStart, colorEnd, width) {
    const pts = this.pts;
    if (!pts.length) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < this.count - 1; i += 1) {
      const t = i / (this.count - 1);
      ctx.strokeStyle = t < 0.5 ? colorStart : colorEnd;
      ctx.globalAlpha = lerp(0.9, 0.25, t);
      ctx.lineWidth = lerp(width, 1.5, t);
      ctx.beginPath();
      ctx.moveTo(pts[i].x, pts[i].y);
      ctx.lineTo(pts[i + 1].x, pts[i + 1].y);
      ctx.stroke();
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// FX system
// ---------------------------------------------------------------------------
export class FX {
  constructor() {
    this.parts = [];
    this.rings = [];
    this.arcs = [];
    this.texts = [];
    this.cracks = [];
    this.ambientAcc = 0;
    this.ashAcc = 0;
    this.poolTimer = 0;
    this.sprites = {
      ember: makeGlowSprite('255,160,74'),
      gold: makeGlowSprite('255,224,150'),
      teal: makeGlowSprite('126,244,236'),
      white: makeGlowSprite('255,250,238'),
      red: makeGlowSprite('255,74,40'),
      ink: makeInkSprite(),
      dust: makeGlowSprite('176,170,150'),
    };
  }

  reset() {
    this.parts.length = 0;
    this.rings.length = 0;
    this.arcs.length = 0;
    this.texts.length = 0;
    this.cracks.length = 0;
  }

  // ---- emitters ----
  addPart(o) {
    if (this.parts.length > 900) return;
    this.parts.push({
      x: 0, y: 0, vx: 0, vy: 0, life: 0.5, max: 0.5, size: 4, sprite: 'ember',
      grav: 0, drag: 0.9, additive: true, rot: 0, vr: 0, sway: 0, swayPhase: Math.random() * TAU, fadeIn: 0, ...o,
    });
  }

  burst(x, y, count, opts = {}) {
    const {
      sprite = 'ember', speed = [120, 520], angle = [0, TAU], life = [0.3, 0.7], size = [2, 5],
      grav = 400, drag = 0.9, additive = true, spread = 0,
    } = opts;
    for (let i = 0; i < count; i += 1) {
      const a = lerp(angle[0], angle[1], Math.random()) + (Math.random() - 0.5) * spread;
      const sp = lerp(speed[0], speed[1], Math.random());
      const lf = lerp(life[0], life[1], Math.random());
      this.addPart({
        x: x + (Math.random() - 0.5) * 8, y: y + (Math.random() - 0.5) * 8,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: lf, max: lf, size: lerp(size[0], size[1], Math.random()),
        sprite, grav, drag, additive, rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 8,
      });
    }
  }

  addRing(x, y, o = {}) {
    this.rings.push({
      x, y, r0: 8, r1: 120, life: 0.35, max: 0.35, width: 4, color: '255,240,210', additive: true, flat: 1, ...o,
    });
  }

  addArc(o) {
    this.arcs.push({
      x: 0, y: 0, r: 100, a0: -1.5, a1: 0.6, life: 0.18, max: 0.18, width: 26,
      color: '255,150,80', core: '255,245,220', trail: 1, ...o,
    });
  }

  addText(x, y, text, o = {}) {
    this.texts.push({
      x, y, vy: -46, life: 0.9, max: 0.9, text, size: 24, color: '#ffe9c6', stroke: 'rgba(6,6,8,0.85)',
      font: FONT_SERIF, weight: 800, pop: 1.5, ...o,
    });
  }

  addCrack(x, o = {}) {
    this.cracks.push({ x, y: VIEW.GROUND_Y + 2, life: 1.1, max: 1.1, seed: Math.floor(Math.random() * 1000), len: 150, ...o });
  }

  // ---- event translation ----
  handle(events, state) {
    for (const e of events) {
      switch (e.type) {
        case 'slash-light':
          this.heroSlash(e.x, e.y, e.facing, e.swing, 88, 20, 0.16);
          break;
        case 'slash-heavy':
          this.heroSlash(e.x, e.y, e.facing, e.swing, 118, 36, 0.26, 1.3);
          break;
        case 'parry':
          this.emitParry(e);
          break;
        case 'guard':
          this.addRing(e.x, e.y, { r1: 70, life: 0.22, width: 5, color: '210,200,180' });
          this.burst(e.x, e.y, 10, { sprite: 'gold', speed: [140, 420], life: [0.15, 0.35], size: [2, 4], additive: true, angle: [-2.6, -0.5] });
          this.burst(e.x, e.y, 4, { sprite: 'ink', speed: [40, 160], life: [0.4, 0.7], size: [10, 22], additive: false, grav: 300 });
          this.addText(e.x, e.y - 26, '가드', { size: 20, color: '#d8cdb8', pop: 1.2 });
          break;
        case 'hit-boss': {
          const n = e.heavy ? 22 : 10;
          this.burst(e.x, e.y, n, { sprite: 'gold', speed: [160, e.heavy ? 760 : 480], life: [0.18, 0.5], size: [2, e.heavy ? 5 : 4] });
          this.burst(e.x, e.y, e.heavy ? 12 : 5, { sprite: 'ember', speed: [80, 340], life: [0.3, 0.7], size: [2, 5], grav: -120 });
          this.burst(e.x, e.y, e.heavy ? 6 : 3, { sprite: 'ink', speed: [50, 260], life: [0.4, 0.8], size: [12, 30], additive: false, grav: 420 });
          this.addRing(e.x, e.y, { r1: e.heavy ? 95 : 55, life: 0.2, width: e.heavy ? 6 : 3, color: '255,214,150' });
          this.addText(e.x, e.y - 30, `${e.damage}`, {
            size: e.heavy ? 34 : 24, color: e.heavy ? '#ffd27a' : '#f6ecd8', pop: e.heavy ? 1.7 : 1.4,
          });
          break;
        }
        case 'hit-taken':
          this.burst(e.x, e.y, 16, { sprite: 'red', speed: [140, 560], life: [0.2, 0.55], size: [2, 5], angle: [-2.8, -0.3] });
          this.burst(e.x, e.y, 8, { sprite: 'ink', speed: [60, 300], life: [0.4, 0.8], size: [12, 28], additive: false });
          this.addRing(e.x, e.y, { r1: 80, life: 0.22, width: 5, color: '255,90,60' });
          if (e.damage > 0) this.addText(e.x, e.y - 30, `-${e.damage}`, { size: 30, color: '#ff7a55', pop: 1.6 });
          break;
        case 'reflect':
          this.addRing(e.x, e.y, { r1: 46, life: 0.18, width: 3, color: '255,196,120' });
          break;
        case 'reflect-hit':
          this.burst(e.x, e.y, 16, { sprite: e.perfect ? 'teal' : 'gold', speed: [160, 620], life: [0.2, 0.5], size: [2, 5] });
          this.burst(e.x, e.y, 8, { sprite: 'ember', speed: [80, 320], life: [0.3, 0.7], size: [2, 4] });
          this.addRing(e.x, e.y, { r1: 90, life: 0.24, width: 4, color: e.perfect ? '130,244,236' : '255,210,150' });
          this.addText(e.x, e.y - 26, `${e.damage}`, { size: 26, color: e.perfect ? '#a8f6ef' : '#ffe0a8', pop: 1.4 });
          break;
        case 'jump':
          this.burst(e.x, e.y - 2, 5, { sprite: 'dust', speed: [30, 140], life: [0.25, 0.45], size: [10, 20], additive: false, grav: -20, angle: [Math.PI + 0.3, TAU - 0.3] });
          break;
        case 'land':
          this.burst(e.x, VIEW.GROUND_Y - 2, 8, { sprite: 'dust', speed: [40, 190], life: [0.25, 0.5], size: [10, 24], additive: false, grav: -10, angle: [Math.PI + 0.15, TAU - 0.15] });
          this.addRing(e.x, VIEW.GROUND_Y, { r1: 44, life: 0.16, width: 2, color: '200,190,170', flat: 0.24 });
          break;
        case 'dash':
          this.burst(e.x, e.y - 44, 6, { sprite: 'dust', speed: [40, 160], life: [0.2, 0.4], size: [10, 20], additive: false, grav: 0, angle: [Math.PI - 0.4, Math.PI + 0.4] });
          break;
        case 'boss-telegraph':
          this.addRing(e.x - 54, e.y - 210, { r0: 6, r1: 52, life: 0.35, width: 2.5, color: '126,244,236' });
          break;
        case 'boss-strike':
          this.emitBossStrike(e);
          break;
        case 'shockwave':
          this.burst(e.x, VIEW.GROUND_Y - 6, 14, { sprite: 'ember', speed: [120, 420], life: [0.3, 0.8], size: [2, 5], angle: [-2.4, -0.7] });
          this.burst(e.x, VIEW.GROUND_Y - 4, 8, { sprite: 'dust', speed: [50, 220], life: [0.3, 0.6], size: [12, 26], additive: false, angle: [-2.9, -0.2] });
          this.addCrack(e.x, { len: 90, life: 0.8 });
          break;
        case 'posture-break':
          this.emitPostureBreak(e);
          break;
        case 'execution-start':
          this.emitExecution(e);
          break;
        case 'execution-end':
          this.addRing(e.x, e.y, { r0: 20, r1: 220, life: 0.4, width: 8, color: '255,236,190' });
          this.addRing(e.x, e.y, { r0: 10, r1: 150, life: 0.3, width: 4, color: '255,140,80' });
          this.burst(e.x, e.y, 34, { sprite: 'gold', speed: [120, 700], life: [0.3, 0.8], size: [2, 5] });
          break;
        case 'phase-2':
          this.emitPhase(e);
          break;
        case 'phase-imminent':
          this.addRing(e.x, e.y, { r0: 20, r1: 120, life: 0.3, width: 4, color: '255,110,70' });
          break;
        case 'boss-death':
          this.emitBossDeath(e);
          break;
        case 'player-death':
          this.burst(e.x, e.y, 26, { sprite: 'ink', speed: [60, 380], life: [0.5, 1.2], size: [14, 40], additive: false, grav: 300 });
          this.burst(e.x, e.y, 14, { sprite: 'ember', speed: [80, 420], life: [0.5, 1.1], size: [2, 5], grav: -60 });
          this.addRing(e.x, e.y, { r0: 10, r1: 140, life: 0.5, width: 5, color: '255,70,40' });
          break;
        default:
          break;
      }
    }
  }

  heroSlash(x, y, facing, swing, radius, width, life, glow = 1) {
    const hx = x + facing * 8;
    const hy = y - 88;
    const dir = facing;
    const flip = dir === -1 ? (a) => Math.PI - a : (a) => a;
    // swing +1: high→low; swing -1: low→high (alternate combo)
    const a0 = swing === 1 ? flip(-1.55) : flip(0.85);
    const a1 = swing === 1 ? flip(0.72) : flip(-1.35);
    this.addArc({ x: hx, y: hy, r: radius, a0, a1, life, max: life, width, color: '255,132,60', core: '255,246,224', dir: dir * swing });
    if (glow > 1) this.addArc({ x: hx, y: hy, r: radius + 14, a0: a0 * 0.96, a1: a1 * 0.96, life: life * 0.9, max: life * 0.9, width: width * 1.6, color: '255,110,40', core: '255,210,150', dir: dir * swing, soft: true });
  }

  emitParry(e) {
    const { x, y, perfect } = e;
    this.addRing(x, y, { r0: 8, r1: perfect ? 190 : 110, life: 0.38, width: perfect ? 8 : 4, color: '255,246,222' });
    this.addRing(x, y, { r0: 6, r1: perfect ? 120 : 70, life: 0.3, width: 4, color: '255,130,64' });
    if (perfect) this.addRing(x, y, { r0: 4, r1: 260, life: 0.5, width: 2.5, color: '140,244,236' });
    this.burst(x, y, perfect ? 40 : 18, { sprite: 'gold', speed: [180, perfect ? 980 : 600], life: [0.2, 0.6], size: [2, 5] });
    this.burst(x, y, perfect ? 26 : 12, { sprite: 'ember', speed: [120, 640], life: [0.3, 0.8], size: [2, 5], grav: -100 });
    this.burst(x, y, perfect ? 14 : 6, { sprite: 'teal', speed: [100, 500], life: [0.15, 0.4], size: [2, 4] });
    this.burst(x, y, perfect ? 10 : 5, { sprite: 'ink', speed: [60, 320], life: [0.45, 0.9], size: [14, 34], additive: false, grav: 460 });
    // directional burst toward the boss
    this.burst(x, y, perfect ? 18 : 8, { sprite: 'white', speed: [500, 1200], life: [0.12, 0.3], size: [2, 4], angle: [-0.6, 0.6] });
    this.addText(x, y - 44, perfect ? '완벽 패링' : '패링', {
      size: perfect ? 30 : 22, color: perfect ? '#ffe9b0' : '#e9dcc0', pop: perfect ? 1.55 : 1.25, life: perfect ? 1.05 : 0.8,
    });
  }

  emitBossStrike(e) {
    const { x, y, kind, shape, result } = e;
    if (kind === 'slam') {
      this.addRing(x - 90, VIEW.GROUND_Y, { r0: 20, r1: 200, life: 0.32, width: 5, color: '255,150,80', flat: 0.22 });
      this.burst(x - 90, VIEW.GROUND_Y - 4, 26, { sprite: 'dust', speed: [80, 460], life: [0.35, 0.8], size: [14, 34], additive: false, angle: [Math.PI + 0.1, TAU - 0.1] });
      this.burst(x - 90, VIEW.GROUND_Y - 6, 18, { sprite: 'ember', speed: [140, 620], life: [0.3, 0.9], size: [2, 5], angle: [-2.6, -0.5] });
      this.addCrack(x - 90, { len: 190, life: 1.3 });
      return;
    }
    if (kind === 'plunge') {
      const tx = e.plungeX ?? x;
      this.addRing(tx, VIEW.GROUND_Y, { r0: 20, r1: 230, life: 0.4, width: 7, color: '255,170,90', flat: 0.24 });
      this.addRing(tx, VIEW.GROUND_Y - 8, { r0: 10, r1: 150, life: 0.28, width: 4, color: '255,240,210', flat: 0.3 });
      this.burst(tx, VIEW.GROUND_Y - 6, 34, { sprite: 'dust', speed: [100, 560], life: [0.35, 0.9], size: [16, 40], additive: false, angle: [Math.PI + 0.05, TAU - 0.05] });
      this.burst(tx, VIEW.GROUND_Y - 10, 26, { sprite: 'ember', speed: [160, 720], life: [0.3, 0.9], size: [2, 5], angle: [-2.7, -0.45] });
      this.burst(tx, VIEW.GROUND_Y - 10, 12, { sprite: 'ink', speed: [80, 420], life: [0.5, 1.0], size: [18, 44], additive: false });
      this.addCrack(tx, { len: 260, life: 1.5 });
      return;
    }
    // melee swings: big brush arcs sweeping toward the player (boss faces left)
    let a0; let a1; let r = 252;
    if (shape === 'vertical') { a0 = -1.5; a1 = -4.05; r = 258; }
    else if (shape === 'horizontal') { a0 = -2.3; a1 = -3.95; r = 262; }
    else if (shape === 'horizontal-reverse') { a0 = -3.95; a1 = -2.3; r = 262; }
    else { a0 = -1.5; a1 = -4.05; r = 258; }
    this.addArc({ x, y: y - 170, r, a0, a1, life: 0.26, max: 0.26, width: 64, color: '255,108,48', core: '255,246,226' });
    this.addArc({ x, y: y - 170, r: r + 26, a0: a0 * 0.97, a1: a1 * 0.97, life: 0.3, max: 0.3, width: 22, color: '126,244,236', core: '210,255,250', soft: true });
    // ground dust at the impact edge
    const tipX = x - r * 0.82;
    this.burst(tipX, VIEW.GROUND_Y - 4, 10, { sprite: 'dust', speed: [60, 300], life: [0.3, 0.6], size: [12, 28], additive: false, angle: [Math.PI + 0.1, TAU - 0.1] });
    this.addCrack(tipX, { len: 110, life: 0.9 });
  }

  emitPostureBreak(e) {
    const { x, y } = e;
    this.addRing(x, y, { r0: 12, r1: 280, life: 0.45, width: 9, color: '255,232,170' });
    this.addRing(x, y, { r0: 10, r1: 200, life: 0.35, width: 5, color: '126,244,236' });
    this.burst(x, y, 46, { sprite: 'gold', speed: [160, 920], life: [0.25, 0.7], size: [2, 6] });
    this.burst(x, y, 20, { sprite: 'white', speed: [200, 760], life: [0.15, 0.4], size: [2, 4] });
    this.burst(x, y, 14, { sprite: 'ink', speed: [80, 420], life: [0.5, 1.0], size: [16, 40], additive: false, grav: 300 });
    this.addText(x, y - 60, '자세 붕괴', { size: 42, color: '#ffe6a8', pop: 2.0, life: 1.2 });
  }

  emitExecution(e) {
    const { x, y } = e;
    this.addRing(x, y, { r0: 20, r1: 420, life: 0.55, width: 12, color: '255,240,212' });
    this.addRing(x, y, { r0: 16, r1: 300, life: 0.45, width: 6, color: '255,120,60' });
    this.burst(x, y, 70, { sprite: 'ember', speed: [140, 980], life: [0.4, 1.1], size: [2, 6], grav: -80 });
    this.burst(x, y, 36, { sprite: 'gold', speed: [200, 1000], life: [0.25, 0.7], size: [2, 5] });
    this.burst(x, y, 20, { sprite: 'ink', speed: [80, 520], life: [0.6, 1.2], size: [20, 50], additive: false, grav: 240 });
  }

  emitPhase(e) {
    const { x, y } = e;
    for (let i = 0; i < 4; i += 1) {
      this.addRing(x, y, { r0: 20, r1: 320 + i * 180, life: 0.9 + i * 0.2, width: 12 - i * 2, color: i % 2 ? '255,90,44' : '20,22,28', additive: i % 2 === 0 });
    }
    this.burst(x, y, 130, { sprite: 'ember', speed: [120, 1100], life: [0.5, 1.6], size: [2, 6], grav: -60, drag: 0.94 });
    this.burst(x, y, 60, { sprite: 'red', speed: [100, 760], life: [0.4, 1.2], size: [3, 8], grav: -30 });
    this.burst(x, y, 30, { sprite: 'ink', speed: [80, 560], life: [0.8, 1.6], size: [24, 60], additive: false, grav: -10 });
  }

  emitBossDeath(e) {
    const { x, y } = e;
    this.addRing(x, y, { r0: 20, r1: 520, life: 0.9, width: 14, color: '255,240,212' });
    this.addRing(x, y, { r0: 10, r1: 360, life: 0.7, width: 8, color: '255,120,60' });
    this.burst(x, y, 150, { sprite: 'ember', speed: [100, 1200], life: [0.6, 1.8], size: [2, 7], grav: -70, drag: 0.95 });
    this.burst(x, y, 60, { sprite: 'gold', speed: [160, 1000], life: [0.4, 1.0], size: [2, 5] });
    this.burst(x, y, 46, { sprite: 'ink', speed: [60, 560], life: [0.8, 1.8], size: [22, 60], additive: false, grav: 60 });
  }

  // ---- update (real time) ----
  update(dt, state, gameState, t) {
    // ambient embers / ash
    const title = gameState === 'title' || !state;
    const phase2 = !title && (state.boss.phase === 2 || state.boss.state === 'phase');
    const emberRate = title ? 22 : phase2 ? 52 : 15;
    const ashRate = title ? 5 : phase2 ? 14 : 5;
    this.ambientAcc += dt * emberRate;
    while (this.ambientAcc >= 1) {
      this.ambientAcc -= 1;
      const lf = 2.4 + Math.random() * 3.2;
      this.addPart({
        x: Math.random() * VIEW.W, y: VIEW.H * (0.25 + Math.random() * 0.75),
        vx: -30 - Math.random() * 46 + (phase2 ? Math.sin(t * 0.8 + Math.random()) * 60 : 0),
        vy: -22 - Math.random() * 54, life: lf, max: lf, size: 2 + Math.random() * 2.6,
        sprite: phase2 && Math.random() < 0.35 ? 'red' : 'ember', grav: -14, drag: 0.995, additive: true,
        sway: 14 + Math.random() * 22, fadeIn: 0.25,
      });
    }
    this.ashAcc += dt * ashRate;
    while (this.ashAcc >= 1) {
      this.ashAcc -= 1;
      const lf = 3 + Math.random() * 3;
      this.addPart({
        x: Math.random() * VIEW.W, y: -10 - Math.random() * 40, vx: -50 - Math.random() * 60, vy: 26 + Math.random() * 46,
        life: lf, max: lf, size: 3 + Math.random() * 5, sprite: 'dust', grav: 4, drag: 0.999, additive: false,
        sway: 20 + Math.random() * 20, fadeIn: 0.2, alpha: 0.32,
      });
    }

    // particles
    for (let i = this.parts.length - 1; i >= 0; i -= 1) {
      const p = this.parts[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.parts.splice(i, 1);
        continue;
      }
      p.vy += p.grav * dt;
      const dr = Math.pow(p.drag, dt * 60);
      p.vx *= dr;
      p.vy *= dr;
      p.x += (p.vx + (p.sway ? Math.sin(t * 1.7 + p.swayPhase) * p.sway : 0)) * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
    }
    for (let i = this.rings.length - 1; i >= 0; i -= 1) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) this.rings.splice(i, 1);
    }
    for (let i = this.arcs.length - 1; i >= 0; i -= 1) {
      const a = this.arcs[i];
      a.life -= dt;
      if (a.life <= 0) this.arcs.splice(i, 1);
    }
    for (let i = this.texts.length - 1; i >= 0; i -= 1) {
      const tx = this.texts[i];
      tx.life -= dt;
      tx.y += tx.vy * dt;
      tx.vy *= Math.pow(0.9, dt * 60);
      if (tx.life <= 0) this.texts.splice(i, 1);
    }
    for (let i = this.cracks.length - 1; i >= 0; i -= 1) {
      this.cracks[i].life -= dt;
      if (this.cracks[i].life <= 0) this.cracks.splice(i, 1);
    }
  }

  // ---- drawing ----
  drawLayer(ctx, layer) {
    if (layer === 'back') {
      this.drawCracks(ctx);
      for (const p of this.parts) if (!p.additive) this.drawPart(ctx, p);
    } else {
      // additive particles
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const p of this.parts) if (p.additive) this.drawPart(ctx, p);
      for (const r of this.rings) if (r.additive !== false) this.drawRing(ctx, r);
      ctx.restore();
      for (const r of this.rings) if (r.additive === false) this.drawRing(ctx, r);
      for (const a of this.arcs) this.drawArc(ctx, a);
      for (const t of this.texts) this.drawText(ctx, t);
    }
  }

  drawPart(ctx, p) {
    const k = clamp(p.life / p.max, 0, 1);
    let alpha = k < 0.15 ? k / 0.15 : Math.pow(k, 0.7);
    if (p.fadeIn && p.max - p.life < p.fadeIn) alpha *= (p.max - p.life) / p.fadeIn;
    if (p.alpha !== undefined) alpha *= p.alpha;
    const sprite = this.sprites[p.sprite] || this.sprites.ember;
    const s = p.size * (p.sprite === 'ink' ? 2.4 : 3.2);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    if (p.additive) ctx.globalCompositeOperation = 'lighter';
    ctx.translate(p.x, p.y);
    if (p.rot) ctx.rotate(p.rot);
    ctx.drawImage(sprite, -s / 2, -s / 2, s, s);
    ctx.restore();
  }

  drawRing(ctx, r) {
    const k = clamp(r.life / r.max, 0, 1);
    const radius = lerp(r.r1, r.r0, k * k * k); // quick out, settle
    ctx.save();
    ctx.strokeStyle = `rgba(${r.color},${Math.pow(k, 1.4) * 0.9})`;
    ctx.lineWidth = Math.max(0.5, r.width * k);
    ctx.beginPath();
    if (r.flat !== 1) ctx.ellipse(r.x, r.y, radius, radius * r.flat, 0, 0, TAU);
    else ctx.arc(r.x, r.y, radius, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  drawArc(ctx, a) {
    const k = clamp(a.life / a.max, 0, 1);
    const reveal = easeOutExpo(clamp((1 - k) * 2.2, 0, 1));
    const alpha = Math.pow(k, 0.8);
    const N = 14;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let pass = 0; pass < 2; pass += 1) {
      const soft = pass === 0;
      for (let i = 0; i < N; i += 1) {
        const t0 = (i / N) * reveal;
        const t1 = ((i + 1) / N) * reveal;
        const ang0 = lerp(a.a0, a.a1, t0);
        const ang1 = lerp(a.a0, a.a1, t1);
        const x0 = a.x + Math.cos(ang0) * a.r;
        const y0 = a.y + Math.sin(ang0) * a.r * 0.94;
        const x1 = a.x + Math.cos(ang1) * a.r;
        const y1 = a.y + Math.sin(ang1) * a.r * 0.94;
        const taper = Math.sin(Math.min(1, t1) * Math.PI) * 0.85 + 0.15;
        const w = a.width * taper * (soft ? 1.7 : 0.5) * alpha;
        ctx.strokeStyle = soft ? `rgba(${a.color},${0.32 * alpha})` : `rgba(${a.core || a.color},${0.85 * alpha})`;
        ctx.lineWidth = Math.max(0.5, w);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
      }
    }
    // main colored band
    for (let i = 0; i < N; i += 1) {
      const t0 = (i / N) * reveal;
      const t1 = ((i + 1) / N) * reveal;
      const ang0 = lerp(a.a0, a.a1, t0);
      const ang1 = lerp(a.a0, a.a1, t1);
      const x0 = a.x + Math.cos(ang0) * a.r;
      const y0 = a.y + Math.sin(ang0) * a.r * 0.94;
      const x1 = a.x + Math.cos(ang1) * a.r;
      const y1 = a.y + Math.sin(ang1) * a.r * 0.94;
      const taper = Math.sin(Math.min(1, t1) * Math.PI) * 0.8 + 0.2;
      ctx.strokeStyle = `rgba(${a.color},${0.55 * alpha * taper})`;
      ctx.lineWidth = Math.max(0.5, a.width * taper * alpha);
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawText(ctx, tx) {
    const k = clamp(tx.life / tx.max, 0, 1);
    const age = tx.max - tx.life;
    const pop = age < 0.1 ? lerp(tx.pop, 1, age / 0.1) : 1;
    ctx.save();
    ctx.globalAlpha = k < 0.25 ? k / 0.25 : 1;
    ctx.translate(tx.x, tx.y);
    ctx.scale(pop, pop);
    ctx.font = `${tx.weight} ${tx.size}px ${tx.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(3, tx.size * 0.16);
    ctx.strokeStyle = tx.stroke;
    ctx.strokeText(tx.text, 0, 0);
    ctx.fillStyle = tx.color;
    ctx.fillText(tx.text, 0, 0);
    ctx.restore();
  }

  drawCracks(ctx) {
    for (const c of this.cracks) {
      const k = clamp(c.life / c.max, 0, 1);
      ctx.save();
      ctx.globalAlpha = Math.min(1, k * 2.2) * 0.9;
      ctx.strokeStyle = 'rgba(6,7,9,0.95)';
      ctx.lineCap = 'round';
      // jagged fissure along the ground
      const segs = 7;
      ctx.beginPath();
      ctx.moveTo(c.x - c.len / 2, c.y);
      for (let i = 1; i <= segs; i += 1) {
        const n = noise1(c.seed + i * 7.7) * 2 - 1;
        ctx.lineTo(c.x - c.len / 2 + (c.len * i) / segs, c.y + n * 9);
      }
      ctx.lineWidth = 5 * k + 1.5;
      ctx.stroke();
      // glowing ember seam
      ctx.strokeStyle = `rgba(255,110,50,${0.7 * k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(c.x - c.len / 2 + 10, c.y + 1);
      for (let i = 1; i <= 4; i += 1) {
        const n = noise1(c.seed + 3 + i * 3.3) * 2 - 1;
        ctx.lineTo(c.x - c.len / 2 + 10 + (c.len * i) / 5.5, c.y + n * 5);
      }
      ctx.stroke();
      ctx.restore();
    }
  }
}

export { FONT_SERIF, FONT_SANS };
