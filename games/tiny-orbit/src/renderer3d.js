// TINY ORBIT — Three.js (vendored r170 ESM) WebGL2 renderer.
// Builds the three tiny planets with gradient/atmosphere shaders, a starry nebula sky dome,
// floating space dust, instanced low-poly decoration, the Star Seeds, planters, root bridges,
// the gravity-jump rings and the loaded glTF Gardener. All positions come from the sim state.

import * as THREE from 'three';
import { GLTFLoader } from '../vendor/loaders/GLTFLoader.js';
import * as V from './math.js';
import { PLAYER as P, TRANSIT, BRIDGE_GROW_TIME } from './config.js';
import { supportRadius, surfacePoint, groundPoint } from './planets.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const COLORS = {
  dust: ['#ffd98a', '#7ff0d9', '#ffa8d8', '#bcd8ff', '#fff3c4'],
};

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();

function v3(a) {
  return new THREE.Vector3(a[0], a[1], a[2]);
}

function quatFromUp(dirArr) {
  return new THREE.Quaternion().setFromUnitVectors(Y_AXIS, tmpV.set(dirArr[0], dirArr[1], dirArr[2]).normalize());
}

function makeRadialTexture(inner = 'rgba(255,255,255,1)', outer = 'rgba(255,255,255,0)') {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.35, inner.replace(/[\d.]+\)$/, '0.55)'));
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------------------------
// Burst particles (CPU pool, additive point sprites)
// ---------------------------------------------------------------------------------------------
class BurstFx {
  constructor(scene, capacity = 480) {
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
          gl_PointSize = aSize * uScale / max(0.15, -mv.z);
          vColor = aColor; vAlpha = aAlpha;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          float a = smoothstep(0.5, 0.04, d);
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor * a * vAlpha * 1.7, a * vAlpha);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    scene.add(this.points);
    this.geo = geo;
  }
  setViewport(heightPx) {
    this.material.uniforms.uScale.value = heightPx * 1.02;
  }
  spawn(pos, { count = 16, color = '#ffe9a6', speed = 2.4, life = 0.7, size = 0.55, spread = 0.25, upBias = 0.4, gravity = 1.5, drag = 2.2 } = {}) {
    const c = new THREE.Color(color);
    for (let i = 0; i < count; i += 1) {
      if (this.list.length >= this.capacity) this.list.shift();
      const a = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const r = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = speed * (0.35 + Math.random() * 0.85);
      this.list.push({
        x: pos[0] + (Math.random() - 0.5) * spread,
        y: pos[1] + (Math.random() - 0.5) * spread + upBias * 0.1,
        z: pos[2] + (Math.random() - 0.5) * spread,
        vx: r * Math.cos(a) * sp,
        vy: u * sp + upBias,
        vz: r * Math.sin(a) * sp,
        life: life * (0.6 + Math.random() * 0.6),
        maxLife: life,
        size: size * (0.6 + Math.random() * 0.8),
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
      this.size[n] = p.size * (0.6 + 0.6 * (1 - a));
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
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(52, 16 / 9, 0.1, 900);

  const R = { renderer, scene, camera, clock: 0, reducedMotion: false, title: true, state: null, trauma: 0, flash: 0 };
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  R.glInfo = {
    version: gl.getParameter(gl.VERSION),
    renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
  };

  // ---- textures ----
  const texLoader = new THREE.TextureLoader();
  report(0.05, 'textures');
  const [nebulaTex, mossTex, keyartTex] = await Promise.all([
    texLoader.loadAsync('assets/nebula-sky.webp').catch(() => null),
    texLoader.loadAsync('assets/moss-texture.webp').catch(() => null),
    texLoader.loadAsync('assets/keyart.webp').catch(() => null),
  ]);
  if (nebulaTex) {
    nebulaTex.colorSpace = THREE.SRGBColorSpace;
    nebulaTex.wrapS = THREE.RepeatWrapping;
    nebulaTex.anisotropy = 4;
  }
  if (mossTex) {
    mossTex.colorSpace = THREE.SRGBColorSpace;
    mossTex.wrapS = mossTex.wrapT = THREE.RepeatWrapping;
    mossTex.anisotropy = 4;
  }
  R.textures = { nebulaTex, mossTex, keyartTex };
  report(0.25, 'sky');

  // ---- sky dome ----
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uTex: { value: nebulaTex }, uTime: { value: 0 }, uHasTex: { value: nebulaTex ? 1 : 0 } },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      precision highp float;
      varying vec3 vDir;
      uniform sampler2D uTex;
      uniform float uTime;
      uniform float uHasTex;
      float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 deep = vec3(0.010, 0.016, 0.060);
        vec3 mid = vec3(0.040, 0.030, 0.130);
        vec3 horizon = vec3(0.090, 0.055, 0.230);
        vec3 col = mix(mid, deep, smoothstep(0.0, 0.85, abs(h)));
        col = mix(col, horizon, smoothstep(0.45, 1.0, 1.0 - abs(h)) * 0.6);
        vec2 uv = vec2(atan(d.z, d.x) / 6.2831853 + 0.5, asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5);
        if (uHasTex > 0.5) {
          vec3 neb = texture2D(uTex, uv).rgb;
          float poleFade = 1.0 - smoothstep(0.70, 0.99, abs(h));
          col = mix(col, neb * vec3(0.92, 0.90, 1.05) * 1.35, 0.9 * poleFade);
        }
        vec2 sp = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 46.0;
        vec2 sc = floor(sp);
        vec2 sf = fract(sp);
        float rnd = hash21(sc);
        vec2 spos = vec2(0.25, 0.25) + 0.5 * vec2(hash21(sc + 1.7), hash21(sc + 3.1));
        float sd = length((sf - spos) * vec2(1.0, 1.15));
        float star = step(0.94, rnd) * smoothstep(0.085, 0.0, sd) * (0.55 + 0.45 * sin(uTime * 1.4 + rnd * 60.0));
        col += vec3(0.85, 0.93, 1.0) * star * 1.9;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(420, 48, 32), skyMat);
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  scene.add(sky);

  // ---- distant star points ----
  const starCount = 1500;
  {
    const rng = V.mulberry32(777);
    const pos = new Float32Array(starCount * 3);
    const size = new Float32Array(starCount);
    const phase = new Float32Array(starCount);
    for (let i = 0; i < starCount; i += 1) {
      const d = V.randomDir(rng);
      const r = 340 + rng() * 60;
      pos[i * 3] = d[0] * r;
      pos[i * 3 + 1] = d[1] * r;
      pos[i * 3 + 2] = d[2] * r;
      size[i] = 0.7 + rng() * 2.2;
      phase[i] = rng() * 20;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
      vertexShader: `
        attribute float aSize; attribute float aPhase;
        uniform float uTime; uniform float uScale;
        varying float vTw; varying float vHue;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale * 0.45 / max(1.0, -mv.z) * (0.75 + 0.25 * sin(uTime * 1.6 + aPhase * 3.0));
          vTw = 0.55 + 0.45 * sin(uTime * 1.1 + aPhase);
          vHue = fract(aPhase * 0.137);
        }`,
      fragmentShader: `
        varying float vTw; varying float vHue;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float a = smoothstep(0.5, 0.0, length(c));
          vec3 col = mix(vec3(0.75, 0.86, 1.0), vec3(1.0, 0.92, 0.78), vHue);
          gl_FragColor = vec4(col * a * vTw * 1.4, a * vTw);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.renderOrder = -9;
    scene.add(pts);
    R.starMat = mat;
  }

  // ---- floating cosmic dust / fireflies (corridor-wide) ----
  {
    const count = 320;
    const rng = V.mulberry32(4242);
    const pos = new Float32Array(count * 3);
    const col = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const phase = new Float32Array(count);
    const palette = COLORS.dust.map((h) => new THREE.Color(h));
    for (let i = 0; i < count; i += 1) {
      pos[i * 3] = -12 + rng() * 58;
      pos[i * 3 + 1] = -11 + rng() * 24;
      pos[i * 3 + 2] = -15 + rng() * 32;
      const c = palette[Math.floor(rng() * palette.length)];
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
      size[i] = 0.35 + rng() * 0.95;
      phase[i] = rng() * 30;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
      vertexShader: `
        attribute vec3 aColor; attribute float aSize; attribute float aPhase;
        uniform float uTime; uniform float uScale;
        varying vec3 vColor; varying float vTw;
        void main() {
          vec3 p = position + vec3(sin(uTime * 0.17 + aPhase) * 1.3, cos(uTime * 0.13 + aPhase * 1.7) * 0.9, sin(uTime * 0.11 + aPhase * 0.6) * 1.3);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = aSize * uScale / max(0.5, -mv.z) * (0.7 + 0.3 * sin(uTime * 1.5 + aPhase * 2.3));
          vColor = aColor;
          vTw = 0.5 + 0.5 * sin(uTime * 1.2 + aPhase * 1.9);
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vTw;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float a = smoothstep(0.5, 0.03, length(c));
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor * a * (0.45 + 0.55 * vTw), a * (0.35 + 0.5 * vTw));
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dust = new THREE.Points(geo, mat);
    dust.frustumCulled = false;
    dust.renderOrder = 4;
    scene.add(dust);
    R.dustMat = mat;
  }

  // ---- lights ----
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -9;
  sun.shadow.camera.right = 9;
  sun.shadow.camera.top = 9;
  sun.shadow.camera.bottom = -9;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 60;
  sun.shadow.bias = -0.0009;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);
  const hemi = new THREE.HemisphereLight(0x9bc4ff, 0x2a1e4a, 0.85);
  scene.add(hemi);
  const heroLight = new THREE.PointLight(0xffe9c0, 2.6, 6.5, 2);
  scene.add(heroLight);

  // ---- FX ----
  const fx = new BurstFx(scene, 480);
  R.fx = fx;

  // trail line for the orbit jump
  const TRAIL_MAX = 70;
  const trailPos = new Float32Array(TRAIL_MAX * 3);
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setDrawRange(0, 0);
  const trail = new THREE.Line(
    trailGeo,
    new THREE.LineBasicMaterial({ color: 0xcfefff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  );
  trail.frustumCulled = false;
  trail.renderOrder = 5;
  scene.add(trail);
  R.trail = { points: [], buf: trailPos, geo: trailGeo };

  // =============================================================================================
  // World build
  // =============================================================================================
  report(0.4, 'planets');

  const makePlanetMaterial = (pl) => {
    const pal = pl.palette;
    return new THREE.ShaderMaterial({
      uniforms: {
        uDeep: { value: new THREE.Color(pal.deep) },
        uMid: { value: new THREE.Color(pal.mid) },
        uLight: { value: new THREE.Color(pal.light) },
        uRim: { value: new THREE.Color(pal.rim) },
        uGlow: { value: new THREE.Color(pal.glow) },
        uDetailTint: { value: new THREE.Color(pal.mid) },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uCamPos: { value: new THREE.Vector3() },
        uTime: { value: 0 },
        uDetail: { value: mossTex },
        uDetailMix: { value: pl.id === 'moss' ? 0.46 : pl.id === 'dusk' ? 0.24 : 0.18 },
        uBloom: { value: 0 },
      },
      vertexShader: `
        varying vec3 vNormalW; varying vec3 vPosW; varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vNormalW = normalize(mat3(modelMatrix) * normal);
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vPosW = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }`,
      fragmentShader: `
        precision highp float;
        varying vec3 vNormalW; varying vec3 vPosW; varying vec3 vDir;
        uniform vec3 uDeep, uMid, uLight, uRim, uGlow, uSunDir, uCamPos, uDetailTint;
        uniform float uTime, uDetailMix, uBloom;
        uniform sampler2D uDetail;
        float hash31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float vnoise(vec3 x) {
          vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          float n000 = hash31(i), n100 = hash31(i + vec3(1,0,0)), n010 = hash31(i + vec3(0,1,0)), n110 = hash31(i + vec3(1,1,0));
          float n001 = hash31(i + vec3(0,0,1)), n101 = hash31(i + vec3(1,0,1)), n011 = hash31(i + vec3(0,1,1)), n111 = hash31(i + vec3(1,1,1));
          return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
        }
        void main() {
          vec3 n = normalize(vNormalW);
          vec3 dir = normalize(vDir);
          float n1 = vnoise(dir * 2.3 + 3.1);
          float n2 = vnoise(dir * 6.5 + 11.7);
          float mixN = n1 * 0.68 + n2 * 0.32;
          float band = smoothstep(0.36, 0.66, mixN);
          float ndl = dot(n, normalize(uSunDir));
          float lit = smoothstep(-0.22, 0.72, ndl);
          float toon = floor(lit * 4.0 + 0.5) / 4.0;
          lit = mix(lit, toon, 0.45);
          vec3 base = mix(uDeep, uMid, band);
          vec3 col = mix(base * 0.42, base * 1.12, lit);
          col += uLight * pow(lit, 2.0) * band * 0.22;
          vec2 duv = vec2(atan(dir.z, dir.x) / 6.2831853 + 0.5, acos(clamp(dir.y, -1.0, 1.0)) / 3.14159265);
          vec3 tex = texture2D(uDetail, duv * vec2(3.0, 1.6)).rgb;
          float texLum = dot(tex, vec3(0.299, 0.587, 0.114));
          vec3 detailCol = mix(uDeep, uMid, clamp(smoothstep(0.05, 0.30, texLum) * 0.9 + 0.1, 0.0, 1.0));
          detailCol = mix(detailCol, uLight, smoothstep(0.30, 0.62, texLum) * 0.35);
          col = mix(col, detailCol * (0.42 + 0.95 * lit), uDetailMix);
          float fine = vnoise(dir * 21.0 + 5.0);
          float spec = smoothstep(0.84, 0.97, fine) * smoothstep(0.48, 0.78, n1);
          float tw = 0.6 + 0.4 * sin(uTime * 2.2 + n1 * 40.0);
          col += uGlow * spec * tw * (0.4 + 1.1 * uBloom);
          vec3 viewDir = normalize(uCamPos - vPosW);
          float fres = pow(1.0 - max(dot(n, viewDir), 0.0), 2.6);
          col += uRim * fres * (0.5 + 0.4 * uBloom);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  };

  const makeAtmoMaterial = (pl) =>
    new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(pl.palette.rim) }, uStrength: { value: 1.0 } },
      vertexShader: `
        varying vec3 vN; varying vec3 vV;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vN = normalize(normalMatrix * normal);
          vV = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vN; varying vec3 vV;
        uniform vec3 uColor; uniform float uStrength;
        void main() {
          float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.6);
          gl_FragColor = vec4(uColor * rim * uStrength, rim * 0.9);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });

  const haloTexture = makeRadialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');

  const world = { planets: [], seeds: [], bridges: [], rings: [], planters: [] };

  // The layout is derived from the initial sim state when bound; build from buildLayout-independent data
  // passed through state. R.buildWorld(state) is called once the sim exists.
  R.buildWorld = (state) => {
    const rng = V.mulberry32(90210);
    for (const pl of state.planets) {
      const group = new THREE.Group();
      group.position.set(pl.center[0], pl.center[1], pl.center[2]);
      scene.add(group);

      // surface
      const mat = makePlanetMaterial(pl);
      const surface = new THREE.Mesh(new THREE.SphereGeometry(pl.radius, 72, 48), mat);
      surface.receiveShadow = true;
      surface.castShadow = false;
      group.add(surface);
      // atmosphere shell
      const atmoMat = makeAtmoMaterial(pl);
      const atmo = new THREE.Mesh(new THREE.SphereGeometry(pl.radius * 1.06, 48, 32), atmoMat);
      atmo.renderOrder = 2;
      group.add(atmo);

      const pal = pl.palette;
      const blockedDirs = [
        ...pl.seedDirs,
        pl.planterDir,
        pl.spawnDir,
        ...(pl.ringDir ? [pl.ringDir] : []),
      ];
      const farFromBlocked = (d, minDeg = 13) => {
        for (const b of blockedDirs) if (V.angleBetween(d, b) < (minDeg * Math.PI) / 180) return false;
        for (const t of pl.terraces) if (V.angleBetween(d, t.dir) < ((t.angularRadius * 180) / Math.PI) + 3) return false;
        return true;
      };
      const scatter = (count, minDeg) => {
        const out = [];
        let guard = 0;
        while (out.length < count && guard < count * 30) {
          guard += 1;
          const d = V.randomDir(rng);
          if (!farFromBlocked(d, minDeg)) continue;
          out.push(d);
        }
        return out;
      };
      const setInstances = (mesh, entries) => {
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const s = new THREE.Vector3();
        entries.forEach((e, i) => {
          q.setFromUnitVectors(Y_AXIS, v3(e.dir).normalize());
          if (e.yaw) q.multiply(tmpQ.setFromAxisAngle(Y_AXIS, e.yaw));
          s.set(e.scale, e.scale, e.scale);
          m.compose(v3(V.addScaled(pl.center, e.dir, pl.radius - 0.03 + (e.lift || 0))), q, s);
          mesh.setMatrixAt(i, m);
          if (e.color) mesh.setColorAt(i, e.color);
        });
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      };

      // grass tufts
      const grassGeo = new THREE.ConeGeometry(0.085, 0.36, 5, 1);
      grassGeo.translate(0, 0.15, 0);
      const grassMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });
      const grassCount = 190;
      const grass = new THREE.InstancedMesh(grassGeo, grassMat, grassCount);
      const grassBase = new THREE.Color(pal.leaf);
      const grassDark = new THREE.Color(pal.deep);
      setInstances(
        grass,
        scatter(grassCount, 5).map((d) => ({
          dir: d,
          scale: 0.6 + rng() * 0.9,
          yaw: rng() * 6.28,
          color: grassBase.clone().lerp(grassDark, rng() * 0.55),
        })),
      );
      grass.receiveShadow = true;
      group.add(grass);

      // bushes
      const bushGeo = new THREE.IcosahedronGeometry(0.22, 0);
      const bushMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true });
      const bushCount = 28;
      const bush = new THREE.InstancedMesh(bushGeo, bushMat, bushCount);
      setInstances(
        bush,
        scatter(bushCount, 9).map((d) => ({
          dir: d,
          scale: 0.6 + rng() * 0.8,
          yaw: rng() * 6.28,
          lift: 0.06,
          color: grassBase.clone().lerp(grassDark, 0.25 + rng() * 0.45),
        })),
      );
      bush.castShadow = true;
      bush.receiveShadow = true;
      group.add(bush);

      // rocks
      const rockGeo = new THREE.DodecahedronGeometry(0.16, 0);
      const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
      const rockCount = 14;
      const rock = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
      const rockBase = new THREE.Color(pal.stone);
      setInstances(
        rock,
        scatter(rockCount, 9).map((d) => ({ dir: d, scale: 0.5 + rng() * 0.9, yaw: rng() * 6.28, lift: 0.02, color: rockBase.clone().multiplyScalar(0.7 + rng() * 0.5) })),
      );
      rock.castShadow = true;
      rock.receiveShadow = true;
      group.add(rock);

      // glowing flowers
      const flowerGeo = new THREE.IcosahedronGeometry(0.085, 0);
      const flowerMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xffffff,
        emissiveIntensity: 1.25,
        roughness: 0.5,
        flatShading: true,
      });
      const flowerCount = 54;
      const flower = new THREE.InstancedMesh(flowerGeo, flowerMat, flowerCount);
      const flowerA = new THREE.Color(pal.flower);
      const flowerB = new THREE.Color(pal.glow);
      setInstances(
        flower,
        scatter(flowerCount, 6).map((d) => ({
          dir: d,
          scale: 0.55 + rng() * 0.75,
          yaw: rng() * 6.28,
          lift: 0.1,
          color: flowerA.clone().lerp(flowerB, rng()),
        })),
      );
      group.add(flower);

      // small round trees (trunks + canopies)
      const treeSpots = scatter(4, 20);
      const trunkGeo = new THREE.CylinderGeometry(0.06, 0.11, 0.75, 6);
      trunkGeo.translate(0, 0.35, 0);
      const trunkMat = new THREE.MeshStandardMaterial({ color: pal.soil, roughness: 0.95, flatShading: true });
      const trunk = new THREE.InstancedMesh(trunkGeo, trunkMat, treeSpots.length);
      setInstances(trunk, treeSpots.map((d) => ({ dir: d, scale: 0.9 + rng() * 0.35, yaw: rng() * 6.28 })));
      trunk.castShadow = true;
      group.add(trunk);
      const canopyGeo = new THREE.IcosahedronGeometry(0.42, 1);
      const canopyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true, emissive: pal.mid, emissiveIntensity: 0.12 });
      const canopy = new THREE.InstancedMesh(canopyGeo, canopyMat, treeSpots.length * 3);
      const cEntries = [];
      treeSpots.forEach((d, i) => {
        const [t1, t2] = [V.anyTangent(d), null];
        const side = V.norm(V.cross(d, t1));
        const jitter = [rng() - 0.5, rng() - 0.5, rng() - 0.5];
        cEntries.push({ dir: d, scale: 0.95 + rng() * 0.3, lift: 1.05, color: grassBase.clone().lerp(grassDark, 0.05 + rng() * 0.2) });
        cEntries.push({
          dir: V.norm(V.add(d, V.add(V.scale(t1, 0.16 + jitter[0] * 0.1), V.scale(side, 0.14 + jitter[1] * 0.1)))).map((x) => x),
          scale: 0.68 + rng() * 0.2,
          lift: 0.82 + jitter[2] * 0.1,
          color: grassBase.clone().lerp(grassDark, 0.2),
        });
        cEntries.push({
          dir: V.norm(V.add(d, V.add(V.scale(t1, -0.14 + jitter[0] * 0.1), V.scale(side, -0.12 + jitter[1] * 0.1)))),
          scale: 0.6 + rng() * 0.2,
          lift: 0.86 + jitter[2] * 0.1,
          color: grassBase.clone().lerp(grassDark, 0.3),
        });
        void i;
      });
      setInstances(canopy, cEntries);
      canopy.castShadow = true;
      canopy.receiveShadow = true;
      group.add(canopy);

      // ---- terraces (stone garden beds) ----
      pl.terraces.forEach((t) => {
        const chord = pl.radius * Math.sin(t.angularRadius) + 0.06;
        const geo = new THREE.CylinderGeometry(chord, chord * 0.94, t.height, 28, 1);
        geo.translate(0, t.height / 2, 0);
        const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: pal.stone, roughness: 0.9, flatShading: true, emissive: pal.deep, emissiveIntensity: 0.18 }));
        mesh.position.copy(v3(V.addScaled(pl.center, t.dir, pl.radius - 0.04)));
        mesh.quaternion.copy(quatFromUp(t.dir));
        mesh.receiveShadow = true;
        mesh.castShadow = true;
        group.add(mesh);
        // glowing rim ring on top
        const rim = new THREE.Mesh(
          new THREE.TorusGeometry(chord * 0.96, 0.035, 8, 40),
          new THREE.MeshBasicMaterial({ color: pal.rim, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
        );
        rim.rotation.x = Math.PI / 2;
        rim.position.copy(v3(V.addScaled(pl.center, t.dir, pl.radius + t.height - 0.012)));
        rim.quaternion.copy(quatFromUp(t.dir)).multiply(tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2));
        group.add(rim);
      });

      // ---- planter + bloom tree ----
      const planterGroup = new THREE.Group();
      planterGroup.position.copy(v3(V.addScaled(pl.center, pl.planterDir, pl.radius - 0.03)));
      planterGroup.quaternion.copy(quatFromUp(pl.planterDir));
      group.add(planterGroup);
      const rimMesh = new THREE.Mesh(
        new THREE.TorusGeometry(0.62, 0.085, 10, 30),
        new THREE.MeshStandardMaterial({ color: pal.soil, roughness: 0.95, flatShading: true }),
      );
      rimMesh.rotation.x = Math.PI / 2;
      rimMesh.position.y = 0.05;
      rimMesh.castShadow = true;
      rimMesh.receiveShadow = true;
      planterGroup.add(rimMesh);
      const soil = new THREE.Mesh(
        new THREE.CircleGeometry(0.58, 28),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(pal.soil).multiplyScalar(0.45), roughness: 1 }),
      );
      soil.rotation.x = -Math.PI / 2;
      soil.position.y = 0.055;
      soil.receiveShadow = true;
      planterGroup.add(soil);
      const sprouts = new THREE.Group();
      for (let i = 0; i < 3; i += 1) {
        const a = (i / 3) * Math.PI * 2 + 0.4;
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(0.055, 0.22, 5),
          new THREE.MeshStandardMaterial({ color: '#8a7652', roughness: 0.9, flatShading: true }),
        );
        cone.position.set(Math.cos(a) * 0.2, 0.15, Math.sin(a) * 0.2);
        cone.rotation.z = Math.cos(a) * 0.35;
        cone.rotation.x = Math.sin(a) * 0.35;
        sprouts.add(cone);
      }
      planterGroup.add(sprouts);

      const tree = new THREE.Group();
      tree.visible = false;
      const trunkT = new THREE.Mesh(
        new THREE.CylinderGeometry(0.075, 0.15, 1.15, 7),
        new THREE.MeshStandardMaterial({ color: pal.soil, roughness: 0.9, flatShading: true }),
      );
      trunkT.position.y = 0.57;
      trunkT.castShadow = true;
      tree.add(trunkT);
      const leafMat = new THREE.MeshStandardMaterial({
        color: pal.leaf,
        roughness: 0.75,
        flatShading: true,
        emissive: pal.mid,
        emissiveIntensity: 0.4,
      });
      const canopyParts = [
        [0, 1.42, 0, 0.52],
        [0.38, 1.18, 0.12, 0.36],
        [-0.34, 1.22, -0.14, 0.34],
        [0.04, 1.86, -0.05, 0.3],
      ];
      canopyParts.forEach(([x, y, z, r]) => {
        const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), leafMat);
        m.position.set(x, y, z);
        m.castShadow = true;
        tree.add(m);
      });
      const blossomMat = new THREE.MeshStandardMaterial({
        color: pal.flower,
        emissive: pal.flower,
        emissiveIntensity: 1.9,
        roughness: 0.4,
        flatShading: true,
      });
      for (let i = 0; i < 10; i += 1) {
        const a = (i / 10) * Math.PI * 2;
        const rr = 0.44 + (i % 2) * 0.14;
        const b = new THREE.Mesh(new THREE.IcosahedronGeometry(0.075, 0), blossomMat);
        b.position.set(Math.cos(a) * rr, 1.3 + ((i * 37) % 10) * 0.055, Math.sin(a) * rr);
        tree.add(b);
      }
      const bloomLight = new THREE.PointLight(pal.glow, 0, 8, 2);
      bloomLight.position.y = 1.4;
      tree.add(bloomLight);
      planterGroup.add(tree);
      const bloomHalo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: haloTexture, color: new THREE.Color(pal.glow), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      bloomHalo.position.y = 1.45;
      bloomHalo.scale.set(3.2, 3.2, 1);
      planterGroup.add(bloomHalo);
      world.planters.push({ group: planterGroup, sprouts, tree, bloomLight, bloomHalo });

      // ---- gravity-jump ring ----
      let ringObj = null;
      if (pl.ringDir) {
        const rg = new THREE.Group();
        rg.position.copy(v3(V.addScaled(pl.center, pl.ringDir, pl.radius + 0.05)));
        rg.quaternion.copy(quatFromUp(pl.ringDir));
        const ringMat = new THREE.MeshStandardMaterial({ color: '#7d8fa0', emissive: new THREE.Color(pal.rim), emissiveIntensity: 0.25, roughness: 0.4, metalness: 0.25 });
        const torus = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.075, 10, 40), ringMat);
        torus.rotation.x = Math.PI / 2;
        torus.castShadow = true;
        rg.add(torus);
        const discMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(pal.rim), transparent: true, opacity: 0.06, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.66, 32), discMat);
        disc.rotation.x = -Math.PI / 2;
        disc.position.y = 0.03;
        rg.add(disc);
        // little rune posts around the ring
        const postMat = new THREE.MeshStandardMaterial({ color: pal.stone, roughness: 0.7, flatShading: true, emissive: new THREE.Color(pal.rim), emissiveIntensity: 0.3 });
        for (let i = 0; i < 4; i += 1) {
          const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
          const post = new THREE.Mesh(new THREE.OctahedronGeometry(0.09, 0), postMat);
          post.position.set(Math.cos(a) * 0.98, 0.16, Math.sin(a) * 0.98);
          post.castShadow = true;
          rg.add(post);
        }
        group.add(rg);
        ringObj = { group: rg, torus, ringMat, disc, discMat };
      }
      world.rings.push(ringObj);

      world.planets.push({ pl, group, surface, mat, atmoMat, surfaceMat: mat, halo: null });
    }

    // ---- star seeds ----
    const seedMat = new THREE.MeshStandardMaterial({ color: '#ffe08a', emissive: '#ffb347', emissiveIntensity: 1.5, roughness: 0.3, metalness: 0.15, flatShading: true });
    for (const s of state.seeds) {
      const g = new THREE.Group();
      g.position.set(s.pos[0], s.pos[1], s.pos[2]);
      const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.25, 0), seedMat);
      core.castShadow = true;
      g.add(core);
      const halo = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: haloTexture, color: 0xffe7a3, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      halo.scale.set(2.0, 2.0, 1);
      g.add(halo);
      scene.add(g);
      world.seeds.push({ group: g, core, halo, pos: s.pos, phase: world.seeds.length * 1.7, collectedAt: -99 });
    }

    // ---- root bridges ----
    for (let bi = 0; bi < state.bridges.length; bi += 1) {
      const b = state.bridges[bi];
      const curve = new THREE.QuadraticBezierCurve3(v3(b.p0), v3(b.p1), v3(b.p2));
      const geo = new THREE.TubeGeometry(curve, 80, 0.1, 10, false);
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uProgress: { value: 0 },
          uTime: { value: 0 },
          uColA: { value: new THREE.Color('#5fd68f') },
          uColB: { value: new THREE.Color(b.to === 1 ? '#ffd98a' : '#bfe9ff') },
        },
        vertexShader: `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }`,
        fragmentShader: `
          precision highp float;
          varying vec2 vUv;
          uniform float uProgress, uTime;
          uniform vec3 uColA, uColB;
          void main() {
            if (vUv.x > uProgress) discard;
            float pulse = pow(0.5 + 0.5 * sin(vUv.x * 46.0 - uTime * 4.5), 2.0);
            float flow = 0.3 + 0.7 * pulse;
            float tip = smoothstep(uProgress - 0.05, uProgress, vUv.x);
            vec3 col = mix(uColA, uColB, vUv.x * 0.6);
            col = col * (0.2 + 0.42 * flow) + vec3(1.0, 0.93, 0.78) * (0.02 + tip * 0.5);
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
        transparent: true,
        blending: THREE.NormalBlending,
        depthWrite: true,
        side: THREE.DoubleSide,
      });
      const tube = new THREE.Mesh(geo, mat);
      tube.visible = false;
      tube.renderOrder = 3;
      scene.add(tube);
      // vine nodes along the bridge
      const nodeCount = 9;
      const nodeGeo = new THREE.IcosahedronGeometry(0.1, 0);
      const nodeMat = new THREE.MeshStandardMaterial({ color: '#fff4cf', emissive: '#ffd98a', emissiveIntensity: 1.5, roughness: 0.4, flatShading: true });
      const nodes = new THREE.InstancedMesh(nodeGeo, nodeMat, nodeCount);
      nodes.visible = false;
      nodes.frustumCulled = false;
      const nodeFracs = [];
      for (let i = 0; i < nodeCount; i += 1) nodeFracs.push(0.16 + (i / (nodeCount - 1)) * 0.78);
      scene.add(nodes);
      world.bridges.push({ tube, mat, nodes, curve, nodeFracs });
    }
    report(0.6, 'gardener');
    // placeholder until the glTF resolves
    R._buildGardener = null;
    return world;
  };

  // ---- Gardener (glTF) ----
  const playerRoot = new THREE.Group();
  scene.add(playerRoot);
  R.playerRoot = playerRoot;
  let parts = null;
  let facingDir = [1, 0, 0];
  let walkPhase = 0;
  let spin = 0;
  let lastPos = null;
  const armBase = { L: 0, R: 0 };

  const bindGardener = (root) => {
    root.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true;
        o.receiveShadow = false;
        if (o.material) {
          o.material.roughness = Math.min(1, o.material.roughness ?? 0.8);
          if (o.material.emissiveIntensity !== undefined && o.material.emissive && o.material.emissive.getHex() !== 0) {
            o.material.emissiveIntensity = Math.max(o.material.emissiveIntensity || 1, 1.1);
          }
        }
      }
    });
    playerRoot.add(root);
    parts = {
      root,
      body: root.getObjectByName('Body'),
      head: root.getObjectByName('Head'),
      sprout: root.getObjectByName('Sprout'),
      leafL: root.getObjectByName('LeafL'),
      leafR: root.getObjectByName('LeafR'),
      armL: root.getObjectByName('ArmL'),
      armR: root.getObjectByName('ArmR'),
      footL: root.getObjectByName('FootL'),
      footR: root.getObjectByName('FootR'),
      pouch: root.getObjectByName('Pouch'),
    };
    if (parts.armL) armBase.L = parts.armL.position.y;
    if (parts.armR) armBase.R = parts.armR.position.y;
  };

  const buildFallbackGardener = () => {
    const g = new THREE.Group();
    const cream = new THREE.MeshStandardMaterial({ color: '#f8ead0', roughness: 0.85 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.27, 16, 12), cream);
    body.scale.set(1, 1.15, 0.92);
    body.position.y = 0.37;
    body.name = 'Body';
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.25, 18, 12), cream);
    head.position.set(0, 0.8, 0);
    head.name = 'Head';
    const eyeMat = new THREE.MeshStandardMaterial({ color: '#2a2433', emissive: '#ffd98a', emissiveIntensity: 0.9 });
    for (const sx of [-1, 1]) {
      const eye = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), eyeMat);
      eye.position.set(0.085 * sx, 0.82, 0.21);
      g.add(eye);
    }
    const sprout = new THREE.Group();
    sprout.name = 'Sprout';
    sprout.position.set(0, 1.01, 0);
    const leafMat = new THREE.MeshStandardMaterial({ color: '#6fcf6a', emissive: '#3c9a4c', emissiveIntensity: 0.5 });
    const leafL = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), leafMat);
    leafL.name = 'LeafL';
    leafL.scale.set(1.4, 0.3, 0.7);
    leafL.position.set(-0.11, 0.03, 0);
    leafL.rotation.z = 0.5;
    const leafR = leafL.clone();
    leafR.name = 'LeafR';
    leafR.position.x = 0.11;
    leafR.rotation.z = -0.5;
    sprout.add(leafL, leafR);
    g.add(body, head, sprout);
    for (const sx of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.16, 4, 8), cream);
      arm.name = sx < 0 ? 'ArmL' : 'ArmR';
      arm.position.set(0.26 * sx, 0.5, 0.03);
      g.add(arm);
    }
    bindGardener(g);
  };

  try {
    const gltf = await new GLTFLoader().loadAsync('assets/models/gardener.gltf');
    bindGardener(gltf.scene);
    R.gardenerSource = 'gltf';
  } catch (err) {
    console.warn('glTF gardener failed to load, using procedural fallback:', err);
    buildFallbackGardener();
    R.gardenerSource = 'fallback';
  }

  report(0.9, 'ready');

  // =============================================================================================
  // State-driven update
  // =============================================================================================
  const camPos = new THREE.Vector3(10, 6, 12);
  const camLook = new THREE.Vector3();
  let camInit = false;
  const camRight = new THREE.Vector3();
  const camFwd = new THREE.Vector3();
  const camUp = new THREE.Vector3(0, 1, 0);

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
    R.starMat.uniforms.uScale.value = hpx;
    R.dustMat.uniforms.uScale.value = hpx;
  };

  R.setReducedMotion = (v) => {
    R.reducedMotion = !!v;
  };

  R.setTitle = (v) => {
    R.title = !!v;
    camInit = false;
  };

  R.handleEvents = (events, state) => {
    for (const e of events) {
      if (e.type === 'seed-collect') {
        const s = state.seeds.find((x) => x.id === e.id);
        if (s) {
          fx.spawn(s.pos, { count: 26, color: '#ffe08a', speed: 3.0, life: 0.7, size: 0.6, spread: 0.3 });
          fx.spawn(s.pos, { count: 10, color: '#fff6d8', speed: 1.2, life: 0.9, size: 0.9, spread: 0.1, gravity: -0.4 });
        }
        R.addTrauma(0.14);
        R.flash = Math.max(R.flash, 0.25);
      } else if (e.type === 'bloom') {
        const pl = state.planets[e.planet];
        const pos = V.addScaled(pl.center, pl.planterDir, pl.radius + 0.9);
        fx.spawn(pos, { count: 60, color: pl.palette.flower, speed: 3.6, life: 1.1, size: 0.7, spread: 0.5, gravity: 0.6 });
        fx.spawn(pos, { count: 40, color: pl.palette.glow, speed: 2.0, life: 1.5, size: 0.9, spread: 0.3, gravity: -0.5 });
        R.addTrauma(0.4);
        R.flash = Math.max(R.flash, 0.6);
      } else if (e.type === 'bridge-open') {
        const pl = state.planets[e.bridge];
        const pos = V.addScaled(pl.center, pl.ringDir, pl.radius + 0.4);
        fx.spawn(pos, { count: 30, color: pl.palette.rim, speed: 2.6, life: 1.0, size: 0.7, spread: 0.4 });
      } else if (e.type === 'orbit-start') {
        R.addTrauma(0.45);
        R.flash = Math.max(R.flash, 0.45);
        R.trail.points.length = 0;
      } else if (e.type === 'orbit-land' || e.type === 'land') {
        const p = state.player;
        fx.spawn(V.addScaled(p.pos, p.up, 0.15), {
          count: e.orbit ? 30 : 8,
          color: state.planets[state.planetIndex].palette.light,
          speed: e.orbit ? 2.4 : 1.1,
          life: 0.6,
          size: 0.5,
          spread: 0.4,
          gravity: 0.8,
        });
        R.addTrauma(e.orbit ? 0.35 : Math.min(0.3, (e.impact || 0) * 0.03));
      } else if (e.type === 'footstep') {
        const p = state.player;
        fx.spawn(V.addScaled(p.pos, p.up, 0.08), { count: 3, color: state.planets[state.planetIndex].palette.light, speed: 0.7, life: 0.35, size: 0.3, spread: 0.2, gravity: 0.4 });
      } else if (e.type === 'double-jump') {
        const p = state.player;
        fx.spawn(V.addScaled(p.pos, p.up, 0.3), { count: 14, color: '#cfefff', speed: 1.8, life: 0.5, size: 0.45, spread: 0.3 });
        R.addTrauma(0.08);
      }
    }
  };

  R.addTrauma = (a) => {
    R.trauma = Math.min(1, R.trauma + a);
  };

  R.update = (state, dt) => {
    R.state = state;
    const t = (R.clock += dt);
    const red = R.reducedMotion;

    // ---- world visuals from sim state ----
    for (let i = 0; i < world.planets.length; i += 1) {
      const w = world.planets[i];
      const sp = state.planets[i];
      w.mat.uniforms.uTime.value = t;
      w.mat.uniforms.uBloom.value = sp.bloomProgress;
      w.mat.uniforms.uCamPos.value.copy(camera.position);
      w.atmoMat.uniforms.uStrength.value = 0.7 + 0.5 * sp.bloomProgress;
      const planter = world.planters[i];
      planter.sprouts.visible = !sp.bloomed && sp.bloomProgress <= 0.001;
      planter.tree.visible = sp.bloomProgress > 0.001;
      if (planter.tree.visible) {
        const g = V.easeOutBack(Math.min(1, sp.bloomProgress * 1.05));
        planter.tree.scale.setScalar(Math.max(0.001, g));
        planter.bloomLight.intensity = 3.4 * sp.bloomProgress;
        planter.bloomHalo.material.opacity = 0.13 * sp.bloomProgress * (0.8 + 0.2 * Math.sin(t * 3));
      }
      const ring = world.rings[i];
      if (ring) {
        const active = sp.bloomed;
        const pulse = 0.5 + 0.5 * Math.sin(t * 4.2);
        ring.ringMat.emissiveIntensity = active ? 1.5 + 0.9 * pulse : 0.18;
        ring.ringMat.color.set(active ? sp.palette.rim : '#7d8fa0');
        ring.discMat.opacity = active ? 0.16 + 0.12 * pulse + (state.planetIndex === i ? 0.1 * Math.min(1, state.ringDwell / P.ringDwell) : 0) : 0.04;
        ring.torus.rotation.z = t * (active ? 0.8 : 0.1);
      }
    }
    for (let i = 0; i < world.seeds.length; i += 1) {
      const w = world.seeds[i];
      const s = state.seeds[i];
      if (s.status !== 'idle') {
        w.group.visible = false;
        continue;
      }
      w.group.visible = true;
      const bob = Math.sin(t * 2.1 + w.phase) * 0.11;
      const c = state.planets[s.planet].center;
      const up = V.norm(V.sub(s.pos, c));
      w.group.position.set(s.pos[0] + up[0] * bob, s.pos[1] + up[1] * bob, s.pos[2] + up[2] * bob);
      w.core.rotation.y = t * 1.6 + w.phase;
      w.core.rotation.x = Math.sin(t * 0.9 + w.phase) * 0.35;
      const hs = 1.9 + 0.3 * Math.sin(t * 3.4 + w.phase);
      w.halo.scale.set(hs, hs, 1);
      w.halo.material.opacity = 0.78 + 0.18 * Math.sin(t * 4.0 + w.phase);
    }
    for (let i = 0; i < world.bridges.length; i += 1) {
      const w = world.bridges[i];
      const b = state.bridges[i];
      w.mat.uniforms.uProgress.value = b.progress;
      w.mat.uniforms.uTime.value = t;
      const visible = b.active && b.progress > 0.002;
      w.tube.visible = visible;
      w.nodes.visible = visible;
      if (visible) {
        const m = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        for (let n = 0; n < w.nodeFracs.length; n += 1) {
          const f = w.nodeFracs[n];
          const on = f <= b.progress + 0.03;
          const p = w.curve.getPoint(Math.min(1, f));
          const scl = on ? (0.9 + 0.25 * Math.sin(t * 5 + n * 1.3)) * Math.min(1, (b.progress - f + 0.06) * 12) : 0.0001;
          m.compose(p, q, new THREE.Vector3(scl, scl, scl));
          w.nodes.setMatrixAt(n, m);
        }
        w.nodes.instanceMatrix.needsUpdate = true;
      }
    }

    // ---- Gardener transform & animation ----
    const p = state.player;
    const up = new THREE.Vector3(p.upSmooth[0], p.upSmooth[1], p.upSmooth[2]).normalize();
    playerRoot.position.set(p.pos[0], p.pos[1], p.pos[2]);
    const qUp = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, up);

    if (state.transit) {
      spin += dt * 5.2;
      const tang = new THREE.Vector3(p.vel[0], p.vel[1], p.vel[2]);
      tang.addScaledVector(up, -tang.dot(up));
      if (tang.lengthSq() > 1e-4) {
        tang.normalize();
        facingDir = [tang.x, tang.y, tang.z];
      }
      playerRoot.quaternion.copy(qUp).multiply(new THREE.Quaternion().setFromAxisAngle(Y_AXIS, spin));
      // trail points
      R.trail.points.push([p.pos[0], p.pos[1], p.pos[2]]);
      if (R.trail.points.length > TRAIL_MAX) R.trail.points.shift();
      fx.spawn(p.pos, { count: 2, color: '#cfefff', speed: 0.5, life: 0.55, size: 0.55, spread: 0.25, gravity: 0, drag: 1.0 });
    } else {
      spin = 0;
      const vt = new THREE.Vector3(p.vel[0], p.vel[1], p.vel[2]);
      vt.addScaledVector(up, -vt.dot(up));
      const speed = vt.length();
      if (speed > 0.55) {
        vt.normalize();
        // rotate facing toward the velocity around `up` at 11 rad/s
        const cur = new THREE.Vector3(facingDir[0], facingDir[1], facingDir[2]);
        cur.addScaledVector(up, -cur.dot(up));
        if (cur.lengthSq() < 1e-4) cur.copy(vt);
        cur.normalize();
        const ang = Math.atan2(tmpV.crossVectors(cur, vt).dot(up), cur.dot(vt));
        const stepA = Math.max(-11 * dt, Math.min(11 * dt, ang));
        cur.applyAxisAngle(up, stepA);
        facingDir = [cur.x, cur.y, cur.z];
      }
      const f = new THREE.Vector3(facingDir[0], facingDir[1], facingDir[2]);
      f.addScaledVector(up, -f.dot(up));
      if (f.lengthSq() < 1e-6) f.set(0, 0, 1);
      f.normalize();
      const fSide = new THREE.Vector3().crossVectors(up, f).normalize(); // right of facing
      // basis: X = right, Y = up, Z = forward
      const basis = new THREE.Matrix4().makeBasis(fSide, up, f);
      playerRoot.quaternion.setFromRotationMatrix(basis);
      // trail decays
      if (R.trail.points.length > 0) {
        if (Math.floor(t * 60) % 2 === 0) R.trail.points.shift();
      }
      walkPhase += speed * dt * 4.0;
    }

    // squash & stretch from sim squash (landing) + upward stretch during jumps
    const vr = p.vel[0] * up.x + p.vel[1] * up.y + p.vel[2] * up.z;
    let sy = p.squash;
    if (!p.grounded) sy *= 1 + Math.max(0, Math.min(1, vr / P.jumpSpeed)) * 0.16;
    const sx = 1 / Math.sqrt(Math.max(0.3, sy));
    playerRoot.scale.set(sx, sy, sx);

    if (parts) {
      const moving = !state.transit && p.grounded ? Math.min(1, V.len(p.vel) / P.walkSpeed) : 0;
      const bob = state.transit ? 0 : Math.abs(Math.sin(walkPhase)) * 0.05 * moving;
      if (parts.root !== playerRoot) parts.root.position.y = bob - (p.grounded ? 0 : 0.02);
      const airT = p.grounded ? 0 : 1;
      if (parts.head) {
        parts.head.rotation.x = (state.transit ? -0.25 : 0.12 * moving + 0.1 * airT) + Math.sin(t * 1.8) * 0.03;
        parts.head.rotation.z = Math.sin(walkPhase) * 0.06 * moving;
      }
      if (parts.sprout) {
        parts.sprout.rotation.z = Math.sin(t * 2.4) * 0.07 + Math.sin(walkPhase * 2) * 0.1 * moving - 0.15 * moving;
        parts.sprout.rotation.x = state.transit ? -0.5 : -0.12 * moving;
      }
      if (parts.leafL) parts.leafL.rotation.z = Math.sin(t * 3.1) * 0.12 + 0.1;
      if (parts.leafR) parts.leafR.rotation.z = -Math.sin(t * 3.1 + 0.6) * 0.12 - 0.1;
      if (parts.armL && parts.armR) {
        if (state.transit) {
          parts.armL.rotation.x = -2.2 + Math.sin(t * 6) * 0.1;
          parts.armR.rotation.x = -2.2 - Math.sin(t * 6) * 0.1;
          parts.armL.rotation.z = 0.4;
          parts.armR.rotation.z = -0.4;
        } else {
          const sw = Math.sin(walkPhase) * 0.65 * moving;
          parts.armL.rotation.x = sw + (airT ? -1.1 : 0);
          parts.armR.rotation.x = -sw + (airT ? -1.1 : 0);
          parts.armL.rotation.z = 0.08 + (airT ? 0.55 : 0);
          parts.armR.rotation.z = -0.08 - (airT ? 0.55 : 0);
        }
      }
      if (parts.footL && parts.footR) {
        const sw = Math.sin(walkPhase) * 0.5 * moving;
        parts.footL.rotation.x = sw;
        parts.footR.rotation.x = -sw;
        parts.footL.position.y = 0.055 + Math.max(0, Math.sin(walkPhase)) * 0.05 * moving;
        parts.footR.position.y = 0.055 + Math.max(0, -Math.sin(walkPhase)) * 0.05 * moving;
      }
    }

    // ---- sun / lights follow the active planet ----
    const activeCenter = state.transit
      ? V.lerp3(state.planets[state.transit.from].center, state.planets[state.transit.to].center, 0.5)
      : state.planets[state.planetIndex].center;
    // camera-relative light direction from the camera's own basis (upper-left-front warm key light)
    camera.updateMatrixWorld();
    camRight.setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    camFwd.setFromMatrixColumn(camera.matrixWorld, 2).multiplyScalar(-1).normalize();
    const sunDir = new THREE.Vector3().copy(up).multiplyScalar(0.78).addScaledVector(camRight, 0.48).addScaledVector(camFwd, 0.36).normalize();
    sun.position.set(activeCenter[0] + sunDir.x * 24, activeCenter[1] + sunDir.y * 24, activeCenter[2] + sunDir.z * 24);
    sun.target.position.set(activeCenter[0], activeCenter[1], activeCenter[2]);
    sun.target.updateMatrixWorld();
    heroLight.position.set(p.pos[0] + up.x * 1.4 + camRight.x * 0.8, p.pos[1] + up.y * 1.4 + camRight.y * 0.8, p.pos[2] + up.z * 1.4 + camRight.z * 0.8);
    for (const w of world.planets) w.mat.uniforms.uSunDir.value.copy(sunDir);

    // sky dome follows the camera
    sky.position.copy(camera.position);

    // trail buffer
    const tp = R.trail.points;
    for (let i = 0; i < tp.length; i += 1) {
      R.trail.buf[i * 3] = tp[i][0];
      R.trail.buf[i * 3 + 1] = tp[i][1];
      R.trail.buf[i * 3 + 2] = tp[i][2];
    }
    R.trail.geo.setDrawRange(0, tp.length);
    R.trail.geo.attributes.position.needsUpdate = true;
    R.trail.trailHidden = tp.length < 2;

    // shader clocks
    skyMat.uniforms.uTime.value = t;
    R.starMat.uniforms.uTime.value = t;
    R.dustMat.uniforms.uTime.value = t;

    fx.update(dt);

    // hit flash / trauma decay on the camera
    R.trauma = Math.max(0, R.trauma - 1.5 * dt);
    R.flash = Math.max(0, R.flash - 2.4 * dt);
  };

  R.render = (state) => {
    // ---- camera ----
    const t = R.clock;
    if (R.title || !state) {
      // slow cinematic orbit around the moss planet
      const a = t * 0.12 + 0.6;
      const r = 15.5;
      camera.position.set(Math.cos(a) * r, 3.2 + Math.sin(t * 0.21) * 1.2, Math.sin(a) * r);
      camera.up.set(0, 1, 0);
      camera.lookAt(0.5, 0.4, 0);
    } else {
      const p = state.player;
      const up = tmpV.set(state.camera.up[0], state.camera.up[1], state.camera.up[2]).normalize();
      camUp.copy(up);
      const heading = tmpV2.set(state.camera.heading[0], state.camera.heading[1], state.camera.heading[2]);
      heading.addScaledVector(up, -heading.dot(up));
      if (heading.lengthSq() < 1e-4) heading.set(0, 0, 1);
      heading.normalize();
      const inTransit = !!state.transit;
      const dist = inTransit ? 8.8 : 6.4;
      const height = inTransit ? 3.2 : 3.05;
      const target = new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]).addScaledVector(up, 0.9);
      const desired = target.clone().addScaledVector(up, height).addScaledVector(heading, -dist);
      if (!camInit) {
        camPos.copy(desired);
        camLook.copy(target);
        camInit = true;
      } else {
        const k = 1 - Math.exp(-7.5 * Math.min(0.1, R.frameDt || 0.016));
        camPos.lerp(desired, k);
        camLook.lerp(target, 1 - Math.exp(-11 * Math.min(0.1, R.frameDt || 0.016)));
      }
      camera.position.copy(camPos);
      // trauma shake (smooth sin-noise, 0 when reduced motion)
      if (R.trauma > 0.001 && !R.reducedMotion) {
        const s = R.trauma * R.trauma * 0.38;
        const n1 = Math.sin(t * 47.0) + Math.sin(t * 31.0 + 1.3);
        const n2 = Math.sin(t * 53.0 + 2.1) + Math.sin(t * 37.0 + 0.7);
        camera.position.addScaledVector(camRight, n1 * s * 0.5);
        camera.position.addScaledVector(camUp, n2 * s * 0.5);
      }
      camera.up.copy(camUp);
      camera.lookAt(camLook.clone().addScaledVector(heading, 0.85).addScaledVector(camUp, -0.12));
    }
    camera.updateMatrixWorld();
    renderer.render(scene, camera);
  };

  /** World-space camera basis (columns of the camera's orientation matrix). QA helper. */
  R.cameraBasis = () => {
    camera.updateMatrixWorld();
    const e = camera.matrixWorld.elements;
    return { right: [e[0], e[1], e[2]], up: [e[4], e[5], e[6]], back: [e[8], e[9], e[10]] };
  };

  /** Project a world point to normalised screen coords [0..1, 0..1] (top-left origin). QA helper. */
  R.projectToScreen = (arr) => {
    const v = new THREE.Vector3(arr[0], arr[1], arr[2]).project(camera);
    return [(v.x + 1) / 2, (1 - v.y) / 2, v.z];
  };

  R.info = () => ({
    gl: R.glInfo,
    calls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    points: renderer.info.render.points,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    gardener: R.gardenerSource,
  });

  R.dispose = () => {
    renderer.dispose();
  };

  return R;
}
