// Central tuning knobs. Everything gameplay-relevant lives here or in tiles.js / creatures.js.

export const DEFAULTS = {
  grid: { cols: 12, rows: 12 },

  // Rendering
  tilePx: 44,
  minTilePx: 22,
  maxTilePx: 64,

  // Timing (ms)
  stepMs: 115,          // one Pom tile-step
  slowStepMs: 230,      // Pom on sand
  deathPauseMs: 900,
  winPauseMs: 1200,
  respawnInvulnMs: 700,

  lives: 3,

  // The Pom
  player: {
    color: '#3b82f6',
  },

  // Magic shots (the Eggerland "Egger-shot"): turning creatures into balls
  shots: {
    start: 0,
    perShotFramer: 2,   // Eggerland always gives exactly two
    ballLifeMs: 6000,   // a ball cracks and hatches after a while
    respawnDelayMs: 4000,
    cooldownMs: 220,
  },

  // Jewel box / key
  chest: {
    // When the key is taken, every creature is cleared, as in the original.
    clearsCreatures: true,
  },

  // Water currents and the eggs that ride them
  currents: {
    tickMs: 320,        // how often a current nudges everything floating
  },

  // Ice: once you are on it, each slide tile is covered a touch faster than a walk
  ice: {
    slideMs: 92,
  },
};

export const DIRS = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};

export const DIR_LIST = ['up', 'down', 'left', 'right'];

export function opposite(dir) {
  return { up: 'down', down: 'up', left: 'right', right: 'left' }[dir];
}

export function dirFromDelta(dx, dy) {
  if (dx === 1) return 'right';
  if (dx === -1) return 'left';
  if (dy === 1) return 'down';
  if (dy === -1) return 'up';
  return null;
}
