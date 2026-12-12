// A static solvability proof.
//
// `Path.unsolvableWhy` is deliberately optimistic: it asks whether the Pom could *probably* get
// somewhere, which is enough to catch a walled-off finish but says nothing about the one mechanic
// that makes Furroland maps puzzles rather than mazes — pushing an Emerald Framer one tile at a
// time, and sinking it into water to make a footing. This file asks the harder question by
// searching over configurations: where the Pom is, where every crate is, which hearts are gone,
// and what the board has become.
//
// What it models: walking, pushing, sinking, ice slides, one-way arrows, spikes, warp holes (they
// are only floor for the Pom), hearts, the gate, the jewel box and its key, the three powers that
// change the board (bridge, emerald, flip), egg shells — shoved on land, boarded on water — and the
// currents that carry them.
//
// What it deliberately gives the Pom for free, so that a verdict of `unsolvable` is trustworthy:
// every beast with legs steps out of the way, any power the map declares is already in hand, and
// the water may be given as many nudges as the search likes. A solution is therefore a route the
// *terrain* allows; whether the creatures and the clock allow it is the bot's and the player's
// problem. Beasts that never walk — boulders, Gazers, Spitters — are walls.

import { DIRS, DIR_LIST, opposite } from '../config/defaults.js';
import { tileDef } from '../config/tiles.js';
import { CREATURES } from '../config/creatures.js';

/** Brains that never leave their tile, so the tile is permanently occupied. */
const IMMOBILE = new Set(['static', 'gazer', 'spitter']);

/**
 * Mechanics this search cannot represent. Egg shells and currents used to be here: they are now,
 * which is why every shipped map gets a verdict. Anything genuinely new goes here so a map that
 * leans on it comes back `unmodelled` rather than a guess.
 */
export function solverGaps(state) {
  const gaps = [];
  return gaps;
}

/**
 * The tide, as the search sees it. `free` lets the water nudge a shell whenever the Pom likes,
 * which is the most generous reading of the board and the only one that can prove a map impossible.
 * `strict` makes every second press wait for the current, which is slower than a real player can
 * step (115 ms against a 320 ms tick), so a route found that way is one a player can actually walk.
 */
const TIDE = { free: 0, strict: 2 };

/**
 * Searches the configuration graph. Returns
 *   { status: 'solved', moves, path, nodes }   a route the terrain allows
 *   { status: 'unsolvable', nodes }            no route exists even with the freedoms above
 *   { status: 'unmodelled', why }              a mechanic this file does not represent
 *   { status: 'unknown', nodes }               the node cap was reached: no verdict either way
 *
 * `moves` are the presses; `path` is every tile they land on, including the steps the water takes
 * on its own, which are marked `drift`.
 *
 * Currents make two searches necessary. The strict one holds the Pom to two presses per tide push
 * and so finds a route that can be walked; the free one lets the Pom hold the water still, and only
 * it can prove that no route exists. `certain: false` means the second is the one that answered:
 * the terrain allows the route, but the search could not show the tide can be beaten.
 */
export function solveStatic(state, opts = {}) {
  const maxNodes = opts.maxNodes ?? 200000;
  // 1 keeps the estimate honest, so the route found is short — though the shove penalty below means
  // "short", not provably "the shortest". Raising this gets an answer sooner on a crowded board.
  const WEIGHT = opts.weight ?? 1;
  // A shove is charged extra in the ordering (never in the answer): a Framer or a shell can be
  // nudged around a 12×12 board in thousands of ways that make no difference, and trying them first
  // is what buries the search. Twenty makes every shipped map provable in a third of a second.
  const PENALTY = opts.pushPenalty ?? 20;
  const gaps = solverGaps(state);
  if (gaps.length) return { status: 'unmodelled', why: gaps.join(' and '), nodes: 0 };

  const cols = state.board.cols, rows = state.board.rows;
  const base = state.board.cells;
  const inside = (x, y) => x >= 0 && y >= 0 && x < cols && y < rows;
  const ix = (x, y) => y * cols + x;
  const tileOf = (mods, p) => mods[p] ?? base[p];

  // Furniture that never moves.
  const walls = new Set();
  for (const c of state.creatures) {
    if (c.gone) continue;
    if (IMMOBILE.has(CREATURES[c.kind]?.brain)) walls.add(ix(c.x, c.y));
  }

  // Gate hearts, indexed for the mask. Shot framers are ammunition, so they are not part of the
  // gate and the solver can ignore them entirely.
  const gateHearts = state.hearts.filter((h) => !h.shot);
  const heartAt = new Map();
  gateHearts.forEach((h, n) => heartAt.set(ix(h.x, h.y), n));
  const fullMask = (1 << gateHearts.length) - 1;

  // One framer, one use. Framers are treated as already collected — the solver asks what the
  // terrain allows, and this also keeps the emerald power from spawning crates for ever.
  const budget = {};
  for (const p of state.powers) if (!p.taken) budget[p.kind] = (budget[p.kind] || 0) + 1;
  const canBridge = !!budget.bridge;
  const canGrow = !!budget.emerald;
  const canFlip = !!budget.flip;
  let allowPowers = false;      // set by the second attempt, so a map is solved without magic first

  // A lower bound on presses, and the reason the search stays small: a multi-source BFS from each
  // thing still missing, over the static terrain only — one-way arrows, Framers, shells and beasts
  // all ignored, so it can never overstate. Manhattan distance is a poor second here: it happily
  // walks straight through rock.
  const fields = [];
  function distanceField(from) {
    const dist = new Int32Array(cols * rows).fill(-1);
    dist[from] = 0;
    const q = [from];
    for (let head = 0; head < q.length; head++) {
      const p = q[head];
      for (const d of DIR_LIST) {
        const dd = DIRS[d];
        const nx = (p % cols) + dd.dx, ny = Math.floor(p / cols) + dd.dy;
        if (!inside(nx, ny)) continue;
        const np = ix(nx, ny);
        if (dist[np] !== -1) continue;
        if (tileDef(base[np]).flags.solid || walls.has(np)) continue;
        dist[np] = dist[p] + 1;
        q.push(np);
      }
    }
    return dist;
  }
  const fieldFor = (p) => {
    const hit = fields.find(([q]) => q === p);
    if (hit) return hit[1];
    const f = distanceField(p);
    fields.push([p, f]);
    return f;
  };

  const chest = state.chest && !state.chest.taken ? ix(state.chest.x, state.chest.y) : -1;
  const loose = state.key && !state.key.taken ? ix(state.key.x, state.key.y) : -1;
  const finishAt = ix(state.finish.x, state.finish.y);

  const start = {
    x: state.start.x, y: state.start.y,
    crates: state.crates.map((c) => ix(c.x, c.y)),
    eggs: (state.eggs || []).map((e) => ix(e.x, e.y)).sort((a, b) => a - b),
    ride: -1,                        // the tile of the shell under the Pom's feet, or -1
    mask: 0,
    hasKey: !!state.hasKey,
    mods: {},
    spent: {},
    moves: 0,
    cost: 0,
    since: 0,                        // presses since the current last had its way
    parent: null,
    dir: null,
  };
  if (tileDef(base[ix(start.x, start.y)]).flags.liquid && start.eggs.includes(ix(start.x, start.y))) {
    start.ride = ix(start.x, start.y);                   // a map may start the Pom afloat
  }
  pickUp(start);
  if (won(start)) {
    return { status: 'solved', moves: [], path: [{ x: start.x, y: start.y, dir: null, pushed: false, drift: false }], nodes: 1 };
  }

  const key = (n, strict) => `${ix(n.x, n.y)}|${n.crates.slice().sort((a, b) => a - b).join(',')}|${n.eggs.join(',')}|${n.ride}|${n.mask}|${n.hasKey ? 1 : 0}|${modKey(n.mods)}|${spendKey(n.spent)}|${strict ? n.since : 0}`;
  const modKey = (mods) => Object.keys(mods).sort((a, b) => a - b).map((m) => `${m}:${mods[m]}`).join(',');
  const spendKey = (spent) => Object.keys(spent).sort().map((m) => `${m}${spent[m]}`).join(',');

  function pickUp(n) {
    const p = ix(n.x, n.y);
    const h = heartAt.get(p);
    if (h != null) n.mask |= 1 << h;
    const gated = n.mask === fullMask;
    if (chest >= 0 && p === chest && gated) n.hasKey = true;
    if (loose >= 0 && p === loose) n.hasKey = true;
    return n;
  }

  function won(n) { return ix(n.x, n.y) === finishAt && n.mask === fullMask && n.hasKey; }

  // Shells are interchangeable, so a configuration names the tiles they occupy (sorted) and the
  // tile the Pom is afloat on. That collapses every permutation of identical shells — four of them
  // on one board is 24 versions of the same thing.
  const moveEgg = (eggs, from, to) => {
    const out = eggs.filter((e) => e !== from);
    out.push(to);
    out.sort((a, b) => a - b);
    return out;
  };

  /** One press of `dir`: pushes, sinks, boards, slides. Null when the press would kill or do nothing. */
  function walk(n, dir) {
    const d = DIRS[dir];
    let x = n.x, y = n.y;
    let crates = n.crates, mods = n.mods, eggs = n.eggs, ride = n.ride;
    const out = { x, y, crates, mods, eggs, ride, mask: n.mask, hasKey: n.hasKey, spent: n.spent, parent: n, dir, moves: n.moves + 1, cost: n.cost + 1, since: n.since + 1 };
    let first = true, slid = 0;
    for (;;) {
      const nx = x + d.dx, ny = y + d.dy;
      // The first tile is the press itself: refused, nothing happens. Later tiles are the slide,
      // and a slide is *stopped* by whatever is in the way rather than cancelled by it.
      const refused = () => (first ? null : out);
      if (!inside(nx, ny)) { const r = refused(); if (r) break; return null; }
      const np = ix(nx, ny);
      const def = tileDef(tileOf(mods, np));
      if (def.flags.solid) { const r = refused(); if (r) break; return null; }
      if (def.flags.arrow && opposite(def.flags.arrow) === dir) { const r = refused(); if (r) break; return null; }
      if (walls.has(np)) { const r = refused(); if (r) break; return null; }

      const shell = eggs.includes(np) ? np : -1;
      let px = nx, py = ny;                       // where the Pom lands: usually the tile it faced

      if (crates.includes(np)) {
        const bx = nx + d.dx, by = ny + d.dy;
        let pushed = inside(bx, by);
        if (pushed) {
          const bp = ix(bx, by);
          const bdef = tileDef(tileOf(mods, bp));
          if (bdef.flags.solid || walls.has(bp) || crates.includes(bp) || eggs.includes(bp)) pushed = false;
          else if (bdef.flags.liquid) {
            if (!bdef.flags.floatable) pushed = false;              // a Framer does not stop lava
            else { mods = { ...mods, [bp]: 'bridge' }; crates = crates.filter((c) => c !== np); }
          } else crates = crates.filter((c) => c !== np).concat(bp);
        }
        if (!pushed) { const r = refused(); if (r) break; return null; }
        out.pushed = true;                                          // worth marking on the map
        out.cost += PENALTY;              // shoving furniture is often a detour; try not to first
      } else if (def.flags.liquid) {
        if (!def.flags.floatable) { const r = refused(); if (r) break; return null; }         // lava
        if (shell >= 0) ride = shell;                               // step aboard the shell that is there
        else if (ride >= 0) { eggs = moveEgg(eggs, ride, np); ride = np; }   // yours comes with you
        else { const r = refused(); if (r) break; return null; }   // open water, and no shell
      } else if (shell >= 0) {
        // A shell on land is shoved along like a Framer — and shoving it into the water launches you.
        const bx = nx + d.dx, by = ny + d.dy;
        let pushed = inside(bx, by);
        if (pushed) {
          const bp = ix(bx, by);
          const bdef = tileDef(tileOf(mods, bp));
          if (bdef.flags.solid || walls.has(bp) || crates.includes(bp) || eggs.includes(bp)) pushed = false;
          else {
            eggs = moveEgg(eggs, shell, bp);
            if (bdef.flags.floatable) { ride = bp; px = bx; py = by; }
          }
        }
        if (!pushed) { const r = refused(); if (r) break; return null; }
        out.pushed = true;
        out.cost += PENALTY;
      } else if (ride >= 0) {
        ride = -1;                                                  // ashore is ashore
      }

      // The Framer has sunk or the shell has moved, so the tile the Pom walks into is the one it
      // stood on. Only a Pom with no shell under it drowns; lava takes anybody.
      const pp = ix(px, py);
      const land = tileDef(tileOf(mods, pp));
      if (land.flags.kills) return null;                            // nothing stops a slide into the drink
      if (land.flags.drowns && ride < 0) return null;

      x = px; y = py;
      out.x = x; out.y = y; out.crates = crates; out.mods = mods; out.eggs = eggs; out.ride = ride;
      pickUp(out);
      if (won(out)) return out;
      first = false;
      if (!land.flags.slick || ++slid > cols + rows) break;
    }
    return out;
  }

  /**
   * The water's own move: a current nudges every shell, and its rider, one tile per tick. In the
   * generous reading of the tide the search may take as many nudges as it likes between presses,
   * which over-states what the clock will hand a player — the direction that keeps `unsolvable` a
   * proof. In the strict reading the Pom may only ignore the water for `tide` presses, and a route
   * found that way is one a player can actually walk.
   */
  function drift(n) {
    let eggs = n.eggs, ride = n.ride, x = n.x, y = n.y;
    let moved = false;
    for (const p of eggs) {
      const flow = tileDef(tileOf(n.mods, p)).flags.current;
      if (!flow) continue;
      const d = DIRS[flow];
      const tx = (p % cols) + d.dx, ty = Math.floor(p / cols) + d.dy;
      if (!inside(tx, ty)) continue;
      const tp = ix(tx, ty);
      const tdef = tileDef(tileOf(n.mods, tp));
      if (tdef.flags.solid || walls.has(tp)) continue;
      if (n.crates.includes(tp) || eggs.includes(tp)) continue;
      if (tp === ix(x, y)) continue;                                // the Pom's tile is never free
      eggs = moveEgg(eggs, p, tp);
      moved = true;
      if (p === ride) {
        x = tx; y = ty;
        ride = tdef.flags.liquid ? tp : -1;                         // the water ends: the rider steps off
      }
    }
    if (!moved) return null;
    return pickUp({ ...n, eggs, ride, x, y, since: 0, pushed: false, parent: n, dir: 'drift', drift: true });
  }

  /** The board-changing powers, spent freely: the question is whether the terrain can be solved. */
  function power(n, kind, dir) {
    if (!allowPowers) return null;
    const used = n.spent[kind] || 0;
    if (used >= (budget[kind] || 0)) return null;
    const spent = { ...n.spent, [kind]: used + 1 };
    const d = DIRS[dir];
    const nx = n.x + d.dx, ny = n.y + d.dy;
    if (!inside(nx, ny)) return null;
    const p = ix(nx, ny);
    const def = tileDef(tileOf(n.mods, p));
    if (kind === 'bridge') {
      if (!def.flags.liquid) return null;              // planks go over lava just as well as water
      return { ...n, mods: { ...n.mods, [p]: 'bridge' }, spent, parent: n, dir: 'bridge:' + dir, moves: n.moves + 1, cost: n.cost + 1, since: n.since + 1 };
    }
    if (kind === 'emerald') {
      if (def.flags.solid || walls.has(p) || n.crates.includes(p)) return null;
      return { ...n, crates: n.crates.concat(p), spent, parent: n, dir: 'emerald:' + dir, moves: n.moves + 1, cost: n.cost + 1, since: n.since + 1 };
    }
    if (kind === 'flip') {
      if (!def.flags.arrow) return null;
      return { ...n, mods: { ...n.mods, [p]: 'arrow_' + opposite(def.flags.arrow) }, spent, parent: n, dir: 'flip:' + dir, moves: n.moves + 1, cost: n.cost + 1, since: n.since + 1 };
    }
    return null;
  }

  function attempt(withPowers, tide) {
    allowPowers = withPowers;
    const strict = tide > 0;
    const seen = new Set([key(start, strict)]);
    const traced = opts.trace ? [`${start.x},${start.y} start`] : null;

    // Straight breadth-first search dies on the crate maps: one crate on a 12×12 board is already
    // 20 000 configurations, times the hearts. So the frontier is bucketed by `presses so far plus
    // how far the terrain still has to be crossed`. The nudge only changes the order things are
    // tried in — an empty frontier is still a proof that no route exists.
    function h(n) {
      const here = ix(n.x, n.y);
      let best = Infinity;
      const at = (p) => {
        const d = fieldFor(p)[here];
        if (d >= 0 && d < best) best = d;
      };
      let owed = 0;
      for (let k = 0; k < gateHearts.length; k++) {
        if (!(n.mask & (1 << k))) { at(ix(gateHearts[k].x, gateHearts[k].y)); owed++; }
      }
      if (!n.hasKey) {
        if (chest >= 0) { at(chest); owed++; }
        if (loose >= 0) { at(loose); owed++; }
      }
      // Anything still owed has to be walked to before the exit means anything, so the exit is only
      // the target once nothing is owed. Every route visits each of these, so the minimum over the
      // ones still missing is still a lower bound — just a far better one than including the exit
      // and letting the search drift toward a door it cannot open yet.
      if (!owed) at(finishAt);
      return best === Infinity ? cols * rows + 1 : best;
    }

    const buckets = [];
    let bucket = 0;
    const enqueue = (n) => {
      const f = n.cost + WEIGHT * h(n);
      (buckets[f] || (buckets[f] = [])).push(n);
      // A good step lowers the estimate, so the best node to try next can sit in a bucket already
      // passed. Rewinding is what keeps this a search and not a walk.
      if (f < bucket) bucket = f;
    };
    enqueue(start);
    let nodes = 1;

    while (bucket < buckets.length) {
      const bin = buckets[bucket];
      if (!bin || !bin.length) { bucket++; continue; }
      const n = bin.pop();
      const dr = drift(n);                       // the water's turn, whenever it is due
      // Strict tide: once the Pom has taken `tide` presses since the current last had its way, the
      // next thing that happens is the water moving. A tick that would shift nothing is a tick
      // wasted, and the Pom keeps its pace.
      const idleTick = strict && n.since >= tide && !dr;
      const next = [];
      if (!strict || n.since < tide || idleTick) {
        for (const dir of DIR_LIST) {
          const w = walk(n, dir);
          if (w) next.push(w);
        }
        for (const dir of DIR_LIST) {
          if (canBridge) { const p = power(n, 'bridge', dir); if (p) next.push(p); }
          if (canGrow) { const p = power(n, 'emerald', dir); if (p) next.push(p); }
          if (canFlip) { const p = power(n, 'flip', dir); if (p) next.push(p); }
        }
        if (idleTick) for (const w of next) w.since = 0;
      }
      if (dr) next.push(dr);
      for (const w of next) {
        const k = key(w, strict);
        if (seen.has(k)) continue;
        seen.add(k);
        nodes++;
        if (traced && traced.length < 40) traced.push(`${w.x},${w.y} m${w.mask} k${w.hasKey ? 1 : 0} via ${w.dir}`);
        if (won(w)) {
          const t = trace(w, start);
          return { status: 'solved', moves: t.moves, path: t.path, nodes };
        }
        enqueue(w);
        if (nodes >= maxNodes) return { status: 'unknown', nodes };
      }
    }
    return { status: 'unsolvable', nodes, trace: traced };
  }

  // Least magic first: a map that can be walked without conjuring planks or Framers is the same
  // map, and the plainer route is the one worth showing an author.
  function hunt(tide) {
    const plain = attempt(false, tide);
    if (plain.status === 'solved' || (!canBridge && !canGrow && !canFlip)) return plain;
    const magic = attempt(true, tide);
    if (magic.status === 'solved') return magic;
    const nodes = plain.nodes + magic.nodes;
    if (magic.status === 'unknown' || plain.status === 'unknown') return { status: 'unknown', nodes };
    return { status: 'unsolvable', nodes, trace: magic.trace || plain.trace };
  }

  // A current is the one mechanic with a clock in it, so it gets read two ways. Strict is slower
  // than any player can step, which makes the route it finds one a player can walk. Free is more
  // generous than any player, which makes the dead end it finds a proof. `certain` says which of
  // the two answered.
  const afloat = base.some((c) => tileDef(c).flags.current);
  if (!afloat) return { ...hunt(0), certain: true };
  if (opts.tide !== undefined) return { ...hunt(opts.tide), certain: opts.tide > 0, currents: true };
  const walkable = hunt(TIDE.strict);
  if (walkable.status === 'solved') return { ...walkable, certain: true, currents: true };
  const generous = hunt(0);
  if (generous.status === 'solved') return { ...generous, certain: false, currents: true };
  if (generous.status === 'unsolvable') {
    return { status: 'unsolvable', nodes: walkable.nodes + generous.nodes, trace: generous.trace, certain: true, currents: true };
  }
  return { status: 'unknown', nodes: walkable.nodes + generous.nodes, currents: true };
}

/**
 * Walks the parent chain back into the presses and the tiles they land on. A power is named inside
 * its press (`emerald:right`), a press that shoved a Framer or a shell is flagged, and a step the
 * water took on its own is marked `drift` — it is a tile on the walk, but not a key anyone pressed.
 * A current also nudges shells nobody is riding, which changes the board but not the walk: those
 * turns are counted in `ticks` on the step before them, so a replay knows to let the water have
 * its say and the route stays a list of places the Pom stood.
 */
function trace(node, from) {
  const chain = [];
  for (let n = node; n && n !== from; n = n.parent) chain.push(n);
  chain.reverse();
  const path = [{ x: from.x, y: from.y, dir: null, pushed: false, drift: false, ticks: 0 }];
  for (const n of chain) {
    if (n.drift && n.x === n.parent.x && n.y === n.parent.y) {
      path[path.length - 1].ticks++;
      continue;
    }
    path.push({ x: n.x, y: n.y, dir: n.dir, pushed: !!n.pushed, drift: !!n.drift, ticks: 0 });
  }
  return {
    moves: path.slice(1).filter((s) => !s.drift).map((s) => s.dir),
    path,
  };
}
