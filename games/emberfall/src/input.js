// Keyboard + virtual (touch) input. Gameplay keys are polled once per fixed step
// through consumeFrame(); UI keys (Esc/P/Enter) are handled by main.js.

const KEYMAP = {
  KeyA: 'left',
  ArrowLeft: 'left',
  KeyD: 'right',
  ArrowRight: 'right',
  Space: 'jump',
  KeyW: 'jump',
  ArrowUp: 'jump',
  KeyJ: 'light',
  KeyK: 'heavy',
  KeyL: 'parry',
  ShiftLeft: 'dash',
  ShiftRight: 'dash',
  KeyC: 'dash',
};

const BLOCK_DEFAULT = new Set(['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

export class Input {
  constructor() {
    this.held = { left: false, right: false, jump: false, light: false, heavy: false, parry: false, dash: false };
    this.edges = {};
    this.enabled = true;
    this.onGesture = null; // called on first key/pointer to unlock audio
    this._gestureFired = false;
    this._bind();
  }

  _gesture() {
    if (!this._gestureFired && this.onGesture) {
      this._gestureFired = true;
      this.onGesture();
    }
  }

  _bind() {
    window.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      this._gesture();
      const action = KEYMAP[ev.code];
      if (!action) return;
      if (BLOCK_DEFAULT.has(ev.code)) ev.preventDefault();
      if (ev.repeat) return;
      if (!this.enabled) return;
      if (!this.held[action]) this.edges[action] = true;
      this.held[action] = true;
    });
    window.addEventListener('keyup', (ev) => {
      const action = KEYMAP[ev.code];
      if (!action) return;
      if (BLOCK_DEFAULT.has(ev.code)) ev.preventDefault();
      this.held[action] = false;
      if (action === 'jump') this.edges.jumpReleased = true;
    });
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });
  }

  releaseAll() {
    for (const k of Object.keys(this.held)) this.held[k] = false;
    this.edges = {};
  }

  /** Touch / debug button control. `down` true → press, false → release. */
  setVirtual(action, down) {
    this._gesture();
    if (!this.enabled) {
      this.held[action] = false;
      return;
    }
    if (down) {
      if (!this.held[action]) this.edges[action] = true;
      this.held[action] = true;
    } else {
      this.held[action] = false;
      if (action === 'jump') this.edges.jumpReleased = true;
    }
  }

  /** Tap helper: press now, release after `ms` (works for touch and debug scripts). */
  tap(action, ms = 60) {
    this.setVirtual(action, true);
    window.setTimeout(() => this.setVirtual(action, false), ms);
  }

  isHeld(action) {
    return !!this.held[action];
  }

  /** One frame of gameplay input for the simulation step; clears edge flags. */
  consumeFrame() {
    const e = this.edges;
    this.edges = {};
    const frame = {
      left: this.held.left,
      right: this.held.right,
      jumpPressed: !!e.jump,
      jumpHeld: this.held.jump,
      jumpReleased: !!e.jumpReleased,
      lightPressed: !!e.light,
      heavyPressed: !!e.heavy,
      parryPressed: !!e.parry,
      parryHeld: this.held.parry,
      dashPressed: !!e.dash,
    };
    return frame;
  }
}
