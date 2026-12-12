// Keyboard, touch swipe and on-screen d-pad, normalised into "intents" the controller consumes.

const KEY_DIRS = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  KeyW: 'up', KeyS: 'down', KeyA: 'left', KeyD: 'right',
};

const KEY_ACTIONS = {
  Space: 'shot',
  KeyX: 'shot',
  KeyJ: 'shot',
  KeyE: 'power',
  KeyZ: 'power',
  KeyU: 'undo',
  KeyR: 'restart',
  KeyP: 'pause',
  Escape: 'pause',
  KeyM: 'mute',
};

export class Input {
  constructor() {
    this.held = [];          // directions currently held, most recent last
    this.buffer = null;      // one deep of buffered input
    this.handlers = {};
    this.enabled = true;
    this.pauseHeld = false;
    this.armed = false;      // a board press is being tracked for a swipe or a tap
  }

  on(action, fn) { this.handlers[action] = fn; }

  attach(target) {
    window.addEventListener('keydown', (e) => {
      if (e.repeat && !KEY_DIRS[e.code]) return;
      const dir = KEY_DIRS[e.code];
      if (dir) {
        e.preventDefault();
        if (!this.held.includes(dir)) this.held.push(dir);
        this.buffer = dir;
        return;
      }
      const action = KEY_ACTIONS[e.code];
      if (action && !e.repeat) {
        e.preventDefault();
        if (this.handlers[action]) this.handlers[action]();
        return;
      }
      if (e.code === 'Enter' && this.handlers.enter) this.handlers.enter();
      if (e.code === 'Digit1' && this.handlers.debug) this.handlers.debug();
    });

    window.addEventListener('keyup', (e) => {
      const dir = KEY_DIRS[e.code];
      if (dir) this.held = this.held.filter((d) => d !== dir);
    });

    window.addEventListener('blur', () => { this.held = []; });

    // --- touch / pointer swipe -------------------------------------------
    let start = null;
    const SWIPE = 18;
    target.addEventListener('pointerdown', (e) => {
      // Never claim a press that started on a button, a link or a form field — above all the
      // buttons on the end-of-run cards. Capturing the pointer retargets the follow-up click to
      // this element and the button silently does nothing, which is exactly how the "Level clear"
      // buttons came to be dead to the mouse while every programmatic click still worked.
      if (e.target.closest && e.target.closest('button, a, input, textarea, select, label, .overlay-card')) {
        this.armed = false;
        return;
      }
      start = { x: e.clientX, y: e.clientY, t: performance.now() };
      this.armed = true;
      target.setPointerCapture?.(e.pointerId);
    });
    target.addEventListener('pointerup', (e) => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y;
      const dist = Math.hypot(dx, dy);
      if (dist < SWIPE) {
        if (this.handlers.tap) this.handlers.tap();
      } else {
        const dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
        this.buffer = dir;
        this.held = [dir];
        setTimeout(() => { this.held = this.held.filter((d) => d !== dir); }, 90);
      }
      start = null;
    });
    target.addEventListener('pointercancel', () => { start = null; });
  }

  /** Called by d-pad buttons. */
  pressDir(dir) {
    if (!this.held.includes(dir)) this.held.push(dir);
    this.buffer = dir;
  }

  releaseDir(dir) {
    this.held = this.held.filter((d) => d !== dir);
  }

  take() {
    const b = this.buffer;
    this.buffer = null;
    if (b) return b;
    return this.held.length ? this.held[this.held.length - 1] : null;
  }
}
