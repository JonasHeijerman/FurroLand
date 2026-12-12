// The rules. Pure: takes a state, mutates it, and returns a list of events for the
// presentation layer to play sounds and particles for. No canvas, no DOM, no timers.

import { boardFromRows, makeBoard, getTile, setTile, inBounds } from './Board.js';
import { tileDef, OVERLAY_OBJECTS } from '../config/tiles.js';
import { creatureDef } from '../config/creatures.js';
import { DIRS, opposite, DEFAULTS } from '../config/defaults.js';
import {
  crateAt, creatureAt, ballAt, heartAt, powerAt, chestAt, eggAt, currentAt, isSolid, pomTileOk,
  creatureTileOk, raycast, warpTiles,
} from './Path.js';

let uid = 1;
const nextId = () => uid++;

export function createState(def) {
  const rows = def.tiles || [];
  const { board, extras, errors } = boardFromRows(rows);
  const cols = def.size?.cols ?? board.cols;
  const rws = def.size?.rows ?? board.rows;

  // Objects can be written in the ASCII rows or listed in `entities`. The `entities` form is how
  // you put something on top of a ground tile that has a character of its own: a heart on ice,
  // a crate on a bridge, an egg adrift on a current.
  const objectExtras = (def.entities || []).filter((e) => OVERLAY_OBJECTS.includes(e.kind));
  const things = [...extras, ...objectExtras];
  const findExtra = (kind) => extras.find((e) => e.kind === kind) || null;

  const start = def.start || findExtra('start') || { x: 0, y: 0 };
  const finish = def.finish || findExtra('finish') || { x: cols - 1, y: rws - 1 };

  const crates = things.filter((e) => e.kind === 'crate').map((e) => ({ id: nextId(), x: e.x, y: e.y }));
  const hearts = things
    .filter((e) => e.kind === 'heart' || e.kind === 'shotHeart')
    .map((e) => ({ id: nextId(), x: e.x, y: e.y, shot: e.kind === 'shotHeart', taken: false }));
  // Framers take the map's powers in reading order, and cycle if there are more framers than
  // powers — one chip lit in the editor means every framer grants that power.
  const powers = things
    .filter((e) => e.kind === 'power')
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((e, i) => ({
      id: nextId(), x: e.x, y: e.y, taken: false,
      kind: e.power || (def.powers?.length ? def.powers[i % def.powers.length] : 'bridge'),
    }));

  const chestExtra = things.find((e) => e.kind === 'chest') || null;
  const keyExtra = things.find((e) => e.kind === 'key') || null;

  const eggs = things.filter((e) => e.kind === 'egg').map((e) => ({ id: nextId(), x: e.x, y: e.y, tick: 0 }));

  const creatures = (def.entities || [])
    .filter((e) => !OVERLAY_OBJECTS.includes(e.kind))
    .map((e) => {
    const cdef = creatureDef(e.kind);
    return {
      id: nextId(),
      kind: e.kind,
      x: e.x, y: e.y,
      homeX: e.x, homeY: e.y,
      facing: e.facing || 'down',
      axis: e.axis || 'x',
      rays: e.rays || null,       // per-map override of a stare's beams
      sight: e.sight || null,     // per-map override of a ranged creature's range
      tickMs: e.tickMs || null,   // per-map override of step speed
      dir: null,
      tick: 0,
      ballMs: 0,
      goneMs: 0,
      gone: false,
      sleeping: !!e.sleeping,
      dormant: !!cdef.dormantUntilGate,
      rolling: false,
      charging: false,
      awake: !cdef.dormantUntilGate,
      warnMs: 0,
    };
  });

  const state = {
    name: def.name || 'Untitled',
    author: def.author || '',
    mode: def.mode || 'realtime',
    board: makeBoard(cols, rws),
    pom: { x: start.x, y: start.y, facing: def.pom?.facing || 'up', anim: null, onBall: null, egg: null, slide: null },
    start: { ...start },
    finish: { ...finish },
    crates,
    eggs,
    hearts,
    powers,
    chest: chestExtra ? { x: chestExtra.x, y: chestExtra.y, open: false, taken: false } : null,
    key: keyExtra ? { x: keyExtra.x, y: keyExtra.y, taken: false } : null,
    creatures,
    projectiles: [],
    beams: [],
    shots: def.shots ?? DEFAULTS.shots.start,
    inventory: [],
    lives: def.lives ?? DEFAULTS.lives,
    moves: 0,
    collected: 0,
    total: hearts.filter((h) => !h.shot).length,
    gateOpen: hearts.length === 0,
    hasKey: !!(chestExtra || keyExtra) ? false : true,
    needKey: !!(chestExtra || keyExtra),
    status: 'playing',
    statusMs: 0,
    elapsedMs: 0,
    invulnMs: 0,
    timeLimitMs: def.timeLimitMs || 0,
    score: 0,
    errors,
    def,
  };

  // Copy the authored tiles in (boardFromRows already parsed them, so reuse that board).
  state.board = board;
  if (state.gateOpen && state.chest) state.chest.open = true;

  return state;
}

/** Restores the initial layout of the current map, keeping lives/moves/score. */
export function respawn(state) {
  const fresh = createState(state.def);
  fresh.lives = state.lives;
  fresh.moves = state.moves;
  fresh.score = state.score;
  fresh.elapsedMs = state.elapsedMs;
  fresh.invulnMs = DEFAULTS.respawnInvulnMs;
  fresh.status = 'playing';
  Object.keys(fresh).forEach((k) => { state[k] = fresh[k]; });
  return state;
}

export function snapshot(state) {
  const { def, errors, ...rest } = state;
  return structuredClone(rest);
}

export function restore(state, snap) {
  Object.assign(state, structuredClone(snap));
  return state;
}

function stepDuration(state, x, y) {
  const def = tileDef(getTile(state.board, x, y));
  if (def.flags.slick) return DEFAULTS.ice.slideMs;
  return def.flags.slows ? DEFAULTS.slowStepMs : DEFAULTS.stepMs;
}

function finishUnlocked(state) {
  return state.gateOpen && state.hasKey;
}

export function hurt(state, events, cause, { respawn: shouldRespawn = true } = {}) {
  if (state.invulnMs > 0 && cause === 'contact') return;
  state.lives--;
  events.push({ type: 'hurt', cause, lives: state.lives });
  if (state.lives <= 0) {
    state.status = 'gameover';
    events.push({ type: 'gameover' });
  } else if (shouldRespawn) {
    state.status = 'dead';
    state.statusMs = DEFAULTS.deathPauseMs;
    events.push({ type: 'death', cause });
  }
}

/**
 * Attempts one Pom step. Returns events. Handles pushing crates and balled creatures,
 * pickups, hazards, contact damage and the win check. `slide: true` marks a step the ice is
 * making on the Pom's behalf, so a fresh press always takes charge again.
 */
export function movePom(state, dir, events = [], { slide = false } = {}) {
  if (state.status !== 'playing') return events;

  const d = DIRS[dir];
  state.pom.facing = dir;
  state.pom.slide = null;
  const nx = state.pom.x + d.dx;
  const ny = state.pom.y + d.dy;

  if (!inBounds(state.board, nx, ny)) {
    events.push({ type: 'blocked', dir, reason: 'edge' });
    return events;
  }

  const tileId = getTile(state.board, nx, ny);
  if (!pomTileOk(state, nx, ny, dir)) {
    events.push({ type: 'blocked', dir, reason: tileDef(tileId).flags.arrow ? 'arrow' : 'solid' });
    return events;
  }

  // --- push a crate -------------------------------------------------------
  const crate = crateAt(state, nx, ny);
  if (crate) {
    const tx = nx + d.dx, ty = ny + d.dy;
    if (!canPushInto(state, tx, ty)) {
      events.push({ type: 'blocked', dir, reason: 'crate' });
      return events;
    }
    applyPushInto(state, crate, tx, ty, events);
    events.push({ type: 'push', dir });
  }

  // --- eggs: push them on land, ride them on water ------------------------
  const egg = eggAt(state, nx, ny);
  const destLiquid = !!tileDef(tileId).flags.liquid;
  let rideId = state.pom.egg;
  let landX = nx, landY = ny;
  if (egg) {
    if (destLiquid) {
      rideId = egg.id;                       // step aboard and the shell carries you
      events.push({ type: 'board', x: nx, y: ny });
    } else {
      const tx = nx + d.dx, ty = ny + d.dy;
      const victim = creatureAt(state, tx, ty);
      if (victim && victim.ballMs <= 0 && !creatureDef(victim.kind).shotImmune) {
        // Shove a shell into a creature and it shatters: the blow knocks it into a ball, exactly
        // as a magic shot would, but it costs you the crossing.
        victim.ballMs = DEFAULTS.shots.ballLifeMs;
        victim.rolling = false;
        victim.charging = false;
        state.eggs = state.eggs.filter((g) => g !== egg);
        events.push({ type: 'eggBreak', x: nx, y: ny, kind: victim.kind });
        events.push({ type: 'ball', x: tx, y: ty, kind: victim.kind });
      } else if (!canPushInto(state, tx, ty)) {
        events.push({ type: 'blocked', dir, reason: 'egg' });
        return events;
      } else {
        egg.x = tx;
        egg.y = ty;
        egg.tick = 0;
        events.push({ type: 'push', dir, what: 'egg' });
        if (tileDef(getTile(state.board, tx, ty)).flags.liquid) {
          // Shoving a shell into the water carries you with it: that is how you launch a crossing.
          landX = tx;
          landY = ty;
          rideId = egg.id;
          events.push({ type: 'board', x: tx, y: ty });
        }
      }
    }
  } else if (!destLiquid) {
    rideId = null;                           // you stepped off onto the bank
  }

  // --- push or wake a creature -------------------------------------------
  const cr = creatureAt(state, nx, ny);
  if (cr) {
    const cdef = creatureDef(cr.kind);
    if (cr.ballMs > 0) {
      const tx = nx + d.dx, ty = ny + d.dy;
      if (!canPushBallInto(state, tx, ty)) {
        events.push({ type: 'blocked', dir, reason: 'ball' });
        return events;
      }
      pushBallInto(state, cr, tx, ty, events);
      events.push({ type: 'push', dir });
    } else if (cdef.sleepsOnTouch && !cr.sleeping) {
      cr.sleeping = true;
      events.push({ type: 'sleep', x: nx, y: ny, kind: cr.kind });
      return events;
    } else if (cdef.shoves && cr.charging) {
      // A charging Heave braces and shoves you back the way it is facing.
      shovePom(state, cr, cr.dir || dir, events);
      return events;
    } else if (cdef.lethal) {
      events.push({ type: 'blocked', dir, reason: 'creature' });
      hurt(state, events, 'contact');
      return events;
    } else {
      events.push({ type: 'blocked', dir, reason: 'creature' });
      return events;
    }
  }

  // The ride belongs to the water under your feet. Step ashore and you are ashore — even onto a
  // tile that happens to hold another shell, which is the case that used to leave the Pom standing
  // on dry land still "riding" the shell it left behind, and free to walk into open sea.
  if (!tileDef(getTile(state.board, landX, landY)).flags.liquid) rideId = null;

  // --- commit the step ----------------------------------------------------
  state.pom.anim = { fromX: state.pom.x, fromY: state.pom.y, t: 0, dur: stepDuration(state, landX, landY), active: true };
  state.pom.x = landX;
  state.pom.y = landY;
  state.moves++;
  events.push({ type: 'step', x: landX, y: landY, dir });

  // The shell you are riding travels with you; the one you left stays in the water.
  state.pom.egg = rideId;
  if (rideId != null) {
    const ridden = state.eggs.find((g) => g.id === rideId);
    if (ridden) { ridden.x = landX; ridden.y = landY; }
  }

  arrive(state, events, { cr, riding: rideId != null });

  // --- ice ----------------------------------------------------------------
  // A slick tile gives you no footing, so you keep going. Sim.advance issues the next slide
  // step once this one has finished animating, which is what makes the glide readable.
  if (state.status === 'playing' && tileDef(getTile(state.board, landX, landY)).flags.slick) {
    state.pom.slide = dir;
    events.push({ type: 'slide', x: landX, y: landY, dir });
  }
  return events;
}

/**
 * Everything that happens when the Pom comes to rest on a tile: pickups, the gate, hazards and
 * the exit. Shared by walking and by being carried along by a current.
 */
export function arrive(state, events, { cr = null, riding = false } = {}) {
  const landX = state.pom.x, landY = state.pom.y;

  // --- pickups ------------------------------------------------------------
  const heart = heartAt(state, landX, landY);
  if (heart) {
    heart.taken = true;
    state.score += 50;
    if (heart.shot) {
      // A shot framer is ammunition, not a gate heart: it never counts toward the total.
      state.shots += DEFAULTS.shots.perShotFramer;
      events.push({ type: 'shotHeart', x: landX, y: landY, shots: state.shots });
    } else {
      state.collected++;
      events.push({ type: 'heart', x: landX, y: landY, left: state.total - state.collected });
    }
    if (state.total && state.collected >= state.total && !state.gateOpen) {
      state.gateOpen = true;
      events.push({ type: 'gate' });
      if (state.chest) {
        state.chest.open = true;
        events.push({ type: 'chestOpen', x: state.chest.x, y: state.chest.y });
      }
      for (const c of state.creatures) {
        if (c.dormant) { c.dormant = false; c.awake = true; events.push({ type: 'wake', x: c.x, y: c.y, kind: c.kind }); }
      }
    }
  }

  const power = powerAt(state, landX, landY);
  if (power) {
    power.taken = true;
    state.inventory.push(power.kind);
    events.push({ type: 'power', kind: power.kind });
  }

  const chest = chestAt(state, landX, landY);
  if (chest && chest.open) {
    chest.taken = true;
    state.hasKey = true;
    state.score += 200;
    events.push({ type: 'key' });
    if (DEFAULTS.chest.clearsCreatures) {
      for (const c of state.creatures) {
        if (!c.gone) { c.gone = true; c.goneMs = 0; c.cleared = true; }
      }
      events.push({ type: 'clear' });
    }
  }

  const loose = state.key && !state.key.taken && state.key.x === landX && state.key.y === landY;
  if (loose) {
    state.key.taken = true;
    state.hasKey = true;
    state.score += 200;
    events.push({ type: 'key' });
  }

  // --- hazards ------------------------------------------------------------
  const tdef = tileDef(getTile(state.board, landX, landY));
  if (tdef.flags.kills) { hurt(state, events, 'lava'); return events; }
  if (tdef.flags.drowns && !cr && !riding) { hurt(state, events, 'drown'); return events; }
  if (tdef.flags.damages) hurt(state, events, 'spike', { respawn: false });

  // --- win ----------------------------------------------------------------
  if (landX === state.finish.x && landY === state.finish.y) {
    if (finishUnlocked(state)) {
      state.status = 'won';
      state.statusMs = DEFAULTS.winPauseMs;
      state.score += 500 + Math.max(0, 1000 - Math.floor(state.elapsedMs / 100)) + state.lives * 250;
      events.push({ type: 'win' });
    } else {
      events.push({ type: 'locked', x: landX, y: landY });
    }
  }

  return events;
}

function canPushInto(state, x, y) {
  if (!inBounds(state.board, x, y)) return false;
  if (isSolid(state, x, y)) return false;
  const def = tileDef(getTile(state.board, x, y));
  if (def.flags.liquid && !def.flags.floatable) return false;
  if (crateAt(state, x, y) || eggAt(state, x, y)) return false;
  if (creatureAt(state, x, y)) return false;
  if (state.pom.x === x && state.pom.y === y) return false;
  return true;
}

function applyPushInto(state, crate, tx, ty, events) {
  const targetTile = getTile(state.board, tx, ty);
  if (tileDef(targetTile).flags.floatable) {
    // Emerald Framers do not float: they sink and become a footing. This is how you cross water.
    setTile(state.board, tx, ty, 'bridge');
    state.crates = state.crates.filter((c) => c !== crate);
    events.push({ type: 'sink', x: tx, y: ty });
    return;
  }
  crate.x = tx;
  crate.y = ty;
}

function canPushBallInto(state, x, y) {
  if (!inBounds(state.board, x, y)) return false;
  const def = tileDef(getTile(state.board, x, y));
  if (def.flags.solid) return false;
  // Grass refuses a ball exactly as it refuses the beast inside it; water takes the ball and floats it.
  if (def.flags.noCreature && !def.flags.liquid) return false;
  if (crateAt(state, x, y) || eggAt(state, x, y)) return false;
  if (creatureAt(state, x, y)) return false;
  return true;
}

function pushBallInto(state, ball, tx, ty, events) {
  const def = tileDef(getTile(state.board, tx, ty));
  ball.x = tx;
  ball.y = ty;
  if (def.flags.liquid) {
    ball.floating = true;
    ball.floatMs = DEFAULTS.shots.ballLifeMs;
    events.push({ type: 'float', x: tx, y: ty });
  }
}

/**
 * Magic shot: resolves instantly along the facing ray and reports the beam so the renderer
 * can animate it. First creature hit is balled; a second shot on a ball knocks it off the board.
 */
export function fireShot(state, events = []) {
  if (state.status !== 'playing') return events;
  if (state.shots <= 0) { events.push({ type: 'noShot' }); return events; }

  const dir = state.pom.facing;
  const ray = raycast(state, state.pom.x, state.pom.y, dir, {
    stopOnCreatures: false,
    throughTrees: false,
  });

  let target = null;
  for (const t of ray.lit) {
    const c = creatureAt(state, t.x, t.y);
    if (c) { target = c; break; }
    if (crateAt(state, t.x, t.y)) break;
  }

  state.shots--;
  events.push({ type: 'shot', from: { x: state.pom.x, y: state.pom.y }, dir, to: target ? { x: target.x, y: target.y } : (ray.hit === 'edge' ? null : { x: ray.x, y: ray.y }) });

  if (!target) return events;

  const cdef = creatureDef(target.kind);
  if (cdef.shotImmune) {
    events.push({ type: 'immune', x: target.x, y: target.y, kind: target.kind });
    state.shots++; // refunds: immune creatures cost nothing
    return events;
  }

  if (target.ballMs > 0) {
    target.gone = true;
    target.goneMs = DEFAULTS.shots.respawnDelayMs;
    target.ballMs = 0;
    target.floating = false;
    events.push({ type: 'knock', x: target.x, y: target.y, kind: target.kind });
  } else {
    target.ballMs = DEFAULTS.shots.ballLifeMs;
    target.rolling = false;
    target.charging = false;
    events.push({ type: 'ball', x: target.x, y: target.y, kind: target.kind });
  }
  return events;
}

/** Heave (Rocky homage): it does not kill you, it walks you into the lava. */
export function shovePom(state, heaver, dir, events) {
  const d = DIRS[dir];
  if (!d) return;
  const tx = state.pom.x + d.dx, ty = state.pom.y + d.dy;
  events.push({ type: 'shove', x: state.pom.x, y: state.pom.y, dir });

  if (!inBounds(state.board, tx, ty) || isSolid(state, tx, ty) || crateAt(state, tx, ty) || eggAt(state, tx, ty) || creatureAt(state, tx, ty)) {
    return; // it presses against you and you hold your ground
  }
  heaver.x = state.pom.x;
  heaver.y = state.pom.y;
  state.pom.anim = { fromX: state.pom.x, fromY: state.pom.y, t: 0, dur: DEFAULTS.stepMs, active: true };
  state.pom.x = tx;
  state.pom.y = ty;

  // Same rule as walking: the ride belongs to the water under your feet. Shoved ashore and the
  // shell is left in the water; shoved deeper and it comes along.
  if (state.pom.egg != null) {
    if (tileDef(getTile(state.board, tx, ty)).flags.liquid) {
      const ridden = state.eggs.find((g) => g.id === state.pom.egg);
      if (ridden) { ridden.x = tx; ridden.y = ty; }
    } else {
      state.pom.egg = null;
    }
  }

  const tdef = tileDef(getTile(state.board, tx, ty));
  if (tdef.flags.kills) hurt(state, events, 'lava');
  else if (tdef.flags.drowns) hurt(state, events, 'drown');
  else if (tdef.flags.damages) hurt(state, events, 'spike', { respawn: false });
}

/** Spend a collected power. Powers are one-shot per map, as in the original. */
export function usePower(state, events = []) {
  if (!state.inventory.length) { events.push({ type: 'noPower' }); return events; }
  const kind = state.inventory.shift();

  if (kind === 'bridge') {
    const d = DIRS[state.pom.facing];
    const x = state.pom.x + d.dx, y = state.pom.y + d.dy;
    const def = tileDef(getTile(state.board, x, y));
    if (def.flags.liquid) {
      setTile(state.board, x, y, 'bridge');
      events.push({ type: 'powerUsed', kind, x, y });
    } else {
      state.inventory.unshift(kind);
      events.push({ type: 'powerWasted', kind });
    }
  } else if (kind === 'emerald') {
    const d = DIRS[state.pom.facing];
    const x = state.pom.x + d.dx, y = state.pom.y + d.dy;
    if (!isSolid(state, x, y) && !crateAt(state, x, y) && !eggAt(state, x, y) && !creatureAt(state, x, y)) {
      state.crates.push({ id: nextId(), x, y });
      events.push({ type: 'powerUsed', kind, x, y });
    } else {
      state.inventory.unshift(kind);
      events.push({ type: 'powerWasted', kind });
    }
  } else if (kind === 'flip') {
    const d = DIRS[state.pom.facing];
    const x = state.pom.x + d.dx, y = state.pom.y + d.dy;
    const id = getTile(state.board, x, y);
    if (tileDef(id).flags.arrow) {
      setTile(state.board, x, y, 'arrow_' + opposite(tileDef(id).flags.arrow));
      events.push({ type: 'powerUsed', kind, x, y });
    } else {
      state.inventory.unshift(kind);
      events.push({ type: 'powerWasted', kind });
    }
  } else if (kind === 'blast') {
    for (const c of state.creatures) {
      if (!c.gone && !creatureDef(c.kind).shotImmune) { c.gone = true; c.goneMs = DEFAULTS.shots.respawnDelayMs; }
    }
    events.push({ type: 'powerUsed', kind });
  } else if (kind === 'shots') {
    state.shots += 4;
    events.push({ type: 'powerUsed', kind });
  } else {
    events.push({ type: 'powerUsed', kind });
  }
  return events;
}
