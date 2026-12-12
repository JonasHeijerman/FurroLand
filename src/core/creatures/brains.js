// One pure decision function per creature. Each takes the creature record and the state and
// returns a direction to step, or null to stay put. Side effects are limited to the creature's
// own record (its patrol direction, whether it is mid-roll), which keeps every brain testable
// against a hand-drawn board.

import { DIRS, DIR_LIST, opposite } from '../../config/defaults.js';
import { creatureTileOk, alignedAndVisible, bfsDir, isSolid } from '../Path.js';

function canStep(state, self, dir) {
  const d = DIRS[dir];
  return creatureTileOk(state, self.x + d.dx, self.y + d.dy, self);
}

function pickTurn(state, self, prefer = 'right') {
  const back = self.dir ? opposite(self.dir) : null;
  const order = self.dir
    ? [self.dir, prefer, opposite(prefer), back].filter((d, i, a) => d && a.indexOf(d) === i)
    : DIR_LIST;
  for (const dir of order) if (canStep(state, self, dir)) return dir;
  return null;
}

export const brains = {
  /** Snakey: never moves, only ever in the way. */
  static() {
    return null;
  },

  /** Leeper: bounces around the room; falls asleep for good when the Pom touches it. */
  hopper(self, state) {
    if (self.sleeping) return null;
    if (self.dir && canStep(state, self, self.dir)) return self.dir;
    const dir = pickTurn(state, self);
    self.dir = dir;
    return dir;
  },

  /** Alma: hunts. Aligned on a row or column it curls up and rolls until it hits something. */
  charger(self, state) {
    if (self.rolling && self.dir) {
      if (canStep(state, self, self.dir)) return self.dir;
      self.rolling = false;
    }
    const line = alignedAndVisible(state, self, state.pom);
    if (line) {
      self.rolling = true;
      self.dir = line;
      return line;
    }
    const dir = bfsDir(state, self, state.pom, 'creature');
    if (dir) self.dir = dir;
    return dir;
  },

  /** Rocky: slow patrol, but charges and shoves when lined up. */
  heave(self, state) {
    const line = alignedAndVisible(state, self, state.pom);
    if (line) {
      self.charging = true;
      self.dir = line;
      return canStep(state, self, line) ? line : null;
    }
    self.charging = false;
    if (self.dir && canStep(state, self, self.dir)) return self.dir;
    const dir = pickTurn(state, self, 'left');
    self.dir = dir;
    return dir;
  },

  /** Skull: inert until the last heart is taken, then it hunts. */
  sleeper(self, state) {
    if (state.gateOpen && self.dormant) self.dormant = false;
    if (self.dormant) return null;
    const dir = bfsDir(state, self, state.pom, 'creature');
    if (dir) self.dir = dir;
    return dir;
  },

  /** Gol: stationary. Its firing is handled by Sim, not by a step. */
  spitter() {
    return null;
  },

  /** Medusa: stationary. Its stare is evaluated every frame by Sim. */
  gazer() {
    return null;
  },

  /** Don Medusa: paces back and forth along one axis, throws a sword down its line of sight. */
  warden(self, state) {
    if (!self.dir) self.dir = self.axis === 'y' ? 'up' : 'left';
    if (canStep(state, self, self.dir)) return self.dir;
    self.dir = opposite(self.dir);
    return canStep(state, self, self.dir) ? self.dir : null;
  },
};

export function brainFor(name) {
  return brains[name] || brains.static;
}

/** Which tiles a stationary creature's facing points at, for drawing aim lines. */
export function facingRay(state, self, range = 99) {
  const out = [];
  const d = DIRS[self.facing || 'right'];
  let x = self.x, y = self.y;
  for (let i = 0; i < range; i++) {
    x += d.dx; y += d.dy;
    if (isSolid(state, x, y)) break;
    out.push({ x, y });
  }
  return out;
}
