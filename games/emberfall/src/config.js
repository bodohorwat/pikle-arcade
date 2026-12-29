// EMBERFALL: 재의 왕관 — central tuning table.
// Every gameplay number lives here so the deterministic tests, the animation
// clip metadata and the renderer read the same source of truth.
// 60 Hz fixed step; 1 frame = 1/60 s.

export const VIEW = {
  W: 1280,
  H: 720,
  GROUND_Y: 612,
  ARENA_LEFT: 72,
  ARENA_RIGHT: 1232,
};

export const STEP = 1 / 60;

export const INPUT = {
  BUFFER_TIME: 0.12, // 점프·약·강·패링·대시 입력 버퍼 (100~200ms 권장)
  COYOTE_TIME: 0.10, // 코요테 타임 (80~150ms)
};

export const PLAYER = {
  MAX_HP: 100,
  WIDTH: 38,
  HEIGHT: 96,
  MOVE_SPEED: 330,
  GROUND_ACCEL: 4600,
  GROUND_FRICTION: 3800,
  AIR_ACCEL: 2800,
  AIR_FRICTION: 900,

  JUMP_VELOCITY: -880,
  GRAVITY_RISE: 2250,
  GRAVITY_FALL: 2950,
  GRAVITY_APEX: 1150,
  APEX_THRESHOLD: 150,
  JUMP_CUT: 0.45,
  MAX_FALL: 1650,

  DASH: {
    SPEED: 1040,
    TIME: 0.16, // 10f
    IFRAME: 0.13, // 8f 무적
    COOLDOWN: 0.32,
    CANCEL_TIME: 0.10, // 6f 이후 공격으로 캔슬
  },

  PARRY: {
    WINDOW: 0.22, // 13.2f — 패링 판정 창
    PERFECT_WINDOW: 0.10, // 6f — 누른 뒤 0.10s 안에 맞으면 완벽 패링
    LOCK: 0.18, // 빈 패링 뒤 재입력 잠금
    SUCCESS_LOCK: 0.10, // 성공 뒤 재입력 잠금
    GUARD_RATIO: 0.30, // 가드(홀드) 시 받는 피해 비율
    GUARD_PUSH: 46,
    GUARD_IFRAME: 0.35,
  },

  HITSTUN: 0.30,
  HIT_KNOCKBACK: 310,
  HIT_POP: -250,
  INVULN_AFTER_HIT: 0.6,
  DEATH_TIME: 1.5,

  // 약공격: 입력→액티브 3f = 50ms (목표 ≤ 100ms)
  LIGHT: {
    FRAMES: 16,
    ACTIVE_START: 3,
    ACTIVE_END: 5,
    CANCEL_START: 10,
    DAMAGE: 14,
    POSTURE: 6,
    REACH: 132,
    LUNGE: 180,
    LUNGE_START: 2,
    LUNGE_END: 4,
    HITSTOP_FRAMES: 2,
    TRAUMA: 0.16,
    COMPARE_BACK: 2600,
  },

  // 강공격: 앤티시페이션 9f(150ms) → 액티브 9~13f → 회복
  HEAVY: {
    FRAMES: 30,
    ACTIVE_START: 9,
    ACTIVE_END: 13,
    CANCEL_START: 22,
    DAMAGE: 38,
    POSTURE: 16,
    REACH: 152,
    LUNGE: 240,
    LUNGE_START: 7,
    LUNGE_END: 11,
    HITSTOP_FRAMES: 6,
    TRAUMA: 0.34,
    COMPARE_BACK: 2200,
  },
};

export const BOSS = {
  MAX_HP: 1600,
  MAX_POSTURE: 100,
  POSTURE_DECAY_RATE: 2.2,
  POSTURE_DECAY_DELAY: 2.5,

  EXECUTION_DAMAGE: 300,
  EXECUTION_DURATION: 1.30, // real seconds (cut-in)
  EXECUTION_SLOWMO: { TIME: 0.85, SCALE: 0.22 },
  PHASE2_THRESHOLD: 0.5,
  PHASE_TRANSITION_TIME: 2.3,
  INTRO_TIME: 0.9,
  BROKEN_TIME: 0.32,
  STAGGER_TIME: 0.45,
  DEATH_TIME: 1.9,

  HURTBOX: { halfW: 86, height: 250 },
  HURTBOX_FRONT: 20,
  MIN_PLAYER_GAP: 112, // 플레이어는 보스의 왼쪽 112px 밖으로 제한
  ENGAGE_DISTANCE: 345,

  PARRY_POSTURE: { PERFECT: 25, NORMAL: 12 },
  HITSTOP: { PERFECT: 0.19, NORMAL: 0.10, GUARD: 0.05, PLAYER_HIT: 0.07, BREAK: 0.12, REFLECT: 0.05 },

  REFLECT: {
    PERFECT: { DAMAGE: 34, POSTURE: 9, SPEED: 1150 },
    NORMAL: { DAMAGE: 16, POSTURE: 5, SPEED: 950 },
  },

  WAVE: {
    SPEED: 560,
    DAMAGE: 18,
    HALF_W: 34,
    JUMP_CLEAR: 34, // 플레이어 y가 지면-34px 위면 점프로 통과
  },

  IDLE_GAP: {
    P1: [0.55, 0.9],
    P2: [0.25, 0.5],
    PRACTICE: [0.55, 0.7],
  },
  MOVE_SPEED: { P1: 115, P2: 160, PRACTICE: 115 },
};

// 보스 공격 데이터. delay는 앞선 타격(또는 공격 시작)으로부터의 초 단위 시간.
export const ATTACKS = {
  // ---- Phase 1 ----
  overhead: {
    ko: '수직 내려베기',
    hits: [{ delay: 0.70, kind: 'melee', reach: 240, damage: 24, shape: 'vertical' }],
    recovery: 0.85,
    phase: 1,
  },
  doubleSlash: {
    ko: '2연속 횡베기',
    hits: [
      { delay: 0.60, kind: 'melee', reach: 245, damage: 20, shape: 'horizontal' },
      { delay: 0.32, kind: 'melee', reach: 245, damage: 20, shape: 'horizontal-reverse' },
    ],
    recovery: 0.95,
    phase: 1,
  },
  shockwave: {
    ko: '불꽃 충격파',
    hits: [{ delay: 0.72, kind: 'slam', damage: 0, shape: 'slam' }],
    recovery: 1.05,
    phase: 1,
  },
  // ---- Phase 2 (체력 50% 이하) ----
  tripleCombo: {
    ko: '3연속 리듬 콤보',
    hits: [
      { delay: 0.58, kind: 'melee', reach: 250, damage: 22, shape: 'horizontal' },
      { delay: 0.30, kind: 'melee', reach: 250, damage: 22, shape: 'horizontal-reverse' },
      { delay: 0.30, kind: 'melee', reach: 250, damage: 22, shape: 'vertical' },
    ],
    recovery: 0.90,
    phase: 2,
  },
  plunge: {
    ko: '공중 낙하 강타',
    hits: [{ delay: 0.95, kind: 'plunge', radius: 175, damage: 30, shape: 'plunge' }],
    recovery: 1.05,
    phase: 2,
  },
  overheadFast: {
    ko: '속공 내려베기',
    hits: [{ delay: 0.50, kind: 'melee', reach: 252, damage: 26, shape: 'vertical' }],
    recovery: 0.72,
    phase: 2,
  },
  shockwaveDouble: {
    ko: '쌍불꽃 파도',
    hits: [
      { delay: 0.66, kind: 'slam', damage: 0, shape: 'slam' },
      { delay: 0.36, kind: 'slam', damage: 0, shape: 'slam' },
    ],
    recovery: 1.00,
    phase: 2,
  },
};

export const ATTACK_POOLS = {
  1: ['overhead', 'doubleSlash', 'shockwave'],
  2: ['tripleCombo', 'plunge', 'overheadFast', 'doubleSlash', 'shockwaveDouble'],
  practice: ['overhead', 'doubleSlash', 'shockwave', 'tripleCombo', 'plunge', 'shockwaveDouble'],
};

export const PRACTICE_TELEGRAPH_SCALE = 1.25;
export const COMBO_WINDOW = 2.4;
export const FLASH_DECAY = 4.2; // per second (real time) — a short snap, not a wash
export const TRAUMA_DECAY = 1.4;

// ---------------------------------------------------------------------------
// Animation clip metadata (studio contract 1.1.0). Code constants above are the
// source of truth; clip metadata is exported from this table.
// ---------------------------------------------------------------------------
function kebab(name) {
  return name.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

function buildClips() {
  const L = PLAYER.LIGHT;
  const H = PLAYER.HEAVY;
  const D = PLAYER.DASH;
  const PW = PLAYER.PARRY;

  const clips = {
    'hero-light-attack': {
      schemaVersion: '1.1.0',
      clipId: 'hero-light-attack',
      fps: 60,
      frameCount: L.FRAMES,
      loop: false,
      hitStopFrames: L.HITSTOP_FRAMES,
      events: [
        { frame: L.ACTIVE_START, name: 'attack-active' },
        { frame: L.ACTIVE_END + 1, name: 'attack-active-end' },
        { frame: L.CANCEL_START, name: 'recovery-start' },
      ],
      cancelWindows: [
        { startFrame: L.CANCEL_START, endFrame: L.FRAMES - 1, into: 'hero-light-attack' },
        { startFrame: L.CANCEL_START, endFrame: L.FRAMES - 1, into: 'hero-heavy-attack' },
        { startFrame: L.CANCEL_START, endFrame: L.FRAMES - 1, into: 'hero-dash' },
        { startFrame: L.CANCEL_START, endFrame: L.FRAMES - 1, into: 'hero-parry' },
      ],
      tags: ['hero', 'attack', 'light'],
    },
    'hero-heavy-attack': {
      schemaVersion: '1.1.0',
      clipId: 'hero-heavy-attack',
      fps: 60,
      frameCount: H.FRAMES,
      loop: false,
      hitStopFrames: H.HITSTOP_FRAMES,
      events: [
        { frame: H.ACTIVE_START, name: 'attack-active' },
        { frame: H.ACTIVE_END + 1, name: 'attack-active-end' },
        { frame: H.CANCEL_START, name: 'recovery-start' },
      ],
      cancelWindows: [
        { startFrame: H.CANCEL_START, endFrame: H.FRAMES - 1, into: 'hero-dash' },
        { startFrame: H.CANCEL_START, endFrame: H.FRAMES - 1, into: 'hero-parry' },
        { startFrame: H.CANCEL_START, endFrame: H.FRAMES - 1, into: 'hero-light-attack' },
      ],
      tags: ['hero', 'attack', 'heavy'],
    },
    'hero-parry': {
      schemaVersion: '1.1.0',
      clipId: 'hero-parry',
      fps: 60,
      frameCount: 14,
      loop: false,
      events: [
        { frame: 0, name: 'parry-active' },
        { frame: Math.round(PW.PERFECT_WINDOW * 60), name: 'parry-perfect-end' },
        { frame: 13, name: 'parry-window-end' },
      ],
      cancelWindows: [{ startFrame: 13, endFrame: 13, into: 'hero-dash' }],
      tags: ['hero', 'defense', 'parry'],
    },
    'hero-dash': {
      schemaVersion: '1.1.0',
      clipId: 'hero-dash',
      fps: 60,
      frameCount: 10,
      loop: false,
      events: [
        { frame: 0, name: 'dash-start' },
        { frame: Math.round(D.IFRAME * 60), name: 'dash-iframe-end' },
        { frame: 9, name: 'dash-end' },
      ],
      cancelWindows: [
        { startFrame: 6, endFrame: 9, into: 'hero-light-attack' },
        { startFrame: 6, endFrame: 9, into: 'hero-heavy-attack' },
      ],
      tags: ['hero', 'movement', 'dash'],
    },
  };

  for (const [id, attack] of Object.entries(ATTACKS)) {
    const clipId = `boss-${kebab(id)}`;
    let cumulative = 0;
    const hitFrames = attack.hits.map((hit) => {
      cumulative += hit.delay;
      return Math.round(cumulative * 60);
    });
    const events = [];
    for (const frame of hitFrames) {
      events.push({ frame, name: 'attack-active' });
      events.push({ frame: frame + 4, name: 'attack-active-end' });
    }
    const lastHit = hitFrames[hitFrames.length - 1];
    events.push({ frame: lastHit + 6, name: 'recovery-start' });
    clips[clipId] = {
      schemaVersion: '1.1.0',
      clipId,
      fps: 60,
      frameCount: lastHit + 30,
      loop: false,
      events,
      tags: ['boss', attack.ko],
    };
  }
  return clips;
}

export const CLIPS = buildClips();
