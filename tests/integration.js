// End-to-end tests: they drive the real controller through the real rules, on the real shipped
// maps. Open the game with #selftest and read window.SELFTEST.

import { bfsDir, bfsSlide, creatureTileOk } from '../src/core/Path.js';
import { getTile } from '../src/core/Board.js';
import { tileDef } from '../src/config/tiles.js';
import { CREATURES } from '../src/config/creatures.js';
import { DIRS, DIR_LIST, opposite } from '../src/config/defaults.js';
import { encodeMap, decodeMap } from '../src/io/Share.js';

const results = [];
let group = 'integration';

function check(label, fn) {
  try {
    const detail = fn();
    results.push({ ok: true, group, label, detail: detail || '' });
  } catch (e) {
    results.push({ ok: false, group, label, detail: String(e && e.message ? e.message : e) });
  }
}

export async function runIntegration(F) {
  const { game, input } = F;
  const S = () => game.state;

  // ---------------------------------------------------------------- driving primitives
  function waitForRespawn(limit = 400) {
    let i = 0;
    while (S().status === 'dead' && i++ < limit) game.update(16);
    return S().status;
  }

  /** One tile, pressed through the real input buffer and the real controller gate. */
  function stepOnce(dir) {
    return pressUntilStill(dir);
  }

  function walk(dir, { allowBlocked = false } = {}) {
    waitForRespawn();
    const moved = stepOnce(dir);
    if (!moved && !allowBlocked) throw new Error(`could not step ${dir} from ${S().pom.x},${S().pom.y}`);
    return moved;
  }

  const walkAll = (dirs) => { for (const d of dirs) walk(d); };

  /** Lets the world clock run without the Pom moving. */
  function waitFrames(n) {
    for (let i = 0; i < n; i++) game.update(16);
  }

  async function playLevel(index) {
    const entry = F.manifest()[index];
    const { loadManifestEntry } = await import('../src/io/MapLoader.js');
    const { def, errors } = await loadManifestEntry(entry);
    if (errors.length) throw new Error(`${entry.file}: ${errors.join('; ')}`);
    game.loadDef(def);
    return def;
  }

  // ---------------------------------------------------------------- the bot
  /**
   * Tiles the bot will not stand on. Static creatures block, hostile ones kill, and a hostile
   * creature's next step is treated as danger too — that is what makes a greedy bot survivable.
   */
  function dangerSet() {
    const s = S();
    const out = new Set();
    for (const p of s.projectiles || []) {
      out.add(`${p.x},${p.y}`);
      const d = DIRS[p.dir];
      if (d) out.add(`${p.x + d.dx},${p.y + d.dy}`);
    }
    for (let y = 0; y < s.board.rows; y++) {
      for (let x = 0; x < s.board.cols; x++) {
        if (tileDef(getTile(s.board, x, y)).flags.damages) out.add(`${x},${y}`);
      }
    }
    for (const c of s.creatures) {
      if (c.gone || c.ballMs > 0 || c.sleeping) continue;
      const def = CREATURES[c.kind];
      if (!def) continue;
      out.add(`${c.x},${c.y}`); // even a friendly body is in the way
      if (c.dormant) continue;  // inert until the gate: it kills on contact but threatens nothing else
      const hostile = def.lethal || def.shoves || def.stare || def.ranged;
      if (!hostile) continue;
      for (const d of Object.values(DIRS)) {
        const nx = c.x + d.dx, ny = c.y + d.dy;
        if (creatureTileOk(s, nx, ny, c)) out.add(`${nx},${ny}`);
      }
      if (def.stare || def.ranged) {
        const dirs = def.rays === 'all' ? Object.keys(DIRS) : [c.facing];
        for (const dir of dirs) {
          const d = DIRS[dir];
          let x = c.x, y = c.y;
          for (let i = 0; i < (c.sight || def.sight || 8); i++) {
            x += d.dx; y += d.dy;
            if (x < 0 || y < 0 || x >= s.board.cols || y >= s.board.rows) break;
            out.add(`${x},${y}`);
          }
        }
      }
    }
    return out;
  }

  /**
   * Walks toward `target` with BFS, breaking away when it is boxed in by danger. It plans in
   * *landings*, so ice lanes are respected, and it is happy to route through anything it can
   * shove out of the way.
   */
  function botToward(target, limit = 80) {
    let moved = 0, patient = 0;
    for (let i = 0; i < limit && S().status === 'playing'; i++) {
      const s = S();
      if (s.pom.x === target.x && s.pom.y === target.y) return moved;
      const danger = dangerSet();
      const base = { avoidLiquids: true, push: true };
      // First ask for a route that keeps clear of every hostile tile; if there is none, forgive
      // creatures that have legs and will step aside.
      const dir = bfsSlide(s, s.pom, target, { ...base, avoid: danger })
        || bfsSlide(s, s.pom, target, { ...base, movable: true, avoid: danger });
      if (!dir) {
        // Boxed in. Standing still is usually better than shoving past a charger: the beasts move,
        // and the lane may open. Only after a few waits does the bot take the suicidal route.
        if (patient++ < 4) { waitFrames(12); continue; }
        const last = bfsSlide(s, s.pom, target, { ...base, movable: true });
        if (!last) return moved;
        if (stepOnce(last)) moved++;
        continue;
      }
      patient = 0;
      if (stepOnce(dir)) moved++;
    }
    return moved;
  }

  const pressLog = [];

  /** One press, and then wait for the Pom to truly come to rest — ice included. The direction is
   *  let go the moment it is standing still again, because a held key is a stream of presses and
   *  the Pom would happily step on down the corridor. */
  function pressUntilStill(dir) {
    const before = { x: S().pom.x, y: S().pom.y };
    input.pressDir(dir);
    let guard = 0, waiting = 0;
    while (guard++ < 400) {
      game.update(16);
      const s = S();
      if (s.status !== 'playing') break;
      const moved = s.pom.x !== before.x || s.pom.y !== before.y;
      if (!moved) { if (++waiting > 24) break; continue; }      // the press found nothing to do
      if (!s.pom.slide && !(s.pom.anim && s.pom.anim.active)) break;
    }
    input.releaseDir(dir);
    for (let i = 0; i < 4; i++) game.update(16);
    const moved = S().pom.x !== before.x || S().pom.y !== before.y;
    pressLog.push(`${dir} ${before.x},${before.y}->${S().pom.x},${S().pom.y}${moved ? '' : '(blocked)'}${S().status !== 'playing' ? ' [' + S().status + ']' : ''}`);
    if (pressLog.length > 40) pressLog.shift();
    return moved;
  }

  /** A scripted run of presses, with the press trail in the failure message. */
  function route(dirs, expect) {
    for (const d of dirs) pressUntilStill(d);
    if (!expect) return;
    const s = S();
    if (s.pom.x !== expect.x || s.pom.y !== expect.y) {
      throw new Error(`expected ${expect.x},${expect.y}, got ${s.pom.x},${s.pom.y} [${s.status}, ${s.lives} lives] — ${pressLog.slice(-7).join(' | ')}`);
    }
  }

  /**
   * The same greedy bot, but planning in landings rather than tiles: on ice a press carries you
   * to the end of the lane, so a route has to be written in where you stop, not where you pass.
   */
  function botSlideToward(target, limit = 60) {
    let moved = 0;
    for (let i = 0; i < limit && S().status === 'playing'; i++) {
      const s = S();
      if (s.pom.x === target.x && s.pom.y === target.y) return moved;
      const danger = dangerSet();
      const dir = bfsSlide(s, s.pom, target, { avoidLiquids: true, avoid: danger });
      if (!dir) { waitFrames(20); continue; }   // wait for the beasts to walk out of the lane
      if (pressUntilStill(dir)) moved++;
    }
    return moved;
  }

  /** The walkable step that puts the most daylight between the Pom and everything hostile. */
  function fleeDir(danger) {
    const s = S();
    let best = null, bestScore = -1;
    for (const dir of Object.keys(DIRS)) {
      const d = DIRS[dir];
      const nx = s.pom.x + d.dx, ny = s.pom.y + d.dy;
      if (nx < 0 || ny < 0 || nx >= s.board.cols || ny >= s.board.rows) continue;
      if (danger.has(`${nx},${ny}`)) continue;
      let nearest = 99;
      for (const c of s.creatures) {
        if (c.gone || c.ballMs > 0 || c.sleeping) continue;
        const def = CREATURES[c.kind];
        if (!def || !(def.lethal || def.shoves || def.stare || def.ranged)) continue;
        nearest = Math.min(nearest, Math.abs(c.x - nx) + Math.abs(c.y - ny));
      }
      if (nearest > bestScore) { bestScore = nearest; best = dir; }
    }
    return best;
  }

  /** Greedy heart → chest → finish walk. It proves the route is drivable, it is not a solver. */
  function botSolve(maxSteps = 600) {
    S().lives = 9; // a bot has no reflexes; measure routing, not dying
    let steps = 0;
    while (steps < maxSteps) {
      const status = waitForRespawn();
      if (status !== 'playing') return status;
      const s = S();
      const heart = s.hearts.find((h) => !h.taken);
      const chest = s.chest && !s.chest.taken && s.chest.open ? s.chest : null;
      const target = heart || chest || s.finish;
      const before = { x: s.pom.x, y: s.pom.y };
      botToward(target);
      if (s.pom.x === before.x && s.pom.y === before.y) return 'stuck';
      steps++;
    }
    return S().status;
  }

  // ---------------------------------------------------------------- walking
  group = 'walk';
  await playLevel(0);
  check('First Steps: the Pom can walk to the exit', () => {
    walkAll(['right', 'right', 'up', 'up']);
    const s = S();
    if (s.pom.x !== 2 || s.pom.y !== 8) throw new Error(`ended at ${s.pom.x},${s.pom.y}, wanted 2,8`);
    return `at ${s.pom.x},${s.pom.y} lives ${s.lives}`;
  });

  check('First Steps: a bot solves it start to finish', () => {
    const status = botSolve();
    if (status !== 'won') throw new Error(`status is ${status}, wanted won`);
    return `score ${S().score}, moves ${S().moves}`;
  });

  // ---------------------------------------------------------------- undo
  group = 'undo';
  await playLevel(0);
  check('undo rewinds exactly one step', () => {
    const before = { x: S().pom.x, y: S().pom.y };
    walk('right');
    if (S().pom.x === before.x) throw new Error('the step did not happen, nothing to undo');
    game.undo();
    const s = S();
    if (s.pom.x !== before.x || s.pom.y !== before.y) {
      throw new Error(`undo left the Pom at ${s.pom.x},${s.pom.y}, wanted ${before.x},${before.y}`);
    }
    return `back to ${s.pom.x},${s.pom.y}`;
  });

  check('restart puts the whole map back', () => {
    walkAll(['right', 'right', 'up']);
    game.restart();
    const s = S();
    if (s.pom.x !== s.start.x || s.pom.y !== s.start.y) throw new Error('the Pom did not go home');
    if (s.moves !== 0) throw new Error(`moves is ${s.moves} after a restart`);
    if (s.lives !== 3) throw new Error(`lives is ${s.lives} after a restart`);
    return 'fresh board';
  });

  // ---------------------------------------------------------------- hazards
  group = 'hazards';
  await playLevel(0);
  check('walking into water costs a life and puts you back at the start', () => {
    walkAll(['right', 'right', 'right', 'right']); // (4,10)
    walkAll(['up', 'up', 'up']);                    // (4,7)
    walk('up');                                     // (4,6) is water
    const s = S();
    if (s.lives !== 2) throw new Error(`lives ${s.lives}, wanted 2`);
    for (let i = 0; i < 120; i++) game.update(16);   // let the death pause run out
    if (s.status !== 'playing') throw new Error(`status ${s.status} after respawn`);
    if (s.pom.x !== s.start.x || s.pom.y !== s.start.y) throw new Error('did not return to the start');
    return 'drowned, respawned';
  });

  // ---------------------------------------------------------------- pushing
  group = 'push';
  await playLevel(2); // Crate River
  check('a scripted push opens the river crossing', () => {
    if (S().crates.length !== 4) throw new Error(`expected 4 crates, found ${S().crates.length}`);
    walkAll(['right', 'right']); // (3,1)
    walkAll(['down', 'down', 'down']); // the third one pushes a crate into the river
    const s = S();
    const t = s.board.cells[5 * s.board.cols + 3];
    if (t !== 'bridge') throw new Error(`the river tile is '${t}', wanted 'bridge'`);
    if (s.pom.x !== 3 || s.pom.y !== 4) throw new Error(`the Pom ended at ${s.pom.x},${s.pom.y}`);
    return 'the crate sank and left a footing';
  });

  check('Crate River: the scripted route reaches the far bank and a heart', () => {
    walkAll(['down', 'down', 'down']); // across to (3,7), pushing the second crate in
    walk('down');                      // (3,8)
    walkAll(['down', 'down']);         // (3,10)
    walk('right');                     // (4,10) the heart
    const s = S();
    if (s.collected !== 1) throw new Error(`collected ${s.collected} hearts, wanted 1`);
    if (s.gateOpen) throw new Error('the gate opened with a heart still on the board');
    return `hearts ${s.collected}/${s.total}, crates left ${s.crates.length}`;
  });

  // ---------------------------------------------------------------- shots
  group = 'shots';
  await playLevel(0);
  check('a magic shot balls a creature and lets you push it', () => {
    const s = S();
    const rock = s.creatures.find((c) => c.kind === 'boulder');
    if (!rock) throw new Error('no boulder on this map');
    // Line the Pom up by hand: this test is about the shot, not about routing.
    s.pom.x = rock.x - 1; s.pom.y = rock.y; s.pom.facing = 'right';
    s.shots = 2;
    game.doShot();
    if (!rock.ballMs) throw new Error('the shot did not ball the creature');
    if (s.shots !== 1) throw new Error(`shots left ${s.shots}, wanted 1`);
    const bx = rock.x;
    walk('right');
    if (rock.x === bx) throw new Error('the ball did not move');
    game.doShot();
    if (!rock.gone) throw new Error('the second shot did not knock it away');
    return `balled, pushed to ${rock.x},${rock.y}, then knocked off the board`;
  });

  // ---------------------------------------------------------------- objectives
  group = 'objectives';
  await playLevel(5); // The Last Heart
  check('The Last Heart: the exit stays shut until every heart is taken', () => {
    const s = S();
    if (s.total < 2) throw new Error(`only ${s.total} hearts on the map`);
    if (s.gateOpen) throw new Error('the gate starts open');
    if (s.hasKey) throw new Error('the key starts collected');
    return `${s.total} hearts, a chest and ${s.creatures.length} creatures`;
  });

  check('The Last Heart: a bot clears every heart, takes the key and wins', () => {
    const status = botSolve();
    const s = S();
    if (status !== 'won') {
      throw new Error(`status ${status}; hearts ${s.collected}/${s.total}, key ${s.hasKey}, lives ${s.lives}`);
    }
    return `score ${s.score}, moves ${s.moves}, lives left ${s.lives}`;
  });

  // ---------------------------------------------------------------- currents and eggs
  group = 'currents';
  await playLevel(6); // The Egg Run
  check('The Egg Run: shoving an egg into the current boards it', () => {
    walk('up');                      // (0,1)
    walkAll(['right', 'right', 'right', 'right']); // (4,1), the heart
    walk('down');                    // pushes the egg into the river and clammers on
    const s = S();
    if (s.pom.egg == null) throw new Error(`the Pom is not riding (at ${s.pom.x},${s.pom.y}, lives ${s.lives})`);
    if (s.status !== 'playing') throw new Error(`status ${s.status}`);
    return `afloat at ${s.pom.x},${s.pom.y}`;
  });

  check('The Egg Run: the current carries the Pom to the far bank', () => {
    waitFrames(260);                 // ~4 s of river
    const s = S();
    if (s.pom.y !== 3) throw new Error(`the Pom ended at ${s.pom.x},${s.pom.y}`);
    if (s.pom.x !== 11) throw new Error(`drifted to ${s.pom.x}, expected the far edge at 11`);
    if (s.status !== 'playing') throw new Error(`status ${s.status}`);
    return `floated to ${s.pom.x},${s.pom.y}`;
  });

  check('The Egg Run: paddle ashore and finish the level', () => {
    walk('down');                    // (11,4), still afloat
    walk('down');                    // (11,5), ashore
    const s = S();
    if (s.pom.egg !== null) throw new Error('the Pom never got off the egg');
    if (s.eggs[0].y !== 4) throw new Error(`the shell ended at ${s.eggs[0].x},${s.eggs[0].y}`);
    const status = botSolve();
    if (status !== 'won') throw new Error(`status ${status}; hearts ${s.collected}/${s.total}, lives ${s.lives}`);
    return `crossed on an egg and won with ${s.moves} moves`;
  });

  // ---------------------------------------------------------------- turn mode
  group = 'turn';
  await playLevel(7); // Slow Walk
  check('Slow Walk: nothing moves until the Pom does', () => {
    const s = S();
    if (s.mode !== 'turn') throw new Error(`mode is '${s.mode}'`);
    const c = s.creatures.find((x) => x.kind === 'charger');
    waitFrames(90);                  // 1.5 s of real time
    if (c.x !== 8 || c.y !== 6) throw new Error(`the charger wandered to ${c.x},${c.y} on its own`);
    return 'the board held still';
  });

  check('Slow Walk: one Pom step answers with exactly one creature step', () => {
    const c = S().creatures.find((x) => x.kind === 'charger');
    const before = { x: c.x, y: c.y };
    walk('right');
    const moved = Math.abs(c.x - before.x) + Math.abs(c.y - before.y);
    if (moved !== 1) throw new Error(`the charger moved ${moved} tiles, expected 1`);
    return `charger now at ${c.x},${c.y}`;
  });

  // ---------------------------------------------------------------- the turning tide
  group = 'tide';
  await playLevel(9); // The Turning Tide
  check('The Turning Tide: the river cannot be crossed on foot', () => {
    const s = S();
    if (s.eggs.length !== 1) throw new Error(`${s.eggs.length} eggs on the map`);
    walkAll(['down', 'down']);                       // straight into the water
    if (s.lives >= 3) throw new Error('walking into a current was free');
    waitForRespawn();
    return `cost a life at ${s.pom.x},${s.pom.y}`;
  });

  check('The Turning Tide: the tide carries a rider the whole way round', () => {
    const s = S();
    botToward({ x: 4, y: 1 });                 // the first heart
    botToward({ x: 9, y: 1 });                 // the second
    walkAll(['left', 'left', 'left', 'left']);   // back along the north bank to (5,1)
    if (s.eggs[0].x !== 5 || s.eggs[0].y !== 2) throw new Error(`the shell moved to ${s.eggs[0].x},${s.eggs[0].y}`);
    walk('down');                              // shove it into the river and clamber on
    if (s.pom.egg == null) throw new Error(`never boarded (at ${s.pom.x},${s.pom.y}, lives ${s.lives})`);
    waitFrames(150);                           // let the eastward band reach the far side
    walk('down'); walk('down');                // across both bands
    waitFrames(230);                           // the westward band carries you back
    walk('down');                              // step ashore
    if (s.pom.egg !== null) throw new Error('still riding on dry land');
    if (s.pom.x !== 0 || s.pom.y !== 6) throw new Error(`ashore at ${s.pom.x},${s.pom.y}, expected 0,6`);
    return `landed at ${s.pom.x},${s.pom.y} with the shell waiting at ${s.eggs[0].x},${s.eggs[0].y}`;
  });

  check('The Turning Tide: the far bank, the key, and a ride home to the island', () => {
    const s = S();
    botToward({ x: 10, y: 10 });               // the last heart opens the gate and the box
    botToward({ x: 7, y: 9 });                 // the jewel box
    if (!s.hasKey) throw new Error(`no key: hearts ${s.collected}/${s.total}, lives ${s.lives}`);
    botToward({ x: 0, y: 6 });
    walk('up');                                // back aboard
    if (s.pom.egg == null) throw new Error(`the shell had drifted away (${s.eggs[0].x},${s.eggs[0].y})`);
    walk('up');                                // into the eastward band
    waitFrames(170);                           // and drift until the water runs out
    if (s.status !== 'won') {
      throw new Error(`status ${s.status} at ${s.pom.x},${s.pom.y}, hearts ${s.collected}/${s.total}, lives ${s.lives}`);
    }
    return `beached on the exit at ${s.pom.x},${s.pom.y} for ${s.score} points`;
  });

  // ---------------------------------------------------------------- whistle fields
  group = 'fields';
  await playLevel(8); // The Whistle Fields
  check('The Whistle Fields: the arrow wall refuses the way south', () => {
    const s = S();
    s.lives = 9;                          // this check is about routing, not survival
    walkAll(['down', 'down', 'down', 'right', 'right']);   // (0,2) -> (2,5), just north of the wall
    if (s.pom.x !== 2 || s.pom.y !== 5) throw new Error(`the walk went wrong, ended at ${s.pom.x},${s.pom.y}`);
    walk('down', { allowBlocked: true });
    if (s.pom.y !== 5) throw new Error(`walked through an arrow to ${s.pom.x},${s.pom.y}`);
    return 'the wall held at 2,5';
  });

  check('The Whistle Fields: the flip power turns an arrow around', () => {
    const s = S();
    walkAll(['right', 'right', 'right', 'right', 'right', 'right', 'right', 'right']);  // (2,5) -> (10,5)
    walkAll(['down', 'down']);                                                          // round the east end to (10,7)
    walkAll(['left', 'left', 'left', 'left', 'left']);                                  // (5,7), the power framer
    if (!s.inventory.length) throw new Error('the power framer was not picked up');
    walk('down'); walk('up');                                                           // stand under the arrow, facing it
    game.doPower();
    if (getTile(s.board, 5, 6) !== 'arrow_down') throw new Error(`(5,6) is still '${getTile(s.board, 5, 6)}'`);
    walkAll(['right', 'right', 'right', 'right', 'right']);                             // back to the gap
    walkAll(['up', 'up']);                                                              // (10,5)
    walkAll(['left', 'left', 'left', 'left', 'left']);                                  // (5,5), north of the flipped tile
    walk('down');                                                                       // and straight through it
    if (s.pom.x !== 5 || s.pom.y !== 6) throw new Error(`still blocked at ${s.pom.x},${s.pom.y}`);
    return 'flipped an arrow and walked through it';
  });

  // ---------------------------------------------------------------- the slipway
  group = 'slipway';
  // The whole level is one chain of landings: press, glide, come to rest, press again.
  const SLIPWAY = {
    toFramer: ['right', 'down', 'down', 'right', 'down', 'down', 'left', 'down', 'down', 'left', 'down'],
    toShore: ['right', 'down', 'left', 'down', 'down', 'right'],  // (5,8) -> the box -> the last lane
  };
  await playLevel(10); // The Slipway
  check('The Slipway: one press and the lane does the rest', () => {
    const s = S();
    s.lives = 9;
    if (s.total !== 3) throw new Error(`${s.total} hearts, expected 3`);
    pressUntilStill('right');
    if (s.pom.x !== 5 || s.pom.y !== 1) throw new Error(`the lane put the Pom at ${s.pom.x},${s.pom.y}, expected 5,1`);
    if (s.collected !== 1) throw new Error(`the heart in the lane was left behind (${s.collected}/3)`);
    return `one press slid it the length of the lane and grabbed a heart in passing`;
  });

  check('The Slipway: the whole level is a chain of landings', () => {
    const s = S();
    botSlideToward({ x: 5, y: 8 });
    if (s.pom.x !== 5 || s.pom.y !== 8) throw new Error(`stuck at ${s.pom.x},${s.pom.y}, hearts ${s.collected}/3, lives ${s.lives}`);
    if (s.collected !== 3) throw new Error(`hearts ${s.collected}/3`);
    if (!s.inventory.includes('emerald')) throw new Error(`no emerald from the framer: [${s.inventory}]`);
    return `${s.moves} presses of ice got it to the power framer`;
  });

  check('The Slipway: an emerald shoved into open water becomes a footing', () => {
    const s = S();
    route(SLIPWAY.toShore, { x: 2, y: 11 });
    if (!s.hasKey) throw new Error(`the box at 6,8 did not yield a key (hearts ${s.collected}/3)`);
    game.doPower();
    if (!s.crates.some((c) => c.x === 3 && c.y === 11)) throw new Error(`no crate at 3,11 (${s.crates.map((c) => c.x + ',' + c.y)})`);
    pressUntilStill('right');                        // shove it into the channel
    if (getTile(s.board, 4, 11) !== 'bridge') throw new Error(`(4,11) is still '${getTile(s.board, 4, 11)}'`);
    if (s.pom.x !== 3 || s.pom.y !== 11) throw new Error(`the push ended at ${s.pom.x},${s.pom.y}`);
    pressUntilStill('right');                        // a bridge gives you footing, so it stops there
    if (s.pom.x !== 4 || s.pom.y !== 11) throw new Error(`stepping off gave ${s.pom.x},${s.pom.y}`);
    pressUntilStill('right');                        // and the lane beyond it runs to the exit
    if (s.status !== 'won') throw new Error(`status ${s.status} at ${s.pom.x},${s.pom.y}`);
    return `sank the crate, walked over it and rode the last lane out for ${s.score} points`;
  });

  check('The Slipway: the same lane without a crate is just cold water', () => {
    game.restart();
    route([...SLIPWAY.toFramer, ...SLIPWAY.toShore], { x: 2, y: 11 });
    route(['right'], { x: 3, y: 11 });
    const lives = S().lives;
    pressUntilStill('right');
    const s = S();
    if (s.lives >= lives) throw new Error(`the channel let the Pom walk right over (${pressLog.slice(-4).join(' | ')})`);
    if (s.status === 'won') throw new Error('somehow won without the crate');
    return `the channel at 4,11 cost a life exactly as designed`;
  });

  check('The Slipway: grass is a wall to beasts and a doormat to Pom', () => {
    game.restart();
    waitFrames(240);                                 // a good long while of them trying to get out
    for (const c of S().creatures) {
      if (c.y !== 1 || c.x < 7) throw new Error(`${c.kind} crossed the grass to ${c.x},${c.y}`);
    }
    route(['right', 'down', 'down', 'right', 'up'], { x: 10, y: 2 });
    const s = S();
    if (getTile(s.board, 10, 2) !== 'grass') throw new Error(`(10,2) is '${getTile(s.board, 10, 2)}'`);
    if (s.shots !== 0) throw new Error(`it took shots (${s.shots}) without going into the pen`);
    return `two beasts paced their grass border while the Pom stood on it at 10,2`;
  });

  // ---------------------------------------------------------------- the guard room
  group = 'guard room';
  await playLevel(11); // The Guard Room
  check('The Guard Room: the wall is lava and the door only opens one way', () => {
    const s = S();
    s.lives = 9;
    if (s.total !== 3) throw new Error(`${s.total} hearts, expected 3`);
    botToward({ x: 4, y: 4 });
    if (s.pom.x !== 4 || s.pom.y !== 4) throw new Error(`could not reach the door at 4,4 (${s.pom.x},${s.pom.y})`);
    if (stepOnce('right')) throw new Error('walked straight through a one-way arrow');
    if (s.pom.x !== 4) throw new Error(`the arrow let the Pom through to ${s.pom.x},${s.pom.y}`);
    botToward({ x: 4, y: 7 });
    const lives = s.lives;
    stepOnce('right');
    if (s.lives >= lives) throw new Error('stepped onto lava for free');
    return `the arrow turned it back at 4,4 and the lava took a life at 5,7`;
  });

  check('The Guard Room: one bridge buys one crossing', () => {
    const s = S();
    waitForRespawn();
    botToward({ x: 3, y: 9 });
    if (!s.inventory.includes('bridge')) throw new Error(`no bridge at the framer: [${s.inventory}]`);
    botToward({ x: 3, y: 7 });
    walk('right');                                     // up to the wall, facing into it
    game.doPower();
    if (getTile(s.board, 5, 7) !== 'bridge') throw new Error(`(5,7) is '${getTile(s.board, 5, 7)}'`);
    walk('right');
    walk('right');
    if (s.pom.x !== 6 || s.pom.y !== 7) throw new Error(`the crossing ended at ${s.pom.x},${s.pom.y}`);
    if (getTile(s.board, 6, 6) !== 'lava' || getTile(s.board, 6, 8) !== 'lava') throw new Error('the far face was open in more than one place');
    return `one framer, one span of bridge, through the only hole in the far face`;
  });

  check('The Guard Room: the far bank, the box, and the way home', () => {
    const s = S();
    for (const h of s.hearts.filter((h) => !h.shot && !h.taken)) botToward({ x: h.x, y: h.y });
    if (s.collected !== 3) throw new Error(`hearts ${s.collected}/3 after the sweep, stuck at ${s.pom.x},${s.pom.y}`);
    botToward({ x: 8, y: 5 }, 140);
    if (!s.hasKey) throw new Error(`the box at 8,5 did not yield a key (Pom at ${s.pom.x},${s.pom.y}, ${s.lives} lives)`);
    botToward({ x: 6, y: 4 });
    walk('left');                                      // the door, the only way it opens
    if (s.pom.x !== 5 || s.pom.y !== 4) throw new Error(`the arrow left it at ${s.pom.x},${s.pom.y}`);
    walk('left');
    if (s.pom.x !== 4 || s.pom.y !== 4) throw new Error(`came out on the near bank at ${s.pom.x},${s.pom.y}`);
    botToward({ x: 1, y: 11 });
    if (s.status !== 'won') throw new Error(`status ${s.status} at ${s.pom.x},${s.pom.y}, hearts ${s.collected}/3, key ${s.hasKey}`);
    return `cleared the gate, took the key and came home through the door for ${s.score} points`;
  });

  // ---------------------------------------------------------------- two currents
  group = 'two currents';
  await playLevel(12);                                 // Upstream, Downstream
  check('Upstream, Downstream: the grass shore is a fence the beasts will not cross', () => {
    const s = S();
    s.lives = 9;
    route(['up', 'up', 'up', 'up', 'up', 'up', 'up'], { x: 1, y: 3 });
    if (getTile(s.board, 1, 3) !== 'grass') throw new Error(`(1,3) is '${getTile(s.board, 1, 3)}'`);
    waitFrames(90);                                    // let them pace for a second and a half
    for (const c of s.creatures) {
      if (c.gone) continue;
      if (getTile(s.board, c.x, c.y) === 'grass') throw new Error(`${c.kind} stood on grass at ${c.x},${c.y}`);
      if (c.y > 3 && c.x < 8) throw new Error(`${c.kind} left the top bank for ${c.x},${c.y}`);
    }
    return `the Pom walked its grass shore while ${s.creatures.length} beasts kept off it`;
  });

  check('Upstream, Downstream: one shell, two currents, one crossing', () => {
    const s = S();
    s.lives = 9;
    botToward({ x: 2, y: 10 });
    if (s.pom.x !== 2 || s.pom.y !== 10) throw new Error(`could not line up behind the egg (${s.pom.x},${s.pom.y})`);
    stepOnce('up');                                    // shove the shell into the north current, aboard
    if (s.pom.egg == null) throw new Error('the step did not put the Pom in the shell');
    waitFrames(150);
    if (s.pom.x !== 2 || s.pom.y !== 3) throw new Error(`the north current landed it at ${s.pom.x},${s.pom.y}`);
    if (s.pom.egg != null) throw new Error('it did not step ashore at the top of the current');
    botToward({ x: 5, y: 3 });                         // a second shell is floating in the basin
    stepOnce('down');                                  // step aboard it from the shore
    if (s.pom.egg == null) throw new Error(`stepping onto the shell failed at ${s.pom.x},${s.pom.y}`);
    stepOnce('right');                                 // one stroke, into the south current
    waitFrames(150);
    if (s.pom.x !== 6 || s.pom.y !== 9) throw new Error(`the south current left it at ${s.pom.x},${s.pom.y}`);
    if (s.lives !== 9) throw new Error(`the crossing cost ${9 - s.lives} lives it should not have`);
    return 'up the north current, paddled across, down the south one';
  });

  check('Upstream, Downstream: the key, the last heart, and four seconds of blast', () => {
    const s = S();
    s.lives = 9;
    botToward({ x: 4, y: 10 });                        // the free heart on the starting bank
    botToward({ x: 7, y: 9 });                         // the first blast framer
    botToward({ x: 8, y: 9 });                         // and the second: two blasts, two crossings
    if (s.inventory.filter((k) => k === 'blast').length !== 2) throw new Error(`blasts: [${s.inventory}]`);
    botToward({ x: 9, y: 4 });                         // the key
    if (!s.hasKey) throw new Error(`the key at 9,4 did not come loose (Pom at ${s.pom.x},${s.pom.y}, ${s.lives} lives, ${s.status})`);
    botToward({ x: 9, y: 6 });                         // and a heart, on the way back down
    if (s.collected !== 2) throw new Error(`${s.collected}/2 hearts before the crossing`);
    botToward({ x: 3, y: 10 });                        // the last shell on the starting bank
    stepOnce('up'); waitFrames(150);                   // north again
    if (s.pom.x !== 3 || s.pom.y !== 3) throw new Error(`the north current left it at ${s.pom.x},${s.pom.y}`);
    botToward({ x: 2, y: 1 });                         // the last heart: the gate opens behind it
    if (!s.gateOpen) throw new Error(`gate still shut at ${s.collected}/${s.total} hearts`);
    const woke = s.creatures.filter((c) => !c.dormant && !c.gone).map((c) => c.kind);
    if (!woke.includes('skull')) throw new Error(`the skull slept on: ${woke}`);
    game.doPower();                                        // first blast: the ride home is clear water
    if (s.creatures.some((c) => !c.gone)) throw new Error('the first blast left something on the board');
    const shell = s.eggs.find((e) => e.y === 4 && e.x >= 4 && e.x <= 5);  // a shell still in the basin
    if (!shell) throw new Error('every shell in the basin has been used up');
    botToward({ x: shell.x, y: 3 });                       // the shore above it
    stepOnce('down');                                      // step aboard
    for (let x = s.pom.x; x < 7; x++) stepOnce('right');   // paddle past the shell the first trip beached
    waitFrames(150);                                       // and the current carries the Pom home
    if (s.pom.x !== 7 || s.pom.y !== 9) throw new Error(`the return trip ended at ${s.pom.x},${s.pom.y} with ${s.lives} lives, ${s.status}`);
    game.doPower();                                        // second blast: four seconds to the gate
    botToward({ x: 10, y: 10 });
    if (s.status !== 'won') {
      throw new Error(`status ${s.status} at ${s.pom.x},${s.pom.y}: hearts ${s.collected}/${s.total}, key ${s.hasKey}, lives ${s.lives}`);
    }
    return `two blasts bought ${s.moves} moves of clear water and ${s.score} points`;
  });

  // ---------------------------------------------------------------- the ice mill
  group = 'ice mill';
  await playLevel(13);                                  // The Ice Mill
  check('The Ice Mill opens with its one-line tip on screen', () => {
    const toast = document.getElementById('toast');
    if (!toast.classList.contains('show')) throw new Error('the tip never appeared');
    if (!/bridge the race/i.test(toast.textContent)) throw new Error(`the toast says: '${toast.textContent}'`);
    if (!toast.classList.contains('wide')) throw new Error('a long tip was not allowed to wrap');
    return `${toast.textContent.length} characters of tip: '${toast.textContent.slice(0, 34)}…'`;
  });

  check('The Ice Mill: two crates dam the race', () => {
    const s = S();
    s.lives = 9;
    botToward({ x: 2, y: 9 });                          // the blast framer, on the way
    botToward({ x: 3, y: 5 });                          // behind the near crate
    if (s.pom.x !== 3 || s.pom.y !== 5) throw new Error(`could not line up at (3,5): ${s.pom.x},${s.pom.y}`);
    stepOnce('right');
    stepOnce('right');                                  // the crate goes into the current and stays as a bridge
    if (getTile(s.board, 6, 5) !== 'bridge') throw new Error(`(6,5) is '${getTile(s.board, 6, 5)}'`);
    if (s.crates.length !== 1) throw new Error(`${s.crates.length} crates left after the first crossing`);
    botToward({ x: 3, y: 7 });
    stepOnce('up');                                     // the second crate steps into the lane
    if (!s.crates.some((c) => c.x === 3 && c.y === 5)) throw new Error(`crates: ${s.crates.map((c) => `${c.x},${c.y}`)}`);
    botToward({ x: 2, y: 5 });
    for (let i = 0; i < 4; i++) stepOnce('right');      // and the length of the race
    if (getTile(s.board, 7, 5) !== 'bridge') throw new Error(`(7,5) is '${getTile(s.board, 7, 5)}'`);
    if (s.crates.length) throw new Error('a crate is still sitting on the board');
    game.doPower();                                     // the far bank has a charger in its lane: four seconds of it
    if (s.creatures.some((c) => !c.gone && !CREATURES[c.kind].shotImmune)) {
      throw new Error(`the blast left ${s.creatures.filter((c) => !c.gone && !CREATURES[c.kind].shotImmune).map((c) => c.kind)} walking`);
    }
    stepOnce('right');
    stepOnce('right');                                  // walk the dam while the bank is clear
    if (s.pom.x !== 8 || s.pom.y !== 5) throw new Error(`the dam walk ended at ${s.pom.x},${s.pom.y}`);
    if (s.lives !== 9) throw new Error(`the crossing cost ${9 - s.lives} lives`);
    return 'two crates sunk, two bridges raised, one dry crossing';
  });

  check('The Ice Mill: three hearts, the jewel box and the warden at the gate', () => {
    const s = S();
    s.lives = 9;
    botToward({ x: 5, y: 4 });                          // the heart on the near bank, above the race
    if (s.collected !== 2) throw new Error(`${s.collected}/${s.total} hearts after the near bank`);
    botToward({ x: 10, y: 3 });                          // the second framer, on the far bank
    botToward({ x: 10, y: 1 });                         // the last heart: the gate opens behind it
    if (!s.gateOpen) throw new Error(`gate shut at ${s.collected}/${s.total}`);
    if (!s.chest.open) throw new Error('the jewel box stayed locked with the gate open');
    game.doPower();                                     // four seconds on the far bank, warden aside
    route(['down', 'down', 'down', 'down', 'down', 'down'], { x: 10, y: 7 });   // straight down to the box
    if (!s.hasKey) throw new Error(`no key: Pom at ${s.pom.x},${s.pom.y}, chest ${s.chest.open}`);
    botToward({ x: 10, y: 10 });
    if (s.status !== 'won') {
      throw new Error(`status ${s.status} at ${s.pom.x},${s.pom.y}: hearts ${s.collected}/${s.total}, key ${s.hasKey}, lives ${s.lives}`);
    }
    return `dammed, gated and keyed for ${s.score} points in ${s.moves} moves`;
  });

  await playLevel(13);                                  // fresh: the race is open water again
  check('The Ice Mill: the shell is the other way over', () => {
    const s = S();
    s.lives = 9;
    botToward({ x: 4, y: 6 });                          // dry floor west of the shell
    if (s.pom.x !== 4 || s.pom.y !== 6) throw new Error(`could not line up at (4,6): ${s.pom.x},${s.pom.y}`);
    stepOnce('right');                                  // shove it into the race and climb in
    if (s.pom.egg == null) throw new Error('the step did not put the Pom in the shell');
    waitFrames(150);                                    // the mill takes it south, four tiles
    if (s.pom.y < 9) throw new Error(`the race only carried it to ${s.pom.x},${s.pom.y}`);
    if (s.pom.x !== 6) throw new Error(`the race drifted it sideways to ${s.pom.x},${s.pom.y}`);
    stepOnce('right');                                  // one stroke across the pool
    stepOnce('right');                                  // and ashore on the far bank
    if (s.pom.x !== 8 || s.pom.y !== 10) throw new Error(`the ride ended at ${s.pom.x},${s.pom.y}`);
    if (s.pom.egg != null) throw new Error('the Pom came ashore still wearing the shell');
    if (s.lives !== 9) throw new Error(`the ride cost ${9 - s.lives} lives`);
    return 'no crates moved: in the shell at 6,6, out again at 8,10';
  });

  // ---------------------------------------------------------------- the hollow wood
  group = 'hollow wood';
  await playLevel(14);                                  // The Hollow Wood
  check('The Hollow Wood: the grass lane is the only seam between the halves', () => {
    const s = S();
    const reach = (blockLane) => {
      const seen = new Set(['1,1']);
      const q = [{ x: 1, y: 1 }];
      while (q.length) {
        const { x, y } = q.pop();
        for (const d of Object.values(DIRS)) {
          const nx = x + d.dx, ny = y + d.dy;
          if (nx < 1 || ny < 1 || nx > 10 || ny > 10) continue;
          if (tileDef(getTile(s.board, nx, ny)).flags.solid) continue;
          if (blockLane && ny === 6) continue;
          if (seen.has(`${nx},${ny}`)) continue;
          seen.add(`${nx},${ny}`);
          q.push({ x: nx, y: ny });
        }
      }
      return seen;
    };
    if (!reach(false).has('9,3')) throw new Error('the lane does not even join the two halves');
    if (reach(true).has('9,3')) throw new Error('something besides the lane joins the two halves');
    return `the wood is cut in two by one row of grass`;
  });

  check('The Hollow Wood: the warden owns the open lane', () => {
    const s = S();
    s.lives = 9;
    s.crates = [];                                        // take away the one thing that stops a sword
    botToward({ x: 1, y: 5 });
    if (s.pom.x !== 1 || s.pom.y !== 5) throw new Error(`could not reach the west mouth: ${s.pom.x},${s.pom.y}`);
    stepOnce('down');                                     // onto the grass
    if (s.pom.y !== 6) throw new Error(`the step down did not land: ${s.pom.x},${s.pom.y}`);
    const before = s.lives;
    for (let i = 0; i < 6 && s.lives === before && s.status !== 'gameover'; i++) stepOnce('right');
    waitFrames(40);
    if (s.lives === before) throw new Error('six tiles of bare lane and not one sword landed');
    return `the lane took ${before - s.lives} lives with nothing in front of the Pom`;
  });

  await playLevel(14);                                    // fresh: the crate is back on the grass
  check('The Hollow Wood: a crate in front of you stops the sword', () => {
    const s = S();
    s.lives = 9;
    if (!s.crates.some((c) => c.x === 3 && c.y === 6)) throw new Error(`the crate starts at ${s.crates.map((c) => `${c.x},${c.y}`)}`);
    botToward({ x: 1, y: 5 });
    stepOnce('down');                                     // onto the lane, west of the crate
    if (s.pom.x !== 1 || s.pom.y !== 6) throw new Error(`the step down landed at ${s.pom.x},${s.pom.y}`);
    for (let i = 0; i < 6; i++) stepOnce('right');       // shove it six tiles down the firing lane
    waitFrames(60);                                       // a few swords, every one of them breaking on it
    if (s.lives !== 9) throw new Error(`the lane cost ${9 - s.lives} lives even behind a crate`);
    stepOnce('down');                                     // and out of the seam into the south
    if (s.pom.y !== 7) throw new Error(`the crossing ended at ${s.pom.x},${s.pom.y}`);
    if (!s.crates.some((c) => c.x === 8 && c.y === 6)) throw new Error(`the crate was left at ${s.crates.map((c) => `${c.x},${c.y}`)}`);
    return 'six tiles of lane behind a crate, and it is still standing there';
  });

  check('The Hollow Wood: the key, the four hearts and the skull that wakes for them', () => {
    const s = S();
    s.lives = 9;
    botToward({ x: 8, y: 9 });                          // the heart by the seam
    botToward({ x: 1, y: 10 });                         // and the one in the far south-west
    if (s.collected !== 2) throw new Error(`${s.collected}/4 hearts after the south room`);
    if (s.chest.open) throw new Error('the jewel box opened before the gate did');
    botToward({ x: 7, y: 7 });
    route(['up'], { x: 7, y: 6 });                      // back onto the lane
    route(['up'], { x: 7, y: 5 });                      // and into the wood's east half
    botToward({ x: 10, y: 1 });                         // the heart in the north-east corner
    if (s.collected !== 3) throw new Error(`${s.collected}/4 hearts after the east room`);
    botToward({ x: 7, y: 5 });
    route(['down', 'left', 'left'], { x: 5, y: 6 });    // west along the lane to the copse door
    route(['up', 'up'], { x: 5, y: 4 });                // inside the hollow wood: the last heart
    if (!s.gateOpen) throw new Error(`gate shut at ${s.collected}/${s.total}`);
    if (!s.chest.open) throw new Error('the jewel box stayed locked with the gate open');
    if (s.creatures.some((c) => c.kind === 'skull' && c.dormant)) throw new Error('the skull slept through the gate');
    route(['down', 'down'], { x: 5, y: 6 });            // back out along the lane
    route(['right', 'right'], { x: 7, y: 6 });          // east, with the crate taking the swords
    route(['down', 'down'], { x: 7, y: 8 });            // and down into the south
    botToward({ x: 2, y: 9 });                          // the jewel box
    if (!s.hasKey) throw new Error(`no key: Pom at ${s.pom.x},${s.pom.y}, lives ${s.lives}`);
    botToward({ x: 10, y: 10 });                        // east, one-way arrow, and through the gate
    if (s.status !== 'won') {
      throw new Error(`status ${s.status} at ${s.pom.x},${s.pom.y}: hearts ${s.collected}/${s.total}, key ${s.hasKey}, lives ${s.lives}`);
    }
    return `shielded, gated and keyed for ${s.score} points in ${s.moves} moves`;
  });

  // ---------------------------------------------------------------- progression
  group = 'progression';
  const settle = () => new Promise((r) => setTimeout(r, 250));

  await F.playIndex(F.manifest().length - 1);             // the last shipped map
  check('clearing the last level offers the list, a replay and the editor', () => {
    F.hud.setStatus('won');
    if (F.hud.el.overlayPrimary.textContent !== 'Finish the set') {
      throw new Error(`the win button says '${F.hud.el.overlayPrimary.textContent}' on the last map`);
    }
    F.hud.el.overlayPrimary.click();                     // "Finish the set" with nothing after it
    if (F.hud.status !== 'finished') throw new Error(`status is '${F.hud.status}'`);
    const title = document.getElementById('overlayTitle').textContent;
    if (!/last one/i.test(title)) throw new Error(`the overlay says '${title}'`);
    const labels = [F.hud.el.overlayPrimary, F.hud.el.overlaySecondary, F.hud.el.overlayThird]
      .map((b) => b.textContent);
    if (!/Level select/.test(labels[0]) || !/Replay/.test(labels[1]) || !/Editor/.test(labels[2])) {
      throw new Error(`the buttons read ${labels.join(' / ')}`);
    }
    F.hud.el.overlayThird.click();                       // "Editor"
    if (!document.getElementById('screen-editor').classList.contains('is-active')) {
      throw new Error('the editor did not open');
    }
    return `the run ends on a tally card: ${labels.join(' / ')}`;
  });

  check('the tally card survives a pause, and its replay replays', () => {
    F.hud.setStatus('finished');
    game.togglePause();                                  // P on a run that is already over
    if (F.hud.status !== 'finished') throw new Error(`pausing the tally card gave '${F.hud.status}'`);
    const last = F.manifest().length - 1;
    F.hud.el.overlaySecondary.click();                   // "Replay <last level>"
    if (S().name !== F.manifest()[last].name) throw new Error(`replaying opened '${S().name}'`);
    if (S().moves !== 0 || S().status !== 'playing') throw new Error('the replay did not start clean');
    if (!document.getElementById('overlay').hidden) throw new Error('the card is still in the way');
    return `back to '${S().name}' at move 0`;
  });

  await F.playIndex(0);
  check('that button is not left wired to the editor for later wins', () => {
    F.hud.setStatus('won');
    F.hud.el.overlayPrimary.click();                     // "Next level" on the first map
    if (document.getElementById('screen-editor').classList.contains('is-active')) {
      throw new Error('a stale handler jumped back to the editor');
    }
    if (!document.getElementById('screen-play').classList.contains('is-active')) {
      throw new Error('the next level never opened');
    }
    return 'the win button advances again';
  });

  await settle();
  check('and it really lands on the second map', () => {
    const want = F.manifest()[1].name;
    if (S().name !== want) throw new Error(`playing '${S().name}', expected '${want}'`);
    return `now on '${want}'`;
  });

  check('switching tabs puts the level down for you', () => {
    if (S().status !== 'playing') throw new Error(`status is '${S().status}'`);
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden');
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    try {
      document.dispatchEvent(new Event('visibilitychange'));
      if (!game.paused) throw new Error('the board was still running while hidden');
      const title = document.getElementById('overlayTitle').textContent;
      if (!/paused/i.test(title)) throw new Error(`the overlay says '${title}'`);
      game.togglePause();                               // P picks it back up
      if (game.paused) throw new Error('it would not un-pause');
    } finally {
      Object.defineProperty(document, 'hidden', desc);
    }
    return 'hidden means paused, and it resumes';
  });

  await F.refreshLevels();
  check('the level list tallies what you have cleared', () => {
    const cards = [...document.querySelectorAll('.level-card')];
    const withBest = cards.filter((c) => c.querySelector('.best').textContent.trim()).length;
    const text = document.getElementById('levelProgress').textContent;
    const m = /^(\d+) of (\d+) cleared$/.exec(text);
    if (!m) throw new Error(`the tally reads '${text}'`);
    if (+m[1] !== withBest) throw new Error(`the tally says ${m[1]}, but ${withBest} cards show a best score`);
    if (+m[2] !== F.manifest().length) throw new Error(`the tally counts ${m[2]} levels, the manifest has ${F.manifest().length}`);
    return `${m[1]} of ${m[2]} cleared, ${cards.length} cards painted`;
  });

  // ---------------------------------------------------------------- the cards at the end of a run
  group = 'end of run';
  const card = () => ({
    title: document.getElementById('overlayTitle').textContent,
    body: document.getElementById('overlayBody').textContent,
    labels: [F.hud.el.overlayPrimary, F.hud.el.overlaySecondary, F.hud.el.overlayThird]
      .map((b) => (b.hidden ? null : b.textContent)),
    shown: !document.getElementById('overlay').hidden,
  });
  const press = (i) => {
    const el = [F.hud.el.overlayPrimary, F.hud.el.overlaySecondary, F.hud.el.overlayThird][i];
    pressLog.push(`${el.id}='${el.textContent}' hud=${F.hud.status}`);
    el.click();
  };
  const onScreen = (name) => document.getElementById(`screen-${name}`).classList.contains('is-active');
  /**
   * The Pom stands on the gate a few frames before the win event lands, so `botSolve` can return
   * 'won' while the card is still on its way. Wait for the card to be up and to agree with the
   * state before pressing anything.
   */
  const settleCard = () => {
    for (let i = 0; i < 60; i++) {
      if (!document.getElementById('overlay').hidden && F.hud.status === S().status) break;
      waitFrames(4);
    }
    return F.hud.status;
  };

  await F.playIndex(0);
  check('a win card offers the next level, a replay and the list — and each does what it says', () => {
    if (botSolve() !== 'won') throw new Error(`the bot ended '${S().status}'`);
    if (settleCard() !== 'won') throw new Error(`the card never came up: hud '${F.hud.status}'`);
    const c = card();
    if (!c.shown) throw new Error('winning left no card up');
    if (!/\d[\d,]* points · \d+ moves · \d+:\d\d/.test(c.body)) {
      throw new Error(`the card body reads '${c.body}'`);
    }
    if (c.labels[0] !== 'Next level') throw new Error(`the first button says '${c.labels[0]}'`);
    press(1);                                            // Replay
    if (S().status !== 'playing' || S().moves !== 0) throw new Error('Replay did not start the level again');
    if (S().name !== F.manifest()[0].name) throw new Error(`Replay opened '${S().name}'`);
    if (!document.getElementById('overlay').hidden) throw new Error('the card stayed in the way');
    if (botSolve() !== 'won') throw new Error(`the bot ended '${S().status}' the second time`);
    settleCard();
    press(2);                                            // Level select
    if (!onScreen('levels')) throw new Error('Level select did not open the list');
    if (S().name !== F.manifest()[0].name) throw new Error('Level select changed what was loaded');
    return c.labels.filter(Boolean).join(' / ');
  });

  await F.playIndex(1);
  check('a card that is not about a win does not grow a third button', () => {
    game.togglePause();
    const c = card();
    if (c.labels[2] !== null) throw new Error(`a third button is showing: ${c.labels[2]}`);
    if (c.labels[0] !== 'Resume' || c.labels[1] !== 'Restart') {
      throw new Error(`the paused card reads ${c.labels.filter(Boolean).join(' / ')}`);
    }
    press(0);                                            // Resume
    if (S().status !== 'playing' || game.paused) throw new Error('Resume did not resume');
    return 'two buttons while paused, three while won';
  });

  await F.playIndex(0);
  check('running out of lives offers a restart and the list', () => {
    const s = S();
    s.lives = 1;
    // Any shore tile beside any water will do: one step in and the Pom drowns.
    let inShore = null, into = null;
    for (let y = 0; y < s.board.rows && !inShore; y++) {
      for (let x = 0; x < s.board.cols; x++) {
        if (!tileDef(getTile(s.board, x, y)).flags.liquid) continue;
        for (const name of DIR_LIST) {
          const d = DIRS[name];
          const nx = x + d.dx, ny = y + d.dy;
          if (nx < 0 || ny < 0 || nx >= s.board.cols || ny >= s.board.rows) continue;
          if (tileDef(getTile(s.board, nx, ny)).flags.liquid) continue;
          inShore = { x: nx, y: ny }; into = opposite(name);
          break;
        }
        if (inShore) break;
      }
    }
    if (!inShore) throw new Error('this map has no water to drown in');
    botToward(inShore);
    if (s.pom.x !== inShore.x || s.pom.y !== inShore.y) throw new Error(`could not reach the bank at ${inShore.x},${inShore.y}`);
    stepOnce(into);
    let guard = 0;
    while (s.status !== 'gameover' && guard++ < 60) waitFrames(6);
    if (s.status !== 'gameover') {
      const at = `${s.pom.x},${s.pom.y}`;
      const flags = tileDef(getTile(s.board, s.pom.x, s.pom.y)).flags;
      throw new Error(`status '${s.status}', ${s.lives} lives, Pom at ${at} on a tile that is ` +
        `${Object.keys(flags).filter((k) => flags[k]).join('+') || 'bare'}, stepped ${into} from ${inShore.x},${inShore.y}`);
    }
    const c = card();
    if (!/gone/i.test(c.title)) throw new Error(`the card says '${c.title}'`);
    press(0);                                            // Restart
    const after = { status: S().status, lives: S().lives, moves: S().moves, name: S().name };
    if (after.status !== 'playing' || after.lives !== 3 || after.moves !== 0) {
      throw new Error(`restart left status '${after.status}' with ${after.lives} lives at move ${after.moves}`);
    }
    let cleared = botSolve();
    for (let tries = 0; cleared !== 'won' && tries < 3; tries++) {
      game.restart();
      cleared = botSolve();
    }
    if (cleared !== 'won') throw new Error(`the bot ended '${cleared}' after the restart`);
    if (settleCard() !== 'won') throw new Error(`no win card after the restart: hud '${F.hud.status}'`);
    press(2);                                            // Level select
    if (!onScreen('levels')) {
      throw new Error(`Level select did not open the list: hud '${F.hud.status}', card ${JSON.stringify(card())}, ` +
        `screen ${['play', 'levels', 'editor', 'help'].filter(onScreen)}`);
    }
    return `died at ${inShore.x},${inShore.y}, restarted at move 0 with ${after.lives} lives, cleared, out to the list`;
  });

  await F.playIndex(0);
  check('Enter takes the highlighted button on a card', () => {
    if (botSolve() !== 'won') throw new Error(`the bot ended '${S().status}'`);
    if (settleCard() !== 'won') throw new Error(`no win card to press: hud '${F.hud.status}'`);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', bubbles: true }));
    return 'Enter pressed the win card';
  });
  await settle();
  check('and Enter walked on to the next map', () => {
    if (S().name !== F.manifest()[1].name) throw new Error(`Enter left us on '${S().name}'`);
    if (!onScreen('play')) throw new Error('the game screen did not come back');
    return `on to '${S().name}'`;
  });

  check('the win card advances to the next map', () => {
    if (botSolve() !== 'won') throw new Error(`the bot ended '${S().status}'`);
    if (settleCard() !== 'won') throw new Error(`no win card to press: hud '${F.hud.status}'`);
    press(0);                                            // Next level
    return 'pressed';
  });
  await settle();
  check('and it really lands on the map after it', () => {
    if (!onScreen('play')) throw new Error('the game screen did not come back');
    const want = F.manifest()[2].name;
    if (S().name !== want) throw new Error(`playing '${S().name}', expected '${want}'`);
    return `on to '${want}'`;
  });

  check('a playtest card goes back to the editor', () => {
    const ed = F.editor;
    ed.editDef(F.manifest()[0].def);
    ed.def.size = { cols: 6, rows: 6 };
    ed.def.tiles = Array.from({ length: 6 }, (_, y) => (y === 0 ? 'S.....' : y === 5 ? '....F.' : '......'));
    ed.def.entities = [];
    ed.rebuild();
    ed.playtest();
    if (S().board.cols !== 6) throw new Error('the playtest did not load the edited board');
    if (botSolve() !== 'won') throw new Error(`the bot ended '${S().status}'`);
    if (settleCard() !== 'won') throw new Error(`no win card after the playtest: hud '${F.hud.status}'`);
    const c = card();
    if (c.labels[0] !== 'Back to the editor') {
      throw new Error(`a playtest win card says '${c.labels[0]}'`);
    }
    press(0);                                            // Back to the editor
    if (!onScreen('editor')) throw new Error('the playtest card did not go back to the editor');
    return `a playtest ends where it started: ${c.labels.filter(Boolean).join(' / ')}`;
  });
  await settle();

  await F.playIndex(0);
  check('a real press on a card button is not claimed by the board', () => {
    if (botSolve() !== 'won') throw new Error(`the bot ended '${S().status}'`);
    if (settleCard() !== 'won') throw new Error(`no win card: hud '${F.hud.status}'`);
    // A real mouse press on the button bubbles to the stage; if the stage claims it with pointer
    // capture the follow-up click is retargeted away and the button silently does nothing.
    const btn = F.hud.el.overlayPrimary;
    btn.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerId: 42, isPrimary: true, clientX: 0, clientY: 0,
    }));
    if (F.input.armed) {
      throw new Error('the stage claimed the press on a card button and would steal its click');
    }
    const stage = document.getElementById('stage');
    stage.dispatchEvent(new PointerEvent('pointerdown', {
      bubbles: true, cancelable: true, pointerId: 43, isPrimary: true, clientX: 10, clientY: 10,
    }));
    if (!F.input.armed) throw new Error('a press on the board no longer arms a swipe');
    stage.dispatchEvent(new PointerEvent('pointerup', {
      bubbles: true, cancelable: true, pointerId: 43, isPrimary: true, clientX: 10, clientY: 10,
    }));
    press(0);
    return 'a card button keeps its click; the board still swipes';
  });
  await settle();

  // ---------------------------------------------------------------- touch
  group = 'touch';
  await playLevel(0);
  check('a swipe across the board walks the Pom that way', () => {
    const stage = document.getElementById('stage');
    const r = stage.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const send = (type, x, y) => stage.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y,
    }));
    const before = { x: S().pom.x, y: S().pom.y };
    send('pointerdown', cx - 40, cy);
    send('pointerup', cx + 40, cy);                     // a rightward flick
    waitFrames(9);
    F.input.releaseDir('right');                        // a real swipe lets go on a timer; let go now
    const s = S();
    if (s.pom.x <= before.x) throw new Error(`the flick moved it ${s.pom.x - before.x} tiles in x`);
    if (s.pom.y !== before.y) throw new Error(`and it drifted to ${s.pom.x},${s.pom.y}`);
    return `a flick east walked it ${s.pom.x - before.x} tiles`;
  });

  check('a tap on the board fires a magic shot', () => {
    const s = S();
    s.shots = 2;
    const stage = document.getElementById('stage');
    const r = stage.getBoundingClientRect();
    const send = (type, x, y) => stage.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 8, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y,
    }));
    send('pointerdown', r.left + 40, r.top + 40);
    send('pointerup', r.left + 40, r.top + 40);         // nowhere near eighteen pixels of travel
    if (s.shots !== 1) throw new Error(`shots went 2 -> ${s.shots}`);
    return 'a tap spent one shot';
  });

  // ---------------------------------------------------------------- editor round trip
  group = 'editor';
  await playLevel(11);                                   // The Guard Room: two framers, two powers
  check('a level you are playing can be opened in the editor', () => {
    const ed = F.editor;
    if (!ed) throw new Error('no editor instance');
    const played = S().def;
    ed.editDef(played);
    if (ed.def === played) throw new Error('the editor adopted the live def instead of a copy');
    if (ed.def.name !== played.name) throw new Error(`adopted '${ed.def.name}'`);
    if (ed.def.powers.join(',') !== 'bridge,shots') throw new Error(`powers came across as [${ed.def.powers}]`);
    const lit = [...document.querySelectorAll('#edPowers .chip.is-active')].map((c) => c.textContent);
    if (lit.join(',') !== 'Bridge,Shots') throw new Error(`chips lit: ${lit}`);
    const errs = document.getElementById('edErrors');
    if (!errs.hidden) throw new Error(`the editor rejected an shipped level: ${errs.textContent}`);
    return `adopted ${played.name} and its ${ed.def.powers.length} powers`;
  });

  check('the power chips decide what the framers hand out', () => {
    const ed = F.editor;
    const chip = [...document.querySelectorAll('#edPowers .chip')].find((c) => c.textContent === 'Bridge');
    chip.click();                                        // unlight Bridge: only Shots left
    if (ed.def.powers.join(',') !== 'shots') throw new Error(`def.powers is [${ed.def.powers}]`);
    ed.playtest();
    const s = S();
    const framers = s.powers.map((p) => `${p.kind}@${p.x},${p.y}`);
    if (s.powers.length !== 2 || s.powers.some((p) => p.kind !== 'shots')) {
      throw new Error(`framers became ${framers}`);
    }
    ed.editDef(s.def);                                   // put it back for the next test
    return `both framers now grant shots: ${framers.join(', ')}`;
  });

  check('the editor builds a playable map from a blank board', () => {
    const ed = F.editor;
    if (!ed) throw new Error('no editor instance');
    ed.def.size = { cols: 6, rows: 6 };
    ed.def.tiles = Array.from({ length: 6 }, (_, y) => (y === 0 ? 'S.....' : y === 5 ? '....F.' : '......'));
    ed.def.entities = [];
    ed.rebuild();
    const errs = document.getElementById('edErrors');
    if (!errs.hidden) throw new Error(`the editor rejected its own blank map: ${errs.textContent}`);
    ed.playtest();
    if (S().board.cols !== 6) throw new Error('playtest did not load the edited map');
    const status = botSolve();
    if (status !== 'won') throw new Error(`the edited map did not resolve: ${status}`);
    return 'painted, validated, playtested and solved';
  });

  check('the editor exports a map that loads straight back in', () => {
    const ed = F.editor;
    const json = ed.exportJson();
    const parsed = JSON.parse(json);
    if (parsed.tiles.length !== 6) throw new Error('export lost rows');
    game.loadDef(parsed);
    if (S().board.cols !== 6 || S().pom.x !== 0) throw new Error('the exported map did not reload');
    return `${json.length} bytes, round-tripped`;
  });

  check('the editor paints currents and a shell, and they survive the round trip', () => {
    const ed = F.editor;
    ed.def.size = { cols: 6, rows: 6 };
    ed.def.tiles = Array.from({ length: 6 }, (_, y) => (y === 0 ? 'S.....' : y === 5 ? '....F.' : '......'));
    ed.def.entities = [];
    ed.rebuild();

    ed.brush = { type: 'tile', id: 'current_right' };
    ed.paint({ x: 1, y: 2 });
    ed.paint({ x: 2, y: 2 });
    ed.brush = { type: 'object', id: 'egg' };
    ed.paint({ x: 1, y: 2 });

    const errs = document.getElementById('edErrors');
    if (!errs.hidden) throw new Error(`the editor rejected its own river: ${errs.textContent}`);

    const parsed = JSON.parse(ed.exportJson());
    if (parsed.tiles[2][1] !== '4') throw new Error(`current tile exported as '${parsed.tiles[2][1]}'`);
    if (!parsed.entities.some((e) => e.kind === 'egg' && e.x === 1 && e.y === 2)) throw new Error('the egg was not exported');

    game.loadDef(parsed);
    const s = S();
    if (s.eggs.length !== 1) throw new Error(`${s.eggs.length} eggs after reload`);
    if (s.eggs[0].x !== 1 || s.eggs[0].y !== 2) throw new Error(`egg reloaded at ${s.eggs[0].x},${s.eggs[0].y}`);
    return 'a river and a shell, painted, exported and reloaded';
  });

  check('a currents map fits in a share link and decodes intact', () => {
    const def = JSON.parse(F.editor.exportJson());
    const back = decodeMap(encodeMap(def));
    if (back.tiles.join('') !== def.tiles.join('')) throw new Error('the tiles changed on the way through the hash');
    if (JSON.stringify(back.entities) !== JSON.stringify(def.entities)) throw new Error('the egg was lost in the link');
    game.loadDef(back);
    if (S().eggs.length !== 1) throw new Error(`${S().eggs.length} eggs after decoding the link`);
    return `${encodeMap(def).length} characters of URL`;
  });

  check('the editor will not let you paint a beast into rock or grass', () => {
    const ed = F.editor;
    ed.def.size = { cols: 6, rows: 6 };
    ed.def.tiles = Array.from({ length: 6 }, (_, y) => (y === 0 ? 'S.....' : y === 5 ? '....F.' : '......'));
    ed.def.tiles[2] = '..#,,.';
    ed.def.entities = [];
    ed.rebuild();
    ed.brush = { type: 'creature', id: 'charger' };
    ed.paint({ x: 2, y: 2 });                               // rock
    ed.paint({ x: 3, y: 2 });                               // grass
    if (ed.def.entities.length) {
      throw new Error(`the editor accepted ${ed.def.entities.map((e) => `${e.kind}@${e.x},${e.y}`)}`);
    }
    ed.paint({ x: 4, y: 3 });                               // and plain floor
    if (ed.def.entities.length !== 1) throw new Error('a beast on plain floor was refused as well');
    const errs = document.getElementById('edErrors');
    if (!errs.hidden) throw new Error(`the painted beast failed validation: ${errs.textContent}`);
    return 'rock and grass said no, floor said yes';
  });

  check('a randomised board always passes its own validation, and comes out provable', () => {
    const ed = F.editor;
    ed.def.size = { cols: 12, rows: 12 };
    for (let i = 0; i < 12; i++) {
      ed.randomise();
      const errs = document.getElementById('edErrors');
      if (!errs.hidden) throw new Error(`random board ${i}: ${errs.textContent}`);
      if (!ed.preview.creatures.length) throw new Error(`random board ${i} has no creatures at all`);
      if (!/solvable in \d+ presses/.test(document.getElementById('edOk').textContent)) {
        throw new Error(`random board ${i} was not proven: ${document.getElementById('edOk').textContent}`);
      }
    }
    return `${ed.preview.creatures.length} beasts on the last of twelve random boards, every one of them walkable`;
  });

  const riverBoard = (crateOnLeft) => {
    const ed = F.editor;
    ed.def.size = { cols: 6, rows: 6 };
    ed.def.tiles = ['######', '#S.W.F', crateOnLeft ? '#EEW..' : '#..WEE', '#..W..', '#..W..', '######'];
    ed.def.entities = [];
    ed.rebuild();
    const errs = document.getElementById('edErrors');
    if (!errs.hidden) throw new Error(`the board failed validation: ${errs.textContent}`);
    return document.getElementById('edOk').textContent;
  };

  check('the editor proves a crate crossing solvable, in presses', () => {
    const ok = riverBoard(true);
    const m = /solvable in (\d+) presses/.exec(ok);
    if (!m) throw new Error(`the panel reads: ${ok}`);
    if (+m[1] < 5) throw new Error(`only ${m[1]} presses to bridge a river and walk round it`);
    return `the solver found the crossing in ${m[1]} presses`;
  });

  check('the editor catches a crate on the wrong side of the river', () => {
    const ok = riverBoard(false);
    if (!/no route exists/.test(ok)) throw new Error(`a dead map was let through: ${ok}`);
    return 'the optimistic check waves at water; the solver moves the crates';
  });

  check('the Prove it solvable button says so out loud, and draws the walk', () => {
    riverBoard(true);
    document.getElementById('edProve').click();
    const ok = document.getElementById('edOk').textContent;
    if (!/solver — solvable in \d+ presses: (up|down|left|right)/.test(ok)) throw new Error(`the panel reads: ${ok}`);
    const flash = document.getElementById('toast').textContent;
    if (!/Solvable in \d+ presses/.test(flash)) throw new Error(`the toast reads: ${flash}`);
    const presses = +/solvable in (\d+)/.exec(ok)[1];
    const walk = F.editor.route;
    if (!walk || walk.length !== presses + 1) throw new Error(`the walk has ${walk && walk.length} tiles for ${presses} presses`);
    if (!walk.some((p) => p.pushed)) throw new Error('nothing on the walk is marked as a shove');
    riverBoard(true);
    if (F.editor.route) throw new Error('repainting the board kept a proof that no longer belongs to it');
    riverBoard(false);
    document.getElementById('edProve').click();
    if (!/solver — no route/.test(document.getElementById('edOk').textContent)) throw new Error('a dead map was reported as fine');
    if (F.editor.route) throw new Error('a map with no route was given a route to draw');
    return `the walk is ${presses + 1} tiles, shoves ringed`;
  });

  return summarise();
}

function summarise() {
  const failed = results.filter((r) => !r.ok);
  return {
    total: results.length,
    passed: results.length - failed.length,
    failed: failed.length,
    lines: results.map((r) => `${r.ok ? 'ok  ' : 'FAIL'}  ${r.group} › ${r.label}${r.detail ? '  — ' + r.detail : ''}`),
  };
}
