// Map file format: JSON with ASCII rows. Small enough to author in Notepad, structured enough
// to validate. This module owns parsing, validation and the round-trip back out.

import { CHAR_TO_ID, ENTITY_CHARS, OVERLAY_OBJECTS, TILES, tileChar, tileDef } from '../config/tiles.js';
import { CREATURE_IDS, creatureDef } from '../config/creatures.js';
import { boardFromRows, getTile } from '../core/Board.js';

export const FORMAT_VERSION = 1;

export function parseMap(text) {
  let data;
  try {
    data = typeof text === 'string' ? JSON.parse(text) : text;
  } catch (e) {
    return { def: null, errors: [`not valid JSON: ${e.message}`], warnings: [] };
  }
  return validateDef(data);
}

export function validateDef(data) {
  const errors = [];
  const warnings = [];

  if (!data || typeof data !== 'object') return { def: null, errors: ['map is not an object'], warnings };
  if (!Array.isArray(data.tiles) || !data.tiles.length) {
    errors.push('`tiles` must be a non-empty array of strings');
    return { def: data, errors, warnings };
  }

  const cols = data.tiles[0].length;
  const rows = data.tiles.length;
  data.tiles.forEach((r, i) => {
    if (typeof r !== 'string') errors.push(`row ${i} is not a string`);
    else if (r.length !== cols) errors.push(`row ${i} is ${r.length} chars wide, expected ${cols}`);
  });

  const declared = data.size || { cols, rows };
  if (declared.cols !== cols || declared.rows !== rows) {
    warnings.push(`size says ${declared.cols}x${declared.rows} but the tiles are ${cols}x${rows} — using the tiles`);
  }

  const { extras } = boardFromRows(data.tiles);

  for (const r of data.tiles) {
    for (const ch of r) {
      if (!CHAR_TO_ID[ch] && !ENTITY_CHARS[ch]) errors.push(`unknown tile character '${ch}'`);
    }
  }

  const starts = extras.filter((e) => e.kind === 'start');
  const finishes = extras.filter((e) => e.kind === 'finish');
  if (starts.length > 1) errors.push(`${starts.length} start tiles; there can be only one`);
  if (finishes.length > 1) errors.push(`${finishes.length} finish tiles; there can be only one`);
  if (data.start && starts.length) warnings.push('both a `start` field and an `S` tile — the field wins');
  if (data.finish && finishes.length) warnings.push('both a `finish` field and an `F` tile — the field wins');

  const start = data.start || starts[0];
  const finish = data.finish || finishes[0];
  if (!start) errors.push('no start: add an `S` tile or a `start` field');
  if (!finish) errors.push('no finish: add an `F` tile or a `finish` field');

  const seenAt = new Map();
  for (const e of data.entities || []) {
    const isCreature = CREATURE_IDS.includes(e.kind);
    const isObject = OVERLAY_OBJECTS.includes(e.kind);
    const what = isCreature ? 'creature' : 'object';
    if (!isCreature && !isObject) errors.push(`unknown entity kind '${e.kind}'`);
    if (!Number.isInteger(e.x) || !Number.isInteger(e.y)) errors.push(`${what} '${e.kind}' needs integer x and y`);
    else if (e.x < 0 || e.y < 0 || e.x >= cols || e.y >= rows) errors.push(`${what} '${e.kind}' at ${e.x},${e.y} is off the board`);
    else if (ENTITY_CHARS[data.tiles[e.y][e.x]]) {
      errors.push(`${what} '${e.kind}' at ${e.x},${e.y} sits on top of an entity`);
    } else {
      const ground = tileDef(CHAR_TO_ID[data.tiles[e.y][e.x]]);
      if (ground.flags.solid) {
        errors.push(`${what} '${e.kind}' at ${e.x},${e.y} is buried inside ${ground.name.toLowerCase()}`);
      } else if (isCreature && ground.flags.noCreature) {
        errors.push(`creature '${e.kind}' at ${e.x},${e.y} stands on ${ground.name.toLowerCase()}, which creatures will not enter`);
      }
      const here = `${e.x},${e.y}`;
      if (seenAt.has(here)) errors.push(`'${e.kind}' at ${here} sits on top of another '${seenAt.get(here)}'`);
      else seenAt.set(here, e.kind);
    }
  }

  if (data.mode && !['realtime', 'turn'].includes(data.mode)) errors.push(`mode must be 'realtime' or 'turn'`);
  if (data.pom && data.pom.color && !/^#[0-9a-fA-F]{6}$/.test(data.pom.color)) {
    errors.push(`pom.color must be #rrggbb`);
  }

  // Maps are written by hand and pasted from links, so a field the game will never read is worth
  // a mention: "colour" for "color" is the easiest typo in the world to make and to miss.
  for (const k of Object.keys(data)) {
    if (!KNOWN_FIELDS.includes(k)) warnings.push(`'${k}' is not a field the game reads${near(k, KNOWN_FIELDS)}`);
  }
  if (data.pom) {
    for (const k of Object.keys(data.pom)) {
      if (!KNOWN_POM.includes(k)) warnings.push(`pom.${k} is not a field the game reads${near(k, KNOWN_POM)}`);
    }
  }

  return { def: { ...data, size: { cols, rows } }, errors, warnings };
}

const KNOWN_FIELDS = ['name', 'author', 'size', 'tiles', 'entities', 'powers', 'mode', 'pom', 'lives', 'hint', 'version'];
const KNOWN_POM = ['color', 'facing'];

/** A gentle "did you mean" for short field names: the closest candidate, if any is close. */
function near(word, list) {
  const w = String(word).toLowerCase();
  const dist = (a, b) => {
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      for (let j = 1; j <= b.length; j++) {
        row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = row;
    }
    return prev[b.length];
  };
  let best = null, bestD = 3;
  for (const k of list) {
    const d = dist(w, k);
    if (d < bestD) { best = k; bestD = d; }
  }
  return best ? ` — did you mean '${best}'?` : '';
}

/** Turns a live state back into a map file. Used by the editor and by "share this level". */
export function serializeState(state, opts = {}) {
  const placements = [];
  placements.push({ x: state.start.x, y: state.start.y, char: 'S', kind: 'start' });
  placements.push({ x: state.finish.x, y: state.finish.y, char: 'F', kind: 'finish' });
  for (const c of state.crates) placements.push({ x: c.x, y: c.y, char: 'E', kind: 'crate' });
  for (const h of state.hearts) placements.push({ x: h.x, y: h.y, char: h.shot ? '?' : 'H', kind: h.shot ? 'shotHeart' : 'heart' });
  for (const p of state.powers) placements.push({ x: p.x, y: p.y, char: 'P', kind: 'power', power: p.kind });
  if (state.chest) placements.push({ x: state.chest.x, y: state.chest.y, char: 'C', kind: 'chest' });
  if (state.key) placements.push({ x: state.key.x, y: state.key.y, char: 'K', kind: 'key' });

  // An object that stands on a tile with a character of its own cannot be written in the ASCII
  // rows, so it goes into `entities` instead: that is how a heart on ice round-trips.
  const overlays = [];
  const def = {
    name: state.name,
    author: state.author,
    version: FORMAT_VERSION,
    size: { cols: state.board.cols, rows: state.board.rows },
    mode: state.mode,
    tiles: [],
    entities: [],
  };

  const rows = [];
  for (let y = 0; y < state.board.rows; y++) {
    let line = '';
    for (let x = 0; x < state.board.cols; x++) {
      const ground = getTile(state.board, x, y);
      const over = placements.find((p) => p.x === x && p.y === y);
      if (!over || ground === 'floor') {
        line += over ? over.char : tileChar(ground);
        continue;
      }
      if (over.kind === 'start') def.start = { x, y };
      else if (over.kind === 'finish') def.finish = { x, y };
      else overlays.push(over.power ? { kind: over.kind, x, y, power: over.power } : { kind: over.kind, x, y });
      line += tileChar(ground);
    }
    rows.push(line);
  }
  def.tiles = rows;

  def.entities = [
    ...state.creatures.map((c) => ({
      kind: c.kind, x: c.homeX, y: c.homeY, facing: c.facing, axis: c.axis,
    })),
    // Objects that need a ground tile under them, eggs adrift among them.
    ...overlays.map((o) => ({ kind: o.kind, x: o.x, y: o.y, ...(o.power ? { power: o.power } : {}) })),
    ...(state.eggs || []).map((e) => ({ kind: 'egg', x: e.x, y: e.y })),
  ];

  if (state.powers.length) def.powers = state.powers.map((p) => p.kind);
  if (state.timeLimitMs) def.timeLimitMs = state.timeLimitMs;
  if (opts.color) def.pom = { color: opts.color };
  return def;
}

export const LEGEND = [
  ...Object.values(TILES).map((t) => ({ char: t.char, name: t.name, note: describeFlags(t.flags) })),
  { char: 'S', name: 'Start', note: 'where the Pom begins' },
  { char: 'F', name: 'Finish', note: 'the exit; locked until the gate opens' },
  { char: 'E', name: 'Emerald Framer', note: 'pushable, never pullable' },
  { char: 'H', name: 'Heart Framer', note: 'collect all to open the gate' },
  { char: '?', name: 'Shot Framer', note: 'looks like a heart, grants 2 magic shots' },
  { char: 'C', name: 'Jewel Box', note: 'opens when the last heart is taken; holds the key' },
  { char: 'K', name: 'Key', note: 'a loose key, if you would rather not use a box' },
  { char: 'P', name: 'Power Framer', note: 'one-shot power; kinds set by the `powers` array, or a `power` field' },
  { char: 'G', name: 'Egg', note: 'push it afloat and ride it; put it in `entities` to start it on water' },
  { char: '{}', name: 'Objects on tiles', note: 'heart, shot heart, crate, chest, key, power and egg may all be listed in `entities` to sit on a tile that has its own character' },
];

function describeFlags(flags) {
  const bits = [];
  if (flags.solid) bits.push('blocks everyone');
  if (flags.blocksSight) bits.push('blocks sight');
  if (flags.drowns) bits.push('drowns you');
  if (flags.kills) bits.push('kills you');
  if (flags.slows) bits.push('half speed');
  if (flags.noCreature) bits.push('creatures refuse it');
  if (flags.arrow) bits.push(`one-way, points ${flags.arrow}`);
  if (flags.warp) bits.push('monsters may reappear here');
  if (flags.damages) bits.push('costs a life');
  if (flags.current) bits.push(`water flowing ${flags.current}, carrying eggs and their rider`);
  if (flags.slick) bits.push('no footing, you slide on');
  return bits.join(', ') || 'walkable';
}
