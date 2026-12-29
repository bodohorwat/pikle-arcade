// Canvas2D renderer — ink-wash + ember art direction, ink-wash sprite characters
// with a 2D cutout rig (procedural fallback kept), telegraphs, HUD, title scene
// and the execution cut-in.
import { VIEW, PLAYER, BOSS, COMBO_WINDOW } from './config.js';
import { HERO_ART, BOSS_ART, SPRITE_DEVICE_SCALE } from './character-art.js';
import {
  clamp, lerp, noise1, easeOutCubic, easeOutBack, easeInQuad, easeOutExpo, easeInOutSine, formatTime,
} from './math.js';
import { Ribbon, FONT_SERIF, FONT_SANS } from './particles.js';

const TAU = Math.PI * 2;
const GROUND = VIEW.GROUND_Y;

function pathRound(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function drawBar(ctx, x, y, w, h, ratio, colors, bg, border, fromRight = false, pulse = 1) {
  ctx.save();
  const r = h / 2;
  pathRound(ctx, x, y, w, h, r);
  ctx.fillStyle = bg;
  ctx.fill();
  const clamped = clamp(ratio, 0, 1);
  if (clamped > 0.001) {
    ctx.save();
    pathRound(ctx, x, y, w, h, r);
    ctx.clip();
    const fw = Math.max(2, w * clamped);
    const gx = fromRight ? x + w - fw : x;
    const grad = ctx.createLinearGradient(gx, y, gx + fw, y);
    grad.addColorStop(0, colors[0]);
    grad.addColorStop(1, colors[1]);
    ctx.fillStyle = grad;
    ctx.globalAlpha = pulse;
    ctx.fillRect(gx, y, fw, h);
    ctx.restore();
    ctx.save();
    pathRound(ctx, x, y, w, h, r);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(x, y, w, h * 0.36);
    ctx.restore();
  }
  pathRound(ctx, x + 0.5, y + 0.5, w - 1, h - 1, r);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

export class Renderer {
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.assets = assets || {};
    this.scale = 1;
    this.scarf = new Ribbon(10, 7.5, { gravity: 460, damping: 0.9, iterations: 2 });
    this.cape = [
      new Ribbon(7, 10, { gravity: 260, damping: 0.88 }),
      new Ribbon(6, 10, { gravity: 300, damping: 0.88 }),
      new Ribbon(5, 9, { gravity: 320, damping: 0.9 }),
    ];
    this.ghosts = [];
    this.lastPlayerState = 'idle';
    this.spriteCache = new Map(); // img → { colorKey: offscreen canvas } (silhouettes / tints)
    this._prevBlade = null;
    this.parryFlash = 0; // hero silhouette flash timer on a successful parry (renderer-side)
    this._seenParries = 0;
    this._seenPerfect = 0;
  }

  // -------------------------------------------------------------------------
  // Offscreen sprite helpers — tint / silhouette the ink art through a scratch
  // canvas (source-atop fill), cached per source image.
  // -------------------------------------------------------------------------
  _spriteVariant(img, color, alpha = 1, mode = 'source-atop', key = null) {
    if (!img || typeof document === 'undefined') return null;
    let byKey = this.spriteCache.get(img);
    if (!byKey) {
      byKey = {};
      this.spriteCache.set(img, byKey);
    }
    const k = key || `${mode}|${color}|${alpha}`;
    if (!byKey[k]) {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0);
      x.globalCompositeOperation = mode;
      x.globalAlpha = alpha;
      x.fillStyle = color;
      x.fillRect(0, 0, c.width, c.height);
      x.globalAlpha = 1;
      if (mode !== 'source-atop' && mode !== 'source-in') {
        // blend modes paint over transparent pixels too — clip back to the sprite alpha
        x.globalCompositeOperation = 'destination-in';
        x.drawImage(img, 0, 0);
      }
      byKey[k] = c;
    }
    return byKey[k];
  }

  spriteSilhouette(img, color) {
    return this._spriteVariant(img, color, 1, 'source-atop');
  }

  spriteTint(img, color, alpha, mode) {
    return this._spriteVariant(img, color, alpha, mode, `${mode}|${color}|${alpha}`);
  }

  // Phase-2 "재의 폭풍" repaint: teal fissures / eyes are shifted to glowing ember
  // and the stone takes a warm wash (pixel pass + source-atop wash, built once).
  spritePhase2(img) {
    if (!img || typeof document === 'undefined') return img;
    let byKey = this.spriteCache.get(img);
    if (!byKey) {
      byKey = {};
      this.spriteCache.set(img, byKey);
    }
    if (byKey.phase2) return byKey.phase2;
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const x = c.getContext('2d');
    x.drawImage(img, 0, 0);
    const id = x.getImageData(0, 0, c.width, c.height);
    const d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      if (d[i + 3] > 8) {
        const teal = (g + b) * 0.5 - r;
        if (teal > 12) {
          const k = Math.min(1, (teal - 12) / 110);
          const lum = 0.3 * r + 0.59 * g + 0.11 * b;
          const nr = Math.min(255, 150 + lum * 0.75);
          const ng = Math.min(255, 30 + lum * 0.42);
          const nb = Math.min(255, 8 + lum * 0.22);
          d[i] = r + (nr - r) * k;
          d[i + 1] = g + (ng - g) * k;
          d[i + 2] = b + (nb - b) * k;
        }
      }
    }
    x.putImageData(id, 0, 0);
    x.globalCompositeOperation = 'source-atop';
    x.globalAlpha = 0.2;
    x.fillStyle = '#ff5a24';
    x.fillRect(0, 0, c.width, c.height);
    x.globalAlpha = 1;
    byKey.phase2 = c;
    return c;
  }

  resize() {
    if (typeof window === 'undefined') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    const s = coarse ? Math.min(dpr, 1.5) : dpr;
    const w = Math.round(VIEW.W * s);
    const h = Math.round(VIEW.H * s);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.scale = s;
  }

  // =========================================================================
  // Entry
  // =========================================================================
  render(view) {
    const { gameState, state, fx, t, dt } = view;
    const ctx = this.ctx;
    this.resize();
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    if (gameState === 'title' || !state) {
      this.drawTitle(ctx, fx, t);
      return;
    }

    const reduced = !!view.reducedMotion;
    // successful parry → whole hero silhouette flashes (perfect = brighter)
    if (state.stats) {
      const pf = state.stats.perfectParries || 0;
      const np = state.stats.parries || 0;
      if (pf > this._seenPerfect) this.parryFlash = 0.24;
      else if (np > this._seenParry) this.parryFlash = 0.13;
      this._seenPerfect = pf;
      this._seenParries = np;
    }
    if (this.parryFlash > 0) this.parryFlash = Math.max(0, this.parryFlash - (dt || 0));
    const trauma = reduced ? 0 : state.trauma;
    const shake = trauma * trauma;
    const sx = (noise1(t * 27.3) * 2 - 1) * shake * 12;
    const sy = (noise1(t * 33.1 + 17) * 2 - 1) * shake * 9;
    const rot = (noise1(t * 19.7 + 53) * 2 - 1) * shake * 0.016;

    let zoom = 1;
    if (!reduced && state.execution) {
      const u = clamp(state.execution.t / state.execution.duration, 0, 1);
      zoom = 1 + 0.05 * Math.sin(clamp(u * 1.5, 0, 1) * Math.PI);
    }
    if (!reduced && state.slowmo > 0 && state.pendingResult === 'victory') zoom = 1.03;

    ctx.save();
    ctx.translate(VIEW.W / 2 + sx, VIEW.H / 2 + sy);
    ctx.rotate(rot);
    ctx.scale(zoom, zoom);
    ctx.translate(-VIEW.W / 2, -VIEW.H / 2);

    this.drawBackground(ctx, state, t);
    fx.drawLayer(ctx, 'back');
    this.drawTelegraphUnder(ctx, state, t);
    this.drawBoss(ctx, state, t, dt, reduced);
    this.drawPlayer(ctx, state, t, dt, reduced);
    this.drawProjectiles(ctx, state, t);
    fx.drawLayer(ctx, 'front');
    this.drawTelegraphOver(ctx, state, t);
    ctx.restore();

    this.drawScreenFx(ctx, state, t, reduced);
    if (!state.execution) this.drawHud(ctx, state, t, view);
    this.drawExecutionCutIn(ctx, state, t, reduced);
  }

  // =========================================================================
  // Title
  // =========================================================================
  drawTitle(ctx, fx, t) {
    ctx.fillStyle = '#05070a';
    ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    const key = this.assets.keyart;
    if (key) {
      const sc = 1.08 + Math.sin(t * 0.08) * 0.01;
      const w = VIEW.W * sc;
      const h = VIEW.H * sc;
      const ox = -(w - VIEW.W) / 2 + Math.sin(t * 0.06) * 9;
      const oy = -(h - VIEW.H) / 2 + Math.cos(t * 0.045) * 5;
      ctx.drawImage(key, ox, oy, w, h);
    } else {
      const g = ctx.createLinearGradient(0, 0, VIEW.W, VIEW.H);
      g.addColorStop(0, '#0a1518');
      g.addColorStop(1, '#1a0c08');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    }
    // legibility gradients for the DOM title overlay
    const g = ctx.createLinearGradient(0, 0, 0, VIEW.H);
    g.addColorStop(0, 'rgba(4,6,9,0.78)');
    g.addColorStop(0.3, 'rgba(4,6,9,0.22)');
    g.addColorStop(0.62, 'rgba(4,6,9,0.12)');
    g.addColorStop(1, 'rgba(4,6,9,0.9)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    this.drawHanji(ctx, 0.1);
    fx.drawLayer(ctx, 'front');
    // vignette
    const vg = ctx.createRadialGradient(VIEW.W / 2, VIEW.H * 0.45, VIEW.H * 0.35, VIEW.W / 2, VIEW.H * 0.45, VIEW.H * 0.95);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.62)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, VIEW.W, VIEW.H);
  }

  drawHanji(ctx, alpha) {
    const hanji = this.assets.hanji;
    if (!hanji) return;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.globalAlpha = alpha;
    for (let x = 0; x < VIEW.W; x += 640) {
      for (let y = 0; y < VIEW.H; y += 640) ctx.drawImage(hanji, x, y, 640, 640);
    }
    ctx.restore();
  }

  // =========================================================================
  // Background
  // =========================================================================
  drawBackground(ctx, state, t) {
    const b = state.boss;
    const p = state.player;
    const phase2 = b.phase === 2 || b.state === 'phase';
    const par = clamp((p.x - 640) / 640, -1, 1);
    const bg = this.assets.arenaBg;
    if (bg) {
      const sc = 1.05;
      const w = VIEW.W * sc;
      const h = VIEW.H * sc;
      const ox = -(w - VIEW.W) / 2 - par * 12 + Math.sin(t * 0.07) * 4;
      const oy = -(h - VIEW.H) / 2 + Math.sin(t * 0.05) * 2;
      ctx.drawImage(bg, ox, oy, w, h);
    } else {
      ctx.fillStyle = '#0b1214';
      ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    }

    // colour grade: phase 1 teal dusk → phase 2 vermilion storm
    const grade = ctx.createLinearGradient(0, 0, 0, VIEW.H);
    if (phase2) {
      grade.addColorStop(0, 'rgba(90,14,8,0.50)');
      grade.addColorStop(0.5, 'rgba(150,30,12,0.18)');
      grade.addColorStop(1, 'rgba(10,4,4,0.62)');
    } else {
      grade.addColorStop(0, 'rgba(8,22,26,0.22)');
      grade.addColorStop(0.5, 'rgba(8,18,22,0.05)');
      grade.addColorStop(1, 'rgba(4,8,10,0.5)');
    }
    ctx.fillStyle = grade;
    ctx.fillRect(0, 0, VIEW.W, VIEW.H);

    // warm light bloom from the right (ember storm in phase 2)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const bloomX = VIEW.W * 0.82;
    const bloom = ctx.createRadialGradient(bloomX, 120, 10, bloomX, 120, phase2 ? 780 : 520);
    bloom.addColorStop(0, phase2 ? 'rgba(255,96,44,0.30)' : 'rgba(255,140,70,0.12)');
    bloom.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bloom;
    ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    // cool teal mist drifting left→right
    for (let i = 0; i < 3; i += 1) {
      const y = 440 + i * 42 + Math.sin(t * 0.2 + i) * 8;
      const x = ((t * (10 + i * 5) + i * 500) % (VIEW.W + 800)) - 400;
      const mg = ctx.createRadialGradient(x, y, 0, x, y, 440);
      mg.addColorStop(0, phase2 ? 'rgba(255,90,40,0.05)' : 'rgba(140,220,220,0.07)');
      mg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = mg;
      ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    }
    ctx.restore();

    this.drawHanji(ctx, 0.12);

    // ground plane
    const gg = ctx.createLinearGradient(0, GROUND - 8, 0, VIEW.H);
    gg.addColorStop(0, 'rgba(6,8,10,0)');
    gg.addColorStop(0.1, 'rgba(6,8,10,0.46)');
    gg.addColorStop(1, 'rgba(3,4,6,0.9)');
    ctx.fillStyle = gg;
    ctx.fillRect(0, GROUND - 8, VIEW.W, VIEW.H - GROUND + 8);

    // ink horizon stroke (arena edge)
    ctx.save();
    ctx.strokeStyle = 'rgba(6,8,10,0.9)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let x = 0; x <= VIEW.W; x += 32) {
      const y = GROUND + Math.sin(x * 0.021) * 3 + Math.sin(x * 0.0063 + 1.2) * 3;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    // subtle arena boundary posts (staging)
    for (const px of [VIEW.ARENA_LEFT - 34, VIEW.ARENA_RIGHT + 34]) {
      const pg = ctx.createLinearGradient(0, GROUND - 150, 0, GROUND);
      pg.addColorStop(0, 'rgba(8,10,12,0)');
      pg.addColorStop(1, 'rgba(8,10,12,0.55)');
      ctx.fillStyle = pg;
      ctx.fillRect(px - 3, GROUND - 150, 6, 150);
    }
    ctx.restore();

    if (phase2) this.drawStorm(ctx, state, t);
  }

  drawStorm(ctx, state, t) {
    const b = state.boss;
    const mix = b.state === 'phase' ? clamp(state.phaseFx * 1.25, 0, 1) : 1;
    ctx.save();
    // rolling ink clouds across the middle band
    for (let i = 0; i < 6; i += 1) {
      const cx = ((t * (26 + i * 9) + i * 320) % (VIEW.W + 700)) - 350;
      const cy = 150 + (i % 3) * 110 + Math.sin(t * 0.5 + i * 1.7) * 26;
      const R = 220 + (i % 2) * 90;
      const g = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R);
      g.addColorStop(0, `rgba(8,7,10,${0.34 * mix})`);
      g.addColorStop(0.6, `rgba(8,7,10,${0.2 * mix})`);
      g.addColorStop(1, 'rgba(8,7,10,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    }
    // crimson storm glow along the top
    const g2 = ctx.createLinearGradient(0, 0, 0, 300);
    g2.addColorStop(0, `rgba(255,70,30,${0.2 * mix})`);
    g2.addColorStop(1, 'rgba(255,70,30,0)');
    ctx.fillStyle = g2;
    ctx.fillRect(0, 0, VIEW.W, 300);
    ctx.restore();
  }

  // =========================================================================
  // Telegraph previews
  // =========================================================================
  drawTelegraphUnder(ctx, state, t) {
    const b = state.boss;
    if (b.state !== 'windup' && b.state !== 'gap') return;
    const beat = b.beats[b.beatIndex];
    if (!beat) return;
    const prog = clamp(b.stateTime / beat.delay, 0, 1);
    if (beat.shape === 'plunge') {
      const tx = b.plungeX ?? b.x;
      const R = beat.radius;
      ctx.save();
      const g = ctx.createRadialGradient(tx, GROUND, 10, tx, GROUND, R);
      g.addColorStop(0, `rgba(255,90,40,${0.14 + 0.2 * prog})`);
      g.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(tx, GROUND, R * (1 + (1 - prog) * 0.3), R * 0.34, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    } else if (beat.shape === 'slam') {
      ctx.save();
      const g = ctx.createLinearGradient(VIEW.ARENA_LEFT, 0, b.x, 0);
      g.addColorStop(0, 'rgba(255,110,50,0)');
      g.addColorStop(1, `rgba(255,110,50,${0.1 + 0.2 * prog})`);
      ctx.fillStyle = g;
      ctx.fillRect(VIEW.ARENA_LEFT, GROUND - 26, b.x - VIEW.ARENA_LEFT - 70, 26);
      ctx.restore();
    }
  }

  drawTelegraphOver(ctx, state, t) {
    const b = state.boss;
    if (b.state !== 'windup' && b.state !== 'gap') return;
    const beat = b.beats[b.beatIndex];
    if (!beat) return;
    const prog = clamp(b.stateTime / beat.delay, 0, 1);
    const shape = beat.shape;
    const pulse = 0.55 + 0.45 * Math.sin(t * 26);
    const col = b.phase === 2 ? '255,96,48' : '255,124,64';
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    if (shape === 'plunge') {
      const tx = b.plungeX ?? b.x;
      const R = beat.radius;
      const shrink = 1 + (1 - prog) * 0.55;
      ctx.strokeStyle = `rgba(${col},${0.4 + 0.45 * prog})`;
      ctx.lineWidth = 3;
      ctx.setLineDash([14, 10]);
      ctx.lineDashOffset = -t * 70;
      ctx.beginPath();
      ctx.ellipse(tx, GROUND - 4, R * shrink, 28 * shrink, 0, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = `rgba(${col},${0.55 + 0.4 * pulse})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(tx - 22, GROUND - 30);
      ctx.lineTo(tx, GROUND - 6);
      ctx.lineTo(tx + 22, GROUND - 30);
      ctx.stroke();
      // falling line from the sky
      const lg = ctx.createLinearGradient(0, 40, 0, GROUND);
      lg.addColorStop(0, 'rgba(255,120,62,0)');
      lg.addColorStop(1, `rgba(${col},${0.15 + 0.3 * prog})`);
      ctx.strokeStyle = lg;
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 16]);
      ctx.lineDashOffset = t * 140;
      ctx.beginPath();
      ctx.moveTo(tx, 60);
      ctx.lineTo(tx, GROUND - 20);
      ctx.stroke();
      ctx.setLineDash([]);
    } else if (shape === 'slam') {
      const grad = ctx.createLinearGradient(b.x - 720, 0, b.x, 0);
      grad.addColorStop(0, 'rgba(255,120,62,0)');
      grad.addColorStop(1, `rgba(${col},${0.38 + 0.4 * prog})`);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4;
      ctx.setLineDash([22, 14]);
      ctx.lineDashOffset = t * 90;
      ctx.beginPath();
      ctx.moveTo(VIEW.ARENA_LEFT + 20, GROUND - 16);
      ctx.lineTo(b.x - 78, GROUND - 16);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      const reach = beat.reach;
      const x0 = b.x;
      const x1 = b.x - reach;
      if (shape === 'horizontal' || shape === 'horizontal-reverse') {
        const dirSign = shape === 'horizontal' ? -1 : 1;
        ctx.beginPath();
        ctx.moveTo(x0, GROUND - 168);
        ctx.quadraticCurveTo((x0 + x1) / 2, GROUND - 214, x1, GROUND - 122);
        ctx.quadraticCurveTo((x0 + x1) / 2, GROUND - 56, x0, GROUND - 34);
        ctx.closePath();
        ctx.fillStyle = `rgba(${col},${0.04 + 0.10 * prog})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(${col},${0.32 + 0.42 * prog})`;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([14, 10]);
        ctx.lineDashOffset = dirSign * t * 80;
        ctx.stroke();
        ctx.setLineDash([]);
      } else {
        const tx = x1 + 26;
        const lg = ctx.createLinearGradient(0, 70, 0, GROUND);
        lg.addColorStop(0, 'rgba(255,120,62,0)');
        lg.addColorStop(1, `rgba(${col},${0.25 + 0.32 * prog})`);
        ctx.strokeStyle = lg;
        ctx.lineWidth = 5 + 9 * prog;
        ctx.setLineDash([16, 12]);
        ctx.lineDashOffset = -t * 100;
        ctx.beginPath();
        ctx.moveTo(tx, 80);
        ctx.lineTo(tx, GROUND - 6);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = `rgba(255,238,210,${0.25 + 0.35 * prog})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tx, 140);
        ctx.lineTo(tx, GROUND - 8);
        ctx.stroke();
        const rr = 62 - 26 * prog;
        ctx.strokeStyle = `rgba(${col},${0.5 + 0.4 * pulse})`;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(tx, GROUND - 2, rr, rr * 0.28, 0, 0, TAU);
        ctx.stroke();
        ctx.fillStyle = `rgba(${col},${0.05 + 0.1 * prog})`;
        ctx.beginPath();
        ctx.ellipse(tx, GROUND - 2, rr * 1.35, rr * 0.38, 0, 0, TAU);
        ctx.fill();
      }
    }

    // breath condensation ring contracting toward the boss chest
    const bx = b.x - 24;
    const by = b.y - 206;
    const br = lerp(104, 16, easeInQuad(prog));
    ctx.strokeStyle = `rgba(170,248,242,${0.2 + 0.34 * prog})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, TAU);
    ctx.stroke();
    ctx.restore();
  }

  // =========================================================================
  // Boss — 재의 문지기, 회혼
  // =========================================================================
  bossPose(b, state, t) {
    const pose = {
      blade: -0.58, lean: 0, crouch: 0, leapY: 0, eye: 0.55, aura: 0, collapse: 0, alpha: 1, lift: 0,
    };
    const beat = b.beats && b.beats.length ? b.beats[Math.min(b.beatIndex, b.beats.length - 1)] : null;
    switch (b.state) {
      case 'intro':
        pose.crouch = 0.4;
        pose.eye = 0.2;
        break;
      case 'idle':
        pose.blade = -0.58 + Math.sin(t * 1.6) * 0.03;
        pose.lift = Math.sin(t * 1.6) * 2.5;
        break;
      case 'windup':
      case 'gap': {
        const prog = beat ? clamp(b.stateTime / beat.delay, 0, 1) : 0;
        const shape = beat ? beat.shape : 'vertical';
        pose.eye = 0.7 + prog * 1.1;
        pose.crouch = clamp((prog - 0.55) / 0.45, 0, 1) * 0.55;
        pose.lean = -0.07 * prog;
        if (shape === 'vertical') pose.blade = lerp(-0.58, 2.15, easeOutCubic(prog));
        else if (shape === 'horizontal') pose.blade = lerp(-0.58, 2.55, easeOutCubic(prog));
        else if (shape === 'horizontal-reverse') pose.blade = lerp(-0.58, 2.05, easeOutCubic(prog));
        else if (shape === 'slam') {
          pose.blade = lerp(-0.58, 2.85, easeOutCubic(prog));
          pose.crouch = 0.35 + 0.6 * easeInQuad(prog);
        } else if (shape === 'plunge') {
          pose.blade = lerp(-0.58, 2.9, easeOutCubic(Math.min(1, prog * 2)));
          pose.leapY = Math.sin(Math.min(1, prog / 0.94) * Math.PI) * 250;
        }
        break;
      }
      case 'strike': {
        const prog = clamp(b.stateTime / 0.1, 0, 1);
        const shape = beat ? beat.shape : 'vertical';
        pose.eye = 1.5;
        pose.crouch = 0.25;
        pose.lean = 0.2 * prog;
        if (shape === 'vertical') pose.blade = lerp(2.15, -1.25, easeOutExpo(prog));
        else if (shape === 'horizontal') pose.blade = lerp(2.55, -0.35, easeOutExpo(prog));
        else if (shape === 'horizontal-reverse') pose.blade = lerp(2.05, -0.1, easeOutExpo(prog));
        else if (shape === 'slam') pose.blade = lerp(2.85, -1.4, easeOutExpo(prog));
        else if (shape === 'plunge') pose.blade = lerp(2.9, -1.3, easeOutExpo(prog));
        break;
      }
      case 'recovery': {
        const u = clamp(b.stateTime / Math.max(0.2, b.recoveryTime), 0, 1);
        pose.blade = lerp(-1.15, -0.58, easeOutCubic(u));
        pose.lean = 0.1 * (1 - u);
        pose.eye = 0.6;
        pose.lift = Math.sin(t * 3) * 2;
        break;
      }
      case 'broken':
      case 'execution':
        pose.blade = -1.32;
        pose.lean = 0.3;
        pose.crouch = 1;
        pose.eye = -1;
        break;
      case 'stagger': {
        const u = clamp(b.stateTime / BOSS.STAGGER_TIME, 0, 1);
        pose.crouch = 1 - u;
        pose.blade = lerp(-1.3, -0.58, u);
        pose.lean = 0.3 * (1 - u);
        pose.eye = -0.6 * (1 - u);
        break;
      }
      case 'phase': {
        const u = clamp(b.stateTime / BOSS.PHASE_TRANSITION_TIME, 0, 1);
        pose.blade = lerp(-0.58, 2.3, easeOutCubic(Math.min(1, u * 3)));
        pose.eye = 1.6;
        pose.aura = Math.sin(Math.min(1, u * 1.15) * Math.PI);
        pose.crouch = 0.2 * (1 - Math.min(1, u * 3));
        break;
      }
      case 'dead': {
        const u = clamp(state.outcomeTimer / BOSS.DEATH_TIME, 0, 1);
        pose.collapse = u;
        pose.blade = -1.3;
        pose.lean = 0.35 * u;
        pose.eye = -1;
        pose.alpha = 1 - clamp((u - 0.45) / 0.55, 0, 1) * 0.9;
        break;
      }
      default:
        break;
    }
    if (b.phase === 2 && !['dead', 'broken', 'execution'].includes(b.state)) pose.eye = Math.max(pose.eye, 0.9);
    return pose;
  }

  drawBoss(ctx, state, t, dt, reduced) {
    const bodyImg = this.assets[BOSS_ART.bodyKey];
    const armImg = this.assets[BOSS_ART.armKey];
    if (bodyImg && armImg) {
      this.drawBossRig(ctx, state, t, dt, reduced, bodyImg, armImg);
      return;
    }
    this.drawBossProcedural(ctx, state, t, dt, reduced); // fallback: vector shapes
  }

  // Ink-wash boss: body cutout + separate right-arm/greatsword part on a shoulder
  // pivot. Both parts share one 2x frame (BOSS_ART), so the arm swings around the
  // real shoulder joint while every pose transform (crouch, lean, collapse, leap,
  // squash) still wraps the whole rig.
  drawBossRig(ctx, state, t, dt, reduced, bodyImg, armImg) {
    const b = state.boss;
    const pose = this.bossPose(b, state, t);
    const x = b.x;
    const y = b.y - pose.leapY;
    const A = BOSS_ART;
    const phase2 = b.phase === 2 || b.state === 'phase';

    // ground shadow
    ctx.save();
    const airK = clamp(pose.leapY / 300, 0, 1);
    ctx.globalAlpha = (0.55 - airK * 0.35) * pose.alpha;
    ctx.fillStyle = '#030406';
    ctx.beginPath();
    ctx.ellipse(b.x, GROUND + 4, 128 * (1 - airK * 0.3), 17 * (1 - airK * 0.3), 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // phase-2 ember aura behind the boss
    if (phase2 && pose.alpha > 0.3) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, y - 170, 20, x, y - 170, 330);
      g.addColorStop(0, `rgba(255,96,40,${0.18 + pose.aura * 0.25})`);
      g.addColorStop(1, 'rgba(255,96,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 350, y - 520, 700, 700);
      ctx.restore();
    }
    if (pose.aura > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, y - 170, 20, x, y - 170, 440);
      g.addColorStop(0, `rgba(255,220,190,${0.4 * pose.aura})`);
      g.addColorStop(0.4, `rgba(255,90,40,${0.25 * pose.aura})`);
      g.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 480, y - 620, 960, 960);
      ctx.restore();
    }

    // ---- Verlet cape ribbons (behind the body) ----
    const anchors = [
      [x + 52, y - 208],
      [x + 50, y - 168],
      [x + 42, y - 130],
    ];
    const windX = 74 + Math.sin(t * 1.3) * 26 - pose.lean * 300;
    for (let i = 0; i < this.cape.length; i += 1) {
      const rib = this.cape[i];
      rib.update(dt, anchors[i][0], anchors[i][1], windX, 40 + pose.crouch * 120);
      rib.draw(ctx, 'rgba(30,33,40,0.92)', 'rgba(78,86,98,0.45)', 12 - i * 2);
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = pose.alpha;
    if (pose.collapse > 0) {
      ctx.translate(0, pose.collapse * 26);
      ctx.rotate(0.22 * pose.collapse);
      ctx.scale(1 + pose.collapse * 0.1, 1 - pose.collapse * 0.42);
    }
    // lean: positive = hunch toward the player (left) → counter-clockwise rotation
    ctx.rotate(-pose.lean + (reduced ? 0 : Math.sin(t * 38) * 0.006 * (b.flash > 0 ? 1 : 0)));
    ctx.scale(1 + pose.crouch * 0.045, 1 - pose.crouch * 0.085);
    ctx.translate(0, pose.lift);

    const bodySrc = phase2 ? this.spritePhase2(bodyImg) : bodyImg;
    const armSrc = phase2 ? this.spritePhase2(armImg) : armImg;

    // weapon arm follow-through: tiny drag from the angular velocity of the blade
    const blade = pose.blade;
    if (this._prevBlade === null) this._prevBlade = blade;
    const angVel = dt > 0 ? (blade - this._prevBlade) / dt : 0;
    this._prevBlade = blade;
    const drag = clamp(-angVel * 0.012, -0.16, 0.16) * (reduced ? 0.35 : 1);

    // silhouette rim halo (teal mist in phase 1, ember in phase 2)
    const rimSrc = this.spriteSilhouette(bodyImg, phase2 ? '#ff8a4c' : '#7ef0e4');
    if (rimSrc) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = phase2 ? 0.34 : 0.15;
      ctx.drawImage(rimSrc, A.offX - 3, A.offY - 3, A.w + 6, A.h + 6);
      ctx.restore();
    }

    // body sprite (feet anchor at local 0,0)
    ctx.drawImage(bodySrc, A.offX, A.offY, A.w, A.h);

    // pose-aura flash (phase transition): whole silhouette burns white-hot
    if (pose.aura > 0.02) {
      const sil = this.spriteSilhouette(bodyImg, '#fff2df');
      if (sil) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = clamp(pose.aura, 0, 1) * 0.34;
        ctx.drawImage(sil, A.offX, A.offY, A.w, A.h);
        ctx.restore();
      }
    }

    // weapon arm + greatsword cutout, pivoting on the shoulder joint
    const sx = A.offX + A.pivotX;
    const sy = A.offY + A.pivotY;
    const armRot = blade - A.restAngle + drag;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(armRot);
    // phase-2 ember edge light on the blade arm
    if (phase2) {
      const armRim = this.spriteSilhouette(armImg, '#ff8a4c');
      if (armRim) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.3;
        ctx.drawImage(armRim, -A.pivotX - 3, -A.pivotY - 3, A.w + 6, A.h + 6);
        ctx.restore();
      }
    }
    ctx.drawImage(armSrc, -A.pivotX, -A.pivotY, A.w, A.h);
    if (pose.aura > 0.02) {
      const silA = this.spriteSilhouette(armImg, '#fff2df');
      if (silA) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = clamp(pose.aura, 0, 1) * 0.34;
        ctx.drawImage(silA, -A.pivotX, -A.pivotY, A.w, A.h);
        ctx.restore();
      }
    }
    ctx.restore();

    // glowing eyes (additive; teal in phase 1, ember in phase 2)
    if (pose.eye > 0) {
      const eyeCol = phase2 ? '255,150,90' : '140,246,238';
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const eye of A.eyes) {
        const r = 7 + pose.eye * 12;
        const g = ctx.createRadialGradient(eye.x, eye.y, 1, eye.x, eye.y, r);
        g.addColorStop(0, `rgba(255,255,250,${clamp(0.25 + pose.eye * 0.22, 0, 0.6)})`);
        g.addColorStop(0.4, `rgba(${eyeCol},${clamp(0.24 + pose.eye * 0.26, 0, 0.68)})`);
        g.addColorStop(1, `rgba(${eyeCol},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(eye.x, eye.y, r, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    } else {
      // broken, dead eyes: a faint cold gleam flickers out
      ctx.save();
      for (const eye of A.eyes) {
        ctx.fillStyle = `rgba(120,140,140,${0.2 + 0.08 * Math.sin(t * 15)})`;
        ctx.beginPath();
        ctx.ellipse(eye.x, eye.y, 9, 3, -0.25, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    // hit flash: the full silhouette flashes cleanly (offscreen source-atop matte)
    if (b.flash > 1e-4) {
      const a = clamp(b.flash / 0.09, 0, 1);
      const silB = this.spriteSilhouette(bodyImg, '#fff3e0');
      const silA = this.spriteSilhouette(armImg, '#fff3e0');
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = a * 0.85;
      if (silB) ctx.drawImage(silB, A.offX, A.offY, A.w, A.h);
      if (silA) {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(armRot);
        ctx.drawImage(silA, -A.pivotX, -A.pivotY, A.w, A.h);
        ctx.restore();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  // Procedural fallback used only if the sprite art failed to load.
  drawBossProcedural(ctx, state, t, dt, reduced) {
    const b = state.boss;
    const pose = this.bossPose(b, state, t);
    const x = b.x;
    const y = b.y - pose.leapY;

    // ground shadow
    ctx.save();
    const airK = clamp(pose.leapY / 300, 0, 1);
    ctx.globalAlpha = (0.55 - airK * 0.35) * pose.alpha;
    ctx.fillStyle = '#030406';
    ctx.beginPath();
    ctx.ellipse(b.x, GROUND + 4, 118 * (1 - airK * 0.3), 16 * (1 - airK * 0.3), 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // phase-2 ember aura behind the boss
    if (b.phase === 2 && pose.alpha > 0.3) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, y - 150, 20, x, y - 150, 300);
      g.addColorStop(0, `rgba(255,96,40,${0.18 + pose.aura * 0.25})`);
      g.addColorStop(1, 'rgba(255,96,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 320, y - 470, 640, 640);
      ctx.restore();
    }
    if (pose.aura > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(x, y - 150, 20, x, y - 150, 420);
      g.addColorStop(0, `rgba(255,220,190,${0.4 * pose.aura})`);
      g.addColorStop(0.4, `rgba(255,90,40,${0.25 * pose.aura})`);
      g.addColorStop(1, 'rgba(255,90,40,0)');
      ctx.fillStyle = g;
      ctx.fillRect(x - 460, y - 600, 920, 920);
      ctx.restore();
    }

    // ---- cloak ribbons (behind body) ----
    const anchors = [
      [x + 34, y - 206],
      [x + 58, y - 194],
      [x + 14, y - 200],
    ];
    const windX = 210 + Math.sin(t * 1.3) * 60 - pose.lean * 300;
    for (let i = 0; i < this.cape.length; i += 1) {
      const rib = this.cape[i];
      rib.update(dt, anchors[i][0], anchors[i][1], windX, 40 + pose.crouch * 120);
      rib.draw(ctx, 'rgba(24,27,34,0.95)', 'rgba(52,58,68,0.5)', 15 - i * 2);
    }

    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = pose.alpha;
    if (pose.collapse > 0) {
      ctx.translate(0, pose.collapse * 26);
      ctx.rotate(0.22 * pose.collapse);
      ctx.scale(1 + pose.collapse * 0.1, 1 - pose.collapse * 0.42);
    }
    // lean: positive = hunch toward the player (left) → counter-clockwise rotation
    ctx.rotate(-pose.lean + (reduced ? 0 : Math.sin(t * 38) * 0.006 * (b.flash > 0 ? 1 : 0)));
    ctx.scale(1 + pose.crouch * 0.045, 1 - pose.crouch * 0.085);
    ctx.translate(0, pose.lift);

    // ---- back leg / back arm ----
    this.drawBossLeg(ctx, 34, '#232830', '#3a414d');
    this.drawBossLeg(ctx, -32, '#2a303a', '#454c59');

    // ---- torso ----
    const tg = ctx.createLinearGradient(0, -210, 0, -104);
    tg.addColorStop(0, '#525a69');
    tg.addColorStop(0.45, '#343a45');
    tg.addColorStop(1, '#181b21');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(-64, -206);
    ctx.lineTo(64, -206);
    ctx.lineTo(50, -150);
    ctx.lineTo(44, -108);
    ctx.lineTo(-44, -108);
    ctx.lineTo(-52, -150);
    ctx.closePath();
    ctx.fill();
    // chest plate
    ctx.fillStyle = 'rgba(96,104,120,0.8)';
    ctx.beginPath();
    ctx.moveTo(-44, -198);
    ctx.lineTo(42, -198);
    ctx.lineTo(32, -148);
    ctx.lineTo(-36, -148);
    ctx.closePath();
    ctx.fill();
    // teal rim light (from the misty sky)
    ctx.strokeStyle = 'rgba(126,244,236,0.35)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(64, -206);
    ctx.lineTo(50, -150);
    ctx.lineTo(44, -108);
    ctx.stroke();
    // waist cloth
    ctx.fillStyle = '#191c22';
    ctx.beginPath();
    ctx.moveTo(-44, -108);
    ctx.lineTo(44, -108);
    ctx.lineTo(52, -66);
    ctx.lineTo(30, -78);
    ctx.lineTo(14, -60);
    ctx.lineTo(-10, -80);
    ctx.lineTo(-30, -62);
    ctx.lineTo(-52, -70);
    ctx.closePath();
    ctx.fill();

    // ---- cracks (teal in phase 1, ember in phase 2) ----
    const crackColor = b.phase === 2 ? 'rgba(255,120,52,0.9)' : 'rgba(126,244,236,0.75)';
    this.drawBossCracks(ctx, crackColor, pose.eye);

    // ---- chest core (focal rune) ----
    const corePulse = 0.75 + 0.25 * Math.sin(t * 3.1);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const cg0 = ctx.createRadialGradient(-6, -168, 2, -6, -168, 46);
    cg0.addColorStop(0, b.phase === 2 ? `rgba(255,150,90,${0.55 * corePulse})` : `rgba(150,246,240,${0.42 * corePulse})`);
    cg0.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = cg0;
    ctx.beginPath();
    ctx.arc(-6, -168, 46, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.strokeStyle = b.phase === 2 ? 'rgba(255,170,110,0.9)' : 'rgba(150,246,240,0.8)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(-6, -168, 12, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = b.phase === 2 ? 'rgba(255,200,150,0.95)' : 'rgba(200,252,248,0.9)';
    ctx.beginPath();
    ctx.arc(-6, -168, 4.5, 0, TAU);
    ctx.fill();

    // ---- gorget / neck ----
    ctx.fillStyle = '#232830';
    ctx.beginPath();
    ctx.moveTo(-30, -212);
    ctx.lineTo(26, -212);
    ctx.lineTo(16, -196);
    ctx.lineTo(-20, -196);
    ctx.closePath();
    ctx.fill();

    // ---- pauldrons (angular spiked shields) ----
    for (const [px, py, r, flipX] of [[58, -200, 32, 1], [-60, -200, 34, 1]]) {
      const pg = ctx.createLinearGradient(px, py - r, px, py + r);
      pg.addColorStop(0, '#565e6d');
      pg.addColorStop(0.55, '#333944');
      pg.addColorStop(1, '#16191e');
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.moveTo(px - r * 0.95 * flipX, py + r * 0.35);
      ctx.lineTo(px - r * 0.8 * flipX, py - r * 0.55);
      ctx.lineTo(px - r * 0.2 * flipX, py - r * 0.98);
      ctx.lineTo(px + r * 0.55 * flipX, py - r * 0.78);
      ctx.lineTo(px + r * 0.98 * flipX, py - r * 0.05);
      ctx.lineTo(px + r * 0.55 * flipX, py + r * 0.6);
      ctx.lineTo(px - r * 0.45 * flipX, py + r * 0.68);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(126,244,236,0.34)';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(px - r * 0.8 * flipX, py - r * 0.55);
      ctx.lineTo(px - r * 0.2 * flipX, py - r * 0.98);
      ctx.lineTo(px + r * 0.55 * flipX, py - r * 0.78);
      ctx.stroke();
      // outer spike
      ctx.fillStyle = '#3a414d';
      ctx.beginPath();
      ctx.moveTo(px - r * 0.55, py - r * 0.62);
      ctx.lineTo(px - r * 0.95, py - r * 1.34);
      ctx.lineTo(px - r * 0.05, py - r * 0.86);
      ctx.closePath();
      ctx.fill();
      // rivet
      ctx.fillStyle = 'rgba(200,250,246,0.55)';
      ctx.beginPath();
      ctx.arc(px, py - r * 0.05, 3, 0, TAU);
      ctx.fill();
    }

    // ---- head (mask) ----
    this.drawBossHead(ctx, b, pose, t);

    // ---- blade + arms ----
    this.drawBossBlade(ctx, b, pose, t);

    // ember crown (phase 2 flaming, phase 1 smoldering)
    this.drawBossCrown(ctx, b, pose, t);

    // hit flash overlay (additive blob on the torso)
    if (b.flash > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(b.flash / 0.09, 0, 1) * 0.55;
      const fg = ctx.createRadialGradient(-6, -170, 10, -6, -170, 140);
      fg.addColorStop(0, 'rgba(255,246,228,0.95)');
      fg.addColorStop(1, 'rgba(255,200,150,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(-160, -310, 320, 300);
      ctx.restore();
    }

    ctx.restore();
  }

  drawBossLeg(ctx, lx, dark, light) {
    ctx.save();
    const g = ctx.createLinearGradient(lx - 20, 0, lx + 20, 0);
    g.addColorStop(0, light);
    g.addColorStop(0.55, light);
    g.addColorStop(1, dark);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(lx - 20, -112);
    ctx.lineTo(lx + 20, -112);
    ctx.lineTo(lx + 26, -12);
    ctx.lineTo(lx + 24, 0);
    ctx.lineTo(lx - 20, 0);
    ctx.lineTo(lx - 24, -22);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(126,244,236,0.22)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(lx + 20, -110); ctx.lineTo(lx + 26, -12); ctx.stroke();
    // knee plate
    ctx.fillStyle = 'rgba(86,94,110,0.95)';
    ctx.beginPath();
    ctx.ellipse(lx + 2, -58, 18, 14, 0, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(126,244,236,0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(lx + 2, -58, 18, -1.3, 0.4);
    ctx.stroke();
    ctx.restore();
  }

  drawBossCracks(ctx, color, eye) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const lines = [
      [[-24, -196], [-12, -178], [-4, -166], [-12, -152]],
      [[14, -190], [24, -172], [18, -156], [26, -144]],
      [[-34, -140], [-24, -128], [-30, -118]],
      [[34, -138], [40, -124]],
      [[-58, -200], [-48, -186], [-44, -172]],
    ];
    for (const ln of lines) {
      ctx.beginPath();
      ctx.moveTo(ln[0][0], ln[0][1]);
      for (let i = 1; i < ln.length; i += 1) ctx.lineTo(ln[i][0], ln[i][1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawBossHead(ctx, b, pose, t) {
    ctx.save();
    ctx.translate(-14, -236);
    // mask
    const mg = ctx.createLinearGradient(-24, -30, 24, 30);
    mg.addColorStop(0, '#3a404b');
    mg.addColorStop(0.6, '#262b33');
    mg.addColorStop(1, '#15181d');
    ctx.fillStyle = mg;
    ctx.beginPath();
    ctx.moveTo(-24, -28);
    ctx.lineTo(10, -30);
    ctx.lineTo(24, -14);
    ctx.lineTo(22, 10);
    ctx.lineTo(6, 28);
    ctx.lineTo(-14, 22);
    ctx.lineTo(-26, 2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(126,244,236,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(10, -30);
    ctx.lineTo(24, -14);
    ctx.lineTo(22, 10);
    ctx.stroke();
    // brow ridge
    ctx.strokeStyle = '#0c0e12';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-24, -12);
    ctx.lineTo(14, -4);
    ctx.stroke();
    // crack on the mask
    ctx.strokeStyle = b.phase === 2 ? 'rgba(255,120,52,0.9)' : 'rgba(126,244,236,0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-4, -30);
    ctx.lineTo(2, -18);
    ctx.lineTo(-6, -8);
    ctx.stroke();

    // eyes
    const glow = pose.eye;
    const eyeColor = b.phase === 2 ? '255,150,90' : '140,246,238';
    if (glow > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const ex of [-19, 6]) {
        const r = 12 + glow * 22;
        const g = ctx.createRadialGradient(ex, 2, 1, ex, 2, r);
        g.addColorStop(0, `rgba(255,255,250,${clamp(0.6 + glow * 0.3, 0, 1)})`);
        g.addColorStop(0.3, `rgba(${eyeColor},${clamp(0.5 + glow * 0.35, 0, 1)})`);
        g.addColorStop(1, `rgba(${eyeColor},0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(ex, 2, r, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      // eye slits
      for (const ex of [-19, 6]) {
        ctx.fillStyle = `rgba(240,255,252,${clamp(0.55 + glow * 0.3, 0, 1)})`;
        ctx.beginPath();
        ctx.ellipse(ex, 2, 8, 3.4 + glow * 0.8, -0.12, 0, TAU);
        ctx.fill();
      }
    } else {
      // dim, broken eyes
      for (const ex of [-19, 6]) {
        ctx.fillStyle = `rgba(120,140,140,${0.25 + 0.1 * Math.sin(t * 15 + ex)})`;
        ctx.beginPath();
        ctx.ellipse(ex, 2, 7, 2.4, -0.12, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawBossCrown(ctx, b, pose, t) {
    const burning = b.phase === 2 && !['dead'].includes(b.state);
    const cx = -14;
    const cy = -262;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';
    const n = 5;
    for (let i = 0; i < n; i += 1) {
      const fx = -26 + i * 13;
      const h = (burning ? 30 : 14) + Math.sin(t * 9 + i * 1.9) * (burning ? 8 : 3);
      const w = burning ? 8 : 5;
      const a = burning ? 0.85 : 0.32;
      const g = ctx.createLinearGradient(fx, 0, fx, -h);
      g.addColorStop(0, `rgba(255,210,120,${a})`);
      g.addColorStop(0.5, `rgba(255,110,44,${a * 0.8})`);
      g.addColorStop(1, 'rgba(255,60,20,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(fx - w, 0);
      ctx.quadraticCurveTo(fx - w * 0.4, -h * 0.55, fx + Math.sin(t * 7 + i) * 3, -h);
      ctx.quadraticCurveTo(fx + w * 0.5, -h * 0.45, fx + w, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  drawBossBlade(ctx, b, pose, t) {
    const a = pose.blade;
    const pivotX = -52;
    const pivotY = -186;
    const dirX = -Math.cos(a);
    const dirY = -Math.sin(a);
    const handX = pivotX + dirX * 58;
    const handY = pivotY + dirY * 58;

    // back arm
    ctx.save();
    ctx.strokeStyle = '#1c2027';
    ctx.lineWidth = 26;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(52, -196);
    ctx.lineTo(handX + 14, handY + 4);
    ctx.stroke();
    ctx.restore();

    // cleaver (drawn before the front arm so the hand overlaps it)
    ctx.save();
    ctx.translate(handX, handY);
    ctx.rotate(Math.PI + a);
    // handle
    ctx.fillStyle = '#2a1e16';
    ctx.fillRect(-36, -7, 38, 14);
    ctx.fillStyle = '#4b3d2a';
    ctx.fillRect(0, -17, 9, 34);
    // blade polygon
    const bladeGrad = ctx.createLinearGradient(0, -30, 0, 32);
    bladeGrad.addColorStop(0, '#4a515d');
    bladeGrad.addColorStop(0.55, '#2b3038');
    bladeGrad.addColorStop(1, '#171a20');
    ctx.fillStyle = bladeGrad;
    ctx.beginPath();
    ctx.moveTo(9, -22);
    ctx.lineTo(148, -28);
    ctx.lineTo(172, -12);
    ctx.lineTo(162, 4);
    ctx.lineTo(168, 20);
    ctx.lineTo(132, 30);
    ctx.lineTo(70, 28);
    ctx.lineTo(9, 24);
    ctx.closePath();
    ctx.fill();
    // cutting edge highlight
    ctx.strokeStyle = 'rgba(176,192,206,0.8)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(12, 23);
    ctx.lineTo(70, 27);
    ctx.lineTo(132, 29);
    ctx.lineTo(167, 20);
    ctx.lineTo(162, 4);
    ctx.lineTo(172, -12);
    ctx.stroke();
    // chips / notches
    ctx.fillStyle = '#101216';
    for (const [nx, ny, nr] of [[58, 27, 5], [102, 29, 6], [142, 25, 5], [120, -27, 4]]) {
      ctx.beginPath();
      ctx.arc(nx, ny, nr, 0, TAU);
      ctx.fill();
    }
    // blade cracks glow
    const crack = b.phase === 2 ? 'rgba(255,120,52,0.85)' : 'rgba(126,244,236,0.7)';
    ctx.strokeStyle = crack;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(40, -8);
    ctx.lineTo(70, 2);
    ctx.lineTo(96, -6);
    ctx.lineTo(124, 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(124, -18);
    ctx.lineTo(142, -6);
    ctx.stroke();

    // windup / strike glow on the blade edge
    const hot = clamp((pose.eye - 0.9) / 0.8, 0, 1.6);
    if (hot > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(150,248,240,${0.25 + 0.35 * Math.min(1, hot)})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(12, 23);
      ctx.lineTo(70, 27);
      ctx.lineTo(132, 29);
      ctx.lineTo(167, 20);
      ctx.lineTo(162, 4);
      ctx.lineTo(172, -12);
      ctx.lineTo(148, -28);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();

    // front arm (shoulder → hand)
    ctx.save();
    const ag = ctx.createLinearGradient(pivotX, pivotY, handX, handY);
    ag.addColorStop(0, '#3a404b');
    ag.addColorStop(1, '#1d2128');
    ctx.strokeStyle = ag;
    ctx.lineWidth = 24;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(pivotX, pivotY);
    ctx.lineTo(handX, handY);
    ctx.stroke();
    // gauntlet fist
    ctx.fillStyle = '#31363f';
    ctx.beginPath();
    ctx.arc(handX, handY, 15, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // =========================================================================
  // Player — 불씨 기사
  // =========================================================================
  playerBladeAngle(p, t) {
    const fr = p.stateTime * 60;
    const L = PLAYER.LIGHT;
    const H = PLAYER.HEAVY;
    let a = -0.45;
    switch (p.state) {
      case 'light': {
        if (fr < L.ACTIVE_START) a = lerp(-0.45, 2.05, clamp(fr / L.ACTIVE_START, 0, 1));
        else if (fr <= L.ACTIVE_END) a = lerp(2.05, -0.95, clamp((fr - L.ACTIVE_START) / (L.ACTIVE_END - L.ACTIVE_START), 0, 1));
        else a = lerp(-0.95, -0.45, easeOutCubic(clamp((fr - L.ACTIVE_END) / (L.FRAMES - L.ACTIVE_END), 0, 1)));
        if (p.swing < 0) a = 0.15 - a * 0.85;
        return a;
      }
      case 'heavy': {
        if (fr < H.ACTIVE_START) a = lerp(-0.45, 2.45, easeOutCubic(clamp(fr / H.ACTIVE_START, 0, 1)));
        else if (fr <= H.ACTIVE_END) a = lerp(2.45, -1.15, easeOutExpo(clamp((fr - H.ACTIVE_START) / (H.ACTIVE_END - H.ACTIVE_START), 0, 1)));
        else a = lerp(-1.15, -0.45, easeOutCubic(clamp((fr - H.ACTIVE_END) / (H.FRAMES - H.ACTIVE_END), 0, 1)));
        return a;
      }
      case 'parry':
        return 1.28 + Math.sin(t * 40) * 0.04;
      case 'guard':
        return 0.18;
      case 'air':
        return p.vy < 0 ? 1.05 : -0.6;
      case 'dash':
        return -0.05;
      case 'hit':
        return -1.4;
      case 'dead':
        return -1.5;
      case 'cutin':
        return 0.12;
      case 'run':
        return -0.2 + Math.sin(t * 15) * 0.07;
      default:
        return -0.45 + Math.sin(t * 2.2) * 0.035;
    }
  }

  // Which ink-wash pose sheet a player state uses.
  playerSpritePose(p) {
    switch (p.state) {
      case 'run':
        return 'run';
      case 'light':
        return 'slash';
      case 'heavy':
        return 'heavy';
      case 'parry':
      case 'guard':
        return 'guard';
      case 'air':
        return 'air';
      case 'dash':
        return 'run';
      case 'cutin':
        return 'slash';
      case 'dead':
      case 'hit':
      default:
        return 'idle';
    }
  }

  drawPlayer(ctx, state, t, dt, reduced) {
    const poseName = this.playerSpritePose(state.player);
    const art = HERO_ART[poseName];
    const img = art ? this.assets[art.key] : null;
    if (img) {
      this.drawPlayerRig(ctx, state, t, dt, reduced, poseName, art, img);
      return;
    }
    this.drawPlayerProcedural(ctx, state, t, dt, reduced); // fallback: vector shapes
  }

  // Ink-wash hero: pose-sheet sprite anchored at the feet, with squash & stretch,
  // lean, breathing bob, Verlet scarf, teal dash afterimages and full-silhouette
  // hit flash (offscreen source-atop matte).
  drawPlayerRig(ctx, state, t, dt, reduced, poseName, art, img) {
    const p = state.player;
    const time = state.time;
    const DS = SPRITE_DEVICE_SCALE;
    const w = img.width / DS;
    const h = img.height / DS;

    // dash afterimages (teal silhouettes of the pose sprite)
    if (p.state === 'dash') {
      this.ghosts.push({ pose: poseName, x: p.x, y: p.y, life: 0.24, facing: p.facing });
      if (this.ghosts.length > 9) this.ghosts.shift();
    }
    for (let i = this.ghosts.length - 1; i >= 0; i -= 1) {
      const gh = this.ghosts[i];
      gh.life -= dt;
      if (gh.life <= 0) {
        this.ghosts.splice(i, 1);
        continue;
      }
      const ga = HERO_ART[gh.pose] || art;
      const gimg = this.assets[ga.key];
      const sil = gimg ? this.spriteSilhouette(gimg, '#5ad8cf') : null;
      if (!sil) continue;
      const gw = gimg.width / DS;
      const gh2 = gimg.height / DS;
      ctx.save();
      ctx.globalAlpha = clamp(gh.life / 0.24, 0, 1) * 0.42;
      ctx.translate(gh.x, gh.y);
      ctx.scale(gh.facing, 1);
      ctx.drawImage(sil, -ga.ax * gw, -ga.ay * gh2, gw, gh2);
      ctx.restore();
    }

    // shadow
    const airK = clamp((GROUND - p.y) / 220, 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.5 * (1 - airK * 0.55);
    ctx.fillStyle = '#030406';
    ctx.beginPath();
    ctx.ellipse(p.x, GROUND + 3, 36 * (1 - airK * 0.35), 8.5, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // squash & stretch (visual only — the hitbox never changes)
    let sy = 1;
    if (p.state === 'air') sy = p.vy < 0 ? 1.09 : 1.02;
    if (p.landTimer > 0) {
      const u = 1 - clamp(p.landTimer / 0.12, 0, 1);
      sy = lerp(0.76, 1, easeOutBack(u));
    }
    if (p.state === 'dash') sy = 0.88;
    if (p.state === 'light' || p.state === 'heavy') sy = 0.96;
    if (p.state === 'parry' || p.state === 'guard') sy = 0.93;
    if (p.state === 'hit') sy = 1.06;
    sy = clamp(sy, 0.7, 1.2);
    const sx = 1 + (1 - sy) * 0.9;

    // lean + pose bobbing (breathing / run cycle / airborne tilt)
    let lean = 0;
    let bobY = 0;
    let extraTilt = 0;
    if (p.state === 'run') {
      lean = 0.05 * Math.sign(p.moveDir || 1);
      bobY = -Math.abs(Math.sin(time * 15)) * 2.4;
      extraTilt = Math.sin(time * 15) * 0.018;
    }
    if (p.state === 'idle' || p.state === 'guard' || p.state === 'parry') bobY = Math.sin(time * 2.2) * 1.2;
    if (p.state === 'light' || p.state === 'heavy') lean = 0.05;
    if (p.state === 'air') extraTilt = p.vy < 0 ? -0.05 : 0.08;
    if (p.state === 'hit') lean = -0.3;
    if (p.state === 'dead') lean = -0.2 - 0.9 * clamp(p.stateTime / 0.5, 0, 1);

    // scarf ribbon (behind the body)
    const anchorX = p.x - p.facing * 12;
    const anchorY = p.y - 104 * sy + bobY;
    const wind = -p.vx * 0.85 - 130 + Math.sin(time * 2.2) * 30;
    this.scarf.update(dt, anchorX, anchorY, wind, 20);
    if (p.state !== 'dead') this.scarf.draw(ctx, 'rgba(56,176,168,1)', 'rgba(140,246,236,0.7)', 9);

    ctx.save();
    ctx.translate(p.x, p.y + bobY);
    ctx.rotate(lean + extraTilt);
    ctx.scale(p.facing * sx, sy);
    if (p.state === 'dead') ctx.globalAlpha = 1 - clamp((p.stateTime - 0.6) / 0.9, 0, 1) * 0.6;

    // dash speed lines
    if (p.state === 'dash') {
      ctx.save();
      ctx.strokeStyle = 'rgba(230,250,248,0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i += 1) {
        const yy = -24 - i * 24;
        ctx.beginPath();
        ctx.moveTo(-40 - i * 6, yy);
        ctx.lineTo(-78 - i * 10, yy);
        ctx.stroke();
      }
      ctx.restore();
    }

    // breathing micro-scale around the feet
    const breath = p.state === 'idle' ? 1 + Math.sin(time * 2.2 + 1) * 0.012 : 1;
    ctx.save();
    ctx.scale(1, breath);
    ctx.drawImage(img, -art.ax * w, -art.ay * h, w, h);
    ctx.restore();

    // parry shield arc
    if (p.state === 'parry') {
      const k = clamp(p.parryTimer / PLAYER.PARRY.WINDOW, 0, 1);
      const perfectLeft = p.parryElapsed <= PLAYER.PARRY.PERFECT_WINDOW;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = perfectLeft ? `rgba(255,240,205,${0.55 + 0.3 * Math.sin(t * 46)})` : `rgba(255,190,120,${0.3 + 0.2 * Math.sin(t * 30)})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(20, -74, 46, -1.15, 1.15);
      ctx.stroke();
      ctx.strokeStyle = `rgba(126,244,236,${0.25 * k})`;
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(20, -74, 50, -0.9, 0.9);
      ctx.stroke();
      ctx.restore();
    }
    if (p.state === 'guard') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(200,206,210,0.35)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(22, -70, 48, -1.0, 1.0);
      ctx.stroke();
      ctx.restore();
    }

    // hit flash: whole silhouette flashes cleanly (offscreen source-atop matte)
    if (p.flash > 1e-4) {
      const sil = this.spriteSilhouette(img, '#fff1e2');
      if (sil) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = clamp(p.flash / 0.12, 0, 1) * 0.85;
        ctx.drawImage(sil, -art.ax * w, -art.ay * h, w, h);
        ctx.restore();
      }
    }

    // perfect-parry flash: teal-white rim over the whole silhouette
    if (this.parryFlash > 0) {
      const pfSil = this.spriteSilhouette(img, this.parryFlash > 0.13 ? '#eafffb' : '#7ef0e4');
      if (pfSil) {
        const pa = clamp(this.parryFlash / 0.24, 0, 1);
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = pa * 0.6;
        ctx.drawImage(pfSil, -art.ax * w - 2, -art.ay * h - 2, w + 4, h + 4);
        ctx.restore();
      }
    }

    ctx.restore();
  }

  // Procedural fallback used only if the sprite art failed to load.
  drawPlayerProcedural(ctx, state, t, dt, reduced) {
    const p = state.player;
    const time = state.time;

    // dash afterimages
    if (p.state === 'dash') {
      this.ghosts.push({ x: p.x, y: p.y, life: 0.24, facing: p.facing });
      if (this.ghosts.length > 9) this.ghosts.shift();
    }
    for (let i = this.ghosts.length - 1; i >= 0; i -= 1) {
      const gh = this.ghosts[i];
      gh.life -= dt;
      if (gh.life <= 0) {
        this.ghosts.splice(i, 1);
        continue;
      }
      const a = clamp(gh.life / 0.24, 0, 1) * 0.5;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = '#5ad8cf';
      // ghost silhouette: hat + robe
      ctx.beginPath();
      ctx.moveTo(gh.x + gh.facing * 2, gh.y - 114);
      ctx.lineTo(gh.x + gh.facing * 36, gh.y - 82);
      ctx.lineTo(gh.x - gh.facing * 34, gh.y - 82);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(gh.x - 16, gh.y - 78);
      ctx.lineTo(gh.x + 16, gh.y - 78);
      ctx.lineTo(gh.x + 24, gh.y - 6);
      ctx.lineTo(gh.x - 24, gh.y - 6);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // shadow
    const airK = clamp((GROUND - p.y) / 220, 0, 1);
    ctx.save();
    ctx.globalAlpha = 0.5 * (1 - airK * 0.55);
    ctx.fillStyle = '#030406';
    ctx.beginPath();
    ctx.ellipse(p.x, GROUND + 3, 33 * (1 - airK * 0.35), 8, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // squash & stretch (visual only — the hitbox never changes)
    let sy = 1;
    if (p.state === 'air') sy = p.vy < 0 ? 1.09 : 1.02;
    if (p.landTimer > 0) {
      const u = 1 - clamp(p.landTimer / 0.12, 0, 1);
      sy = lerp(0.76, 1, easeOutBack(u));
    }
    if (p.state === 'dash') sy = 0.88;
    if (p.state === 'light' || p.state === 'heavy') sy = 0.96;
    if (p.state === 'parry' || p.state === 'guard') sy = 0.93;
    if (p.state === 'hit') sy = 1.06;
    sy = clamp(sy, 0.7, 1.2);
    const sx = 1 + (1 - sy) * 0.9;

    // lean
    let lean = 0;
    if (p.state === 'run') lean = 0.06 * Math.sign(p.moveDir || 1);
    if (p.state === 'light' || p.state === 'heavy') lean = 0.05;
    if (p.state === 'hit') lean = -0.3;
    if (p.state === 'dead') lean = -0.2 - 0.9 * clamp(p.stateTime / 0.5, 0, 1);

    // scarf ribbon (behind the body)
    const anchorX = p.x - p.facing * 13;
    const anchorY = p.y - 79 * sy;
    const wind = -p.vx * 0.85 - 130 + Math.sin(time * 2.2) * 30;
    this.scarf.update(dt, anchorX, anchorY, wind, 20);
    if (p.state !== 'dead') this.scarf.draw(ctx, 'rgba(56,176,168,1)', 'rgba(140,246,236,0.7)', 11);

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(lean);
    ctx.scale(p.facing * sx, sy);
    if (p.state === 'dead') ctx.globalAlpha = 1 - clamp((p.stateTime - 0.6) / 0.9, 0, 1) * 0.6;

    // dash speed lines
    if (p.state === 'dash') {
      ctx.save();
      ctx.strokeStyle = 'rgba(230,250,248,0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i += 1) {
        const yy = -20 - i * 22;
        ctx.beginPath();
        ctx.moveTo(-36 - i * 6, yy);
        ctx.lineTo(-70 - i * 10, yy);
        ctx.stroke();
      }
      ctx.restore();
    }

    const runPhase = time * 15;
    const running = p.state === 'run';
    const groundedStance = p.grounded || p.state === 'parry' || p.state === 'guard' || p.state === 'light' || p.state === 'heavy';

    // ---- legs ----
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1c1f26';
    ctx.lineWidth = 9;
    let footA = [-9, -2];
    let footB = [11, -2];
    if (p.state === 'air') {
      footA = [-12, -8];
      footB = [10, -20];
    } else if (p.state === 'dash') {
      footA = [-20, -4];
      footB = [2, -8];
    } else if (p.state === 'parry' || p.state === 'guard') {
      footA = [-17, -2];
      footB = [17, -2];
    } else if (p.state === 'light' || p.state === 'heavy') {
      footA = [-15, -2];
      footB = [18, -2];
    } else if (p.state === 'hit') {
      footA = [-16, -6];
      footB = [6, -4];
    } else if (running) {
      footA = [Math.sin(runPhase) * 16 - 2, -Math.max(0, Math.cos(runPhase)) * 10];
      footB = [Math.sin(runPhase + Math.PI) * 16 - 2, -Math.max(0, Math.cos(runPhase + Math.PI)) * 10];
    }
    ctx.beginPath();
    ctx.moveTo(-4, -46);
    ctx.lineTo(footA[0], footA[1]);
    ctx.moveTo(4, -46);
    ctx.lineTo(footB[0], footB[1]);
    ctx.stroke();
    // feet
    ctx.fillStyle = '#0e1014';
    ctx.beginPath();
    ctx.ellipse(footA[0] + 3, footA[1] - 1, 8, 4, 0, 0, TAU);
    ctx.ellipse(footB[0] + 3, footB[1] - 1, 8, 4, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // ---- back arm ----
    ctx.save();
    ctx.strokeStyle = '#121419';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -68);
    ctx.lineTo(-8 + (running ? Math.sin(runPhase + Math.PI) * 8 : 0), -48);
    ctx.stroke();
    ctx.restore();

    // ---- robe ----
    const robe = ctx.createLinearGradient(0, -82, 0, -4);
    robe.addColorStop(0, '#242833');
    robe.addColorStop(0.55, '#15181f');
    robe.addColorStop(1, '#0b0d11');
    ctx.fillStyle = robe;
    ctx.beginPath();
    ctx.moveTo(-15, -78);
    ctx.quadraticCurveTo(0, -84, 15, -78);
    ctx.lineTo(20, -46);
    ctx.lineTo(25, -8);
    ctx.lineTo(8, -14);
    ctx.lineTo(0, -3);
    ctx.lineTo(-8, -14);
    ctx.lineTo(-25, -8);
    ctx.lineTo(-20, -46);
    ctx.closePath();
    ctx.fill();
    // teal rim light on the leading edge
    ctx.strokeStyle = 'rgba(120,232,220,0.4)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(15, -78);
    ctx.lineTo(20, -46);
    ctx.lineTo(25, -8);
    ctx.stroke();
    // vermilion sash
    ctx.fillStyle = 'rgba(210,62,32,0.9)';
    ctx.fillRect(-19, -54, 38, 5);
    ctx.fillStyle = 'rgba(240,160,90,0.75)';
    ctx.fillRect(12, -52, 6, 12);

    // ---- blade arm + ember blade ----
    const a = this.playerBladeAngle(p, t);
    const handX = 17;
    const handY = -56;
    const dx = Math.cos(a);
    const dy = -Math.sin(a);
    const tipX = handX + dx * 88;
    const tipY = handY + dy * 88;

    // arm
    ctx.save();
    ctx.strokeStyle = '#1b1f27';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(6, -70);
    ctx.lineTo(handX, handY);
    ctx.stroke();
    ctx.restore();

    // blade glow
    const pulse = 1 + (p.state === 'parry' ? 0.45 + 0.35 * Math.sin(t * 42) : 0.06 * Math.sin(t * 12));
    const charging = p.state === 'heavy' && p.stateTime * 60 < PLAYER.HEAVY.ACTIVE_START;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(255,110,40,${0.16 * pulse})`;
    ctx.lineWidth = 15 * pulse;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,150,70,${0.5 * pulse})`;
    ctx.lineWidth = 5.5 * pulse;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    ctx.strokeStyle = charging ? 'rgba(255,236,170,0.95)' : 'rgba(255,244,214,0.92)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();
    // hilt
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = '#2d1f15';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(handX, handY);
    ctx.lineTo(handX - dx * 17, handY - dy * 17);
    ctx.stroke();
    // guard
    ctx.strokeStyle = '#8a6a3a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(handX - dy * 8, handY + dx * 8);
    ctx.lineTo(handX + dy * 8, handY - dx * 8);
    ctx.stroke();
    if (charging) {
      const cg = ctx.createRadialGradient(tipX, tipY, 1, tipX, tipY, 26);
      cg.addColorStop(0, 'rgba(255,240,200,0.8)');
      cg.addColorStop(1, 'rgba(255,120,50,0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(tipX, tipY, 26, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // parry shield arc
    if (p.state === 'parry') {
      const k = clamp(p.parryTimer / PLAYER.PARRY.WINDOW, 0, 1);
      const perfectLeft = p.parryElapsed <= PLAYER.PARRY.PERFECT_WINDOW;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = perfectLeft ? `rgba(255,240,205,${0.55 + 0.3 * Math.sin(t * 46)})` : `rgba(255,190,120,${0.3 + 0.2 * Math.sin(t * 30)})`;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(16, -70, 42, -1.15, 1.15);
      ctx.stroke();
      ctx.strokeStyle = `rgba(126,244,236,${0.25 * k})`;
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.arc(16, -70, 46, -0.9, 0.9);
      ctx.stroke();
      ctx.restore();
    }
    if (p.state === 'guard') {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(200,206,210,0.35)';
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.arc(18, -66, 44, -1.0, 1.0);
      ctx.stroke();
      ctx.restore();
    }

    // ---- head ----
    ctx.fillStyle = '#e9d6bb';
    ctx.beginPath();
    ctx.arc(2, -92, 12, 0, TAU);
    ctx.fill();
    // hair / face shadow
    ctx.fillStyle = '#2a2019';
    ctx.beginPath();
    ctx.arc(-3, -94, 10, Math.PI * 0.62, Math.PI * 1.5);
    ctx.fill();
    // eye
    ctx.fillStyle = '#15171c';
    ctx.beginPath();
    ctx.ellipse(9, -91, 2.2, 1.6, 0, 0, TAU);
    ctx.fill();
    // teal headband tails
    ctx.strokeStyle = 'rgba(110,231,218,0.85)';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-9, -95);
    ctx.quadraticCurveTo(-22, -92 + Math.sin(t * 9) * 3, -30, -80 + Math.sin(t * 8) * 4);
    ctx.stroke();

    // ---- red conical hat (삿갓) ----
    const hatTilt = running ? 0.08 : p.state === 'hit' ? -0.28 : 0;
    ctx.save();
    ctx.translate(2, -102);
    ctx.rotate(hatTilt);
    const hg = ctx.createLinearGradient(0, -18, 0, 22);
    hg.addColorStop(0, '#ec5a30');
    hg.addColorStop(0.55, '#c8391f');
    hg.addColorStop(1, '#7d1d0e');
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.moveTo(0, -20);
    ctx.quadraticCurveTo(18, -4, 38, 20);
    ctx.quadraticCurveTo(10, 14, 0, 14);
    ctx.quadraticCurveTo(-12, 14, -38, 20);
    ctx.quadraticCurveTo(-18, -4, 0, -20);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#52120a';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    // cone ribs
    ctx.strokeStyle = 'rgba(80,16,8,0.5)';
    ctx.lineWidth = 1.6;
    for (const rx of [-18, 4, 22]) {
      ctx.beginPath();
      ctx.moveTo(0, -19);
      ctx.quadraticCurveTo(rx * 0.5, -2, rx, 17);
      ctx.stroke();
    }
    // rim highlight
    ctx.strokeStyle = 'rgba(255,170,110,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-37, 19);
    ctx.quadraticCurveTo(-18, -4, 0, -20);
    ctx.stroke();
    ctx.restore();

    // hit flash tint on the player
    if (p.flash > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(p.flash / 0.12, 0, 1) * 0.7;
      const fg = ctx.createRadialGradient(0, -62, 6, 0, -62, 70);
      fg.addColorStop(0, 'rgba(255,90,60,0.9)');
      fg.addColorStop(1, 'rgba(255,60,30,0)');
      ctx.fillStyle = fg;
      ctx.fillRect(-80, -150, 160, 170);
      ctx.restore();
    }

    ctx.restore();
  }

  // =========================================================================
  // Projectiles
  // =========================================================================
  drawProjectiles(ctx, state, t) {
    for (const pr of state.projectiles) {
      if (!pr.alive) continue;
      if (pr.team === 'boss' && pr.kind === 'wave') {
        // low crawling flame wave
        const x = pr.x;
        const w = pr.halfW;
        const h = 64;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        // base glow
        const gg = ctx.createRadialGradient(x, GROUND - 8, 4, x, GROUND - 8, 96);
        gg.addColorStop(0, 'rgba(255,140,60,0.45)');
        gg.addColorStop(1, 'rgba(255,90,30,0)');
        ctx.fillStyle = gg;
        ctx.beginPath();
        ctx.ellipse(x, GROUND - 6, 100, 46, 0, 0, TAU);
        ctx.fill();
        // flame body
        const fg = ctx.createLinearGradient(0, GROUND - h, 0, GROUND);
        fg.addColorStop(0, 'rgba(255,236,180,0.95)');
        fg.addColorStop(0.45, 'rgba(255,138,58,0.9)');
        fg.addColorStop(1, 'rgba(196,44,14,0.75)');
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.moveTo(x - w, GROUND);
        ctx.quadraticCurveTo(x - w * 0.8, GROUND - h * 0.55, x - w * 0.4, GROUND - h * 0.5 + Math.sin(t * 30) * 4);
        ctx.quadraticCurveTo(x - w * 0.15, GROUND - h * 1.1, x + w * 0.1, GROUND - h * 0.78);
        ctx.quadraticCurveTo(x + w * 0.4, GROUND - h * 0.5, x + w * 0.75, GROUND - h * 0.42);
        ctx.quadraticCurveTo(x + w * 0.95, GROUND - h * 0.2, x + w, GROUND);
        ctx.closePath();
        ctx.fill();
        // white core
        ctx.fillStyle = 'rgba(255,248,220,0.85)';
        ctx.beginPath();
        ctx.moveTo(x - w * 0.55, GROUND);
        ctx.quadraticCurveTo(x - w * 0.1, GROUND - h * 0.62, x + w * 0.25, GROUND - h * 0.3);
        ctx.quadraticCurveTo(x + w * 0.5, GROUND - h * 0.12, x + w * 0.55, GROUND);
        ctx.closePath();
        ctx.fill();
        // trailing sparks
        for (let i = 0; i < 3; i += 1) {
          const sx = x + 20 + i * 16 + ((t * 120 + i * 30) % 30);
          const sy = GROUND - 10 - i * 9 - Math.sin(t * 20 + i) * 5;
          ctx.fillStyle = 'rgba(255,170,90,0.5)';
          ctx.beginPath();
          ctx.arc(sx, sy, 3 - i * 0.6, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      } else if (pr.team === 'player' && pr.kind === 'reflect') {
        const x = pr.x;
        const y = pr.y;
        const r = pr.perfect ? 34 : 24;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const g = ctx.createRadialGradient(x, y, 2, x, y, r * 2.4);
        g.addColorStop(0, pr.perfect ? 'rgba(255,248,220,1)' : 'rgba(255,220,160,1)');
        g.addColorStop(0.3, pr.perfect ? 'rgba(255,150,70,0.8)' : 'rgba(255,130,60,0.65)');
        g.addColorStop(1, 'rgba(255,90,40,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r * 2.4, 0, TAU);
        ctx.fill();
        // stretched core
        ctx.fillStyle = 'rgba(255,252,240,0.95)';
        ctx.beginPath();
        ctx.ellipse(x, y, r * 0.9, r * 0.32, 0, 0, TAU);
        ctx.fill();
        // tail
        ctx.strokeStyle = pr.perfect ? 'rgba(140,244,236,0.65)' : 'rgba(255,190,120,0.55)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - Math.sign(pr.vx) * (58 + Math.sin(t * 40) * 8), y + Math.sin(t * 30) * 3);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  // =========================================================================
  // Screen-space overlays
  // =========================================================================
  drawScreenFx(ctx, state, t, reduced) {
    const b = state.boss;

    // phase-transition ink storm
    if (b.state === 'phase') {
      const u = state.phaseFx;
      const cx = b.x;
      const cy = b.y - 150;
      ctx.save();
      const R = easeOutCubic(u) * 1500 + 40;
      const g = ctx.createRadialGradient(cx, cy, R * 0.35, cx, cy, R);
      g.addColorStop(0, `rgba(6,4,6,${0.8 * (1 - u * 0.4)})`);
      g.addColorStop(0.75, `rgba(12,6,8,${0.62 * (1 - u * 0.5)})`);
      g.addColorStop(1, 'rgba(10,6,8,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, VIEW.W, VIEW.H);
      // crimson ring shockwave
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(255,90,40,${0.5 * (1 - u)})`;
      ctx.lineWidth = 14 * (1 - u) + 2;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.82, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // hit flash (kept short & toned down for reduced motion)
    if (state.flash > 0.005) {
      const a = clamp(state.flash, 0, 1) * (reduced ? 0.16 : 0.82);
      const ember = state.flashTint === 'ember';
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const g = ctx.createRadialGradient(VIEW.W / 2, VIEW.H * 0.46, 30, VIEW.W / 2, VIEW.H * 0.46, VIEW.W * 0.62);
      if (ember) {
        g.addColorStop(0, `rgba(255,150,110,${a})`);
        g.addColorStop(0.5, `rgba(255,80,50,${a * 0.5})`);
        g.addColorStop(1, 'rgba(255,60,30,0)');
      } else {
        g.addColorStop(0, `rgba(255,248,232,${a})`);
        g.addColorStop(0.55, `rgba(255,232,200,${a * 0.45})`);
        g.addColorStop(1, 'rgba(255,220,180,0)');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, VIEW.W, VIEW.H);
      ctx.restore();
    }

    // vignette
    const vg = ctx.createRadialGradient(VIEW.W / 2, VIEW.H * 0.5, VIEW.H * 0.34, VIEW.W / 2, VIEW.H * 0.5, VIEW.H * 0.92);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, b.phase === 2 ? 'rgba(16,2,2,0.62)' : 'rgba(0,2,4,0.55)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, VIEW.W, VIEW.H);

    // low HP warning pulse
    const p = state.player;
    if (!p.dead && p.hp > 0 && p.hp <= 30) {
      const a = (0.16 + 0.12 * Math.sin(t * 6.5)) * (reduced ? 0.4 : 1);
      const rg = ctx.createRadialGradient(VIEW.W / 2, VIEW.H / 2, VIEW.H * 0.36, VIEW.W / 2, VIEW.H / 2, VIEW.H * 0.9);
      rg.addColorStop(0, 'rgba(200,30,10,0)');
      rg.addColorStop(1, `rgba(200,30,10,${a})`);
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    }
  }

  drawExecutionCutIn(ctx, state, t, reduced) {
    if (!state.execution) return;
    const T = state.execution.duration;
    const u = state.execution.t;
    const a = clamp(u / T, 0, 1);
    const inAlpha = clamp(u / 0.1, 0, 1);
    const outAlpha = clamp((1 - a) / 0.18, 0, 1);
    const env = Math.min(inAlpha, outAlpha);

    // dim the battlefield
    ctx.save();
    ctx.fillStyle = `rgba(4,4,6,${0.74 * env})`;
    ctx.fillRect(0, 0, VIEW.W, VIEW.H);

    // diagonal brush slash painting sweeps in
    const slash = this.assets.brushSlash;
    if (slash) {
      const inU = clamp(u / 0.34, 0, 1);
      ctx.save();
      ctx.globalAlpha = 0.94 * Math.min(clamp((u - 0.05) / 0.12, 0, 1), outAlpha);
      ctx.translate(VIEW.W / 2 + (1 - easeOutExpo(inU)) * -VIEW.W * 0.75, VIEW.H / 2);
      ctx.rotate(-0.08);
      ctx.drawImage(slash, -VIEW.W * 0.7, -VIEW.H * 0.6, VIEW.W * 1.4, VIEW.H * 1.2);
      ctx.restore();
    }

    // boss emblem pops in
    const em = this.assets.emblem;
    if (em) {
      const popIn = clamp(u / 0.26, 0, 1);
      const scale = easeOutBack(popIn);
      const size = 252 * clamp(scale, 0.2, 1.15) * (1 + 0.012 * Math.sin(u * 7));
      ctx.save();
      ctx.globalAlpha = clamp(u / 0.12, 0, 1) * outAlpha;
      ctx.drawImage(em, VIEW.W * 0.5 - size / 2, VIEW.H * 0.47 - size / 2, size, size);
      ctx.restore();
    }

    // brush title
    const textIn = clamp((u - 0.06) / 0.16, 0, 1);
    if (textIn > 0) {
      const sc = 1 + (1 - easeOutCubic(textIn)) * 0.85;
      ctx.save();
      ctx.translate(VIEW.W * 0.5, VIEW.H * 0.47);
      ctx.scale(sc, sc);
      ctx.globalAlpha = easeOutCubic(textIn) * outAlpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.font = `900 152px ${FONT_SERIF}`;
      ctx.lineWidth = 12;
      ctx.strokeStyle = 'rgba(5,5,7,0.92)';
      ctx.strokeText('처 형', 0, 0);
      const tg = ctx.createLinearGradient(0, -78, 0, 78);
      tg.addColorStop(0, '#fff5de');
      tg.addColorStop(0.52, '#ffb257');
      tg.addColorStop(1, '#e2331a');
      ctx.fillStyle = tg;
      ctx.fillText('처 형', 0, 0);
      ctx.font = `600 30px ${FONT_SERIF}`;
      ctx.fillStyle = 'rgba(242,230,206,0.95)';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(5,5,7,0.85)';
      ctx.strokeText('재의 문지기, 회혼 — 일격', 0, 122);
      ctx.fillText('재의 문지기, 회혼 — 일격', 0, 122);
      ctx.restore();
    }

    // damage number
    const dmgIn = clamp((u - 0.3) / 0.18, 0, 1);
    if (dmgIn > 0) {
      ctx.save();
      ctx.globalAlpha = easeOutCubic(dmgIn) * outAlpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 68px ${FONT_SANS}`;
      ctx.lineWidth = 8;
      ctx.strokeStyle = 'rgba(5,5,7,0.9)';
      ctx.strokeText(`−${BOSS.EXECUTION_DAMAGE}`, VIEW.W * 0.5, VIEW.H * 0.77);
      ctx.fillStyle = '#ffe2a6';
      ctx.fillText(`−${BOSS.EXECUTION_DAMAGE}`, VIEW.W * 0.5, VIEW.H * 0.77);
      ctx.restore();
    }

    // closing black sweep
    if (a > 0.86) {
      ctx.fillStyle = `rgba(4,4,6,${(a - 0.86) / 0.14 * 0.85})`;
      ctx.fillRect(0, 0, VIEW.W, VIEW.H);
    }
    ctx.restore();
  }

  // =========================================================================
  // HUD
  // =========================================================================
  drawHud(ctx, state, t, view) {
    const p = state.player;
    const b = state.boss;
    const reduced = !!view.reducedMotion;
    ctx.save();
    ctx.textBaseline = 'alphabetic';

    // ---- player panel (top-left) ----
    ctx.textAlign = 'left';
    ctx.font = `700 18px ${FONT_SERIF}`;
    ctx.fillStyle = 'rgba(244,234,214,0.95)';
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 6;
    ctx.fillText('불씨 기사', 36, 42);
    ctx.shadowBlur = 0;
    const hpRatio = p.hp / p.maxHp;
    drawBar(ctx, 36, 52, 300, 15, hpRatio, ['#ffc45e', '#e2351c'], 'rgba(8,10,14,0.74)', 'rgba(240,226,200,0.4)');
    ctx.font = `700 14px ${FONT_SANS}`;
    ctx.fillStyle = 'rgba(244,234,214,0.85)';
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.max(0, Math.ceil(p.hp))}`, 336, 65);

    // ---- boss panel (top-right) ----
    const rx = VIEW.W - 36;
    ctx.textAlign = 'right';
    ctx.shadowColor = 'rgba(0,0,0,0.8)';
    ctx.shadowBlur = 8;
    ctx.font = `700 25px ${FONT_SERIF}`;
    ctx.fillStyle = '#f4ead6';
    ctx.fillText('재의 문지기, 회혼', rx, 42);
    ctx.shadowBlur = 0;
    ctx.font = `600 13px ${FONT_SANS}`;
    ctx.fillStyle = b.phase === 2 ? '#ff9a6c' : 'rgba(160,236,228,0.92)';
    ctx.fillText(b.phase === 2 ? '2단계 · 재의 폭풍' : '1단계', rx, 62);

    const bossColors = b.phase === 2 ? ['#ffb066', '#d43a1c'] : ['#a4f4eb', '#2f8f8f'];
    drawBar(ctx, rx - 470, 72, 470, 16, b.hp / b.maxHp, bossColors, 'rgba(8,10,14,0.74)', 'rgba(240,226,200,0.4)', true);

    // posture gauge
    const pr = b.posture / b.maxPosture;
    const pulse = pr > 0.7 ? 0.65 + 0.35 * (0.5 + 0.5 * Math.sin(t * 18)) : 1;
    drawBar(ctx, rx - 470, 98, 470, 8, pr, ['#ffe7a3', '#ff5a2a'], 'rgba(8,10,14,0.66)', 'rgba(240,226,200,0.28)', true, pulse);
    ctx.textAlign = 'left';
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.fillStyle = 'rgba(242,230,206,0.78)';
    ctx.fillText('자세', rx - 470, 122);
    if (b.state === 'broken' || b.state === 'execution') {
      ctx.font = `800 15px ${FONT_SERIF}`;
      ctx.fillStyle = `rgba(255,231,163,${0.7 + 0.3 * Math.sin(t * 22)})`;
      ctx.fillText('자세 붕괴', rx - 470 + 40, 122);
    }
    // postrue percentage tiny
    ctx.textAlign = 'right';
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.fillStyle = 'rgba(242,230,206,0.65)';
    ctx.fillText(`${Math.round(pr * 100)}%`, rx, 122);

    // ---- combo ----
    if (state.combo.count >= 2) {
      const cd = state.combo;
      const pop = 1 + 0.28 * clamp((cd.timer - (COMBO_WINDOW - 0.16)) / 0.16, 0, 1);
      const alpha = clamp(cd.timer / 0.4, 0, 1);
      ctx.save();
      ctx.translate(rx - 22, 186);
      ctx.scale(pop, pop);
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'right';
      ctx.font = `800 52px ${FONT_SERIF}`;
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(5,6,8,0.85)';
      ctx.strokeText(`${cd.count}`, 0, 0);
      ctx.fillStyle = '#ffd98e';
      ctx.fillText(`${cd.count}`, 0, 0);
      ctx.font = `700 17px ${FONT_SERIF}`;
      ctx.fillStyle = 'rgba(246,236,214,0.9)';
      ctx.fillText('연격', -4 - 52 * 0.0, 20);
      ctx.restore();
    }

    // ---- practice badge ----
    if (state.mode === 'practice') {
      ctx.textAlign = 'center';
      ctx.font = `700 15px ${FONT_SERIF}`;
      ctx.fillStyle = 'rgba(160,236,228,0.9)';
      ctx.fillText('연습 모드 · 피해 없음 · 예고 1.25×', VIEW.W / 2, 34);
    }

    // ---- minimal onboarding hint ----
    if (state.hintTimer > 0 && state.mode === 'game') {
      const a = clamp(state.hintTimer / 1.2, 0, 1) * clamp((8 - state.hintTimer) / 0.5, 0, 1);
      ctx.save();
      ctx.globalAlpha = a * 0.92;
      ctx.textAlign = 'center';
      ctx.font = `600 19px ${FONT_SERIF}`;
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(5,6,8,0.8)';
      ctx.fillStyle = '#f4ead6';
      const l1 = view.showTouch ? '붉게 번쩍이면 — 패링 버튼' : '붉게 번쩍이면 — L 패링';
      const l2 = '낮게 흐르는 불꽃 파도는 — 점프';
      const hy = view.showTouch ? 548 : 652;
      ctx.strokeText(l1, VIEW.W / 2, hy);
      ctx.fillText(l1, VIEW.W / 2, hy);
      ctx.font = `600 16px ${FONT_SERIF}`;
      ctx.fillStyle = 'rgba(244,234,214,0.82)';
      ctx.strokeText(l2, VIEW.W / 2, hy + 26);
      ctx.fillText(l2, VIEW.W / 2, hy + 26);
      ctx.restore();
    }

    // ---- desktop key legend ----
    if (!view.showTouch) {
      ctx.textAlign = 'left';
      ctx.font = `600 12px ${FONT_SANS}`;
      ctx.fillStyle = 'rgba(240,232,214,0.5)';
      ctx.fillText('A/D 이동 · Space 점프 · J 약 · K 강 · L 패링(홀드 가드) · Shift 대시 · Esc 일시정지', 36, 702);
    }

    ctx.restore();
  }
}
