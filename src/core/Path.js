// Queries over the board: occupancy, walkability, line-of-sight, flood fill.
// Used by creature brains, by the rules, and by the map validator.

import { getTile, inBounds } from './Board.js';
import { tileDef } from '../config/tiles.js';
import { CREATURES } from '../config/creatures.js';
import { DIRS, DIR_LIST, opposite } from '../config/defaults.js';

export function crateAt(state, x, y) {
  return state.crates.find((c) => c.x === x && c.y === y) || null;
}

export function creatureAt(state, x, y) {
  return state.creatures.find((c) => c.x === x && c.y === y && !c.gone) || null;
}

export function ballAt(state, x, y) {
  return state.creatures.find((c) => c.x === x && c.y === y && !c.gone && c.ballMs > 0) || null;
}

export function heartAt(state, x, y) {
  return state.hearts.find((h) => h.x === x && h.y === y && !h.taken) || null;
}

export function powerAt(state, x, y) {
  return state.powers.find((p) => p.x === x && p.y === y && !p.taken) || null;
}

export function chestAt(state, x, y) {
  return state.chest && !state.chest.taken && state.chest.x === x && state.chest.y === y ? state.chest : null;
}

export function eggAt(state, x, y) {
  return (state.eggs || []).find((e) => e.x === x && e.y === y) || null;
}

/** Which way the water under (x,y) is flowing, or null for still water and land. */
export function currentAt(state, x, y) {
  return tileDef(getTile(state.board, x, y)).flags.current || null;
}

export function projectileAt(state, x, y) {
  return state.projectiles.find((p) => p.x === x && p.y === y) || null;
}

export function warpTiles(state) {
  const out = [];
  for (let y = 0; y < state.board.rows; y++) {
    for (let x = 0; x < state.board.cols; x++) {
      if (tileDef(getTile(state.board, x, y)).flags.warp) out.push({ x, y });
    }
  }
  return out;
}

/** Blocks movement for everyone: rock, tree. */
export function isSolid(state, x, y) {
  if (!inBounds(state.board, x, y)) return true;
  return !!tileDef(getTile(state.board, x, y)).flags.solid;
}

/** Blocks line-of-sight and projectiles. Rock yes, tree no (faithful to the original). */
export function blocksSight(state, x, y) {
  if (!inBounds(state.board, x, y)) return true;
  return !!tileDef(getTile(state.board, x, y)).flags.blocksSight;
}

/**
 * Can the Pom stand on this tile? Crates and creatures are handled by the caller, because
 * both may be pushed or may kill on contact rather than simply block.
 */
export function pomTileOk(state, x, y, fromDir) {
  if (!inBounds(state.board, x, y)) return false;
  const def = tileDef(getTile(state.board, x, y));
  if (def.flags.solid) return false;
  if (def.flags.arrow && opposite(def.flags.arrow) === fromDir) return false;
  return true;
}

export function creatureTileOk(state, x, y, self) {
  if (!inBounds(state.board, x, y)) return false;
  const def = tileDef(getTile(state.board, x, y));
  if (def.flags.solid || def.flags.noCreature) return false;
  if (crateAt(state, x, y) || eggAt(state, x, y)) return false;
  const other = creatureAt(state, x, y);
  if (other && other !== self) return false;
  return true;
}

/**
 * Walks a ray from (x,y) in `dir`, returning the tiles it lights up and what stopped it.
 * `throughTrees` mirrors the original: Medusa's stare and Gol's fire pass trees, shots do not.
 */
export function raycast(state, x, y, dir, opts = {}) {
  const { maxRange = 99, stopOnCrates = true, stopOnCreatures = true, throughTrees = true } = opts;
  const d = DIRS[dir];
  const lit = [];
  let cx = x, cy = y;
  for (let i = 0; i < maxRange; i++) {
    cx += d.dx;
    cy += d.dy;
    if (!inBounds(state.board, cx, cy)) return { lit, hit: 'edge', x: cx, y: cy };
    if (blocksSight(state, cx, cy)) return { lit, hit: 'rock', x: cx, y: cy };
    if (!throughTrees && tileDef(getTile(state.board, cx, cy)).flags.solid) {
      return { lit, hit: 'block', x: cx, y: cy };
    }
    if (stopOnCrates && crateAt(state, cx, cy)) return { lit, hit: 'crate', x: cx, y: cy };
    if (stopOnCreatures) {
      const c = creatureAt(state, cx, cy);
      if (c && c !== state.pomRef) return { lit, hit: 'creature', x: cx, y: cy, creature: c };
    }
    lit.push({ x: cx, y: cy });
  }
  return { lit, hit: 'range', x: cx, y: cy };
}

/** True when a and b share a row or column with nothing opaque between them. */
export function alignedAndVisible(state, a, b) {
  if (a.x === b.x) {
    const dir = a.y < b.y ? 'down' : 'up';
    const r = raycast(state, a.x, a.y, dir, { maxRange: Math.abs(b.y - a.y), stopOnCreatures: false });
    return r.lit.some((t) => t.x === b.x && t.y === b.y) ? dir : null;
  }
  if (a.y === b.y) {
    const dir = a.x < b.x ? 'right' : 'left';
    const r = raycast(state, a.x, a.y, dir, { maxRange: Math.abs(b.x - a.x), stopOnCreatures: false });
    return r.lit.some((t) => t.x === b.x && t.y === b.y) ? dir : null;
  }
  return null;
}

/**
 * Breadth-first search. Returns the direction to step from `from` toward `to`, or null.
 * `who` selects whose walkability rules apply.
 */
export function bfsDir(state, from, to, who = 'creature', opts = {}) {
  if (from.x === to.x && from.y === to.y) return null;
  const key = (x, y) => y * state.board.cols + x;
  const prev = new Map();
  const dirFrom = new Map();
  const q = [from];
  const seen = new Set([key(from.x, from.y)]);

  while (q.length) {
    const cur = q.shift();
    for (const dir of DIR_LIST) {
      const d = DIRS[dir];
      const nx = cur.x + d.dx, ny = cur.y + d.dy;
      if (seen.has(key(nx, ny))) continue;
      if (who === 'creature') {
        if (!creatureTileOk(state, nx, ny, null)) continue;
      } else {
        if (isSolid(state, nx, ny)) continue;
        if (opts.avoidLiquids && tileDef(getTile(state.board, nx, ny)).flags.liquid) continue;
      }
      if (opts.avoid && opts.avoid.has(`${nx},${ny}`)) continue;
      seen.add(key(nx, ny));
      prev.set(key(nx, ny), cur);
      dirFrom.set(key(nx, ny), dir);
      if (nx === to.x && ny === to.y) {
        let node = { x: nx, y: ny };
        for (;;) {
          const p = prev.get(key(node.x, node.y));
          if (!p || (p.x === from.x && p.y === from.y)) return dirFrom.get(key(node.x, node.y));
          node = p;
        }
      }
      q.push({ x: nx, y: ny });
    }
  }
  return null;
}

export function reachableSet(state, from, who = 'creature', opts = {}) {
  const { ignoreLiquids = false } = opts;
  const key = (x, y) => `${x},${y}`;
  const out = new Set([key(from.x, from.y)]);
  const q = [from];
  while (q.length) {
    const cur = q.shift();
    for (const dir of DIR_LIST) {
      const d = DIRS[dir];
      const nx = cur.x + d.dx, ny = cur.y + d.dy;
      if (out.has(key(nx, ny)) || !inBounds(state.board, nx, ny)) continue;
      const def = tileDef(getTile(state.board, nx, ny));
      if (def.flags.solid) continue;
      if (ignoreLiquids && def.flags.liquid) { out.add(key(nx, ny)); q.push({ x: nx, y: ny }); continue; }
      if (def.flags.liquid) continue;
      if (who === 'creature' && def.flags.noCreature) continue;
      out.add(key(nx, ny));
      q.push({ x: nx, y: ny });
    }
  }
  return out;
}

/** Can the thing at (x,y) be shoved out of the way by a Pom arriving from the `dir` side? */
function pushableInto(state, x, y, dir) {
  const d = DIRS[dir];
  const tx = x + d.dx, ty = y + d.dy;
  if (!inBounds(state.board, tx, ty)) return false;
  if (tileDef(getTile(state.board, tx, ty)).flags.solid) return false;
  return !crateAt(state, tx, ty) && !eggAt(state, tx, ty) && !creatureAt(state, tx, ty);
}

/** A creature that will still be in this tile a minute from now: asleep, or with no legs. */
function stationaryCreature(cr) {
  if (cr.ballMs > 0) return false;              // a ball can be pushed, and it hatches anyway
  if (cr.sleeping || cr.dormant) return true;   // dormant means inert, not harmless
  const def = CREATURES[cr.kind];
  return !def || def.tickMs === 0;
}

/**
 * Is there something at (x,y) that stops a press in direction `dir`? `ignoreObjects` says no;
 * `push` asks whether the thing can be shoved along first; `movable` forgives creatures that
 * will walk off of their own accord.
 */
function inTheWay(state, x, y, dir, opts = {}) {
  if (opts.ignoreObjects) return false;
  const cr = creatureAt(state, x, y);
  if (cr) {
    if (cr.ballMs > 0) return opts.push ? !pushableInto(state, x, y, dir) : true;
    return opts.movable ? stationaryCreature(cr) : true;
  }
  if (crateAt(state, x, y) || eggAt(state, x, y)) return opts.push ? !pushableInto(state, x, y, dir) : true;
  return false;
}

/**
 * Where a single press of `dir` actually leaves the Pom, ice included: a slick tile carries you
 * on until rock, an arrow, the edge or something in the way stops you. Crates, eggs and
 * creatures count as things in the way unless `ignoreObjects` says otherwise. This is a routing
 * heuristic, not the rules: it does not push, collect or kill.
 */
export function stepLanding(state, from, dir, opts = {}) {
  const d = DIRS[dir];
  const nx = from.x + d.dx, ny = from.y + d.dy;
  if (!pomTileOk(state, nx, ny, dir)) return null;
  if (opts.avoidLiquids && tileDef(getTile(state.board, nx, ny)).flags.liquid) return null;
  if (inTheWay(state, nx, ny, dir, opts)) return null;
  if (opts.avoid && opts.avoid.has(`${nx},${ny}`)) return null;

  const path = [{ x: nx, y: ny }];
  let x = nx, y = ny;
  while (tileDef(getTile(state.board, x, y)).flags.slick) {
    const tx = x + d.dx, ty = y + d.dy;
    if (!pomTileOk(state, tx, ty, dir)) break;
    if (inTheWay(state, tx, ty, dir, opts)) break;
    if (tileDef(getTile(state.board, tx, ty)).flags.liquid) {
      // The lane runs into open water: whoever pressed this direction is not stopping.
      if (opts.avoidLiquids) return null;
      x = tx; y = ty;
      path.push({ x, y });
      break;
    }
    x = tx; y = ty;
    path.push({ x, y });
    // A lane is a commitment: whatever is waiting halfway down it is waiting for you.
    if (opts.avoid && opts.avoid.has(`${x},${y}`)) return null;
  }
  return { x, y, path };
}

/** Breadth-first search over landings rather than tiles, so ice is respected. */
export function bfsSlide(state, from, to, opts = {}) {
  if (from.x === to.x && from.y === to.y) return null;
  const key = (x, y) => y * state.board.cols + x;
  const prev = new Map();
  const dirFrom = new Map();
  const q = [from];
  const seen = new Set([key(from.x, from.y)]);

  while (q.length) {
    const cur = q.shift();
    for (const dir of DIR_LIST) {
      const land = stepLanding(state, cur, dir, opts);
      if (!land) continue;
      const k = key(land.x, land.y);
      if (seen.has(k)) continue;
      seen.add(k);
      prev.set(k, cur);
      dirFrom.set(k, dir);
      if (land.x === to.x && land.y === to.y) {
        let node = land;
        for (;;) {
          const p = prev.get(key(node.x, node.y));
          if (!p || (p.x === from.x && p.y === from.y)) return dirFrom.get(key(node.x, node.y));
          node = p;
        }
      }
      q.push(land);
    }
  }
  return null;
}

export function hasSlick(state) {
  return state.board.cells.some((id) => tileDef(id).flags.slick);
}

/** Everything a slide can pass over or come to rest on, from a given tile. */
export function reachableSlide(state, from, opts = {}) {
  const key = (x, y) => `${x},${y}`;
  const seen = new Set([key(from.x, from.y)]);
  const out = new Set(seen);
  const q = [from];
  while (q.length) {
    const cur = q.shift();
    for (const dir of DIR_LIST) {
      const land = stepLanding(state, cur, dir, opts);
      if (!land) continue;
      // Everything along the lane counts: you pick up whatever sits in the middle of a slide, you
      // only *stop* at the end of one.
      for (const t of land.path) out.add(key(t.x, t.y));
      const k = key(land.x, land.y);
      if (seen.has(k)) continue;
      seen.add(k);
      q.push(land);
    }
  }
  return out;
}

/**
 * Optimistic solvability: it cannot prove a map is winnable, but it reliably catches the common
 * authoring mistake of a walled-off finish. Liquids may be crossed (crates and eggs exist), things
 * that can be shoved are not obstacles, and creatures that have legs are assumed to move out of
 * the way. On a board with ice it asks the harder question, because on ice you cannot stop where
 * you like: what matters is where a press *lands*, and everything a lane passes over along the way.
 */
export function probablySolvable(state) {
  return unsolvableWhy(state) === null;
}

/** Names the first thing the Pom cannot get to, or null if everything looks reachable. */
export function unsolvableWhy(state) {
  const opts = { ignoreLiquids: true, push: true, movable: true };
  const reach = hasSlick(state)
    ? reachableSlide(state, state.start, opts)
    : reachableSet(state, state.start, 'player', { ignoreLiquids: true });
  const at = (o) => reach.has(`${o.x},${o.y}`);
  const label = (what, o) => `${what} at ${o.x},${o.y} is out of reach`;
  if (!at(state.finish)) return label('the finish', state.finish);
  // The gate needs every heart, and a locked exit needs its key: a stranded one is a dead map.
  // Powers are a luxury, so they are the editor's business, not the solver's.
  for (const h of state.hearts) if (!h.shot && !at(h)) return label('a heart', h);
  if (state.chest && !at(state.chest)) return label('the jewel box', state.chest);
  if (state.key && !at(state.key)) return label('the key', state.key);
  return null;
}
