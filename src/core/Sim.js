// Advances the world clock: Pom tweens, creature step clocks, balls hatching, knock-backs
// respawning, projectiles, spitter/warden firing, Medusa-style stares and the round timer.
// Still pure — it takes dt rather than reading a clock, so a run is reproducible.

import { getTile, setTile, inBounds } from './Board.js';
import { tileDef } from '../config/tiles.js';
import { creatureDef } from '../config/creatures.js';
import { DIRS, DEFAULTS } from '../config/defaults.js';
import { brainFor } from './creatures/brains.js';
import { creatureTileOk, crateAt, creatureAt, eggAt, currentAt, alignedAndVisible, raycast, warpTiles, isSolid } from './Path.js';
import { respawn, hurt, shovePom, arrive, movePom } from './Rules.js';

export function advance(state, dt, events = []) {
  try {
    return advanceWorld(state, dt, events);
  } finally {
    if (state.projectiles) state.projectiles = state.projectiles.filter((p) => !p.dead);
  }
}

function advanceWorld(state, dt, events) {
  if (state.status === 'dead' || state.status === 'gameover') {
    state.statusMs -= dt;
    if (state.status === 'dead' && state.statusMs <= 0) respawn(state);
    return events;
  }
  if (state.status !== 'playing') return events;

  state.elapsedMs += dt;
  if (state.invulnMs > 0) state.invulnMs -= dt;

  // --- Pom tween ----------------------------------------------------------
  const anim = state.pom.anim;
  if (anim && anim.active) {
    anim.t += dt;
    if (anim.t >= anim.dur) anim.active = false;
  }

  // --- ice ----------------------------------------------------------------
  // Momentum. A Pom that comes to rest on a slick tile keeps going in the same direction
  // until a wall, a creature or the edge of the board says otherwise. One slide step per
  // tick, so the glide is animated tile by tile rather than teleporting to the far end.
  if (state.pom.slide && !(anim && anim.active)) {
    movePom(state, state.pom.slide, events, { slide: true });
  }

  // --- currents -----------------------------------------------------------
  // In turn mode the water only moves when the Pom does, so the clock-driven sections are
  // skipped entirely and `advanceTurn` runs them once per step instead.
  const realtime = state.mode !== 'turn';
  if (realtime) stepCurrents(state, dt, events);

  // --- creatures ----------------------------------------------------------
  for (const c of state.creatures) {
    const cdef = creatureDef(c.kind);

    if (c.gone) {
      if (c.cleared) continue;
      c.goneMs -= dt;
      if (c.goneMs <= 0) bringBack(state, c, events);
      continue;
    }

    if (c.ballMs > 0) {
      c.ballMs -= dt;
      if (c.floating) {
        c.floatMs -= dt;
        if (c.floatMs <= 0) {
          if (state.pom.x === c.x && state.pom.y === c.y) {
            hurt(state, events, 'drown');
            if (state.status !== 'playing') return events;
          }
          // The water always wins in the end: a ball that has floated its time out goes down,
          // so nothing can hatch afloat and stand on the surface.
          events.push({ type: 'sunk', x: c.x, y: c.y, kind: c.kind });
          c.gone = true;
          c.goneMs = 1200;
          c.ballMs = 0;
          c.floating = false;
          continue;
        }
      }
      if (c.ballMs <= 0) {
        c.ballMs = 0;
        c.floating = false;
        events.push({ type: 'hatch', x: c.x, y: c.y, kind: c.kind });
      }
      continue; // a ball never moves on its own
    }

    if (c.sleeping) continue;
    if (c.dormant) {
      if (state.gateOpen) { c.dormant = false; c.awake = true; events.push({ type: 'wake', x: c.x, y: c.y, kind: c.kind }); }
      else continue;
    }

    const tickMs = c.tickMs || (c.charging && cdef.chargeTickMs ? cdef.chargeTickMs : cdef.tickMs);
    if (!tickMs) continue;
    if (!realtime) continue; // turn mode: brains are driven one step per Pom move by advanceTurn

    c.tick += dt;
    let guard = 0;
    while (c.tick >= tickMs && guard++ < 4) {
      c.tick -= tickMs;
      const dir = brainFor(cdef.brain)(c, state);
      if (dir) stepCreature(state, c, dir, events);
      if (state.status !== 'playing') return events;
    }
  }

  // --- ranged attackers ---------------------------------------------------
  if (realtime) fireRanged(state, events);

  // --- projectiles --------------------------------------------------------
  if (realtime) for (const p of state.projectiles) {
    p.tick += dt;
    let guard = 0;
    while (p.tick >= p.tickMs && guard++ < 8 && !p.dead) {
      p.tick -= p.tickMs;
      stepProjectile(state, p, events);
      if (state.status !== 'playing') return events;
    }
  }
  state.projectiles = state.projectiles.filter((p) => !p.dead);

  // --- stares -------------------------------------------------------------
  state.beams = [];
  for (const c of state.creatures) {
    if (c.gone || c.ballMs > 0 || c.sleeping) continue;
    const cdef = creatureDef(c.kind);
    if (!cdef.stare) continue;
    const dirs = (c.rays || cdef.rays) === 'all' ? ['up', 'down', 'left', 'right'] : [c.facing];
    for (const dir of dirs) {
      const ray = raycast(state, c.x, c.y, dir, { stopOnCreatures: true });
      for (const t of ray.lit) state.beams.push({ x: t.x, y: t.y, dir, kind: c.kind, ox: c.x, oy: c.y });
      if (ray.lit.some((t) => t.x === state.pom.x && t.y === state.pom.y)) {
        hurt(state, events, 'stare');
        if (state.status !== 'playing') return events;
      }
    }
  }

  // --- timer --------------------------------------------------------------
  if (state.timeLimitMs && state.elapsedMs >= state.timeLimitMs) {
    hurt(state, events, 'time');
  }

  return events;
}

/**
 * Turn mode: the Pom moves, then the world moves once. Creatures take exactly one step,
 * projectiles one hop, currents one nudge. Timers (balls hatching, knock-backs returning) still
 * run on the real clock, so a turn-based map is not a freeze-frame.
 */
export function advanceTurn(state, events = []) {
  if (state.status !== 'playing') return events;

  for (const c of state.creatures) {
    const cdef = creatureDef(c.kind);
    if (c.gone || c.ballMs > 0 || c.sleeping) continue;
    if (c.dormant) {
      if (!state.gateOpen) continue;
      c.dormant = false;
      c.awake = true;
      events.push({ type: 'wake', x: c.x, y: c.y, kind: c.kind });
    }
    if (!cdef.tickMs) continue;
    const dir = brainFor(cdef.brain)(c, state);
    if (dir) stepCreature(state, c, dir, events);
    if (state.status !== 'playing') return events;
  }

  fireRanged(state, events);

  for (const p of state.projectiles) {
    stepProjectile(state, p, events);
    if (state.status !== 'playing') break;
  }
  state.projectiles = state.projectiles.filter((p) => !p.dead);

  stepCurrents(state, DEFAULTS.currents.tickMs, events);
  return events;
}

/** One round of the ranged attackers, used by both modes. */
function fireRanged(state, events) {
  for (const c of state.creatures) {
    if (c.gone || c.ballMs > 0 || c.sleeping || c.dormant) continue;
    const cdef = creatureDef(c.kind);
    if (!cdef.ranged) continue;
    if (cdef.dormantUntilGate && !state.gateOpen) continue;
    if (state.projectiles.some((p) => p.owner === c.id)) continue;
    const dir = alignedAndVisible(state, c, state.pom);
    if (!dir) continue;
    const ray = raycast(state, c.x, c.y, dir, { maxRange: c.sight || cdef.sight || 8, stopOnCreatures: false });
    if (!ray.lit.some((t) => t.x === state.pom.x && t.y === state.pom.y)) continue;
    state.projectiles.push({
      id: c.id * 1000 + state.moves,
      owner: c.id,
      kind: cdef.ranged,
      x: c.x, y: c.y,
      dir,
      tick: 0,
      tickMs: cdef.ranged === 'sword' ? 150 : 190,
    });
    events.push({ type: 'fire', x: c.x, y: c.y, dir, kind: cdef.ranged });
  }
}

// ------------------------------------------------------------------ currents
/**
 * A current nudges everything floating one tile per tick: eggs, balled creatures, and a Pom
 * riding an egg. An egg that is not being ridden stops where the water stops.
 */
function stepCurrents(state, dt, events) {
  for (const egg of state.eggs) {
    const flow = currentAt(state, egg.x, egg.y);
    if (!flow) { egg.tick = 0; continue; }
    egg.tick += dt;
    if (egg.tick < DEFAULTS.currents.tickMs) continue;
    egg.tick -= DEFAULTS.currents.tickMs;
    driftEgg(state, egg, flow, events);
    if (state.status !== 'playing') return;
  }

  for (const c of state.creatures) {
    if (c.gone || !c.floating) continue;
    const flow = currentAt(state, c.x, c.y);
    if (!flow) continue;
    c.driftTick = (c.driftTick || 0) + dt;
    if (c.driftTick < DEFAULTS.currents.tickMs) continue;
    c.driftTick -= DEFAULTS.currents.tickMs;
    const to = freeFlowTarget(state, c.x, c.y, flow, true);
    if (!to) continue;
    c.x = to.x;
    c.y = to.y;
    events.push({ type: 'drift', x: to.x, y: to.y, kind: c.kind });
  }
}

function driftEgg(state, egg, flow, events) {
  // Never drag a shell out from under a Pom that is mid-step.
  if (state.pom.egg === egg.id && state.pom.anim && state.pom.anim.active) return;

  const to = freeFlowTarget(state, egg.x, egg.y, flow, false);
  if (!to) return;

  if (to.liquid) {
    egg.x = to.x;
    egg.y = to.y;
    events.push({ type: 'drift', x: to.x, y: to.y });
    if (state.pom.egg === egg.id) carryRider(state, to.x, to.y, events);
    return;
  }

  // The water ends. An unridden egg beaches and stops; a ridden one lets the Pom step ashore.
  if (state.pom.egg === egg.id) {
    carryRider(state, to.x, to.y, events);
    state.pom.egg = null;
    events.push({ type: 'disembark', x: to.x, y: to.y });
  }
}

/** Where a current would push something at (x,y), and whether anything is in the way. */
function freeFlowTarget(state, x, y, flow, liquidOnly) {
  const d = DIRS[flow];
  const tx = x + d.dx, ty = y + d.dy;
  if (!inBounds(state.board, tx, ty)) return null;
  const tdef = tileDef(getTile(state.board, tx, ty));
  if (tdef.flags.solid) return null;
  if (liquidOnly && !tdef.flags.liquid) return null;
  if (crateAt(state, tx, ty) || eggAt(state, tx, ty) || creatureAt(state, tx, ty)) return null;
  if (state.pom.x === tx && state.pom.y === ty) return null;
  return { x: tx, y: ty, liquid: !!tdef.flags.liquid };
}

function carryRider(state, tx, ty, events) {
  state.pom.anim = { fromX: state.pom.x, fromY: state.pom.y, t: 0, dur: DEFAULTS.stepMs, active: true };
  state.pom.x = tx;
  state.pom.y = ty;
  events.push({ type: 'ride', x: tx, y: ty });
  // Being carried still counts as arriving: hearts, spikes and the exit all apply.
  arrive(state, events, { riding: state.pom.egg != null });
}

/**
 * Ranged attacks pass through trees and are stopped only by rock and crates — faithful to the
 * original, where Medusas and Gols shoot through foliage but not through stone.
 */
function stepProjectile(state, p, events) {
  const d = DIRS[p.dir];
  p.x += d.dx;
  p.y += d.dy;
  events.push({ type: 'projMove', x: p.x, y: p.y, kind: p.kind });

  if (!inBounds(state.board, p.x, p.y)) { p.dead = true; return; }
  const tdef = tileDef(getTile(state.board, p.x, p.y));
  if (tdef.flags.blocksSight || crateAt(state, p.x, p.y) || eggAt(state, p.x, p.y)) {
    p.dead = true;
    events.push({ type: 'projHit', x: p.x, y: p.y });
    return;
  }
  if (state.pom.x === p.x && state.pom.y === p.y) {
    p.dead = true;
    hurt(state, events, p.kind === 'fire' ? 'fire' : 'sword');
  }
}

function stepCreature(state, c, dir, events) {
  const d = DIRS[dir];
  const nx = c.x + d.dx, ny = c.y + d.dy;
  c.facing = dir;

  // Grass and water refuse the beast whether or not the Pom is standing there: the Pom cannot
  // buy a kill by parking on a tile its attacker will never enter.
  if (!creatureTileOk(state, nx, ny, c)) {
    if (c.rolling) c.rolling = false;
    return;
  }

  if (state.pom.x === nx && state.pom.y === ny) {
    const cdef = creatureDef(c.kind);
    if (cdef.shoves) {
      shovePom(state, c, dir, events);
      return;
    }
    if (cdef.sleepsOnTouch) {
      c.sleeping = true;
      events.push({ type: 'sleep', x: c.x, y: c.y, kind: c.kind });
      return;
    }
    if (cdef.lethal) {
      c.x = nx; c.y = ny;
      hurt(state, events, 'contact');
      return;
    }
    return;
  }

  c.x = nx;
  c.y = ny;
}

/**
 * A knocked-off monster returns home. If its home tile is covered it uses a warp hole if the
 * map has one, otherwise it does not come back — both straight out of the original.
 */
function bringBack(state, c, events) {
  const homeFree = !crateAt(state, c.homeX, c.homeY) && !creatureAt(state, c.homeX, c.homeY);
  if (homeFree) {
    c.x = c.homeX; c.y = c.homeY;
    c.gone = false;
    c.warnMs = 600;
    events.push({ type: 'return', x: c.x, y: c.y, kind: c.kind });
    return;
  }
  const warps = warpTiles(state).filter((w) => !crateAt(state, w.x, w.y) && !creatureAt(state, w.x, w.y));
  if (warps.length) {
    const w = warps[0];
    c.x = w.x; c.y = w.y;
    c.gone = false;
    c.warnMs = 600;
    events.push({ type: 'warp', x: w.x, y: w.y, kind: c.kind });
    return;
  }
  c.gone = true;
  c.cleared = true;
  events.push({ type: 'goneForGood', x: c.homeX, y: c.homeY, kind: c.kind });
}
