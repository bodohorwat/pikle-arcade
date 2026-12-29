// TINY ORBIT — keyboard + touch input. Produces per-frame input objects for the sim:
// { moveX, moveY, jumpPressed, jumpReleased, interactPressed } plus one-shot UI actions.

const LEFT = new Set(['KeyA', 'ArrowLeft']);
const RIGHT = new Set(['KeyD', 'ArrowRight']);
const UP = new Set(['KeyW', 'ArrowUp']);
const DOWN = new Set(['KeyS', 'ArrowDown']);

export function createInput({ joystickEl, jumpBtn, interactBtn, onUiAction } = {}) {
  const held = new Set();
  const edges = { jumpPressed: false, jumpReleased: false, interactPressed: false };
  const touch = { active: false, pointerId: null, cx: 0, cy: 0, dx: 0, dy: 0, jumpHeld: false, jumpId: null };

  const emitUi = (action) => {
    if (onUiAction) onUiAction(action);
  };

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'Space') {
      if (!held.has('Space')) edges.jumpPressed = true;
      held.add('Space');
      return;
    }
    if (e.code === 'KeyE' || e.code === 'KeyF') {
      edges.interactPressed = true;
      return;
    }
    if (e.code === 'Escape' || e.code === 'KeyP') return emitUi('pause');
    if (e.code === 'KeyR') return emitUi('reset');
    if (e.code === 'KeyM') return emitUi('mute');
    if (e.code === 'Enter') return emitUi('confirm');
    held.add(e.code);
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      if (held.has('Space')) edges.jumpReleased = true;
      held.delete('Space');
      return;
    }
    held.delete(e.code);
  });

  window.addEventListener('blur', () => {
    held.clear();
    touch.active = false;
    touch.jumpHeld = false;
  });

  // ---- virtual joystick ----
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
      joystickEl.setPointerCapture(e.pointerId);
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

  // ---- touch buttons ----
  if (jumpBtn) {
    jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      touch.jumpHeld = true;
      touch.jumpId = e.pointerId;
      edges.jumpPressed = true;
      jumpBtn.classList.add('pressed');
    });
    const jumpUp = (e) => {
      if (!touch.jumpHeld) return;
      touch.jumpHeld = false;
      edges.jumpReleased = true;
      jumpBtn.classList.remove('pressed');
      void e;
    };
    jumpBtn.addEventListener('pointerup', jumpUp);
    jumpBtn.addEventListener('pointercancel', jumpUp);
    jumpBtn.addEventListener('pointerleave', jumpUp);
  }
  if (interactBtn) {
    interactBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      edges.interactPressed = true;
      interactBtn.classList.add('pressed');
      setTimeout(() => interactBtn.classList.remove('pressed'), 140);
    });
  }

  function frame() {
    let mx = 0;
    let my = 0;
    for (const code of held) {
      if (LEFT.has(code)) mx -= 1;
      if (RIGHT.has(code)) mx += 1;
      if (UP.has(code)) my += 1;
      if (DOWN.has(code)) my -= 1;
    }
    if (touch.active) {
      mx += touch.dx;
      my += -touch.dy;
    }
    const len = Math.hypot(mx, my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    if (len < 0.12) {
      mx = 0;
      my = 0;
    }
    const out = {
      moveX: mx,
      moveY: my,
      jumpPressed: edges.jumpPressed,
      jumpReleased: edges.jumpReleased,
      interactPressed: edges.interactPressed,
    };
    edges.jumpPressed = false;
    edges.jumpReleased = false;
    edges.interactPressed = false;
    return out;
  }

  function clearEdges() {
    edges.jumpPressed = false;
    edges.jumpReleased = false;
    edges.interactPressed = false;
  }

  return { frame, clearEdges, held, touch };
}
