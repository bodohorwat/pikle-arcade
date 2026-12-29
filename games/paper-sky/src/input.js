// PAPER SKY — keyboard + touch input. Produces per-frame input objects for the sim:
// { pitch (-1..1, up +), yaw (-1..1, right +), boost (bool) } plus one-shot UI actions.

const PITCH_UP = new Set(['KeyW', 'ArrowUp']);
const PITCH_DOWN = new Set(['KeyS', 'ArrowDown']);
const YAW_LEFT = new Set(['KeyA', 'ArrowLeft']);
const YAW_RIGHT = new Set(['KeyD', 'ArrowRight']);
const BOOST = new Set(['Space', 'ShiftLeft', 'ShiftRight']);

export function createInput({ joystickEl, boostBtn, onUiAction } = {}) {
  const held = new Set();
  const touch = { active: false, pointerId: null, dx: 0, dy: 0, boostHeld: false, boostId: null };

  const emitUi = (action) => {
    if (onUiAction) onUiAction(action);
  };

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Escape' || e.code === 'KeyP') return emitUi('pause');
    if (e.code === 'KeyR') return emitUi('reset');
    if (e.code === 'KeyM') return emitUi('mute');
    if (e.code === 'Enter') return emitUi('confirm');
    held.add(e.code);
  });

  window.addEventListener('keyup', (e) => {
    held.delete(e.code);
  });

  window.addEventListener('blur', () => {
    held.clear();
    touch.active = false;
    touch.dx = 0;
    touch.dy = 0;
    touch.boostHeld = false;
    if (boostBtn) boostBtn.classList.remove('pressed');
  });

  // ---- virtual joystick (yaw = horizontal, pitch = vertical) ----
  if (joystickEl) {
    const knob = joystickEl.querySelector('.joy-knob');
    const setKnob = (dx, dy) => {
      if (knob) knob.style.transform = `translate(${dx * 34}px, ${dy * 34}px)`;
    };
    const update = (e) => {
      const rect = joystickEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const maxR = rect.width * 0.38;
      let dx = (e.clientX - cx) / maxR;
      let dy = (e.clientY - cy) / maxR;
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        dx /= len;
        dy /= len;
      }
      if (len < 0.16) {
        dx = 0;
        dy = 0;
      }
      touch.dx = dx;
      touch.dy = dy;
      setKnob(dx, dy);
    };
    joystickEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      touch.active = true;
      touch.pointerId = e.pointerId;
      try {
        joystickEl.setPointerCapture(e.pointerId);
      } catch (err) {
        /* pointer capture is best-effort */
      }
      update(e);
    });
    joystickEl.addEventListener('pointermove', (e) => {
      if (touch.active && e.pointerId === touch.pointerId) update(e);
    });
    const end = (e) => {
      if (e.pointerId !== touch.pointerId) return;
      touch.active = false;
      touch.dx = 0;
      touch.dy = 0;
      setKnob(0, 0);
    };
    joystickEl.addEventListener('pointerup', end);
    joystickEl.addEventListener('pointercancel', end);
  }

  // ---- boost (hold) button ----
  if (boostBtn) {
    boostBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      touch.boostHeld = true;
      touch.boostId = e.pointerId;
      boostBtn.classList.add('pressed');
      try {
        boostBtn.setPointerCapture(e.pointerId);
      } catch (err) {
        /* best-effort */
      }
    });
    const up = () => {
      touch.boostHeld = false;
      boostBtn.classList.remove('pressed');
    };
    boostBtn.addEventListener('pointerup', up);
    boostBtn.addEventListener('pointercancel', up);
    boostBtn.addEventListener('pointerleave', up);
  }

  function frame() {
    let pitch = 0;
    let yaw = 0;
    let boost = false;
    for (const code of held) {
      if (PITCH_UP.has(code)) pitch += 1;
      if (PITCH_DOWN.has(code)) pitch -= 1;
      if (YAW_LEFT.has(code)) yaw -= 1;
      if (YAW_RIGHT.has(code)) yaw += 1;
      if (BOOST.has(code)) boost = true;
    }
    if (touch.active) {
      yaw += touch.dx;
      pitch += -touch.dy;
    }
    if (touch.boostHeld) boost = true;
    pitch = Math.max(-1, Math.min(1, pitch));
    yaw = Math.max(-1, Math.min(1, yaw));
    return { pitch, yaw, boost };
  }

  function clearEdges() {
    /* no edge-triggered flight inputs remain between frames */
  }

  return { frame, clearEdges, held, touch };
}
