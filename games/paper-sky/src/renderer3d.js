// PAPER SKY — Three.js (vendored r170 ESM) WebGL2 renderer for the 2.5D hybrid paper-flight world.
//
// 3D space: gradient sky dome + god-ray sun, the folded-paper islands & lantern towers, the paper
// gates, the updraft columns and the meandering wind lane.
// 2D cut-out layers: the paper airship / origami cranes / layered paper-cloud cards are
// camera-facing billboards drawn from the generated cut-out sprites (transparent WebP), giving the
// "paper theatre diorama" depth stack (sky → far clouds → far islets → play plane → near clouds).
//
// Everything is procedural except four generated art assets (keyart for the CSS title backdrop,
// hanji paper texture, airship cut-out, crane cut-out).

import * as THREE from 'three';
import { mergeGeometries } from '../vendor/utils/BufferGeometryUtils.js';
import * as V from './math.js';
import { SHIP, GATE, TOWER, UPDRAFT, WORLD } from './config.js';
import { laneX, laneForward } from './world.js';
import { gateOpenness, forwardFrom } from './sim.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

// ---------------------------------------------------------------------------------------------
// Stage palettes (morning → apricot → dusk). The renderer cross-fades between them.
// ---------------------------------------------------------------------------------------------
const PALETTES = [
  {
    skyTop: '#3c7ad4', skyMid: '#8fc2ef', horizon: '#ffe2bc', sun: '#fff0c8', dusk: 0,
    cloud: '#fffaf2', cloudShade: '#ecd9c4', cloudAtlasTint: '#ffffff',
    fog: '#efdfcb', fogDensity: 0.0030,
    hemiSky: '#d9ebff', hemiGround: '#f4dec4', sunLight: '#fff0d8', sunI: 2.7, ambient: 0.35,
    paperA: '#f7ead3', paperB: '#ecd2ad', paperC: '#cba97f', leaf: '#9cc590', leaf2: '#7aab78', trunk: '#8a6a4a',
    gateFrame: '#fff2d4', gateLeaf: '#ffe4b4', gateAccent: '#ffb350', pad: '#fbf0dc',
    updraftA: '#fff4da', updraftB: '#bfe7ff', trail: '#fff1cc',
    sunDir: [0.44, 0.40, -0.80], sunScale: 1.0,
  },
  {
    skyTop: '#4b5cba', skyMid: '#e3a493', horizon: '#ffb066', sun: '#ffd28f', dusk: 0.25,
    cloud: '#fff2e4', cloudShade: '#f1c6a4', cloudAtlasTint: '#fff3e8',
    fog: '#f4c6aa', fogDensity: 0.0034,
    hemiSky: '#ffd8c2', hemiGround: '#e6b48f', sunLight: '#ffd3a0', sunI: 2.5, ambient: 0.32,
    paperA: '#f8e0c6', paperB: '#edbe98', paperC: '#c58f6d', leaf: '#dba26e', leaf2: '#c2845a', trunk: '#7d5844',
    gateFrame: '#ffe6cc', gateLeaf: '#ffd2ac', gateAccent: '#ff8a56', pad: '#fce9d6',
    updraftA: '#ffe9cc', updraftB: '#ffd0a0', trail: '#ffe4bc',
    sunDir: [0.52, 0.24, -0.82], sunScale: 1.12,
  },
  {
    skyTop: '#121a44', skyMid: '#3b2e72', horizon: '#ff8d5c', sun: '#ffb46c', dusk: 1,
    cloud: '#eed9dc', cloudShade: '#8e7bab', cloudAtlasTint: '#f2dfe4',
    fog: '#6a5088', fogDensity: 0.0042,
    hemiSky: '#8f86d8', hemiGround: '#493a6e', sunLight: '#ffb878', sunI: 1.9, ambient: 0.30,
    paperA: '#e3d2e2', paperB: '#b9a3cc', paperC: '#77649e', leaf: '#a08cc8', leaf2: '#7d6aae', trunk: '#5c4a78',
    gateFrame: '#f2e9fa', gateLeaf: '#dccdf2', gateAccent: '#ffd27a', pad: '#eee2ee',
    updraftA: '#ffe6bd', updraftB: '#b9a6ff', trail: '#ffe0ae',
    sunDir: [0.34, 0.10, -0.94], sunScale: 1.25,
  },
];

const PAL_KEYS = Object.keys(PALETTES[0]).filter((k) => typeof PALETTES[0][k] === 'string');
const PAL_NUMS = ['dusk', 'fogDensity', 'sunI', 'ambient', 'sunScale'];
const PAL_VECS = ['sunDir'];

// ---------------------------------------------------------------------------------------------
// Tiny helpers
// ---------------------------------------------------------------------------------------------
function canvasTexture(width, height, draw) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  draw(ctx, width, height);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function makeGlowTexture(inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.45)', outer = 'rgba(255,255,255,0)') {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, inner);
    g.addColorStop(0.32, mid);
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function makeSoftSquareTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, w * 0.05, w / 2, h / 2, w * 0.5);
    g.addColorStop(0, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.32)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    // soft paper frame
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 6;
    roundRectPath(ctx, 16, 16, w - 32, h - 32, 20);
    ctx.stroke();
  });
}

function makeSunRaysTexture() {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const cx = w / 2;
    const cy = h / 2;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, w * 0.5);
    g.addColorStop(0, 'rgba(255,246,220,0.95)');
    g.addColorStop(0.18, 'rgba(255,236,196,0.55)');
    g.addColorStop(0.45, 'rgba(255,226,180,0.16)');
    g.addColorStop(1, 'rgba(255,220,170,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const rng = V.mulberry32(77);
    for (let i = 0; i < 18; i += 1) {
      const a = (i / 18) * Math.PI * 2 + rng() * 0.2;
      const len = w * (0.3 + rng() * 0.22);
      const halfW = 0.035 + rng() * 0.05;
      const beam = ctx.createLinearGradient(cx, cy, cx + Math.cos(a) * len, cy + Math.sin(a) * len);
      beam.addColorStop(0, 'rgba(255,244,214,0.34)');
      beam.addColorStop(1, 'rgba(255,230,190,0)');
      ctx.fillStyle = beam;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a - halfW) * len, cy + Math.sin(a - halfW) * len);
      ctx.lineTo(cx + Math.cos(a + halfW) * len, cy + Math.sin(a + halfW) * len);
      ctx.closePath();
      ctx.fill();
    }
  });
}

/** 2×2 atlas of paper-cut cloud cards (top-left, top-right, bottom-left, bottom-right). */
function makeCloudAtlas() {
  return canvasTexture(1024, 512, (ctx) => {
    const rng = V.mulberry32(90210);
    const cells = [
      [0, 0],
      [512, 0],
      [0, 256],
      [512, 256],
    ];
    for (const [ox, oy] of cells) {
      const cw = 512;
      const ch = 256;
      const baseY = oy + 190;
      const n = 8 + Math.floor(rng() * 4);
      const blobs = [];
      for (let i = 0; i < n; i += 1) {
        const t = (i + 0.5) / n;
        const cx = ox + cw * (0.16 + 0.68 * t) + (rng() - 0.5) * 26;
        const env = Math.sin(t * Math.PI);
        const r = ch * (0.12 + 0.2 * env + rng() * 0.05);
        const cy = baseY - r * (0.45 + rng() * 0.55) - ch * 0.05;
        blobs.push([cx, cy, r]);
      }
      const paint = (color, offY) => {
        ctx.fillStyle = color;
        for (const [bx, by, br] of blobs) {
          ctx.beginPath();
          ctx.arc(bx, by + offY, br, 0, Math.PI * 2);
          ctx.fill();
        }
        roundRectPath(ctx, ox + 34, baseY - 26 + offY, cw - 68, 40, 20);
        ctx.fill();
      };
      paint('rgba(150,120,100,0.42)', 9); // paper shadow layer
      paint('#ffffff', 0); // cloud body (tinted by the shader)
      // subtle inner paper shading, clipped to the painted cloud only
      ctx.save();
      ctx.globalCompositeOperation = 'source-atop';
      const g = ctx.createLinearGradient(0, oy + 40, 0, oy + ch);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.62, 'rgba(180,150,130,0.05)');
      g.addColorStop(1, 'rgba(120,95,90,0.32)');
      ctx.fillStyle = g;
      ctx.fillRect(ox, oy, cw, ch);
      // leaf-like paper crease lines
      ctx.strokeStyle = 'rgba(150,125,110,0.12)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i += 1) {
        const bx = ox + cw * (0.25 + rng() * 0.5);
        const by = baseY - 30 - rng() * 60;
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.quadraticCurveTo(bx + 26, by - 16, bx + 52, by - 4);
        ctx.stroke();
      }
      ctx.restore();
    }
  });
}

function makeLeafTexture() {
  return canvasTexture(64, 64, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const g = ctx.createLinearGradient(w * 0.15, 0, w * 0.85, h);
    g.addColorStop(0, 'rgba(255,250,235,0.95)');
    g.addColorStop(0.55, 'rgba(255,232,190,0.8)');
    g.addColorStop(1, 'rgba(255,214,160,0.35)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.06);
    ctx.quadraticCurveTo(w * 0.86, h * 0.42, w * 0.5, h * 0.94);
    ctx.quadraticCurveTo(w * 0.14, h * 0.42, w * 0.5, h * 0.06);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(190,150,110,0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.1);
    ctx.lineTo(w * 0.5, h * 0.9);
    ctx.stroke();
  });
}

function colored(geo, hex) {
  let color;
  if (hex && hex.isColor) color = hex;
  else color = new THREE.Color(hex);
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

// ---------------------------------------------------------------------------------------------
// Camera-facing billboard field (instanced quads) — clouds, cranes, anything 2D-cutout.
// ---------------------------------------------------------------------------------------------
function createBillboardField({ items, texture, sway = 0, flap = 0, orbit = 0, fogDensity = 0.0032, renderOrder = 2, blending = THREE.NormalBlending, depthTest = true, opacity = 1 }) {
  const base = new THREE.PlaneGeometry(1, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('uv', base.attributes.uv);
  const n = items.length;
  const aCenter = new Float32Array(n * 3);
  const aSize = new Float32Array(n * 2);
  const aUv = new Float32Array(n * 4);
  const aAlpha = new Float32Array(n);
  const aTint = new Float32Array(n * 3);
  const aPhase = new Float32Array(n);
  items.forEach((it, i) => {
    aCenter[i * 3] = it.pos[0];
    aCenter[i * 3 + 1] = it.pos[1];
    aCenter[i * 3 + 2] = it.pos[2];
    aSize[i * 2] = it.w;
    aSize[i * 2 + 1] = it.h;
    const uv = it.uv || [0, 0, 1, 1];
    aUv[i * 4] = uv[0];
    aUv[i * 4 + 1] = uv[1];
    aUv[i * 4 + 2] = uv[2];
    aUv[i * 4 + 3] = uv[3];
    aAlpha[i] = it.alpha ?? 1;
    const tint = it.tint || [1, 1, 1];
    aTint[i * 3] = tint[0];
    aTint[i * 3 + 1] = tint[1];
    aTint[i * 3 + 2] = tint[2];
    aPhase[i] = it.phase ?? i * 1.37;
  });
  geo.setAttribute('aCenter', new THREE.InstancedBufferAttribute(aCenter, 3));
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(aSize, 2));
  geo.setAttribute('aUv', new THREE.InstancedBufferAttribute(aUv, 4));
  geo.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(aAlpha, 1));
  geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(aTint, 3));
  geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(aPhase, 1));
  geo.instanceCount = n;

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: texture },
      uTime: { value: 0 },
      uSway: { value: sway },
      uFlap: { value: flap },
      uOrbit: { value: orbit },
      uOpacity: { value: opacity },
      uFogColor: { value: new THREE.Color('#efdfcb') },
      uFogDensity: { value: fogDensity },
    },
    vertexShader: `
      attribute vec3 aCenter;
      attribute vec2 aSize;
      attribute vec4 aUv;
      attribute float aAlpha;
      attribute vec3 aTint;
      attribute float aPhase;
      uniform float uTime;
      uniform float uSway;
      uniform float uFlap;
      uniform float uOrbit;
      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vTint;
      varying float vDepth;
      void main() {
        vec3 c = aCenter;
        c.x += sin(uTime * 0.13 + aPhase) * uSway;
        c.z += cos(uTime * 0.09 + aPhase * 1.3) * uSway * 0.35;
        if (uOrbit > 0.001) {
          c.x += cos(uTime * 0.22 + aPhase) * uOrbit;
          c.z += sin(uTime * 0.22 + aPhase) * uOrbit;
          c.y += sin(uTime * 0.55 + aPhase * 1.7) * 1.4;
        }
        vec4 mv = viewMatrix * vec4(c, 1.0);
        float sx = 1.0;
        if (uFlap > 0.001) sx = 1.0 - uFlap * (0.5 + 0.5 * sin(uTime * 3.2 + aPhase * 2.0));
        mv.x += position.x * aSize.x * sx;
        mv.y += position.y * aSize.y;
        gl_Position = projectionMatrix * mv;
        vUv = vec2(mix(aUv.x, aUv.z, uv.x), mix(aUv.y, aUv.w, uv.y));
        vAlpha = aAlpha;
        vTint = aTint;
        vDepth = -mv.z;
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform sampler2D uMap;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uOpacity;
      varying vec2 vUv;
      varying float vAlpha;
      varying vec3 vTint;
      varying float vDepth;
      void main() {
        vec4 tex = texture2D(uMap, vUv);
        float fd = uFogDensity * vDepth;
        float fogF = clamp(1.0 - exp(-fd * fd), 0.0, 1.0) * 0.85;
        vec3 col = mix(tex.rgb * vTint, uFogColor, fogF);
        float a = tex.a * vAlpha * uOpacity;
        if (a < 0.012) discard;
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest,
    blending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  return { mesh, mat, uniforms: mat.uniforms };
}

// ---------------------------------------------------------------------------------------------
// Burst particles (CPU pool, additive point sprites)
// ---------------------------------------------------------------------------------------------
class BurstFx {
  constructor(scene, capacity = 640) {
    this.capacity = capacity;
    this.list = [];
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    geo.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 600 } },
      vertexShader: `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
        uniform float uScale;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = min(aSize * uScale / max(0.4, -mv.z), 90.0);
          vColor = aColor; vAlpha = aAlpha * smoothstep(0.6, 2.6, -mv.z);
        }`,
      fragmentShader: `
        precision highp float;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          float a = smoothstep(0.5, 0.05, d);
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor * a * vAlpha * 1.1, a * vAlpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    scene.add(this.points);
    this.geo = geo;
  }
  setViewport(heightPx) {
    this.material.uniforms.uScale.value = heightPx * 0.95;
  }
  spawn(pos, { count = 16, color = '#ffe9a6', colors = null, speed = 4.5, life = 0.9, size = 0.7, spread = 0.5, upBias = 0.5, gravity = 1.5, drag = 2.0 } = {}) {
    const base = new THREE.Color(color);
    for (let i = 0; i < count; i += 1) {
      if (this.list.length >= this.capacity) this.list.shift();
      const c = colors ? new THREE.Color(colors[Math.floor(Math.random() * colors.length)]) : base;
      const a = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = speed * (0.3 + Math.random() * 0.9);
      this.list.push({
        x: pos[0] + (Math.random() - 0.5) * spread,
        y: pos[1] + (Math.random() - 0.5) * spread,
        z: pos[2] + (Math.random() - 0.5) * spread,
        vx: r * Math.cos(a) * sp,
        vy: u * sp + upBias,
        vz: r * Math.sin(a) * sp,
        life: life * (0.55 + Math.random() * 0.7),
        maxLife: life,
        size: size * (0.55 + Math.random() * 0.9),
        r: c.r,
        g: c.g,
        b: c.b,
        gravity,
        drag,
      });
    }
  }
  update(dt) {
    const list = this.list;
    let n = 0;
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      p.life -= dt;
      if (p.life <= 0) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vy = p.vy * k - p.gravity * dt;
      p.vz *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      list[n] = p;
      const a = Math.min(1, p.life / p.maxLife);
      this.pos[n * 3] = p.x;
      this.pos[n * 3 + 1] = p.y;
      this.pos[n * 3 + 2] = p.z;
      this.col[n * 3] = p.r;
      this.col[n * 3 + 1] = p.g;
      this.col[n * 3 + 2] = p.b;
      this.size[n] = p.size * (0.7 + 0.7 * (1 - a));
      this.alpha[n] = a * a;
      n += 1;
    }
    list.length = n;
    this.geo.setDrawRange(0, n);
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------------------------
export async function createRenderer(canvas, { onProgress } = {}) {
  const report = (f, label) => onProgress && onProgress(f, label);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xefdfcb, 0.003);
  const camera = new THREE.PerspectiveCamera(54, 16 / 9, 0.1, 1400);

  const R = {
    renderer,
    scene,
    camera,
    clock: 0,
    reducedMotion: false,
    title: true,
    state: null,
    trauma: 0,
    flash: 0,
    frameDt: 0.016,
    camInit: false,
  };
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  R.glInfo = {
    version: gl.getParameter(gl.VERSION),
    renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
  };

  // ---- generated textures ----
  report(0.05, '종이를 펼치는 중…');
  const texLoader = new THREE.TextureLoader();
  const [paperTex, airshipTex, craneTex] = await Promise.all([
    texLoader.loadAsync('assets/paper-texture.webp').catch(() => null),
    texLoader.loadAsync('assets/airship.webp').catch(() => null),
    texLoader.loadAsync('assets/crane.webp').catch(() => null),
  ]);
  if (paperTex) {
    paperTex.colorSpace = THREE.SRGBColorSpace;
    paperTex.wrapS = paperTex.wrapT = THREE.RepeatWrapping;
    paperTex.anisotropy = 4;
  }
  if (airshipTex) {
    airshipTex.colorSpace = THREE.SRGBColorSpace;
    airshipTex.wrapS = THREE.RepeatWrapping;
    airshipTex.repeat.x = -1; // mirror so the bow (lantern) points right — into the turn
    airshipTex.offset.x = 1;
  }
  if (craneTex) craneTex.colorSpace = THREE.SRGBColorSpace;
  R.textures = { paperTex, airshipTex, craneTex };

  const glowTex = makeGlowTexture();
  const softSquareTex = makeSoftSquareTexture();
  const sunRaysTex = makeSunRaysTexture();
  const cloudAtlas = makeCloudAtlas();
  const leafTex = makeLeafTexture();
  report(0.2, '하늘을 접는 중…');

  // ---- palette state (cross-faded) ----
  const CUR = {};
  for (const k of PAL_KEYS) CUR[k] = new THREE.Color(PALETTES[0][k]);
  const CUR_NUM = {};
  for (const k of PAL_NUMS) CUR_NUM[k] = PALETTES[0][k];
  const CUR_VEC = {};
  for (const k of PAL_VECS) CUR_VEC[k] = new THREE.Vector3(...PALETTES[0][k]).normalize();
  const tgtColor = (v) => new THREE.Color(v);
  const tgtNum = (v) => v;
  const tgtVec = (v) => new THREE.Vector3(...v).normalize();

  // ---- sky dome ----
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: CUR.skyTop.clone() },
      uMid: { value: CUR.skyMid.clone() },
      uHorizon: { value: CUR.horizon.clone() },
      uSunColor: { value: CUR.sun.clone() },
      uSunDir: { value: CUR_VEC.sunDir.clone() },
      uDusk: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      precision highp float;
      varying vec3 vDir;
      uniform vec3 uTop, uMid, uHorizon, uSunColor, uSunDir;
      uniform float uDusk, uTime;
      float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vnoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i), b = hash21(i + vec2(1.0, 0.0)), c = hash21(i + vec2(0.0, 1.0)), d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizon, uMid, smoothstep(-0.04, 0.14, h));
        col = mix(col, uTop, smoothstep(0.06, 0.42, h));
        col = mix(col, uHorizon * 0.97, smoothstep(0.0, 0.28, -h));
        // soft paper-wash streaks near the horizon
        vec2 p = vec2(atan(d.z, d.x) * 2.2, h * 6.0);
        float wash = vnoise(p + vec2(uTime * 0.004, 0.0)) * 0.5 + vnoise(p * 2.3 + 5.0) * 0.5;
        col += (wash - 0.5) * 0.055 * (1.0 - smoothstep(0.0, 0.55, h));
        // sun glow
        float s = max(dot(d, normalize(uSunDir)), 0.0);
        col += uSunColor * (pow(s, 180.0) * 1.4 + pow(s, 14.0) * 0.42 + pow(s, 3.0) * 0.10);
        // dusk stars
        if (uDusk > 0.01) {
          vec2 sp = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 34.0;
          vec2 sc = floor(sp);
          vec2 sf = fract(sp);
          float rnd = hash21(sc);
          vec2 spos = vec2(0.25) + 0.5 * vec2(hash21(sc + 1.7), hash21(sc + 3.1));
          float sd = length(sf - spos);
          float star = step(0.92, rnd) * smoothstep(0.11, 0.0, sd) * (0.55 + 0.45 * sin(uTime * 1.6 + rnd * 60.0));
          col += vec3(0.92, 0.94, 1.0) * star * 1.7 * uDusk * smoothstep(0.05, 0.4, h);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 32), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  // ---- sun glow + god-ray sprites (follow the camera) ----
  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color('#fff2cc'), transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  sunGlow.scale.set(110, 110, 1);
  sunGlow.renderOrder = -8;
  scene.add(sunGlow);
  const sunRays = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunRaysTex, color: new THREE.Color('#fff0c8'), transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
  sunRays.scale.set(340, 340, 1);
  sunRays.renderOrder = -7;
  scene.add(sunRays);

  // ---- lights ----
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -26;
  sun.shadow.camera.right = 26;
  sun.shadow.camera.top = 26;
  sun.shadow.camera.bottom = -26;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 180;
  sun.shadow.bias = -0.0008;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xd9ebff, 0xf4dec4, 0.9);
  scene.add(hemi);
  const ambient = new THREE.AmbientLight(0xfff2df, 0.35);
  scene.add(ambient);

  // ---- FX pools ----
  const fx = new BurstFx(scene, 640);
  R.fx = fx;

  // ---- shared materials ----
  const paperMat = (opts = {}) => new THREE.MeshStandardMaterial({ map: paperTex, vertexColors: true, roughness: 0.92, metalness: 0, flatShading: true, ...opts });

  // =============================================================================================
  // World build
  // =============================================================================================
  const world = { gates: [], towers: [], updrafts: [], cloudField: null, craneField: null, sunGlowMat: sunGlow.material, sunRaysMat: sunRays.material };
  let shipSprite = null;

  // ---- cloud cards: 5 depth layers along the whole corridor ----
  {
    const rng = V.mulberry32(20261229);
    const items = [];
    const uvCell = (i) => {
      const col = i % 2;
      const row = Math.floor(i / 2) % 2;
      return [col * 0.5, 1 - (row + 1) * 0.5, (col + 1) * 0.5, 1 - row * 0.5];
    };
    let ci = 0;
    for (let z = 30; z > -590; z -= 9, ci += 1) {
      const cx = laneX(z);
      // far paper clouds (wide, hazy)
      if (ci % 3 === 0) {
        const side = rng() < 0.5 ? -1 : 1;
        items.push({ pos: [cx + side * (44 + rng() * 44), 13 + rng() * 30, z + rng() * 6], w: 46 + rng() * 28, h: 19 + rng() * 11, uv: uvCell(Math.floor(rng() * 4)), alpha: 0.82, phase: rng() * 30 });
      }
      // mid clouds, flanking the lane
      {
        const side = rng() < 0.5 ? -1 : 1;
        items.push({ pos: [cx + side * (17 + rng() * 20), 8 + rng() * 22, z + rng() * 5], w: 20 + rng() * 14, h: 9 + rng() * 6, uv: uvCell(Math.floor(rng() * 4)), alpha: 0.94, phase: rng() * 30 });
      }
      // near foreground cards that slide past the camera
      if (ci % 4 === 0) {
        const side = rng() < 0.5 ? -1 : 1;
        items.push({ pos: [cx + side * (10 + rng() * 9), 8 + rng() * 13, z + rng() * 4], w: 9 + rng() * 6, h: 4.2 + rng() * 2.6, uv: uvCell(Math.floor(rng() * 4)), alpha: 0.96, phase: rng() * 30 });
      }
      // cloud sea floor (tops around y 5-10 — the ship bounces on this soft cushion)
      if (ci % 3 === 1) {
        items.push({ pos: [cx + (rng() - 0.5) * 134, -3.5 + rng() * 2.5, z + rng() * 6], w: 36 + rng() * 22, h: 14 + rng() * 8, uv: uvCell(Math.floor(rng() * 4)), alpha: 1.0, phase: rng() * 30 });
      }
    }
    world.cloudField = createBillboardField({ items, texture: cloudAtlas, sway: 2.2, fogDensity: 0.0032, renderOrder: 2 });
    scene.add(world.cloudField.mesh);
  }

  // ---- decorative floating islets (flanking the lane) ----
  const DECOR_ISLETS = [
    // stage 0
    { s: 0, dx: -25, z: -52, topY: 10.5, r: 4.2 },
    { s: 0, dx: 27, z: -98, topY: 13.5, r: 3.6 },
    { s: 0, dx: -22, z: -140, topY: 9.5, r: 4.6 },
    // stage 1
    { s: 1, dx: 26, z: -238, topY: 19, r: 4.4 },
    { s: 1, dx: -28, z: -296, topY: 24, r: 4.0 },
    { s: 1, dx: 24, z: -338, topY: 21, r: 4.8 },
    // stage 2
    { s: 2, dx: -26, z: -420, topY: 31, r: 4.4 },
    { s: 2, dx: 28, z: -470, topY: 38, r: 4.0 },
    { s: 2, dx: -24, z: -516, topY: 33, r: 4.8 },
  ];

  R.buildWorld = (state) => {
    const rng = V.mulberry32(424242);

    // ---------- islands: tower islands, launch islets, decor islets ----------
    const islandDefs = [];
    state.stages.forEach((st, si) => {
      const pal = PALETTES[si];
      const colors = { paperA: pal.paperA, paperB: pal.paperB, paperC: pal.paperC, leaf: pal.leaf, leaf2: pal.leaf2, trunk: pal.trunk };
      islandDefs.push({
        seed: 100 + si * 17,
        cx: st.tower.pos[0],
        cz: st.tower.pos[2],
        topY: st.tower.pos[1] - 8.0,
        r: st.tower.islandRadius,
        colors,
        trees: 4,
        padClear: TOWER.padRadius + 1.4,
      });
      islandDefs.push({
        seed: 300 + si * 13,
        cx: st.spawn.pos[0],
        cz: st.spawn.pos[2] - 1.5,
        topY: st.spawn.pos[1] - 6.2,
        r: 4.6,
        colors,
        trees: 2,
        padClear: 2.2,
      });
    });
    for (const d of DECOR_ISLETS) {
      const pal = PALETTES[d.s];
      islandDefs.push({
        seed: 500 + d.s * 7 + Math.round(d.z),
        cx: laneX(d.z) + d.dx,
        cz: d.z,
        topY: d.topY,
        r: d.r,
        colors: { paperA: pal.paperA, paperB: pal.paperB, paperC: pal.paperC, leaf: pal.leaf, leaf2: pal.leaf2, trunk: pal.trunk },
        trees: 2,
        padClear: 0,
      });
    }

    // ---- islands: every slab merged into one mesh, one ink-outline object, one tree mesh ----
    const allSlabs = [];
    const allTrees = [];
    for (const d of islandDefs) {
      const addSlab = (rTop, rBot, h, yOff, hex, rot) => {
        const g = new THREE.CylinderGeometry(rTop, rBot, h, 9, 1);
        g.clearGroups();
        g.rotateY(rot);
        g.translate(d.cx, d.topY + yOff, d.cz);
        allSlabs.push(colored(g, hex));
      };
      addSlab(d.r, d.r * 0.9, 2.4, -1.2, d.colors.paperA, rng() * 0.9);
      addSlab(d.r * 0.84, d.r * 0.66, 4.2, -4.5, d.colors.paperB, rng() * 0.9);
      addSlab(Math.max(1.2, d.r * 0.5), Math.max(0.45, d.r * 0.22), 8.5, -10.85, d.colors.paperC, rng() * 0.9);
      for (let i = 0; i < d.trees; i += 1) {
        const ang = rng() * Math.PI * 2;
        const rr = d.r * (0.52 + rng() * 0.3);
        const tx = d.cx + Math.cos(ang) * rr;
        const tz = d.cz + Math.sin(ang) * rr;
        if (d.padClear > 0 && Math.hypot(tx - d.cx, tz - d.cz) < d.padClear) continue;
        const sc = 1.25 + rng() * 0.65;
        const trunk = new THREE.CylinderGeometry(0.12 * sc, 0.18 * sc, 1.3 * sc, 5);
        trunk.clearGroups();
        trunk.translate(tx, d.topY + 0.65 * sc, tz);
        allTrees.push(colored(trunk, d.colors.trunk));
        const c1 = new THREE.ConeGeometry(1.15 * sc, 2.1 * sc, 6);
        c1.clearGroups();
        c1.translate(tx, d.topY + 1.75 * sc, tz);
        allTrees.push(colored(c1, d.colors.leaf));
        const c2 = new THREE.ConeGeometry(0.8 * sc, 1.65 * sc, 6);
        c2.clearGroups();
        c2.translate(tx, d.topY + 2.85 * sc, tz);
        allTrees.push(colored(c2, d.colors.leaf2));
      }
    }
    if (allSlabs.length) {
      const slabGeo = mergeGeometries(allSlabs, false);
      const slabMesh = new THREE.Mesh(slabGeo, paperMat());
      slabMesh.castShadow = true;
      slabMesh.receiveShadow = true;
      scene.add(slabMesh);
      const edgeLines = new THREE.LineSegments(new THREE.EdgesGeometry(slabGeo, 30), new THREE.LineBasicMaterial({ color: 0x6b4a33, transparent: true, opacity: 0.3 }));
      scene.add(edgeLines);
    }
    if (allTrees.length) {
      const treeGeo = mergeGeometries(allTrees, false);
      const treeMesh = new THREE.Mesh(treeGeo, paperMat());
      treeMesh.castShadow = true;
      treeMesh.receiveShadow = true;
      scene.add(treeMesh);
    }

    // ---------- lantern towers (bodies / pads / caps / rings / discs merged; lanterns stay individual) ----------
    const towerBodyGeos = [];
    const towerPadGeos = [];
    const towerCapGeos = [];
    const towerRingGeos = [];
    const towerDiscGeos = [];
    state.stages.forEach((st, si) => {
      const tw = st.tower;
      const pal = PALETTES[si];
      const [px, py, pz] = tw.pos;
      const islandTop = py - 8.0;
      const bodyH = 7.6;
      const nSeg = 4;
      for (let i = 0; i < nSeg; i += 1) {
        const rA = V.lerp(4.9, 3.7, i / nSeg);
        const rB = V.lerp(4.9, 3.7, (i + 1) / nSeg);
        const g = new THREE.CylinderGeometry(rB, rA, bodyH / nSeg + 0.02, 8, 1);
        g.clearGroups();
        g.translate(px, islandTop + (i + 0.5) * (bodyH / nSeg), pz);
        const c = new THREE.Color(pal.gateFrame).lerp(new THREE.Color(pal.gateAccent), 0.05 + i * 0.07);
        towerBodyGeos.push(colored(g, c));
      }
      const mastX = px + TOWER.padRadius + 2.5;
      const mast = new THREE.CylinderGeometry(0.16, 0.24, 7.4, 6);
      mast.clearGroups();
      mast.translate(mastX, py + 3.3, pz);
      towerBodyGeos.push(colored(mast, '#7c5a42'));
      const arm = new THREE.BoxGeometry(TOWER.padRadius + 2.8, 0.22, 0.22);
      arm.clearGroups();
      arm.translate(px + TOWER.padRadius + 0.7, py + 6.55, pz);
      towerBodyGeos.push(colored(arm, '#7c5a42'));

      const padGeo = new THREE.CylinderGeometry(TOWER.padRadius, TOWER.padRadius * 1.05, 0.42, 28);
      padGeo.clearGroups();
      padGeo.translate(px, py - 0.21, pz);
      towerPadGeos.push(colored(padGeo, pal.pad));

      const ringGeo = new THREE.TorusGeometry(TOWER.padRadius * 0.86, 0.11, 8, 40);
      ringGeo.clearGroups();
      ringGeo.rotateX(Math.PI / 2);
      ringGeo.translate(px, py + 0.06, pz);
      towerRingGeos.push(colored(ringGeo, pal.gateAccent));

      const discGeo = new THREE.PlaneGeometry(TOWER.padRadius * 1.7, TOWER.padRadius * 1.7);
      discGeo.clearGroups();
      discGeo.rotateX(-Math.PI / 2);
      discGeo.translate(px, py + 0.05, pz);
      towerDiscGeos.push(colored(discGeo, pal.gateAccent));

      const lanternPos = [px + TOWER.padRadius + 0.7, py + 5.3, pz];
      const capT = new THREE.CylinderGeometry(0.5, 0.82, 0.36, 8);
      capT.clearGroups();
      capT.translate(lanternPos[0], lanternPos[1] + 1.66, lanternPos[2]);
      towerCapGeos.push(colored(capT, '#6b4a36'));
      const capB = new THREE.CylinderGeometry(0.82, 0.5, 0.3, 8);
      capB.clearGroups();
      capB.translate(lanternPos[0], lanternPos[1] - 1.64, lanternPos[2]);
      towerCapGeos.push(colored(capB, '#6b4a36'));

      const lanternMat = new THREE.MeshStandardMaterial({ color: new THREE.Color('#cbb7a2'), emissive: new THREE.Color(pal.gateAccent), emissiveIntensity: 0.12, roughness: 0.5 });
      const lantern = new THREE.Mesh(new THREE.SphereGeometry(1.5, 16, 12), lanternMat);
      lantern.scale.set(0.9, 1.08, 0.9);
      lantern.position.set(lanternPos[0], lanternPos[1], lanternPos[2]);
      scene.add(lantern);
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: new THREE.Color(pal.gateAccent), transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
      halo.position.set(lanternPos[0], lanternPos[1], lanternPos[2]);
      halo.scale.set(6, 6, 1);
      halo.renderOrder = 6;
      scene.add(halo);
      const light = new THREE.PointLight(new THREE.Color(pal.gateAccent), 0, 120, 1.5);
      light.position.set(lanternPos[0], lanternPos[1], lanternPos[2]);
      scene.add(light);

      world.towers.push({ stage: si, tower: tw, lanternMat, lantern, halo, haloMat: halo.material, light, lanternPos, lit: 0, pulse: 0 });
    });
    if (towerBodyGeos.length) {
      const bodyGeo = mergeGeometries(towerBodyGeos, false);
      const bodyMesh = new THREE.Mesh(bodyGeo, paperMat());
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      scene.add(bodyMesh);
      scene.add(new THREE.LineSegments(new THREE.EdgesGeometry(bodyGeo, 30), new THREE.LineBasicMaterial({ color: 0x6b4a33, transparent: true, opacity: 0.3 })));
    }
    if (towerPadGeos.length) {
      const padGeo = mergeGeometries(towerPadGeos, false);
      const padMesh = new THREE.Mesh(padGeo, paperMat());
      padMesh.castShadow = true;
      padMesh.receiveShadow = true;
      scene.add(padMesh);
    }
    if (towerCapGeos.length) {
      const capGeo = mergeGeometries(towerCapGeos, false);
      const capMesh = new THREE.Mesh(capGeo, paperMat());
      capMesh.castShadow = true;
      scene.add(capMesh);
    }
    world.ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
    const ringAll = mergeGeometries(towerRingGeos, false);
    const ringMesh = new THREE.Mesh(ringAll, world.ringMat);
    ringMesh.renderOrder = 4;
    scene.add(ringMesh);
    world.discMat = new THREE.MeshBasicMaterial({ map: softSquareTex, color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    const discAll = mergeGeometries(towerDiscGeos, false);
    const discMesh = new THREE.Mesh(discAll, world.discMat);
    discMesh.renderOrder = 4;
    scene.add(discMesh);

    // ---------- paper gates (only the current island's 3 gates are shown at a time) ----------
    state.stages.forEach((st, si) => {
      const pal = PALETTES[si];
      const colors = { frame: pal.gateFrame, leaf: pal.gateLeaf, accent: pal.gateAccent };
      for (const g of st.gates) {
        const grp = new THREE.Group();
        grp.position.set(g.pos[0], g.pos[1], g.pos[2]);
        const n = new THREE.Vector3(g.normal[0], g.normal[1], g.normal[2]).normalize();
        grp.quaternion.setFromUnitVectors(Z_AXIS, n);
        const baseQuat = grp.quaternion.clone();
        const half = GATE.frameHalf;
        const bt = 1.35;
        const depth = 0.85;
        const inner = GATE.innerRadius;
        const beams = [];
        const addBeam = (w, h, x, y, hex) => {
          const b = new THREE.BoxGeometry(w, h, depth);
          b.clearGroups();
          b.translate(x, y, 0);
          beams.push(colored(b, hex));
        };
        addBeam(half * 2, bt, 0, half - bt / 2, colors.frame);
        addBeam(half * 2, bt, 0, -(half - bt / 2), colors.frame);
        addBeam(bt, half * 2 - 2 * bt, half - bt / 2, 0, colors.frame);
        addBeam(bt, half * 2 - 2 * bt, -(half - bt / 2), 0, colors.frame);
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            // folded paper diamond at each corner (a box rotated 45° — stays indexed like the beams)
            const d = new THREE.BoxGeometry(1.0, 1.0, 0.7);
            d.clearGroups();
            d.rotateZ(Math.PI / 4);
            d.translate(sx * (half - bt / 2), sy * (half - bt / 2), 0.18);
            beams.push(colored(d, colors.accent));
          }
        }
        const frameGeo = mergeGeometries(beams, false);
        const frameMat = new THREE.MeshStandardMaterial({ map: paperTex, vertexColors: true, roughness: 0.86, flatShading: true, emissive: new THREE.Color(colors.accent), emissiveIntensity: 0.25 });
        const frame = new THREE.Mesh(frameGeo, frameMat);
        frame.castShadow = true;
        grp.add(frame);
        const gateEdges = new THREE.LineSegments(new THREE.EdgesGeometry(frameGeo, 32), new THREE.LineBasicMaterial({ color: 0x6b4a33, transparent: true, opacity: 0.26 }));
        grp.add(gateEdges);

        const leafMat = new THREE.MeshStandardMaterial({ map: paperTex, color: new THREE.Color(colors.leaf), roughness: 0.9, flatShading: true, side: THREE.DoubleSide, emissive: new THREE.Color(colors.accent), emissiveIntensity: 0.1 });
        const leafGeo = new THREE.BoxGeometry(inner * 2, inner, 0.12);
        leafGeo.clearGroups();
        const pivotTop = new THREE.Group();
        pivotTop.position.set(0, inner, 0.08);
        grp.add(pivotTop);
        const topLeaf = new THREE.Mesh(leafGeo, leafMat);
        topLeaf.position.set(0, -inner / 2, 0);
        pivotTop.add(topLeaf);
        const pivotBot = new THREE.Group();
        pivotBot.position.set(0, -inner, -0.08);
        grp.add(pivotBot);
        const botLeaf = new THREE.Mesh(leafGeo, leafMat);
        botLeaf.position.set(0, inner / 2, 0);
        pivotBot.add(botLeaf);

        const memMat = new THREE.MeshBasicMaterial({ map: glowTex, color: new THREE.Color(colors.accent), transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
        const mem = new THREE.Mesh(new THREE.PlaneGeometry(inner * 2.2, inner * 2.2), memMat);
        mem.position.z = -0.25;
        mem.renderOrder = 4;
        grp.add(mem);
        grp.visible = si === 0;

        scene.add(grp);
        world.gates.push({ gate: g, stage: si, group: grp, baseQuat, pivotTop, pivotBot, frameMat, leafMat, memMat, mem, flash: 0, bump: 0 });
      }
    });

    // ---------- updraft columns ----------
    state.stages.forEach((st, si) => {
      const pal = PALETTES[si];
      for (const u of st.updrafts) {
        const h = u.yTop - u.yBottom;
        const geo = new THREE.CylinderGeometry(u.radius, u.radius * 0.82, h, 28, 1, true);
        const mat = new THREE.ShaderMaterial({
          uniforms: {
            uTime: { value: 0 },
            uColA: { value: new THREE.Color(pal.updraftA) },
            uColB: { value: new THREE.Color(pal.updraftB) },
            uStrength: { value: 1 },
          },
          vertexShader: `
            varying vec2 vUv; varying vec3 vN; varying vec3 vV;
            void main() {
              vUv = uv;
              vec4 mv = modelViewMatrix * vec4(position, 1.0);
              vN = normalize(normalMatrix * normal);
              vV = normalize(-mv.xyz);
              gl_Position = projectionMatrix * mv;
            }`,
          fragmentShader: `
            precision highp float;
            varying vec2 vUv; varying vec3 vN; varying vec3 vV;
            uniform float uTime, uStrength; uniform vec3 uColA, uColB;
            void main() {
              float ang = vUv.x * 6.2831853;
              float flow = (1.0 - vUv.y) * 30.0 - uTime * 5.5 + sin(ang * 3.0 + uTime * 0.8) * 0.9;
              float band = 0.5 + 0.5 * sin(flow);
              float streak = smoothstep(0.6, 0.97, band);
              float side = abs(dot(normalize(vN), normalize(vV)));
              float rim = pow(1.0 - side, 1.4);
              float fadeY = smoothstep(0.0, 0.1, vUv.y) * (1.0 - smoothstep(0.82, 1.0, vUv.y));
              float a = (0.018 + rim * 0.085 + streak * 0.065) * fadeY * uStrength;
              vec3 col = mix(uColA, uColB, vUv.y) * (0.55 + streak * 0.5);
              gl_FragColor = vec4(col * a, a);
              #include <tonemapping_fragment>
              #include <colorspace_fragment>
            }`,
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          fog: false,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(u.pos[0], (u.yTop + u.yBottom) / 2, u.pos[2]);
        mesh.renderOrder = 5;
        mesh.frustumCulled = false;
        scene.add(mesh);
        const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(pal.updraftA), transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
        const ring = new THREE.Mesh(new THREE.TorusGeometry(u.radius * 0.86, 0.18, 8, 36), ringMat);
        ring.rotation.x = Math.PI / 2;
        ring.position.set(u.pos[0], u.yBottom + 0.5, u.pos[2]);
        ring.renderOrder = 4;
        scene.add(ring);
        world.updrafts.push({ u, stage: si, mesh, mat, ring, ringMat });
      }
    });

    // ---------- updraft leaves (points, CPU animated) ----------
    {
      const leaves = [];
      const rng = V.mulberry32(13579);
      for (const w of world.updrafts) {
        const u = w.u;
        const count = 26;
        for (let i = 0; i < count; i += 1) {
          leaves.push({
            up: u,
            angle: rng() * Math.PI * 2,
            radius: u.radius * (0.16 + rng() * 0.7),
            y: rng() * (u.yTop - u.yBottom),
            speed: 5.5 + rng() * 4.5,
            swirl: (rng() < 0.5 ? -1 : 1) * (0.5 + rng() * 0.8),
            size: 1.6 + rng() * 1.8,
            phase: rng() * 20,
          });
        }
      }
      const n = leaves.length;
      const pos = new Float32Array(n * 3);
      const aSize = new Float32Array(n);
      const aAlpha = new Float32Array(n);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
      geo.setAttribute('aAlpha', new THREE.BufferAttribute(aAlpha, 1));
      geo.setDrawRange(0, n);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uMap: { value: leafTex }, uScale: { value: 600 }, uColor: { value: new THREE.Color('#fff1cf') } },
        vertexShader: `
          attribute float aSize; attribute float aAlpha;
          uniform float uScale;
          varying float vAlpha;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(aSize * uScale / max(2.0, -mv.z), 1.0, 42.0);
            vAlpha = aAlpha * smoothstep(2.0, 6.0, -mv.z);
          }`,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uMap; uniform vec3 uColor;
          varying float vAlpha;
          void main() {
            vec4 t = texture2D(uMap, gl_PointCoord);
            float a = t.a * vAlpha;
            if (a < 0.02) discard;
            gl_FragColor = vec4(t.rgb * uColor * 1.1, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      points.renderOrder = 6;
      scene.add(points);
      world.leaves = { list: leaves, pos, aSize, aAlpha, geo, mat, points };
    }

    // ---------- ambient golden motes along the corridor ----------
    {
      const count = 240;
      const rng = V.mulberry32(24680);
      const pos = new Float32Array(count * 3);
      const aSize = new Float32Array(count);
      const aPhase = new Float32Array(count);
      for (let i = 0; i < count; i += 1) {
        const z = 20 - rng() * 610;
        pos[i * 3] = laneX(z) + (rng() - 0.5) * 66;
        pos[i * 3 + 1] = 5 + rng() * 56;
        pos[i * 3 + 2] = z;
        aSize[i] = 0.07 + rng() * 0.13;
        aPhase[i] = rng() * 40;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(aSize, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
      const mat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uColor: { value: new THREE.Color('#ffe9b8') } },
        vertexShader: `
          attribute float aSize; attribute float aPhase;
          uniform float uTime; uniform float uScale;
          varying float vTw;
          void main() {
            vec3 p = position + vec3(sin(uTime * 0.2 + aPhase) * 1.6, cos(uTime * 0.17 + aPhase * 1.3) * 1.0, 0.0);
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = clamp(aSize * uScale / max(3.0, -mv.z), 1.0, 12.0) * (0.7 + 0.3 * sin(uTime * 1.6 + aPhase * 2.1));
            vTw = (0.45 + 0.55 * sin(uTime * 1.2 + aPhase * 1.9)) * smoothstep(2.0, 9.0, -mv.z);
          }`,
        fragmentShader: `
          precision highp float;
          uniform vec3 uColor;
          varying float vTw;
          void main() {
            vec2 c = gl_PointCoord - 0.5;
            float a = smoothstep(0.5, 0.04, length(c));
            if (a < 0.02) discard;
            gl_FragColor = vec4(uColor * a * (0.4 + 0.6 * vTw) * 1.3, a * (0.3 + 0.45 * vTw));
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const motes = new THREE.Points(geo, mat);
      motes.frustumCulled = false;
      motes.renderOrder = 4;
      scene.add(motes);
      world.motesMat = mat;
    }

    // ---------- origami crane flock (2D cut-out billboards, orbiting islands & gates) ----------
    {
      const rng = V.mulberry32(86420);
      const items = [];
      state.stages.forEach((st, si) => {
        const spots = [
          [st.tower.pos[0] + 6, st.tower.pos[1] + 8.5, st.tower.pos[2] + 12, 9],
          [st.tower.pos[0] - 8, st.tower.pos[1] + 10, st.tower.pos[2] - 6, 12],
          [st.gates[1].pos[0] + 7, st.gates[1].pos[1] + 5.5, st.gates[1].pos[2], 8],
          [st.spawn.pos[0] - 5, st.spawn.pos[1] + 5, st.spawn.pos[2] - 18, 10],
        ];
        for (const [x, y, z, orbit] of spots) {
          for (let k = 0; k < 2; k += 1) {
            const tune = k === 0 ? 1 : -1;
            items.push({
              pos: [x + tune * 2, y + rng() * 2.5, z + rng() * 6],
              w: 3.6 + rng() * 1.4,
              h: 0,
              alpha: 0.92,
              phase: rng() * Math.PI * 2,
              orbit: orbit * (0.7 + rng() * 0.5) * tune,
            });
          }
        }
      });
      // the orbit radius varies per bird → bake it into the uniform orbit through aPhase-independent scale:
      // use a custom field where each item's orbit amount is applied in the shader via the shared uniform;
      // individual variation comes from the size/phase. (Mid-size birds read as depth layers.)
      const field = createBillboardField({ items: items.map((it) => ({ ...it, h: (it.w * 0.6) })), texture: craneTex, orbit: 9, flap: 0.42, fogDensity: 0.0026, renderOrder: 3, opacity: 0.95 });
      // per-instance orbit scale: multiply the shared orbit by the item's stored orbit factor via aTint unpacking is overkill —
      // keep the shared orbit (all cranes circle the island cluster) and vary height by the item's y.
      scene.add(field.mesh);
      world.craneField = field;
    }

    // ---------- ship cut-out sprite ----------
    const shipMat = new THREE.SpriteMaterial({ map: airshipTex, transparent: true, depthWrite: false, depthTest: true, fog: false, color: 0xffffff });
    shipSprite = new THREE.Sprite(shipMat);
    shipSprite.renderOrder = 7;
    shipSprite.center.set(0.5, 0.5);
    scene.add(shipSprite);
    R.shipSprite = shipSprite;
    R.shipMat = shipMat;

    // ---------- ribbon trail ----------
    {
      const MAX = 18;
      const pos = new Float32Array(MAX * 2 * 3);
      const uv = new Float32Array(MAX * 2 * 2);
      const idx = [];
      for (let i = 0; i < MAX - 1; i += 1) {
        const a = i * 2;
        const b = i * 2 + 1;
        const c = (i + 1) * 2;
        const d = (i + 1) * 2 + 1;
        idx.push(a, b, c, b, d, c);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      geo.setIndex(idx);
      geo.setDrawRange(0, 0);
      const mat = new THREE.ShaderMaterial({
        uniforms: { uColor: { value: new THREE.Color(PALETTES[0].trail) }, uOpacity: { value: 1 } },
        vertexShader: `
          varying vec2 vUv; varying float vFade;
          void main() {
            vUv = uv;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vFade = smoothstep(8.0, 12.6, -mv.z);   // fade out as the ribbon reaches the camera
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: `
          precision highp float;
          varying vec2 vUv; varying float vFade; uniform vec3 uColor; uniform float uOpacity;
          void main() {
            float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
            float a = smoothstep(0.0, 0.8, across) * (1.0 - smoothstep(0.08, 1.0, vUv.x)) * 0.55 * uOpacity * vFade;
            gl_FragColor = vec4(uColor * 1.2, a);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 5;
      scene.add(mesh);
      world.trail = { MAX, pos, uv, geo, mat, mesh };
    }

    // ---------- speed streaks ----------
    {
      const N = 40;
      const pos = new Float32Array(N * 2 * 3);
      const meta = [];
      const rng = V.mulberry32(11223);
      for (let i = 0; i < N; i += 1) {
        meta.push({ ox: (rng() - 0.5) * 34, oy: (rng() - 0.5) * 20 + 2, oz: rng() * 46 - 34, len: 0.6 + rng() * 1.2 });
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.LineBasicMaterial({ color: 0xfff6dc, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
      const lines = new THREE.LineSegments(geo, mat);
      lines.frustumCulled = false;
      lines.renderOrder = 9;
      scene.add(lines);
      world.streaks = { N, pos, meta, geo, mat, lines };
    }

    return world;
  };

  // =============================================================================================
  // State-driven update
  // =============================================================================================
  const camPos = new THREE.Vector3(laneX(0), 20, 40);
  const camLook = new THREE.Vector3(laneX(-40), 15, -40);
  const camRight = new THREE.Vector3();
  const tmpUp = new THREE.Vector3();
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  let camYaw = 0;

  R.resize = () => {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
    const hpx = h * dpr;
    fx.setViewport(hpx);
    if (world.leaves) world.leaves.mat.uniforms.uScale.value = hpx;
    if (world.motesMat) world.motesMat.uniforms.uScale.value = hpx;
  };

  R.setReducedMotion = (v) => {
    R.reducedMotion = !!v;
  };

  R.setTitle = (v) => {
    R.title = !!v;
    camYaw = null;
  };

  /** Hard-cut the chase camera to behind the ship (used after teleports / staged QA shots). */
  R.snapCamera = () => {
    R.camInit = false;
    camYaw = null;
  };

  R.addTrauma = (a) => {
    R.trauma = Math.min(1, R.trauma + (R.reducedMotion ? a * 0.25 : a));
  };

  R.handleEvents = (events, state) => {
    for (const e of events) {
      switch (e.type) {
        case 'gate-pass': {
          const gv = world.gates[e.id];
          if (gv) {
            gv.flash = 1;
            const col = PALETTES[gv.stage].gateAccent;
            if (e.clean) {
              fx.spawn(gv.gate.pos, { count: e.perfect ? 46 : 32, colors: ['#fff3c8', '#ffd89a', '#ffc2d2', '#ffe58a', col], speed: 7.5, life: 1.25, size: 0.62, spread: 1.6, upBias: 1.0, gravity: 1.2, drag: 1.6 });
              fx.spawn(gv.gate.pos, { count: 10, color: '#fffbe8', speed: 3.0, life: 1.5, size: 0.85, spread: 0.6, gravity: -0.5, drag: 1.2 });
              R.addTrauma(e.perfect ? 0.22 : 0.16);
              R.flash = Math.max(R.flash, e.perfect ? 0.4 : 0.26);
            } else {
              fx.spawn(gv.gate.pos, { count: 16, color: '#e9d8bd', speed: 3.4, life: 0.8, size: 0.7, spread: 1.2, upBias: 0.2, gravity: 2.4, drag: 1.8 });
              R.addTrauma(0.14);
            }
          }
          break;
        }
        case 'gate-bump': {
          const gv = world.gates[e.id];
          if (gv) {
            gv.bump = 1;
            fx.spawn(gv.gate.pos, { count: 18, color: '#f2e2c4', speed: 4.0, life: 0.8, size: 0.7, spread: 1.4, upBias: 0.4, gravity: 2.2 });
          }
          R.addTrauma(0.32);
          break;
        }
        case 'landing-start': {
          const tw = world.towers[e.stage];
          if (tw) {
            fx.spawn([tw.tower.pad[0], tw.tower.pad[1] + 0.4, tw.tower.pad[2]], { count: 20, color: '#fff1cf', speed: 2.6, life: 0.9, size: 0.7, spread: 2.6, upBias: 0.3, gravity: 0.6 });
          }
          R.addTrauma(0.18);
          break;
        }
        case 'tower-light': {
          const tw = world.towers[e.stage];
          if (tw) {
            tw.pulse = 1;
            fx.spawn(tw.lanternPos, { count: 70, colors: ['#fff3c4', '#ffd27a', '#ffb85c', '#ffe9a8'], speed: 7.0, life: 1.8, size: 1.0, spread: 1.6, upBias: 1.4, gravity: -0.6, drag: 1.3 });
            fx.spawn(tw.lanternPos, { count: 30, color: '#ffe2a0', speed: 2.6, life: 2.4, size: 1.3, spread: 0.8, gravity: -1.2, drag: 1.0 });
          }
          R.addTrauma(0.42);
          R.flash = Math.max(R.flash, 0.6);
          break;
        }
        case 'cloud-bounce': {
          const p = state.ship.pos;
          fx.spawn([p[0], WORLD.cloudSeaY + 0.3, p[2]], { count: 26, color: '#ffffff', speed: 4.0, life: 0.9, size: 0.9, spread: 1.8, upBias: 0.8, gravity: 0.8 });
          R.addTrauma(0.2);
          break;
        }
        case 'stage-start': {
          R.camInit = false;
          camYaw = null;
          break;
        }
        case 'reset': {
          R.camInit = false;
          camYaw = null;
          R.trauma = 0;
          break;
        }
        case 'victory': {
          R.addTrauma(0.35);
          R.flash = Math.max(R.flash, 0.55);
          break;
        }
        default:
          break;
      }
    }
  };

  R.update = (state, dt) => {
    R.state = state;
    const t = (R.clock += dt);
    const red = R.reducedMotion;

    // ---- palette cross-fade ----
    const pal = PALETTES[state.stageIndex] || PALETTES[0];
    const kPal = V.damp(1.4, dt);
    for (const key of PAL_KEYS) CUR[key].lerp(tgtColor(pal[key]), kPal);
    for (const key of PAL_NUMS) CUR_NUM[key] += (tgtNum(pal[key]) - CUR_NUM[key]) * kPal;
    for (const key of PAL_VECS) CUR_VEC[key].lerp(tgtVec(pal[key]), kPal).normalize();

    skyMat.uniforms.uTop.value.copy(CUR.skyTop);
    skyMat.uniforms.uMid.value.copy(CUR.skyMid);
    skyMat.uniforms.uHorizon.value.copy(CUR.horizon);
    skyMat.uniforms.uSunColor.value.copy(CUR.sun);
    skyMat.uniforms.uSunDir.value.copy(CUR_VEC.sunDir);
    skyMat.uniforms.uDusk.value = CUR_NUM.dusk;
    skyMat.uniforms.uTime.value = t;

    scene.fog.color.copy(CUR.fog);
    scene.fog.density = CUR_NUM.fogDensity;
    hemi.color.copy(CUR.hemiSky);
    hemi.groundColor.copy(CUR.hemiGround);
    hemi.intensity = 0.9;
    sun.color.copy(CUR.sunLight);
    sun.intensity = CUR_NUM.sunI;
    ambient.intensity = CUR_NUM.ambient;
    R.sunDir = CUR_VEC.sunDir;

    // clouds / cranes tint & fog
    const cf = world.cloudField;
    cf.uniforms.uTime.value = t;
    cf.uniforms.uFogColor.value.copy(CUR.fog);
    cf.uniforms.uFogDensity.value = CUR_NUM.fogDensity * 0.95;
    if (world.craneField) {
      world.craneField.uniforms.uTime.value = t;
      world.craneField.uniforms.uFogColor.value.copy(CUR.fog);
    }
    if (world.motesMat) world.motesMat.uniforms.uTime.value = t;

    // sun sprites sit far ahead of the camera along the stage sun direction
    camera.updateMatrixWorld();
    tmpV.copy(CUR_VEC.sunDir).multiplyScalar(520).add(camera.position);
    sunGlow.position.copy(tmpV);
    sunRays.position.copy(tmpV);
    sunGlow.scale.setScalar(110 * CUR_NUM.sunScale);
    sunRays.scale.setScalar(340 * CUR_NUM.sunScale);
    sunGlow.material.color.copy(CUR.sun);
    sunRays.material.color.copy(CUR.sun);
    sunRays.material.rotation = t * 0.01;

    // ---- gates ----
    for (const gv of world.gates) {
      gv.group.visible = gv.stage === state.stageIndex;
      const g = gv.gate;
      const o = gateOpenness(g, state.time);
      gv.pivotTop.rotation.x = -o * 1.36;
      gv.pivotBot.rotation.x = o * 1.36;
      gv.flash = Math.max(0, gv.flash - dt * 2.4);
      gv.bump = Math.max(0, gv.bump - dt * 3.2);
      const accent = new THREE.Color(PALETTES[gv.stage].gateAccent);
      gv.frameMat.emissiveIntensity = 0.22 + 0.07 * Math.sin(t * 3.0 + g.id) + gv.flash * 1.4;
      gv.leafMat.emissiveIntensity = 0.05 + gv.flash * 0.7;
      gv.memMat.opacity = 0.045 + 0.2 * o + gv.flash * 0.32;
      gv.memMat.color.copy(accent);
      const sc = 1 + gv.flash * 0.035;
      gv.group.scale.setScalar(sc);
      if (gv.bump > 0.001) {
        const wobble = Math.sin(t * 46) * gv.bump * 0.1;
        gv.group.quaternion.copy(gv.baseQuat);
        gv.group.rotateZ(wobble);
        gv.group.rotateX(wobble * 0.6);
      } else {
        gv.group.quaternion.copy(gv.baseQuat);
      }
    }

    // ---- towers (lantern light) ----
    for (const tw of world.towers) {
      const on = tw.tower.lit ? 1 : 0;
      tw.lit += (on - tw.lit) * V.damp(3.2, dt);
      tw.pulse = Math.max(0, tw.pulse - dt * 1.3);
      const flicker = 0.9 + 0.1 * Math.sin(t * 9 + tw.stage * 2.1);
      tw.lanternMat.emissiveIntensity = 0.12 + tw.lit * 3.4 * flicker + tw.pulse * 1.4;
      tw.lanternMat.color.set('#cbb7a2').lerp(new THREE.Color('#fff0d2'), tw.lit);
      const hs = 4 + tw.lit * 16 + tw.pulse * 12 + Math.sin(t * 2.4) * 0.5 * tw.lit;
      tw.halo.scale.set(hs, hs, 1);
      tw.haloMat.opacity = 0.07 + 0.05 * Math.sin(t * 2.0 + tw.stage) + tw.lit * 0.5 + tw.pulse * 0.3;
      tw.light.intensity = tw.lit * 240 * flicker + tw.pulse * 120;
      tw.lantern.scale.setScalar(1 + tw.pulse * 0.12 * Math.sin(t * 22));
    }
    {
      const curTw = world.towers[state.stageIndex] || world.towers[0];
      world.ringMat.opacity = 0.35 + 0.2 * Math.sin(t * 3 + state.stageIndex) + curTw.lit * 0.35;
      world.discMat.opacity = 0.28 + 0.12 * Math.sin(t * 2.6 + state.stageIndex) + curTw.lit * 0.35;
    }

    // ---- updrafts ----
    for (const uw of world.updrafts) {
      uw.mat.uniforms.uTime.value = t;
      const active = state.updraftId === uw.u.id;
      uw.mat.uniforms.uStrength.value = active ? 1.35 : 0.9;
      uw.ringMat.opacity = active ? 0.8 : 0.38 + 0.1 * Math.sin(t * 2.4 + uw.u.id);
    }
    // updraft leaves
    {
      const L = world.leaves;
      for (let i = 0; i < L.list.length; i += 1) {
        const lf = L.list[i];
        const u = lf.up;
        const h = u.yTop - u.yBottom;
        lf.y += lf.speed * dt;
        lf.angle += lf.swirl * dt;
        if (lf.y > h) lf.y -= h;
        const wob = 1 + 0.12 * Math.sin(t * 1.3 + lf.phase);
        L.pos[i * 3] = u.pos[0] + Math.cos(lf.angle) * lf.radius * wob;
        L.pos[i * 3 + 1] = u.yBottom + lf.y;
        L.pos[i * 3 + 2] = u.pos[2] + Math.sin(lf.angle) * lf.radius * wob;
        const edge = Math.min(1, lf.y / 2.5) * Math.min(1, (h - lf.y) / 3.0);
        L.aSize[i] = lf.size;
        L.aAlpha[i] = edge * (0.55 + 0.4 * Math.sin(t * 3.2 + lf.phase));
      }
      L.geo.attributes.position.needsUpdate = true;
      L.geo.attributes.aSize.needsUpdate = true;
      L.geo.attributes.aAlpha.needsUpdate = true;
    }

    // ---- ship cut-out billboard ----
    const ship = state.ship;
    const fwd = forwardFrom(ship.yaw, ship.pitch);
    const speedN = Math.max(0, Math.min(1, (ship.speed - 24.6) / 10));
    const bob = Math.sin(t * 1.7) * 0.16 + (state.phase === 'flying' ? 0 : 0.1 * Math.sin(t * 2.9));
    shipSprite.position.set(ship.pos[0], ship.pos[1] + 0.3 + bob, ship.pos[2]);
    const baseH = 4.25;
    const baseW = baseH * (497 / 384);
    const stretch = 1 + speedN * 0.07 + ship.boost * 0.03;
    shipSprite.scale.set(baseW * stretch, baseH * (1 - Math.abs(ship.roll) * 0.06), 1);
    shipSprite.material.rotation = ship.roll + Math.sin(t * 1.4) * 0.02 + ship.pitch * 0.18 * (state.phase === 'flying' ? 1 : 0);
    shipSprite.material.opacity = 1;

    // ---- ribbon trail (screen-plane paper streamer fluttering from the stern) ----
    {
      const tr = world.trail;
      camera.updateMatrixWorld();
      camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
      tmpUp.setFromMatrixColumn(camera.matrixWorld, 1).normalize();
      const tail = [ship.pos[0] - fwd[0] * 1.7, ship.pos[1] - fwd[1] * 1.7 + 0.1, ship.pos[2] - fwd[2] * 1.7];
      const active = state.phase === 'flying' && ship.speed > 8;
      const spanM = 3.2 + Math.max(0, Math.min(1, (ship.speed - 20) / 14)) * 1.8;
      for (let i = 0; i < tr.MAX; i += 1) {
        const sc = i / (tr.MAX - 1);
        const along = sc * spanM;
        const wave = Math.sin(t * 6.5 - sc * 6.5) * 0.5 * sc;
        const lift = Math.sin(t * 4.4 - sc * 5.2 + 1.2) * 0.34 * sc;
        const cx = tail[0] - camRight.x * (along - wave) + tmpUp.x * lift;
        const cy = tail[1] - camRight.y * (along - wave) + tmpUp.y * lift;
        const cz = tail[2] - camRight.z * (along - wave) + tmpUp.z * lift;
        const w = 0.26 * (1 - sc) + 0.02;
        const iL = i * 2;
        tr.pos[iL * 3] = cx - camRight.x * w;
        tr.pos[iL * 3 + 1] = cy - camRight.y * w;
        tr.pos[iL * 3 + 2] = cz - camRight.z * w;
        tr.pos[(iL + 1) * 3] = cx + camRight.x * w;
        tr.pos[(iL + 1) * 3 + 1] = cy + camRight.y * w;
        tr.pos[(iL + 1) * 3 + 2] = cz + camRight.z * w;
        tr.uv[iL * 2] = sc;
        tr.uv[iL * 2 + 1] = 0;
        tr.uv[(iL + 1) * 2] = sc;
        tr.uv[(iL + 1) * 2 + 1] = 1;
      }
      tr.geo.setDrawRange(0, active ? (tr.MAX - 1) * 6 : 0);
      tr.geo.attributes.position.needsUpdate = true;
      tr.geo.attributes.uv.needsUpdate = true;
      tr.mat.uniforms.uColor.value.copy(CUR.trail);
      tr.mat.uniforms.uOpacity.value = active ? 1 : 0;
    }

    // ---- speed streaks ----
    {
      const st = world.streaks;
      const intensity = Math.max(0, Math.min(1, (ship.speed - 26.5) / 9));
      st.mat.opacity = red ? intensity * 0.2 : intensity * 0.42;
      for (let i = 0; i < st.N; i += 1) {
        const m = st.meta[i];
        m.oz += (ship.speed * 1.05 + 6) * dt;
        if (m.oz > 16) {
          m.oz -= 52;
          m.ox = (Math.random() - 0.5) * 36;
          m.oy = (Math.random() - 0.5) * 22 + 2;
        }
        const x = ship.pos[0] + m.ox;
        const y = ship.pos[1] + m.oy;
        const z = ship.pos[2] + m.oz;
        const len = (0.5 + ship.speed * 0.09) * m.len;
        st.pos[i * 6] = x;
        st.pos[i * 6 + 1] = y;
        st.pos[i * 6 + 2] = z;
        st.pos[i * 6 + 3] = x;
        st.pos[i * 6 + 4] = y;
        st.pos[i * 6 + 5] = z - len;
      }
      st.geo.attributes.position.needsUpdate = true;
    }

    fx.update(dt);
    R.trauma = Math.max(0, R.trauma - 1.5 * dt);
    R.flash = Math.max(0, R.flash - 2.4 * dt);

    // shadow-casting sun follows the ship
    sun.target.position.set(ship.pos[0], ship.pos[1], ship.pos[2]);
    sun.position.set(ship.pos[0] + CUR_VEC.sunDir.x * 70, ship.pos[1] + CUR_VEC.sunDir.y * 70 + 30, ship.pos[2] + CUR_VEC.sunDir.z * 70);
    sun.target.updateMatrixWorld();
  };

  R.render = (state) => {
    const t = R.clock;
    if (R.title || !state) {
      const a = t * 0.06;
      camera.position.set(laneX(-20) + Math.sin(a) * 16, 21 + Math.sin(t * 0.17) * 1.5, 16 + Math.cos(a) * 10);
      camera.up.set(0, 1, 0);
      camera.lookAt(laneX(-70), 17, -70);
      camera.fov += (52 - camera.fov) * 0.05;
      camera.updateProjectionMatrix();
    } else {
      const ship = state.ship;
      if (camYaw === null || camYaw === undefined) camYaw = ship.yaw;
      camYaw += V.angleDiff(ship.yaw, camYaw) * V.damp(2.4, Math.min(0.1, R.frameDt ?? 0.016));
      const dtc = Math.min(0.1, R.frameDt ?? 0.016);
      const behind = 14.2;
      const height = 5.0;
      tmpV.set(ship.pos[0] - Math.sin(camYaw) * behind, ship.pos[1] + height, ship.pos[2] + Math.cos(camYaw) * behind);
      if (tmpV.y < WORLD.cloudSeaY + 2.4) tmpV.y = WORLD.cloudSeaY + 2.4;
      tmpV2.set(ship.pos[0] + Math.sin(camYaw) * 7.5, ship.pos[1] + 1.6, ship.pos[2] - Math.cos(camYaw) * 7.5);
      if (!R.camInit) {
        camPos.copy(tmpV);
        camLook.copy(tmpV2);
        R.camInit = true;
      } else {
        camPos.lerp(tmpV, 1 - Math.exp(-5.0 * dtc));
        camLook.lerp(tmpV2, 1 - Math.exp(-8.0 * dtc));
      }
      camera.position.copy(camPos);
      if (R.trauma > 0.001 && !R.reducedMotion) {
        const s = R.trauma * R.trauma * 0.5;
        camera.position.x += (Math.sin(t * 47) + Math.sin(t * 31 + 1.3)) * s * 0.5;
        camera.position.y += (Math.sin(t * 53 + 2.1) + Math.sin(t * 37 + 0.7)) * s * 0.5;
      }
      camera.up.set(0, 1, 0);
      camera.lookAt(camLook);
      const fovTarget = 54 + V.clamp((ship.speed - 24.6) * 0.85, -5, 11);
      camera.fov += (fovTarget - camera.fov) * V.damp(3.0, dtc);
      camera.updateProjectionMatrix();
    }
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
    R.frameCount = (R.frameCount || 0) + 1;
  };

  /** Project a world point to normalised screen coords [0..1, 0..1] (top-left origin). QA helper. */
  R.projectToScreen = (arr) => {
    const v = new THREE.Vector3(arr[0], arr[1], arr[2]).project(camera);
    return [(v.x + 1) / 2, (1 - v.y) / 2, v.z];
  };

  R.cameraBasis = () => {
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    return { right: [e[0], e[1], e[2]], up: [e[4], e[5], e[6]], back: [e[8], e[9], e[10]] };
  };

  R.info = () => ({
    gl: R.glInfo,
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    points: renderer.info.render.points,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    texturesLoaded: { paper: !!paperTex, airship: !!airshipTex, crane: !!craneTex },
    world: { gates: world.gates.length, towers: world.towers.length, updrafts: world.updrafts.length },
  });

  R.dispose = () => renderer.dispose();

  report(1, '종이 하늘 준비 완료');
  return R;
}
