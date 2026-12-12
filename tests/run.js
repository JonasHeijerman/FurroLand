// Headless rule tests. No DOM, no canvas: they exercise core/ directly, so they run in the
// browser (tests/index.html) and unchanged under `node --test` if a Node runtime is available.

import { boardFromRows, getTile, setTile } from '../src/core/Board.js';
import { tileDef } from '../src/config/tiles.js';
import { createState, movePom, fireShot, usePower, shovePom, snapshot, restore } from '../src/core/Rules.js';
import { advance, advanceTurn } from '../src/core/Sim.js';
import { bfsDir, bfsSlide, stepLanding, probablySolvable, raycast, reachableSet, reachableSlide, hasSlick, creatureTileOk } from '../src/core/Path.js';
import { solveStatic, solverGaps } from '../src/core/Solver.js';
import { validateDef, serializeState, parseMap } from '../src/io/MapSerializer.js';
import { encodeMap, decodeMap } from '../src/io/Share.js';
import { brains } from '../src/core/creatures/brains.js';

const tests = [];
let group = 'root';

export function describe(name, fn) {
  group = name;
  fn();
  group = 'root';
}

export function it(label, fn) {
  tests.push({ group, label, fn });
}

function assert(cond, msg = 'assertion failed') {
  if (!cond) throw new Error(msg);
}
function eq(a, b, msg) {
  if (a !== b) throw new Error(`${msg || 'not equal'}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}

const OPEN = () => Array.from({ length: 5 }, () => '.....');
const mapOf = (tiles, entities = [], extra = {}) => createState({ name: 'test', tiles, entities, ...extra });

// One `advance` tick performs at most one slide step, which is what makes the glide animate.
function glide(s, ticks = 12) {
  const ev = [];
  for (let i = 0; i < ticks; i++) {
    advance(s, 200, ev);
    if (s.status !== 'playing' || !s.pom.slide) break;
  }
  return ev;
}

const creatureStub = (over = {}) => ({  id: 1, kind: 'charger', x: 0, y: 0, homeX: 0, homeY: 0, facing: 'down', axis: 'x',
  rays: null, sight: null, tickMs: null, dir: null, tick: 0, ballMs: 0, goneMs: 0,
  gone: false, sleeping: false, dormant: false, rolling: false, charging: false,
  awake: true, warnMs: 0, ...over,
});

// ---------------------------------------------------------------- Board
describe('Board', () => {
  it('parses rows into tile ids', () => {
    const { board, errors } = boardFromRows(['..#', '.W.']);
    assert(!errors.length, errors.join('; '));
    eq(board.cols, 3, 'cols');
    eq(board.rows, 2, 'rows');
    eq(getTile(board, 2, 0), 'rock', 'rock at 2,0');
    eq(getTile(board, 1, 1), 'water', 'water at 1,1');
  });

  it('reports ragged rows', () => {
    const { errors } = boardFromRows(['...', '..']);
    eq(errors.length, 1, 'one error');
    assert(/row 1 is 2 chars wide, expected 3/.test(errors[0]), errors[0]);
  });

  it('extracts entity characters and paints floor under them', () => {
    const { board, extras } = boardFromRows(['S..F', '..E.']);
    eq(extras.length, 3, 'three extras');
    eq(getTile(board, 0, 0), 'floor', 'start tile is floor');
    assert(extras.some((e) => e.kind === 'crate' && e.x === 2 && e.y === 1), 'crate found');
  });

  it('rejects unknown characters', () => {
    const { errors } = boardFromRows(['..X']);
    eq(errors.length, 1, 'unknown char reported');
  });

  it('keeps the warp character as a tile, not an entity', () => {
    const { board, extras } = boardFromRows(['..o']);
    eq(getTile(board, 2, 0), 'warp', 'warp tile');
    eq(extras.length, 0, 'no entity');
  });
});

// ---------------------------------------------------------------- Movement
describe('Movement', () => {
  it('steps one tile in the given direction', () => {
    const s = mapOf(OPEN());
    movePom(s, 'right');
    eq(s.pom.x, 1, 'x');
    eq(s.pom.y, 0, 'y');
    eq(s.moves, 1, 'moves');
  });

  it('cannot leave the board', () => {
    const s = mapOf(OPEN());
    movePom(s, 'left');
    eq(s.pom.x, 0, 'x stays');
  });

  it('is blocked by rock', () => {
    const s = mapOf(['.#...', ...OPEN().slice(1)]);
    const ev = [];
    movePom(s, 'right', ev);
    eq(s.pom.x, 0, 'blocked');
    assert(ev.some((e) => e.type === 'blocked' && e.reason === 'solid'), 'blocked event');
  });

  it('drowns the Pom in water', () => {
    const s = mapOf(['.W...', ...OPEN().slice(1)]);
    const ev = [];
    movePom(s, 'right', ev);
    eq(s.pom.x, 1, 'it did step in');
    eq(s.lives, 2, 'lost a life');
    eq(s.status, 'dead', 'dead');
    assert(ev.some((e) => e.type === 'hurt' && e.cause === 'drown'), 'drown event');
  });

  it('kills the Pom in lava', () => {
    const s = mapOf(['.L...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.status, 'dead', 'dead');
  });

  it('a spike costs a life but does not end the walk', () => {
    const s = mapOf(['.*...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.lives, 2, 'lost a life');
    eq(s.status, 'playing', 'still walking');
    eq(s.pom.x, 1, 'stayed put on the spike');
  });

  it('blocks movement against a one-way arrow', () => {
    const s = mapOf(['....', '.^..', '....', '....', '....']);
    s.pom.x = 1; s.pom.y = 0;
    movePom(s, 'down');
    eq(s.pom.y, 0, 'cannot walk down into an up-arrow');
    const s2 = mapOf(['....', '..v.', '....', '....', '....']);
    s2.pom.x = 2; s2.pom.y = 2;
    movePom(s2, 'up');
    eq(s2.pom.y, 2, 'cannot walk up into a down-arrow');
  });

  it('enters an arrow from the side', () => {
    const s = mapOf(['.v...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.pom.x, 1, 'entering a down arrow from the left is fine');
  });

  it('sand halves step speed', () => {
    const s = mapOf(['.~...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.pom.anim.dur, 230, 'slow step');
  });

  it('takes exactly one step per call; the controller owns the step rate', () => {
    const s = mapOf(OPEN());
    movePom(s, 'right');
    movePom(s, 'right');
    eq(s.pom.x, 2, 'two calls, two tiles');
    eq(s.pom.anim.active, true, 'the newest step is still animating');
  });
});

// ---------------------------------------------------------------- Pushing
describe('Pushing', () => {
  it('pushes one crate one tile', () => {
    const s = mapOf(['.E...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.pom.x, 1, 'pom moved');
    eq(s.crates[0].x, 2, 'crate moved');
  });

  it('cannot push a crate into rock', () => {
    const s = mapOf(['.E#..', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.pom.x, 0, 'pom blocked');
    eq(s.crates[0].x, 1, 'crate blocked');
  });

  it('cannot push two crates at once', () => {
    const s = mapOf(['.EE..', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.pom.x, 0, 'blocked');
    eq(s.crates[0].x, 1, 'first crate stays');
  });

  it('a crate pushed into water becomes a bridge', () => {
    const s = mapOf(['.EW..', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.crates.length, 0, 'crate consumed');
    eq(getTile(s.board, 2, 0), 'bridge', 'water became bridge');
  });

  it('a crate cannot be pushed into lava', () => {
    const s = mapOf(['.EL..', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.crates.length, 1, 'crate stays');
    eq(getTile(s.board, 2, 0), 'lava', 'lava unchanged');
  });

  it('you can never pull a crate', () => {
    const s = mapOf(['.E...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    movePom(s, 'left');
    eq(s.crates[0].x, 2, 'crate stayed where it was left');
    eq(s.pom.x, 0, 'pom stepped back');
  });

  it('grass refuses a ball as firmly as it refuses the beast inside it', () => {
    const s = mapOf(['.....', '.....', ',,,,,', '.....', '.....'], [{ kind: 'charger', x: 2, y: 1 }]);
    s.creatures[0].ballMs = 4000;
    s.pom.x = 2; s.pom.y = 0;
    movePom(s, 'down');
    eq(s.pom.y, 0, 'the Pom stayed behind the ball');
    eq(s.creatures[0].y, 1, 'the ball never entered the grass');
    setTile(s.board, 2, 2, 'floor');
    movePom(s, 'down');
    eq(s.creatures[0].y, 2, 'on floor it rolls like any other ball');
    eq(s.pom.y, 1, 'and the Pom follows it');
  });

  it('a ball that floats too long goes down rather than hatching afloat', () => {
    const s = mapOf(['S.W..', ...OPEN().slice(1)], [{ kind: 'charger', x: 2, y: 0 }]);
    const c = s.creatures[0];
    c.ballMs = 300; c.floating = true; c.floatMs = 300;
    for (let i = 0; i < 30; i++) advance(s, 16, []);
    assert(c.gone, 'the ball is still sitting on the water');
    eq(c.floating, false, 'and still floating');
    eq(getTile(s.board, 2, 0), 'water', 'the water itself is unchanged');
  });
});

// ---------------------------------------------------------------- Objectives
describe('Objectives', () => {
  it('a map with no hearts starts unlocked', () => {
    const s = mapOf(['S..F.']);
    eq(s.total, 0, 'no hearts');
    eq(s.gateOpen, true, 'gate open');
    eq(s.hasKey, true, 'no key needed');
  });

  it('the exit stays locked while hearts remain', () => {
    const s = mapOf(['SFH..', ...OPEN().slice(1)]);
    const ev = [];
    movePom(s, 'right', ev);
    eq(s.status, 'playing', 'not won yet');
    assert(ev.some((e) => e.type === 'locked'), 'locked event fired');
    movePom(s, 'right');
    eq(s.gateOpen, true, 'the heart opened the gate');
    movePom(s, 'left');
    eq(s.status, 'won', 'and now the exit takes you');
  });

  it('a chest holds the key until the last heart', () => {
    const s = mapOf(['S.HC.', ...OPEN().slice(1)]);
    eq(s.chest.open, false, 'shut');
    movePom(s, 'right');
    movePom(s, 'right');
    eq(s.chest.open, true, 'opened by the last heart');
    eq(s.hasKey, false, 'key still in the box');
    movePom(s, 'right');
    eq(s.hasKey, true, 'key taken');
  });

  it('the exit needs the key when a chest is on the map', () => {
    const s = mapOf(['SF.C.', '..H..', '.....', '.....', '.....']);
    movePom(s, 'right');
    eq(s.status, 'playing', 'locked without the key');
  });

  it('taking the key clears every creature', () => {
    const s = mapOf(['S.HC.', ...OPEN().slice(1)], [{ kind: 'charger', x: 0, y: 2 }]);
    movePom(s, 'right');
    movePom(s, 'right');
    movePom(s, 'right');
    assert(s.creatures.every((c) => c.gone), 'all gone');
  });

  it('a shot framer never unlocks the gate on its own', () => {
    const s = mapOf(['S?H.F', ...OPEN().slice(1)]);
    eq(s.total, 1, 'only the real heart gates the exit');
    movePom(s, 'right');
    eq(s.shots, 2, 'ammunition collected');
    eq(s.collected, 0, 'and the gate did not budge');
    eq(s.gateOpen, false, 'still locked');
    movePom(s, 'right');
    eq(s.collected, 1, 'the real heart counts');
    eq(s.gateOpen, true, 'and it opens the way out');
  });

  it('shot hearts look ordinary but grant two magic shots', () => {
    const s = mapOf(['S.?..', ...OPEN().slice(1)]);
    eq(s.total, 0, 'a shot framer is not a gate heart');
    movePom(s, 'right');
    movePom(s, 'right');
    eq(s.shots, 2, 'two shots');
    eq(s.hearts.length, 1, 'it is still a heart on the board');
    eq(s.collected, 0, 'and it did not count toward the gate');
  });
});

// ---------------------------------------------------------------- Shots and balls
describe('Magic shots', () => {
  it('balls a creature, and a second shot knocks it off the board', () => {
    const s = mapOf(OPEN(), [{ kind: 'boulder', x: 2, y: 2 }]);
    s.pom.x = 2; s.pom.y = 0; s.pom.facing = 'down'; s.shots = 2;
    fireShot(s);
    assert(s.creatures[0].ballMs > 0, 'balled');
    eq(s.shots, 1, 'one shot spent');
    fireShot(s);
    eq(s.creatures[0].gone, true, 'knocked away');
  });

  it('a balled creature can be pushed', () => {
    const s = mapOf(OPEN(), [{ kind: 'boulder', x: 1, y: 2 }]);
    s.creatures[0].ballMs = 5000;
    s.pom.x = 0; s.pom.y = 2;
    movePom(s, 'right');
    eq(s.creatures[0].x, 2, 'ball pushed');
    eq(s.pom.x, 1, 'the Pom followed it');
  });

  it('a ball pushed into water floats', () => {
    const s = mapOf(['..W..', ...OPEN().slice(1)], [{ kind: 'boulder', x: 1, y: 0 }]);
    s.creatures[0].ballMs = 5000;
    s.pom.x = 0; s.pom.y = 0;
    movePom(s, 'right');
    eq(s.creatures[0].floating, true, 'floating');
    eq(s.creatures[0].x, 2, 'riding the water');
  });

  it('a floating ball sinks, and takes the Pom with it', () => {
    const s = mapOf(['..W..', ...OPEN().slice(1)], [{ kind: 'boulder', x: 1, y: 0 }]);
    s.creatures[0].ballMs = 5000;
    s.pom.x = 0; s.pom.y = 0;
    movePom(s, 'right');
    s.pom.x = 2; s.pom.y = 0;
    s.creatures[0].ballMs = 300;
    s.creatures[0].floatMs = 200;
    advance(s, 400);
    eq(s.status, 'dead', 'drowned when the raft went under');
  });

  it('a ball hatches back into a creature', () => {
    const s = mapOf(OPEN(), [{ kind: 'boulder', x: 3, y: 3 }]);
    s.creatures[0].ballMs = 100;
    advance(s, 200);
    eq(s.creatures[0].ballMs, 0, 'hatched');
  });

  it('immune creatures cost no shot', () => {
    const s = mapOf(OPEN(), [{ kind: 'gazer', x: 3, y: 0, facing: 'left' }]);
    s.pom.x = 0; s.pom.y = 0; s.pom.facing = 'right'; s.shots = 1;
    fireShot(s);
    eq(s.creatures[0].ballMs, 0, 'not balled');
    eq(s.shots, 1, 'refunded');
  });

  it('rock stops a shot', () => {
    const s = mapOf(OPEN(), [{ kind: 'boulder', x: 4, y: 0 }]);
    s.board.cells[3] = 'rock';
    s.pom.x = 0; s.pom.y = 0; s.pom.facing = 'right'; s.shots = 1;
    const ev = [];
    fireShot(s, ev);
    eq(s.creatures[0].ballMs, 0, 'the rock took it');
    eq(s.shots, 0, 'and it still cost a shot');
  });

  it('a knocked creature returns home', () => {
    const s = mapOf(OPEN(), [{ kind: 'boulder', x: 3, y: 3 }]);
    s.creatures[0].gone = true;
    s.creatures[0].goneMs = 100;
    advance(s, 400);
    eq(s.creatures[0].gone, false, 'back');
    eq(s.creatures[0].x, 3, 'at home');
  });

  it('a covered home sends it to a warp hole', () => {
    const s = mapOf(['E....', '.....', '.....', '.....', '....o'], [{ kind: 'boulder', x: 0, y: 0 }]);
    s.creatures[0].gone = true;
    s.creatures[0].goneMs = 50;
    advance(s, 400);
    eq(s.creatures[0].gone, false, 'came back');
    eq(`${s.creatures[0].x},${s.creatures[0].y}`, '4,4', 'at the warp hole');
  });

  it('with a covered home and no warp hole it is gone for good', () => {
    const s = mapOf(['E....', '.....', '.....', '.....', '.....'], [{ kind: 'boulder', x: 0, y: 0 }]);
    s.creatures[0].gone = true;
    s.creatures[0].goneMs = 50;
    advance(s, 400);
    eq(s.creatures[0].gone, true, 'never came back');
  });
});

// ---------------------------------------------------------------- Creature brains
describe('Creature brains', () => {
  it('charger rolls in a straight line when aligned', () => {
    const s = mapOf(OPEN());
    s.pom.x = 4; s.pom.y = 0;
    const self = creatureStub({ x: 0, y: 0 });
    eq(brains.charger(self, s), 'right', 'steps right');
    eq(self.rolling, true, 'now rolling');
  });

  it('a rolling charger keeps going past you until it hits something', () => {
    const s = mapOf(['....#', ...OPEN().slice(1)]);
    s.pom.x = 1; s.pom.y = 0;
    const self = creatureStub({ x: 0, y: 0, rolling: true, dir: 'right' });
    eq(brains.charger(self, s), 'right', 'still rolling');
  });

  it('a charger pathfinds when not aligned', () => {
    const s = mapOf(OPEN());
    s.pom.x = 1; s.pom.y = 4;
    const dir = brains.charger(creatureStub({ x: 0, y: 0 }), s);
    assert(dir === 'right' || dir === 'down', 'one step closer');
  });

  it('a hopper falls asleep when the Pom walks into it', () => {
    const s = mapOf(OPEN(), [{ kind: 'hopper', x: 1, y: 0 }]);
    movePom(s, 'right');
    eq(s.creatures[0].sleeping, true, 'asleep');
    eq(s.pom.x, 0, 'the Pom is stopped by it');
    advance(s, 2000);
    eq(s.creatures[0].x, 1, 'asleep things do not move');
  });

  it('a skull is inert until the gate opens', () => {
    const s = mapOf(['S.H..', ...OPEN().slice(1)], [{ kind: 'skull', x: 4, y: 4 }]);
    eq(brains.sleeper(s.creatures[0], s), null, 'dormant');
    movePom(s, 'right');
    movePom(s, 'right');
    eq(s.gateOpen, true, 'gate open');
    advance(s, 400);
    eq(s.creatures[0].dormant, false, 'awake');
  });

  it('a lethal creature kills on contact', () => {
    const s = mapOf(OPEN(), [{ kind: 'charger', x: 1, y: 0 }]);
    movePom(s, 'right');
    eq(s.lives, 2, 'lost a life');
  });

  it('a charging heave shoves the Pom into lava', () => {
    const s = mapOf(['...L.', ...OPEN().slice(1)], [{ kind: 'heave', x: 0, y: 0 }]);
    s.pom.x = 2; s.pom.y = 0;
    advance(s, 700);
    eq(s.creatures[0].x, 1, 'it charged');
    advance(s, 400);
    eq(s.pom.x, 3, 'the Pom was shoved into the lava');
    assert(s.lives < 3, 'and it cost a life');
  });

  it('creatures refuse grass, water and lava', () => {
    const s = mapOf([',WL..', ...OPEN().slice(1)]);
    const self = creatureStub({ x: 4, y: 0 });
    eq(creatureTileOk(s, 0, 0, self), false, 'grass');
    eq(creatureTileOk(s, 1, 0, self), false, 'water');
    eq(creatureTileOk(s, 2, 0, self), false, 'lava');
    eq(creatureTileOk(s, 3, 0, self), true, 'floor');
  });

  it('a creature will not step onto a crate', () => {
    const s = mapOf(['.E...', ...OPEN().slice(1)]);
    eq(creatureTileOk(s, 1, 0, creatureStub({ x: 0, y: 0 })), false, 'blocked by crate');
  });

  it('a warden paces back and forth on one axis', () => {
    const s = mapOf(['..#..', '.....', '.....', '.....', '.....'], [{ kind: 'warden', x: 0, y: 0, axis: 'x' }]);
    s.pom.x = 4; s.pom.y = 4;
    const seen = new Set();
    for (let i = 0; i < 12; i++) {
      advance(s, 340);
      seen.add(s.creatures[0].x);
    }
    assert(seen.size >= 2, 'it moved back and forth');
    assert([...seen].every((x) => x <= 1), 'and never left its patrol line');
  });
});

// ---------------------------------------------------------------- Line of sight
describe('Line of sight', () => {
  it('rock blocks a ray, trees do not', () => {
    const s = mapOf(['.#.T.']);
    eq(raycast(s, 0, 0, 'right').hit, 'rock', 'rock stops it');
    const s2 = mapOf(['..T..']);
    eq(raycast(s2, 0, 0, 'right', { maxRange: 2 }).hit, 'range', 'tree does not stop it');
  });

  it('a crate blocks a stare', () => {
    const s = mapOf(OPEN(), [{ kind: 'gazer', x: 0, y: 0, facing: 'right' }]);
    s.pom.x = 4; s.pom.y = 0;
    s.crates.push({ id: 99, x: 2, y: 0 });
    advance(s, 16);
    assert(s.beams.every((b) => b.x < 2), 'beam stops at the crate');
    eq(s.lives, 3, 'the Pom is safe behind it');
  });

  it('a gazer stare kills an unprotected Pom', () => {
    const s = mapOf(OPEN(), [{ kind: 'gazer', x: 0, y: 0, facing: 'right' }]);
    s.pom.x = 4; s.pom.y = 0;
    advance(s, 16);
    assert(s.lives < 3, 'hurt by the stare');
  });

  it('a four-way stare lights all directions', () => {
    const s = mapOf(OPEN(), [{ kind: 'gazer', x: 2, y: 2, facing: 'right', rays: 'all' }]);
    s.pom.x = 0; s.pom.y = 4;
    advance(s, 16);
    const dirs = new Set(s.beams.map((b) => b.dir));
    eq(dirs.size, 4, 'four beams');
  });
});

// ---------------------------------------------------------------- Simulation
describe('Simulation', () => {
  it('respawn restores the layout but keeps lives', () => {
    const s = mapOf(['.W...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.status, 'dead', 'dead');
    advance(s, 1200);
    eq(s.status, 'playing', 'back');
    eq(s.lives, 2, 'lives kept');
    eq(s.pom.x, 0, 'back at the start');
  });

  it('running out of lives ends the run', () => {
    const s = mapOf(['.L...', ...OPEN().slice(1)], [], { lives: 1 });
    movePom(s, 'right');
    eq(s.lives, 0, 'none left');
    eq(s.status, 'gameover', 'over');
    advance(s, 2000);
    eq(s.status, 'gameover', 'stays over');
  });

  it('grass shelters the Pom from a beast that would otherwise walk over it', () => {
    const s = mapOf(['...', ',,,', 'S..'], [{ kind: 'skull', x: 0, y: 0 }]);
    s.creatures[0].dormant = false;
    s.pom.x = 0; s.pom.y = 2;
    const lives = s.lives;
    for (let i = 0; i < 60; i++) advance(s, 16, []);
    eq(s.lives, lives, 'the Pom kept its life');
    eq(s.pom.y, 2, 'and its tile');
    for (const c of s.creatures) {
      eq(getTile(s.board, c.x, c.y), 'floor', `${c.kind} never stood on the grass`);
    }
  });

  it('a spitter fires only when aligned and awake', () => {
    const s = mapOf(OPEN(), [{ kind: 'spitter', x: 0, y: 0, facing: 'right' }]);
    s.pom.x = 4; s.pom.y = 0;
    s.hearts.push({ id: 1, x: 4, y: 4, shot: false, taken: false });
    s.total = 1;
    s.gateOpen = false;
    advance(s, 900);
    eq(s.projectiles.length, 0, 'still asleep');
    s.gateOpen = true;
    advance(s, 200);
    eq(s.projectiles.length, 1, 'one fireball in flight');
    eq(s.lives, 3, 'it has not landed yet');
  });

  it('a fireball is absorbed by a crate mid-flight', () => {
    const s = mapOf(OPEN(), [{ kind: 'spitter', x: 0, y: 0, facing: 'right' }]);
    s.pom.x = 4; s.pom.y = 0;
    s.gateOpen = true;
    advance(s, 200);
    eq(s.projectiles.length, 1, 'in flight');
    s.crates.push({ id: 9, x: 2, y: 0 });
    advance(s, 200);
    eq(s.projectiles.length, 0, 'absorbed');
    eq(s.lives, 3, 'the Pom lived');
  });

  it('a crate in the line hides the Pom, so the beast never takes aim at all', () => {
    // The other half of the same rule, and the one *The Hollow Wood* is built on: a crate is not
    // just a shield against the sword, it is a wall the gunner cannot see past.
    const s = mapOf(OPEN(), [{ kind: 'spitter', x: 4, y: 0 }]);
    s.pom.x = 0; s.pom.y = 0;
    s.gateOpen = true;
    s.crates.push({ id: 9, x: 2, y: 0 });
    advance(s, 1200);
    eq(s.projectiles.length, 0, 'the crate is between them: there is nothing to fire at');
    eq(s.lives, 3, 'and nothing to dodge');
    s.crates.length = 0;
    advance(s, 200);
    eq(s.projectiles.length, 1, 'take the crate away and the fire comes');
    eq(s.lives, 3, 'and it is still in the air');
  });

  it('a fireball that reaches the Pom costs a life', () => {
    const s = mapOf(OPEN(), [{ kind: 'spitter', x: 0, y: 0, facing: 'right' }]);
    s.pom.x = 2; s.pom.y = 0;
    s.gateOpen = true;
    advance(s, 1500);
    assert(s.lives < 3 || s.status !== 'playing', 'hit');
  });

  it('a large dt cannot tunnel a creature across the board', () => {
    const s = mapOf(OPEN(), [{ kind: 'charger', x: 4, y: 4 }]);
    s.pom.x = 0; s.pom.y = 0;
    advance(s, 5000);
    const c = s.creatures[0];
    assert(c.x >= 0 && c.x < 5 && c.y >= 0 && c.y < 5, 'creature stayed on the board');
  });

  it('the timer ends the run in a timed map', () => {
    const s = mapOf(OPEN(), [], { timeLimitMs: 100 });
    advance(s, 500);
    assert(s.lives < 3, 'time ran out');
  });
});

// ---------------------------------------------------------------- Path
describe('Path', () => {
  it('bfsDir steps around a wall', () => {
    const s = mapOf(['.#...', '.....', '.....', '.....', '.....']);
    eq(bfsDir(s, { x: 0, y: 0 }, { x: 2, y: 2 }), 'down', 'goes around the rock');
  });

  it('reachableSet respects walls', () => {
    const s = mapOf(['.#.', '.#.', '...', '...', '...']);
    const r = reachableSet(s, { x: 0, y: 0 }, 'player');
    assert(!r.has('1,0'), 'wall not reachable');
    assert(r.has('0,2'), 'reachable around the bottom');
  });

  it('probablySolvable is false when the finish is walled off', () => {
    const s = mapOf(['S.#F.', '#####', '.....', '.....', '.....']);
    eq(probablySolvable(s), false, 'unreachable');
  });

  it('probablySolvable treats water as crossable', () => {
    const s = mapOf(['S.WF.', '.....', '.....', '.....', '.....']);
    eq(probablySolvable(s), true, 'optimistic by design');
  });
});

// ---------------------------------------------------------------- Currents and eggs
describe('Currents and eggs', () => {
  const river = () => ['.44..', '.....', '.....', '.....', '.....'];

  it('parses the four current tiles', () => {
    const { board, errors } = boardFromRows(['1234']);
    assert(!errors.length, errors.join('; '));
    eq(getTile(board, 0, 0), 'current_up', 'up');
    eq(getTile(board, 1, 0), 'current_down', 'down');
    eq(getTile(board, 2, 0), 'current_left', 'left');
    eq(getTile(board, 3, 0), 'current_right', 'right');
  });

  it('an egg may be listed in entities so it floats on water', () => {
    const s = mapOf(river(), [{ kind: 'egg', x: 1, y: 0 }]);
    eq(s.eggs.length, 1, 'one egg');
    eq(s.creatures.length, 0, 'and no creature');
    eq(getTile(s.board, 1, 0), 'current_right', 'the water is still water');
  });

  it('a pushed egg floats instead of bridging, and the Pom rides it', () => {
    const s = mapOf(['.GW..', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.eggs[0].x, 2, 'the egg moved onto the water');
    eq(getTile(s.board, 2, 0), 'water', 'and the water is unchanged');
    eq(s.pom.x, 2, 'the Pom clambered aboard');
    eq(s.pom.egg, s.eggs[0].id, 'riding');
    eq(s.lives, 3, 'and did not drown');
  });

  it('a current carries a loose egg along until the water ends', () => {
    const s = mapOf(river(), [{ kind: 'egg', x: 1, y: 0 }]);
    for (let i = 0; i < 6; i++) advance(s, 320);
    eq(s.eggs[0].x, 2, 'it stopped where the current stops');
    eq(s.eggs[0].y, 0, 'same row');
  });

  it('a Pom with no egg drowns in a current', () => {
    const s = mapOf(['.4...', ...OPEN().slice(1)]);
    movePom(s, 'right');
    eq(s.status, 'dead', 'drowned');
    assert(s.lives < 3, 'and it cost a life');
  });

  it('stepping onto a floating egg boards it instead of drowning', () => {
    const s = mapOf(river(), [{ kind: 'egg', x: 1, y: 0 }]);
    s.pom.x = 0; s.pom.y = 0;
    const ev = [];
    movePom(s, 'right', ev);
    eq(s.pom.x, 1, 'it stepped on');
    eq(s.status, 'playing', 'and did not drown');
    eq(s.pom.egg, s.eggs[0].id, 'riding');
    assert(ev.some((e) => e.type === 'board'), 'board event');
  });

  it('the current carries rider and shell together', () => {
    const s = mapOf(river(), [{ kind: 'egg', x: 1, y: 0 }]);
    s.pom.x = 0; s.pom.y = 0;
    movePom(s, 'right');
    advance(s, 200);            // let the step finish
    advance(s, 320);            // one nudge of the current
    eq(s.eggs[0].x, 2, 'the egg drifted');
    eq(s.pom.x, 2, 'the Pom went with it');
    eq(s.lives, 3, 'still dry');
  });

  it('a ridden egg beaches the Pom and stays in the water', () => {
    const s = mapOf(river(), [{ kind: 'egg', x: 1, y: 0 }]);
    s.pom.x = 0; s.pom.y = 0;
    movePom(s, 'right');
    for (let i = 0; i < 8; i++) {
      advance(s, 200);
      advance(s, 320);
    }
    eq(s.pom.x, 3, 'the Pom stepped ashore');
    eq(getTile(s.board, s.pom.x, s.pom.y), 'floor', 'on land');
    eq(s.pom.egg, null, 'and got off');
    eq(s.eggs[0].x, 2, 'the shell stayed afloat');
  });

  it('paddling: a rider can steer the shell sideways', () => {
    const s = mapOf(['.4.', '..4', '...', '...', '...'], [{ kind: 'egg', x: 1, y: 0 }]);
    s.pom.x = 0; s.pom.y = 0;
    movePom(s, 'right');                 // board at (1,0)
    advance(s, 200);
    movePom(s, 'down');                  // paddle to (1,1), which is floor -> steps off
    eq(s.pom.egg, null, 'stepped off onto land');
    eq(s.eggs[0].y, 0, 'the shell did not follow onto land');
  });

  it('stepping ashore ends the ride, even onto a tile that holds another shell', () => {
    const s = mapOf(['######', '#SW..#', '###W.#', '#....F', '######'],
      [{ kind: 'egg', x: 2, y: 1 }, { kind: 'egg', x: 3, y: 1 }]);
    movePom(s, 'right');
    eq(s.pom.egg, s.eggs[0].id, 'afloat on the first shell');
    movePom(s, 'right');
    eq(`${s.pom.x},${s.pom.y}`, '3,1', 'ashore, having shoved the second shell along');
    eq(s.pom.egg, null, 'the ride is over the moment there is ground under the Pom');
    eq(s.eggs[0].x, 2, 'and the shell left behind stays in the water');
    movePom(s, 'down');
    eq(s.status, 'dead', 'the open water at 3,2 takes a life, not a free crossing');
  });

  it('a Heave that shoves a rider ashore leaves the shell in the water', () => {
    const s = mapOf(['#####', '#SW.F', '#####'], [{ kind: 'egg', x: 2, y: 1 }]);
    movePom(s, 'right');
    eq(s.pom.egg, s.eggs[0].id, 'riding at 2,1');
    shovePom(s, { x: 1, y: 1, dir: 'right' }, 'right', []);
    eq(`${s.pom.x},${s.pom.y}`, '3,1', 'shoved onto the bank');
    eq(s.pom.egg, null, 'and off the shell');
    eq(s.eggs[0].x, 2, 'which stays afloat where it was left');
  });

  it('a current also drifts a balled creature afloat', () => {
    const s = mapOf(['.444.', ...OPEN().slice(1)], [{ kind: 'boulder', x: 1, y: 0 }]);
    s.creatures[0].ballMs = 5000;
    s.creatures[0].floating = true;
    s.creatures[0].floatMs = 6000;
    for (let i = 0; i < 4; i++) advance(s, 320);
    eq(s.creatures[0].x, 3, 'it drifted with the flow');
  });

  it('a shell shoved into a creature shatters and knocks it into a ball', () => {
    const s = mapOf(['.G...', ...OPEN().slice(1)], [{ kind: 'hopper', x: 2, y: 0 }]);
    const ev = [];
    movePom(s, 'right', ev);
    eq(s.eggs.length, 0, 'the egg is gone');
    eq(s.creatures[0].ballMs > 0, true, 'the creature is a ball');
    eq(s.pom.x, 1, 'the Pom stepped up to where the shell was');
    eq(s.status, 'playing', 'and survived the scruffle');
    assert(ev.some((e) => e.type === 'eggBreak'), 'eggBreak event');
  });

  it('an egg will not break on an immune creature', () => {
    const s = mapOf(['.G...', ...OPEN().slice(1)], [{ kind: 'gazer', x: 2, y: 0 }]);
    movePom(s, 'right');
    eq(s.eggs.length, 1, 'the egg is intact');
    eq(s.eggs[0].x, 1, 'and did not move');
    eq(s.pom.x, 0, 'the Pom is still where it was');
    eq(s.creatures[0].ballMs, 0, 'the gazer is unbothered');
  });

  it('the current can carry the Pom right over the finish line', () => {
    const s = mapOf(['.4F..', ...OPEN().slice(1)], [{ kind: 'egg', x: 1, y: 0 }]);
    s.pom.x = 0; s.pom.y = 0;
    movePom(s, 'right');                 // boards at (1,0)
    for (let i = 0; i < 6; i++) advance(s, 320);
    eq(s.pom.x, 2, 'drifted onto the exit tile');
    eq(s.status, 'won', 'and won on the water');
  });

  it('a creature will not step onto a current', () => {
    const s = mapOf(river(), [{ kind: 'charger', x: 0, y: 1 }]);
    eq(creatureTileOk(s, 1, 0, s.creatures[0]), false, 'currents refuse creatures');
  });
});

// ---------------------------------------------------------------- Ice
describe('Ice', () => {
  it('a step onto ice carries the Pom on until a wall stops it', () => {
    const s = mapOf(['S==#..F']);
    movePom(s, 'right');
    eq(s.pom.x, 1, 'one tile in');
    eq(s.pom.slide, 'right', 'and the ice has hold of you');
    glide(s);
    eq(s.pom.x, 2, 'slid to the last slick tile before the rock');
    eq(s.pom.slide, null, 'the slide is over');
  });

  it('a fresh press takes over from the slide', () => {
    const s = mapOf(['S=.', '...', '...']);
    movePom(s, 'right');
    eq(s.pom.slide, 'right', 'heading east');
    movePom(s, 'down');
    eq(s.pom.x, 1, 'still one tile in');
    eq(s.pom.y, 1, 'but going south instead');
    eq(s.pom.slide, null, 'and off the ice');
  });

  it('ice will happily deliver you into the water', () => {
    const s = mapOf(['S=W']);
    movePom(s, 'right');
    glide(s);
    eq(s.pom.x, 2, 'as far as the water');
    eq(s.status, 'dead', 'drowned');
    eq(s.lives, 2, 'at the cost of a life');
  });

  it('a slide picks up what lies on the far side and can end on the exit', () => {
    const s = mapOf(['S=H']);
    movePom(s, 'right');
    glide(s);
    eq(s.collected, 1, 'heart taken without a second press');
    eq(s.pom.x, 2, 'stopped on the floor');

    const w = mapOf(['S=F']);
    movePom(w, 'right');
    glide(w);
    eq(w.status, 'won', 'slid straight through the exit');
  });

  it('a creature stops the slide dead', () => {
    const s = mapOf(['S==..'], [{ kind: 'boulder', x: 2, y: 0 }]);
    movePom(s, 'right');
    glide(s);
    eq(s.pom.x, 1, 'held on the ice by the beast');
    eq(s.pom.slide, null, 'and no momentum left');
    eq(s.lives, 3, 'and unharmed');
  });

  it('a crate shoved onto ice stays put', () => {
    const s = mapOf(['SE=..']);
    movePom(s, 'right');
    eq(s.crates[0].x, 2, 'the crate is on the ice');
    glide(s);
    eq(s.crates[0].x, 2, 'and nothing carried it along');
    eq(s.pom.x, 1, 'the Pom stopped on dry tile');
  });

  it('the router knows where a press on ice will actually land', () => {
    const s = mapOf(['S===.F']);
    eq(stepLanding(s, { x: 0, y: 0 }, 'right').x, 4, 'the lane carries you to the first dry tile');
    eq(stepLanding(s, { x: 4, y: 0 }, 'right').x, 5, 'and an ordinary step is just a step');
    eq(stepLanding(s, { x: 0, y: 0 }, 'left'), null, 'off the board is not a move');
  });

  it('a lane that runs into open water is not a route', () => {
    const s = mapOf(['S==W']);
    eq(stepLanding(s, { x: 0, y: 0 }, 'right', { avoidLiquids: true }), null, 'it would dump you in');
    eq(stepLanding(s, { x: 0, y: 0 }, 'right').x, 3, 'and the rules agree that you go in');
  });

  it('bfsSlide routes over ice where the plain search cannot', () => {
    const s = mapOf(['S==.F']);
    eq(bfsDir(s, { x: 0, y: 0 }, { x: 2, y: 0 }, 'player'), 'right', 'tile by tile, (2,0) looks stoppable');
    eq(bfsSlide(s, { x: 0, y: 0 }, { x: 2, y: 0 }, { ignoreObjects: true }), null, 'but you never come to rest there');
    eq(bfsSlide(s, { x: 0, y: 0 }, { x: 4, y: 0 }, { ignoreObjects: true }), 'right', 'and the exit is one push away');
    assert(probablySolvable(s), 'so the map is solvable');
    const over = mapOf(['S==='], [], { start: { x: 0, y: 0 }, finish: { x: 2, y: 0 } });
    assert(probablySolvable(over), 'flying over the exit still wins — a lane collects what lies in it');
    assert(!probablySolvable(mapOf(['S==#F'])), 'but an exit on the far side of the wall is out of reach');
  });

  it('a slide is a commitment: what waits in the lane waits for you', () => {
    const s = mapOf(['S===.'], [{ kind: 'hopper', x: 2, y: 0 }]);
    eq(stepLanding(s, { x: 0, y: 0 }, 'right').x, 1, 'the beast stops you short');
    eq(stepLanding(s, { x: 0, y: 0 }, 'right', { ignoreObjects: true, avoid: new Set(['2,0']) }), null,
      'and a route past it is not a route at all');
  });

  it('undo rewinds a whole slide', () => {
    const s = mapOf(['S===F']);
    const snap = snapshot(s);
    movePom(s, 'right');
    glide(s);
    eq(s.status, 'won', 'won by sliding');
    restore(s, snap);
    eq(s.pom.x, 0, 'back at the start');
    eq(s.pom.slide, null, 'and no momentum left over');
    eq(s.status, 'playing', 'playing again');
  });
});

// ---------------------------------------------------------------- Routing around things
describe('Routing around things', () => {
  it('a crate is an obstacle until it has somewhere to go', () => {
    const s = mapOf(['SE..']);
    eq(stepLanding(s, { x: 0, y: 0 }, 'right'), null, 'a crate in front stops the press dead');
    eq(stepLanding(s, { x: 0, y: 0 }, 'right', { push: true }).x, 1, 'shove it and the lane opens');
    const jam = mapOf(['SE#']);
    eq(stepLanding(jam, { x: 0, y: 0 }, 'right', { push: true }), null, 'but a crate against rock is a wall');
  });

  it('a body is a wall, a ball is furniture', () => {
    const s = mapOf(['S...'], [{ kind: 'boulder', x: 1, y: 0 }]);
    eq(stepLanding(s, { x: 0, y: 0 }, 'right', { movable: true }), null, 'a boulder never steps aside');
    const live = mapOf(['S...'], [{ kind: 'charger', x: 1, y: 0 }]);
    eq(stepLanding(live, { x: 0, y: 0 }, 'right', { movable: true }).x, 1, 'a charger has legs');
    eq(stepLanding(live, { x: 0, y: 0 }, 'right'), null, 'but it is still in the way right now');
    live.creatures[0].ballMs = 4000;
    eq(stepLanding(live, { x: 0, y: 0 }, 'right', { push: true }).x, 1, 'a ball can be kicked along');
    const sleeper = mapOf(['S...'], [{ kind: 'skull', x: 1, y: 0 }]);
    sleeper.creatures[0].dormant = true;
    eq(stepLanding(sleeper, { x: 0, y: 0 }, 'right', { movable: true }), null, 'a dormant beast is inert, not obliging');
  });

  it('a lane collects whatever lies in it', () => {
    const s = mapOf(['S==='], [{ kind: 'heart', x: 2, y: 0 }], { finish: { x: 3, y: 0 } });
    assert(probablySolvable(s), 'the heart is mid-lane, and so is the way out');
    movePom(s, 'right');
    glide(s);
    eq(s.collected, 1, 'the slide picked it up on the way past');
    eq(s.status, 'won', 'and the lane delivered the Pom to the exit');
  });

  it('a stranded heart makes a map unsolvable even when the exit is fine', () => {
    const s = mapOf(['S.F', '###', '..H']);
    assert(reachableSet(s, s.start, 'player').has('2,0'), 'the finish is walkable');
    assert(!probablySolvable(s), 'but the gate can never open');
  });
});

// ---------------------------------------------------------------- Power framers
describe('Power framers', () => {
  it('hands out the map powers in reading order', () => {
    const s = mapOf(['P.P'], [], { powers: ['blast', 'emerald'] });
    eq(s.powers[0].kind, 'blast', 'the left framer reads first');
    eq(s.powers[1].kind, 'emerald', 'then the right one');
  });

  it('cycles when there are more framers than powers', () => {
    const s = mapOf(['P.P.P'], [], { powers: ['shots'] });
    eq(s.powers.map((p) => p.kind).join(','), 'shots,shots,shots', 'one power chosen, every framer obeys');
    eq(mapOf(['P'], []).powers[0].kind, 'bridge', 'and a map that names nothing gets a bridge');
  });

  it('a framer that names its own power wins', () => {
    const s = mapOf(['.P.'], [{ kind: 'power', power: 'flip', x: 2, y: 0 }], { powers: ['blast'] });
    eq(s.powers.map((p) => p.kind).join(','), 'blast,flip', 'the list first, then the named one');
  });

  it('reading order holds when a framer comes from entities', () => {
    const s = mapOf(['..P', '...'], [{ kind: 'power', x: 0, y: 1 }], { powers: ['blast', 'shots'] });
    eq(s.powers[0].kind, 'blast', 'the upper framer reads first, however it was declared');
    eq(s.powers[1].kind, 'shots', 'and the lower one takes the next power');
  });

  it('a blast clears every beast except the ones that cannot be cleared', () => {
    // The help page promises this, and *The Hollow Wood* is only a puzzle because of it.
    const s = mapOf(OPEN(), [{ kind: 'hopper', x: 1, y: 1 }, { kind: 'warden', x: 3, y: 3 }]);
    s.inventory.push('blast');
    usePower(s);
    eq(s.creatures.find((c) => c.kind === 'hopper').gone, true, 'the hopper was swept off the board');
    eq(s.creatures.find((c) => c.kind === 'warden').gone, false, 'the warden stood it there');
  });
});

// ---------------------------------------------------------------- Turn mode
describe('Turn mode', () => {
  it('the world waits for the Pom', () => {
    const s = mapOf(OPEN(), [{ kind: 'charger', x: 4, y: 4 }], { mode: 'turn' });
    s.pom.x = 0; s.pom.y = 0;
    advance(s, 4000);
    eq(s.creatures[0].x, 4, 'nothing moved on the clock');
    eq(s.creatures[0].y, 4, 'nothing moved on the clock');
    advanceTurn(s);
    assert(s.creatures[0].x === 3 || s.creatures[0].y === 3, 'one step closer after one turn');
  });

  it('a projectile crosses one tile per turn', () => {
    const s = mapOf(OPEN(), [{ kind: 'spitter', x: 0, y: 0, facing: 'right' }], { mode: 'turn' });
    s.pom.x = 4; s.pom.y = 0;
    s.gateOpen = true;
    advanceTurn(s);
    eq(s.projectiles.length, 1, 'it fired');
    eq(s.projectiles[0].x, 1, 'one tile of travel');
    advanceTurn(s);
    eq(s.projectiles[0].x, 2, 'one more');
  });

  it('a current nudges once per turn', () => {
    const s = mapOf(['.444.', ...OPEN().slice(1)], [{ kind: 'egg', x: 1, y: 0 }], { mode: 'turn' });
    advanceTurn(s);
    eq(s.eggs[0].x, 2, 'one nudge');
    advanceTurn(s);
    eq(s.eggs[0].x, 3, 'and another');
    advanceTurn(s);
    eq(s.eggs[0].x, 3, 'then it stops where the water does');
  });
});

// ---------------------------------------------------------------- Map files
describe('Map files', () => {
  const good = {
    name: 'ok',
    size: { cols: 4, rows: 4 },
    tiles: ['S...', '..E.', '.W.F', '....'],
    entities: [{ kind: 'charger', x: 3, y: 0 }],
  };

  it('accepts a well-formed map', () => {
    const { errors } = validateDef(good);
    eq(errors.length, 0, errors.join('; '));
  });

  it('rejects ragged rows', () => {
    const { errors } = validateDef({ ...good, tiles: ['S..', '..'] });
    assert(errors.length >= 1, 'errors raised');
  });

  it('rejects an unknown creature kind', () => {
    const { errors } = validateDef({ ...good, entities: [{ kind: 'dragon', x: 1, y: 1 }] });
    assert(errors.some((e) => /unknown entity kind/.test(e)), errors.join('; '));
  });

  it('rejects a creature stacked on an entity', () => {
    const { errors } = validateDef({
      ...good,
      tiles: ['SE..', '....', '....', '....'],
      entities: [{ kind: 'charger', x: 1, y: 0 }],
    });
    assert(errors.some((e) => /sits on top of an entity/.test(e)), errors.join('; '));
  });

  it('rejects a creature standing where creatures will not go', () => {
    const { errors } = validateDef({
      ...good,
      tiles: ['S.TW', '....', '....', '....'],
      entities: [{ kind: 'boulder', x: 2, y: 0 }, { kind: 'hopper', x: 3, y: 0 }],
    });
    assert(errors.some((e) => /buried inside tree/.test(e)), errors.join('; '));
    assert(errors.some((e) => /stands on water, which creatures will not enter/.test(e)), errors.join('; '));
  });

  it('rejects two things sharing one tile', () => {
    const { errors } = validateDef({
      ...good,
      entities: [{ kind: 'egg', x: 1, y: 1 }, { kind: 'heart', x: 1, y: 1 }],
    });
    assert(errors.some((e) => /sits on top of another 'egg'/.test(e)), errors.join('; '));
  });

  it('lets an object sit on a ground tile it likes', () => {
    const { errors } = validateDef({
      ...good,
      tiles: ['S==.', '....', '.W.F', '....'],
      entities: [{ kind: 'heart', x: 1, y: 0 }, { kind: 'egg', x: 1, y: 2 }],
    });
    eq(errors.length, 0, errors.join('; '));
  });

  it('warns about a field the game will never read, and guesses what was meant', () => {
    const { errors, warnings } = validateDef({ ...good, tile: ['S..F'], pom: { colour: '#3b82f6' } });
    eq(errors.length, 0, errors.join('; '));
    assert(warnings.some((w) => /'tile' is not a field the game reads.*did you mean 'tiles'/.test(w)), warnings.join('; '));
    assert(warnings.some((w) => /pom.colour is not a field the game reads.*did you mean 'color'/.test(w)), warnings.join('; '));
  });

  it('has nothing to complain about in any shipped map', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { warnings } = validateDef(await res.json());
      eq(warnings.length, 0, `${f}: ${warnings.join('; ')}`);
    }
  });

  it('rejects a bad pom colour', () => {
    const { errors } = validateDef({ ...good, pom: { color: 'blue' } });
    assert(errors.some((e) => /#rrggbb/.test(e)), errors.join('; '));
  });

  it('round-trips a live state back into a map file', () => {
    const s = mapOf(['S..F.', '..E..', '.H...', '.....', '.....'], [{ kind: 'charger', x: 4, y: 4 }]);
    movePom(s, 'right');
    const def = serializeState(s);
    const back = parseMap(def);
    eq(back.errors.length, 0, back.errors.join('; '));
    eq(back.def.tiles.length, 5, 'rows kept');
    eq(back.def.entities.length, 1, 'creature kept');
    const s2 = createState(back.def);
    eq(s2.crates.length, 1, 'crate kept');
    eq(s2.hearts.length, 1, 'heart kept');
    eq(s2.board.cells.join(''), s.board.cells.join(''), 'tiles identical');
  });

  it('objects may sit on top of a tile that has its own character', () => {
    const s = mapOf(['S==F', '....'], [{ kind: 'heart', x: 2, y: 0 }, { kind: 'power', x: 1, y: 1, power: 'blast' }]);
    eq(s.hearts.length, 1, 'a heart from the entities list');
    eq(getTile(s.board, 2, 0), 'ice', 'and the ice under it is still ice');
    eq(s.powers[0].kind, 'blast', 'an overlaid power names its own kind');

    movePom(s, 'right');
    glide(s);
    eq(s.collected, 1, 'the heart was grabbed mid-slide');
    eq(s.pom.x, 3, 'and the ice carried on to the exit');
    eq(s.status, 'won', 'won in one press');
  });

  it('a start or an exit can sit on ice', () => {
    const s = mapOf(['==='], [], { start: { x: 0, y: 0 }, finish: { x: 2, y: 0 } });
    eq(getTile(s.board, 0, 0), 'ice', 'the start keeps its ice');
    eq(s.finish.x, 2, 'and the exit comes from the field');
    movePom(s, 'right');
    glide(s);
    eq(s.status, 'won', 'one push and you have slid the whole way out');
  });

  it('objects on tiles survive the round trip', () => {
    const s = mapOf(['S==F', '....'], [{ kind: 'heart', x: 2, y: 0 }]);
    const def = serializeState(s);
    eq(def.tiles[0], 'S==F', 'the rows keep the ice');
    assert(def.entities.some((e) => e.kind === 'heart' && e.x === 2 && e.y === 0), 'the heart went into entities');
    const back = createState(validateDef(def).def);
    eq(back.hearts.length, 1, 'the heart comes back');
    eq(getTile(back.board, 2, 0), 'ice', 'and so does the ice');
  });
});

// ---------------------------------------------------------------- The static solver
describe('The static solver', () => {
  const solve = (tiles, entities = [], extra = {}, opts = {}) => solveStatic(mapOf(tiles, entities, extra), opts);

  it('knows a crate that can bridge the river from one that cannot', () => {
    const cross = ['##', '#S', '#E', '#W', '#F', '##'];
    const r = solve(cross);
    eq(r.status, 'solved', 'a Framer shoved into the water becomes a footing');
    eq(r.moves.join(','), 'down,down,down', 'and the answer is three shoves');

    const stuck = ['##', '#S', '#W', '#E', '#F', '##'];
    eq(solve(stuck).status, 'unsolvable', 'a Framer the Pom can never get behind is not a bridge');
    assert(probablySolvable(mapOf(stuck)), 'which is exactly the mistake the optimistic check lets through');
  });

  it('refuses a door that only opens the wrong way, and takes a Flip Framer', () => {
    const hall = ['######', '#SP<F#', '######'];
    eq(solve(hall).status, 'unsolvable', 'the only door between the Pom and the exit points away');
    const flipped = solve(hall, [], { powers: ['flip'] });
    eq(flipped.status, 'solved', 'a Flip Framer turns it');
    assert(flipped.moves.some((m) => m.startsWith('flip:')), 'and the answer says which way');
  });

  it('will not walk a Pom down an ice lane into the drink', () => {
    const lane = ['######', '#S==WF', '######'];
    eq(solve(lane).status, 'unsolvable', 'a lane you cannot stop halfway down ends in the water');
    assert(probablySolvable(mapOf(lane)), 'the optimistic check strolls straight over it');
  });

  it('spends the powers a map offers, and only as often as it offers them', () => {
    eq(solve(['######', '#SLL.F', '######']).status, 'unsolvable', 'planks are not on this map');
    const bridged = solve(['######', '#SPL.F', '######'], [], { powers: ['bridge'] });
    eq(bridged.status, 'solved', 'one bridge power carries the Pom over the lava');
    eq(bridged.moves.filter((m) => m.startsWith('bridge:')).length, 1, 'and it is spent once');

    const dry = ['##', '#S', '#P', '#W', '#F', '##'];
    eq(solve(dry, [], { powers: ['shots'] }).status, 'unsolvable', 'a shot framer grows no Framer');
    eq(solve(dry, [], { powers: ['emerald'] }).status, 'solved', 'an Emerald Framer grows one');
  });

  it('treats a beast that never walks as furniture', () => {
    const hall = ['#S..F#'];
    eq(solve(hall, [{ kind: 'boulder', x: 2, y: 0 }]).status, 'unsolvable', 'a Boulder is a wall');
    eq(solve(hall, [{ kind: 'gazer', x: 2, y: 0 }]).status, 'unsolvable', 'so is a Gazer');
    eq(solve(hall, [{ kind: 'charger', x: 2, y: 0 }]).status, 'solved', 'a thing with legs is assumed to step aside');
  });

  it('hands back the walk as well as the presses, and marks the ones worth looking at', () => {
    const r = solve(['######', '#S....', '#.E...', '#WWWWW', '#....F', '######']);
    eq(r.status, 'solved', 'a Framer, a river, an exit');
    eq(r.path.length, r.moves.length + 1, 'one tile per press, plus where you started');
    eq(JSON.stringify(r.path[0]), JSON.stringify({ x: 1, y: 1, dir: null, pushed: false, drift: false, ticks: 0 }), 'and it starts at the Pom');
    eq(r.path.filter((p) => p.pushed).length, 1, 'exactly one of those presses shoves a Framer');
    const shove = r.path.find((p) => p.pushed);
    eq(`${shove.x},${shove.y}`, '2,2', 'on the tile beside the water, where the Framer was');
  });

  it('rides a shell across a current, and refuses the same water on foot', () => {
    const river = ['######', '#S44.F', '######'];
    eq(solve(river).status, 'unsolvable', 'a current with nothing afloat is not a crossing');
    const riding = solve(river, [{ kind: 'egg', x: 2, y: 1 }]);
    eq(riding.status, 'solved', 'a shell on the flow is');
    eq(riding.moves.join(','), 'right,right', 'two presses, and the tide does the rest of the crossing');
    eq(riding.path.filter((p) => p.drift).length, 2, 'two of the five tiles belong to the water');

    const banked = solve(['#######', '#S.44.F', '#######'], [{ kind: 'egg', x: 2, y: 1 }]);
    eq(banked.status, 'solved', 'a shell on the bank can be shoved into the drink and ridden');
    eq(banked.moves.join(','), 'right,right', 'the shove is the launch, the tide is the crossing');

    const under = solve(['######', '#S44.F', '######'], [{ kind: 'egg', x: 1, y: 1 }]);
    eq(under.status, 'unsolvable', 'a shell beached under the Pom\'s own feet is no use to it');
  });

  it('says which reading of the tide a route was found under', () => {
    const river = ['######', '#S44.F', '######'];
    const afloat = [{ kind: 'egg', x: 2, y: 1 }];
    const held = solve(river, afloat, {}, { tide: 0 });
    eq(held.certain, false, 'a search allowed to hold the water still cannot promise the walk');
    eq(held.moves.join(','), 'right,right,right', 'and it paddles, where the strict one waits');
    const strict = solve(river, afloat);
    eq(strict.certain, true, 'the strict reading, which gives the water a turn every two presses, can');
    eq(strict.path.filter((p) => p.drift).length, 2, 'and it lets the current do the work');
    eq(solve(river, afloat, {}, { tide: 0, maxNodes: 4 }).status, 'unknown', 'a cap is still only a cap');
  });

  it('judges a map with shells and currents in it now', () => {
    eq(solverGaps(mapOf(['#S2F#'])).join(','), '', 'nothing in the game is outside the model today');
    eq(solve(['#S2F#']).status, 'unsolvable', 'and a Pom walking into a flow with no shell drowns');
  });

  it('needs every gate heart, and ignores the ammunition', () => {
    const sealed = ['#####', '#S.F#', '###.#', '##H##', '#####'];
    eq(solve(sealed).status, 'unsolvable', 'a heart in a sealed pocket never opens the gate');
    eq(solve(['#####', '#S.F#', '##..#', '###H#', '#####']).status, 'solved', 'let it be reachable and the map is fine');
    eq(solve(['#####', '#S?F#', '#####']).status, 'solved', 'a shot framer is not a gate heart, so it cannot hold the exit shut');
  });
});

// ---------------------------------------------------------------- Shipped maps
const SHIPPED = [
  '01-first-steps.json', '02-lava-crossing.json', '03-crate-river.json',
  '04-rocky-pass.json', '05-gazer-hall.json', '06-the-last-heart.json',
  '07-the-egg-run.json', '08-slow-walk.json',
  '09-the-whistle-fields.json', '10-the-turning-tide.json',
  '11-the-slipway.json', '12-the-guard-room.json',
  '13-upstream-downstream.json', '14-the-ice-mill.json', '15-the-hollow-wood.json',
  '16-the-thorn-garden.json', '17-gallery-of-gazers.json', '18-heavy-lifting.json',
  '19-night-shift.json', '20-the-long-way-home.json',
];

describe('Shipped maps', () => {
  it('all load, validate and look solvable', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      assert(res.ok, `${f}: HTTP ${res.status}`);
      const { def, errors } = validateDef(await res.json());
      eq(errors.length, 0, `${f}: ${errors.join('; ')}`);
      const s = createState(def);
      assert(probablySolvable(s), `${f}: the finish is unreachable from the start`);
      eq(s.board.cols, 12, `${f}: cols`);
      eq(s.board.rows, 12, `${f}: rows`);
    }
  });

  it('the solver proves every shipped map, and the real rules agree with the proof', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { def } = validateDef(await res.json());
      const r = solveStatic(createState(def));
      eq(r.status, 'solved', `${f}: the solver found nothing in ${r.nodes} configurations`);

      // Replay the proof through the real rules. The beasts are gone — the solver promises the
      // terrain, not the company — and powers are handed over, which is what the model assumes.
      // The clock matters: the proof holds the Pom to two presses per push of a current, which is
      // slower than a real step, so the replay presses as fast as the Pom can (115 ms) and then
      // waits for the water at exactly the turns the proof says the water had.
      const live = createState(def);
      live.creatures.length = 0;
      live.lives = 99;
      const settle = (s) => {
        for (let i = 0; i < 40 && s.status === 'playing'; i++) {
          advance(s, 16, []);
          if (!(s.pom.anim && s.pom.anim.active) && !s.pom.slide) break;
        }
      };
      const afloat = (s) => s.eggs.map((e) => `${e.x},${e.y}`).join(' ');
      const tideTurn = (s) => {
        const was = afloat(s);
        for (let i = 0; i < 30 && s.status === 'playing' && afloat(s) === was; i++) advance(s, 16, []);
      };
      for (const step of r.path.slice(1)) {
        if (live.status !== 'playing') break;
        if (step.drift) {
          for (let i = 0; i < 40 && `${live.pom.x},${live.pom.y}` !== `${step.x},${step.y}`; i++) advance(live, 16, []);
        } else if (step.dir.includes(':')) {
          const [kind, dir] = step.dir.split(':');
          live.inventory.length = 0;
          live.inventory.push(kind);
          live.pom.facing = dir;
          usePower(live);
          eq(live.inventory.length, 0, `${f}: the ${kind} framer was not spent`);
        } else {
          movePom(live, step.dir);
          settle(live);
        }
        for (let k = 0; k < step.ticks; k++) tideTurn(live);
        eq(`${live.pom.x},${live.pom.y}`, `${step.x},${step.y}`,
          `${f}: the proof stood at ${step.x},${step.y} after ${step.dir}, the game put it at ${live.pom.x},${live.pom.y}`);
      }
      eq(live.status, 'won', `${f}: the route the solver found does not actually win`);
    }
  });

  it('every heart, chest, key, framer and egg is reachable from the start', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { def } = validateDef(await res.json());
      const s = createState(def);
      const reach = reachableSet(s, s.start, 'player', { ignoreLiquids: true });
      const slid = hasSlick(s) ? reachableSlide(s, s.start, { ignoreLiquids: true, push: true, movable: true }) : reach;
      const check = (what, o) => assert(slid.has(`${o.x},${o.y}`), `${f}: ${what} at ${o.x},${o.y} is stranded`);
      for (const h of s.hearts) check(h.shot ? 'shot framer' : 'heart', h);
      if (s.chest) check('jewel box', s.chest);
      if (s.key) check('key', s.key);
      for (const p of s.powers) check(`${p.kind} framer`, p);
      for (const e of s.eggs) check('egg', e);
    }
  });

  it('no creature starts inside a wall or on the start tile', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { def } = validateDef(await res.json());
      const s = createState(def);
      for (const c of s.creatures) {
        assert(getTile(s.board, c.x, c.y) !== 'rock', `${f}: ${c.kind} at ${c.x},${c.y} is inside rock`);
        assert(!(c.x === s.start.x && c.y === s.start.y), `${f}: ${c.kind} sits on the start tile`);
      }
    }
  });

  it('every map still fits in a share link, and comes back unchanged', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { def } = validateDef(await res.json());
      const token = encodeMap(def);
      assert(token.length < 1200, `${f}: the link is ${token.length} characters, too long to paste anywhere`);
      assert(!/[+/=]/.test(token), `${f}: the token still carries characters a URL eats`);
      const { def: back, errors } = validateDef(decodeMap(token));
      eq(errors.length, 0, `${f}: the decoded map is not valid: ${errors.join('; ')}`);
      eq(back.tiles.join('|'), def.tiles.join('|'), `${f}: the rows changed in the link`);
      eq(JSON.stringify(back.entities), JSON.stringify(def.entities), `${f}: the entities changed in the link`);
      eq((back.powers || []).join(','), (def.powers || []).join(','), `${f}: the powers changed in the link`);
      eq(back.name, def.name, `${f}: the name changed in the link`);
      const a = createState(def), b = createState(back);
      eq(b.board.cells.join(''), a.board.cells.join(''), `${f}: the board came back different`);
      eq(b.creatures.length, a.creatures.length, `${f}: creature count`);
    }
  });
});

// ---------------------------------------------------------------- Fuzzing
// A seeded pseudo-random walk through the rules. The point is not to win: it is to stand somewhere
// odd (a shell in a current, a ball on a bridge, a Pom mid-slide over lava) and check that the
// board still makes sense afterwards.

function mulberry32(a) {
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const seedOf = (text) => [...text].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) | 0, 7);
const DIR4 = ['up', 'down', 'left', 'right'];

/** Everything the board must agree on, whatever got us here. */
function checkInvariants(s, where) {
  const b = s.board;
  const tileAt = (x, y) => (x >= 0 && y >= 0 && x < b.cols && y < b.rows) ? getTile(b, x, y) : null;
  const offBoard = (x, y) => tileAt(x, y) === null;

  if (s.status === 'playing' && !(s.pom.anim && s.pom.anim.active) && !s.pom.slide) {
    if (offBoard(s.pom.x, s.pom.y)) throw new Error(`${where}: the Pom left the board`);
    const t = tileAt(s.pom.x, s.pom.y);
    if (tileDef(t).flags.solid) throw new Error(`${where}: the Pom stands in ${t} at ${s.pom.x},${s.pom.y}`);
    if (tileDef(t).flags.liquid && s.pom.egg == null) {
      throw new Error(`${where}: the Pom rests in ${t} at ${s.pom.x},${s.pom.y} with no shell`);
    }
    if (s.pom.egg != null) {
      const under = s.eggs.find((g) => g.id === s.pom.egg);
      if (!under) throw new Error(`${where}: riding a shell that is no longer on the board`);
      if (under.x !== s.pom.x || under.y !== s.pom.y) {
        throw new Error(`${where}: riding a shell at ${under.x},${under.y} from ${s.pom.x},${s.pom.y}`);
      }
      if (!tileDef(t).flags.liquid) throw new Error(`${where}: riding on dry land at ${s.pom.x},${s.pom.y}`);
    }
  }

  const bodies = new Map();     // things with a shape: crates, shells, the Pom's ball-pile
  const beasts = new Map();     // creatures, who may stand on top of a heart
  const place = (what, map, x, y) => {
    if (offBoard(x, y)) throw new Error(`${where}: ${what} left the board`);
    const t = tileAt(x, y);
    if (tileDef(t).flags.solid) throw new Error(`${where}: ${what} inside ${t} at ${x},${y}`);
    const k = `${x},${y}`;
    const other = map.get(k);
    if (other) throw new Error(`${where}: ${what} and ${other} share ${k}`);
    map.set(k, what);
    return t;
  };

  for (const c of s.creatures) {
    if (c.gone) continue;
    const t = place(c.kind, beasts, c.x, c.y);
    if (tileDef(t).flags.noCreature && c.ballMs <= 0) {
      throw new Error(`${where}: ${c.kind} walked onto ${t} at ${c.x},${c.y}`);
    }
  }
  if (s.status === 'playing' && !(s.pom.anim && s.pom.anim.active) && !s.pom.slide) {
    const foe = beasts.get(`${s.pom.x},${s.pom.y}`);
    if (foe) throw new Error(`${where}: the Pom and a ${foe} rest on the same tile`);
  }
  for (const c of s.crates) {
    const t = place('crate', bodies, c.x, c.y);
    if (tileDef(t).flags.liquid) throw new Error(`${where}: a crate floats at ${c.x},${c.y}`);
  }
  for (const e of s.eggs) place('egg', bodies, e.x, e.y);
  for (const h of s.hearts) if (!h.taken) place('heart', new Map(), h.x, h.y);
  for (const p of s.powers) if (!p.taken) place('framer', new Map(), p.x, p.y);
  if (s.key && !s.key.taken) place('key', new Map(), s.key.x, s.key.y);
  if (s.chest && !s.chest.taken) place('chest', new Map(), s.chest.x, s.chest.y);

  const finite = (label, n) => { if (!Number.isFinite(n)) throw new Error(`${where}: ${label} is ${n}`); };
  finite('elapsed', s.elapsedMs); finite('invuln', s.invulnMs); finite('lives', s.lives);
  finite('moves', s.moves); finite('score', s.score); finite('shots', s.shots);
  for (const c of s.creatures) {
    finite(`${c.kind} tick`, c.tick); finite(`${c.kind} ball`, c.ballMs);
    finite(`${c.kind} gone`, c.goneMs); finite(`${c.kind} warn`, c.warnMs);
  }
  for (const e of s.eggs) finite('egg tick', e.tick);
}

/** The whole board, minus the ids: those come from a counter shared by every map in the run. */
function fingerprint(s) {
  const { def, ...rest } = s;
  const where = new Map();
  const add = (what, list) => { for (const o of list || []) where.set(o.id, `${what}@${o.x},${o.y}`); };
  add('creature', rest.creatures); add('egg', rest.eggs); add('crate', rest.crates);
  add('heart', rest.hearts); add('framer', rest.powers);
  const ref = (v) => (v == null ? null : (typeof v === 'object' ? `${v.x},${v.y}` : (where.get(v) || 'gone')));
  rest.pom = { ...rest.pom, egg: ref(rest.pom.egg), onBall: ref(rest.pom.onBall) };
  return JSON.stringify(JSON.parse(JSON.stringify(rest), (k, v) => (k === 'id' ? undefined : v)));
}

/** Runs one seeded random walk and hands back the board it ended on. */
function randomWalk(s, seed, ticks) {
  const rnd = mulberry32(seed);
  const events = [];
  const start = snapshot(s);
  for (let i = 0; i < ticks; i++) {
    if (s.status !== 'playing') { advance(s, 16, events); continue; }
    s.lives = Math.max(s.lives, 5);              // deaths are part of the walk, not an end to it
    const r = rnd();
    if (r < 0.62) movePom(s, DIR4[(rnd() * 4) | 0], events);
    else if (r < 0.70) fireShot(s, events);
    else if (r < 0.76) usePower(s, events);
    advance(s, 16, events);
    if (rnd() < 0.03) { const snap = snapshot(s); advance(s, 16, events); restore(s, snap); }
    if (s.status === 'gameover') restore(s, start);
    checkInvariants(s, `seed ${seed} tick ${i}`);
  }
  return s;
}

const RANDOM_ALPHABET = '.#WLB~=,T*^v<o1234';

describe('Fuzzing', () => {
  it('a random walk through every shipped map keeps the board honest', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { def, errors } = validateDef(await res.json());
      assert(!errors.length, `${f}: ${errors.join('; ')}`);
      randomWalk(createState(def), seedOf(f), 900);
    }
  });

  it('a random walk through maps nobody authored keeps the board honest', () => {
    for (let n = 0; n < 12; n++) {
      const rnd = mulberry32(seedOf('generated ' + n));
      const rows = [];
      for (let y = 0; y < 10; y++) {
        let row = '';
        for (let x = 0; x < 10; x++) {
          row += (x === 0 || y === 0 || x === 9 || y === 9) ? '#' : RANDOM_ALPHABET[(rnd() * RANDOM_ALPHABET.length) | 0];
        }
        rows.push(row);
      }
      rows[1] = 'S' + rows[1].slice(1, 9) + 'F';
      const probe = boardFromRows(rows).board;
      const on = (x, y, test) => test(tileDef(getTile(probe, x, y)).flags);
      const walkable = [], afloat = [];
      for (let y = 1; y < 9; y++) {
        for (let x = 1; x < 9; x++) {
          if (on(x, y, (f) => !f.solid && !f.noCreature) && getTile(probe, x, y) !== 'warp') walkable.push({ x, y });
          if (on(x, y, (f) => f.floatable)) afloat.push({ x, y });
        }
      }
      const used = new Set();
      const spot = (list) => {
        const free = list.filter((p) => !used.has(`${p.x},${p.y}`));
        if (!free.length) return null;
        const at = free[(rnd() * free.length) | 0];
        used.add(`${at.x},${at.y}`);
        return at;
      };
      const kinds = ['boulder', 'hopper', 'charger', 'heave', 'skull', 'spitter', 'gazer', 'warden'];
      const entities = [];
      for (let i = 0; i < 4; i++) {
        const at = spot(walkable);
        if (at) entities.push({ kind: kinds[(rnd() * kinds.length) | 0], x: at.x, y: at.y });
      }
      for (let i = 0; i < 3; i++) {
        const at = spot(i % 2 ? afloat : walkable);
        if (at) entities.push({ kind: 'egg', x: at.x, y: at.y });
      }
      const { def, errors } = validateDef({ name: 'generated ' + n, tiles: rows, entities, powers: ['bridge', 'emerald', 'flip', 'blast', 'shots'] });
      assert(!errors.length, `generated ${n}: ${errors.join('; ')}`);
      const s = createState(def);
      randomWalk(s, seedOf('walk ' + n), 500);
      checkInvariants(s, `generated ${n} at rest`);
    }
  });

  it('the same presses always give the same board', async () => {
    for (const f of ['09-the-whistle-fields.json', '11-the-slipway.json', '13-upstream-downstream.json']) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { def } = validateDef(await res.json());
      const stamp = () => {
        const s = createState(def);
        randomWalk(s, 12345, 400);
        return fingerprint(s);
      };
      eq(stamp(), stamp(), `${f}: the same presses replayed differently`);
    }
  });

  it('undo returns the board exactly as it was', async () => {
    for (const f of SHIPPED) {
      const res = await fetch(new URL(`../maps/${f}`, import.meta.url), { cache: 'no-store' });
      const { def } = validateDef(await res.json());
      const s = createState(def);
      const rnd = mulberry32(seedOf('undo ' + f));
      for (let i = 0; i < 60; i++) {
        const before = JSON.stringify((({ def: d, ...rest }) => rest)(s));
        movePom(s, DIR4[(rnd() * 4) | 0], []);
        for (let k = 0; k < 6; k++) advance(s, 16, []);
        restore(s, JSON.parse(before));
        const after = JSON.stringify((({ def: d, ...rest }) => rest)(s));
        eq(before, after, `${f}: undo at move ${i} did not put the board back`);
      }
    }
  });
});

// ---------------------------------------------------------------- runner
export async function runAll() {
  const failures = [];
  let passed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
    } catch (e) {
      failures.push(`${t.group} › ${t.label}: ${e && e.message ? e.message : e}`);
    }
  }
  return { total: tests.length, passed, failed: failures.length, failures };
}
