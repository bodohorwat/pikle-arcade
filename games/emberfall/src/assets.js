// Game-ready art loaded from assets/.

export const ASSET_FILES = {
  arenaBg: 'assets/arena-bg.webp',
  keyart: 'assets/keyart.webp',
  hanji: 'assets/hanji-texture.webp',
  emblem: 'assets/boss-emblem.webp',
  brushSlash: 'assets/brush-slash.webp',
  // ink-wash character art (cutouts exported by tools/process_assets.py)
  heroIdle: 'assets/hero-idle.webp',
  heroRun: 'assets/hero-run.webp',
  heroSlash: 'assets/hero-slash.webp',
  heroHeavy: 'assets/hero-heavy.webp',
  heroGuard: 'assets/hero-guard.webp',
  heroAir: 'assets/hero-air.webp',
  bossBody: 'assets/boss-body.webp',
  bossArm: 'assets/boss-arm.webp',
};

export function loadAssets(onProgress) {
  const names = Object.keys(ASSET_FILES);
  let done = 0;
  const report = () => {
    done += 1;
    if (onProgress) onProgress(done, names.length);
  };
  return Promise.all(
    names.map(
      (name) =>
        new Promise((resolve) => {
          const img = new Image();
          img.decoding = 'async';
          img.onload = () => {
            report();
            resolve(img);
          };
          img.onerror = () => {
            report();
            resolve(null); // renderer falls back to procedural shapes
          };
          img.src = ASSET_FILES[name];
        }),
    ),
  ).then((imgs) => {
    const out = {};
    names.forEach((n, i) => {
      out[n] = imgs[i];
    });
    return out;
  });
}
