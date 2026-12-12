// The map editor. Paints tiles and places creatures, validates as you go, proves the level is
// reachable with a flood fill, playtests in place, and exports a map file or a share link.

import { createState } from '../core/Rules.js';
import { Renderer } from '../render/Renderer.js';
import { TILES, tileDef, tileChar, ENTITY_CHARS, CHAR_TO_ID } from '../config/tiles.js';
import { CREATURES, creatureDef } from '../config/creatures.js';
import { POWERS, POWER_LIST } from '../config/powers.js';
import { validateDef, serializeState } from '../io/MapSerializer.js';
import { unsolvableWhy } from '../core/Path.js';
import { solveStatic } from '../core/Solver.js';
import { shareUrl, encodeMap } from '../io/Share.js';
import { boardFromRows } from '../core/Board.js';

const TILE_PALETTE = ['floor', 'rock', 'water', 'lava', 'bridge', 'sand', 'ice', 'grass', 'tree', 'spike', 'warp',
  'arrow_up', 'arrow_down', 'arrow_left', 'arrow_right',
  'current_up', 'current_down', 'current_left', 'current_right'];

const ENTITY_PALETTE = [
  { char: 'S', name: 'Start' },
  { char: 'F', name: 'Finish' },
  { char: 'E', name: 'Crate' },
  { char: 'H', name: 'Heart' },
  { char: '?', name: 'Shot heart' },
  { char: 'C', name: 'Chest' },
  { char: 'K', name: 'Key' },
  { char: 'P', name: 'Power' },
];

export class EditorController {
  constructor({ game, hud, show }) {
    this.game = game;
    this.hud = hud;
    this.show = show;
    this.canvas = document.getElementById('editorCanvas');
    this.renderer = new Renderer(this.canvas);
    this.tilePx = 34;
    this.brush = { type: 'tile', id: 'floor' };
    this.painting = false;
    this.time = 0;
    this.route = null;          // the walk the solver proved, drawn as a dotted line
    this.def = blankDef();
    this.buildPalette();
    this.buildPowers();
    this.wire();
    this.rebuild();
    this.loop();
  }

  buildPalette() {
    const wrap = document.getElementById('edPalette');
    wrap.textContent = '';
    const add = (label, ch, brush) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.innerHTML = `<span class="ch"></span>`;
      b.querySelector('.ch').textContent = ch;
      b.append(document.createTextNode(label));
      b.title = label;
      b.addEventListener('click', () => {
        this.brush = brush;
        for (const s of wrap.children) s.classList.remove('is-active');
        b.classList.add('is-active');
      });
      if (this.brush.type === brush.type && this.brush.id === brush.id) b.classList.add('is-active');
      wrap.appendChild(b);
    };
    for (const id of TILE_PALETTE) add(tileDef(id).name, tileChar(id), { type: 'tile', id });
    for (const e of ENTITY_PALETTE) add(e.name, e.char, { type: 'entity', id: e.char });
    add('Egg', 'G', { type: 'object', id: 'egg' });
    for (const [id, c] of Object.entries(CREATURES)) add(c.name, '◆', { type: 'creature', id });
    add('Eraser', '⌫', { type: 'erase', id: 'floor' });
  }

  /**
   * Which powers the `P` framers grant. A framer takes the next entry of `def.powers` in reading
   * order — left to right, top to bottom — so the chips stay in registry order and the number of
   * framers on the board has to match the number of chips lit.
   */
  buildPowers() {
    const wrap = document.getElementById('edPowers');
    if (!wrap) return;
    wrap.textContent = '';
    for (const id of POWER_LIST) {
      const b = document.createElement('button');
      b.className = 'chip';
      b.textContent = POWERS[id].name;
      b.title = POWERS[id].blurb;
      b.addEventListener('click', () => {
        const have = this.def.powers || [];
        this.def.powers = have.includes(id)
          ? have.filter((p) => p !== id)
          : POWER_LIST.filter((p) => p === id || have.includes(p));
        this.rebuild();
      });
      wrap.appendChild(b);
    }
  }

  wire() {
    const canvas = this.canvas;
    const at = (e) => {
      const r = canvas.getBoundingClientRect();
      return {
        x: Math.floor((e.clientX - r.left) / this.tilePx),
        y: Math.floor((e.clientY - r.top) / this.tilePx),
      };
    };
    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.painting = true;
      canvas.setPointerCapture?.(e.pointerId);
      this.paint(at(e));
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.painting) return;
      this.paint(at(e));
    });
    const stop = () => { this.painting = false; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
    canvas.addEventListener('pointerleave', stop);

    document.getElementById('edName').addEventListener('input', (e) => { this.def.name = e.target.value; this.rebuild(); });
    document.getElementById('edAuthor').addEventListener('input', (e) => { this.def.author = e.target.value; });
    document.getElementById('edCols').addEventListener('change', (e) => this.resizeGrid(+e.target.value, this.def.tiles.length));
    document.getElementById('edRows').addEventListener('change', (e) => this.resizeGrid(this.def.tiles[0].length, +e.target.value));
    document.getElementById('edColor').addEventListener('input', (e) => { this.def.pom = { color: e.target.value }; this.rebuild(); });
    document.getElementById('edMode').addEventListener('change', (e) => { this.def.mode = e.target.value; this.rebuild(); });

    document.getElementById('edClear').addEventListener('click', () => {
      const { cols, rows } = this.def.size;
      const next = rowsOf(cols, rows, '.');
      next[0] = setChar(next[0], 0, 'S');
      next[rows - 1] = setChar(next[rows - 1], cols - 1, 'F');
      this.def.tiles = next;
      this.def.entities = [];
      this.rebuild();
    });
    document.getElementById('edRandom').addEventListener('click', () => this.randomise());
    document.getElementById('edPlay').addEventListener('click', () => this.playtest());
    document.getElementById('edProve').addEventListener('click', () => this.prove());
    document.getElementById('edDownload').addEventListener('click', () => this.download());
    document.getElementById('edCopy').addEventListener('click', () => this.copy(JSON.stringify(this.def, null, 2)));
    document.getElementById('edShare').addEventListener('click', () => this.copy(shareUrl(this.def)));

    const text = document.getElementById('edText');
    text.addEventListener('input', () => {
      const lines = text.value.replace(/\r/g, '').split('\n');
      if (!lines.length) return;
      const cols = lines[0].length;
      if (lines.some((l) => l.length !== cols)) return; // wait until the author makes it rectangular
      this.def.tiles = lines;
      this.def.size = { cols, rows: lines.length };
      this.def.entities = this.def.entities.filter((e) => e.x < cols && e.y < lines.length);
      this.rebuild({ skipText: true });
    });
  }

  resizeGrid(cols, rows) {
    cols = Math.max(4, Math.min(40, cols | 0 || 12));
    rows = Math.max(4, Math.min(40, rows | 0 || 12));
    const next = rowsOf(cols, rows, '.');
    for (let y = 0; y < Math.min(rows, this.def.tiles.length); y++) {
      let row = next[y];
      for (let x = 0; x < Math.min(cols, this.def.tiles[y].length); x++) {
        row = setChar(row, x, this.def.tiles[y][x]);
      }
      next[y] = row;
    }
    this.def.tiles = next;
    this.def.size = { cols, rows };
    this.def.entities = this.def.entities.filter((e) => e.x < cols && e.y < rows);
    this.rebuild();
  }

  paint({ x, y }) {
    const { cols, rows } = this.def.size;
    if (x < 0 || y < 0 || x >= cols || y >= rows) return;

    const line = this.def.tiles[y].split('');

    if (this.brush.type === 'creature' || this.brush.type === 'object') {
      const here = this.def.entities.findIndex((e) => e.x === x && e.y === y);
      if (here < 0 && this.brush.type === 'creature' && !ENTITY_CHARS[line[x]]) {
        const ground = tileDef(CHAR_TO_ID[line[x]]);
        if (ground.flags.solid || ground.flags.noCreature) {
          this.hud.flash(`${ground.name} refuses a ${creatureDef(this.brush.id).name}: paint beasts where they can stand`);
          return;
        }
      }
      if (here >= 0) this.def.entities.splice(here, 1);
      else if (this.brush.type === 'object') this.def.entities.push({ kind: this.brush.id, x, y });
      else this.def.entities.push({ kind: this.brush.id, x, y, facing: 'down', axis: 'x' });
      // Overlay brushes leave the ground tile alone, so an egg can sit on water.
      line[x] = ENTITY_CHARS[line[x]] ? '.' : line[x];
      this.def.tiles[y] = line.join('');
      this.rebuild();
      return;
    }

    if (this.brush.type === 'erase') {
      const here = this.def.entities.findIndex((e) => e.x === x && e.y === y);
      if (here >= 0) this.def.entities.splice(here, 1);
      for (const k of ['start', 'finish']) {
        if (this.def[k] && this.def[k].x === x && this.def[k].y === y) this.def[k] = null;
      }
      line[x] = '.';
      this.def.tiles[y] = line.join('');
      this.rebuild();
      return;
    }

    if (this.brush.type === 'entity') {
      const ch = this.brush.id;
      if (ch === 'S' || ch === 'F') {
        for (let i = 0; i < this.def.tiles.length; i++) {
          this.def.tiles[i] = this.def.tiles[i].replace(new RegExp(`\\${ch}`, 'g'), '.');
        }
        this.def[ch] = null;
      }
      const here = this.def.entities.findIndex((e) => e.x === x && e.y === y);
      if (here >= 0) this.def.entities.splice(here, 1);
      if (line[x] === '.' || ENTITY_CHARS[line[x]]) {
        // Bare ground: the object can be written straight into the rows.
        line[x] = line[x] === ch ? '.' : ch;
      } else if (ch === 'S' || ch === 'F') {
        this.def[ch] = { x, y };            // a start or exit on ice is a field, not a character
      } else {
        // Anything else keeps the tile under it: a heart on ice, a crate on a bridge.
        this.def.entities.push({ kind: ENTITY_CHARS[ch], x, y });
      }
      this.def.tiles[y] = line.join('');
      this.rebuild();
      return;
    }

    const here = this.def.entities.findIndex((e) => e.x === x && e.y === y);
    if (here >= 0) this.def.entities.splice(here, 1);
    line[x] = tileChar(this.brush.id);
    this.def.tiles[y] = line.join('');
    this.rebuild();
  }

  /** A fresh scatter of rock, water, trees and beasts, with the corners kept for start and exit. */
  rollBoard() {
    const { cols, rows } = this.def.size;
    const rowsArr = rowsOf(cols, rows, '.');
    const pick = (p) => (Math.random() < p);
    for (let y = 0; y < rows; y++) {
      let row = rowsArr[y];
      for (let x = 0; x < cols; x++) {
        if (pick(0.12)) row = setChar(row, x, '#');
        else if (pick(0.05)) row = setChar(row, x, 'W');
        else if (pick(0.03)) row = setChar(row, x, 'T');
        else if (pick(0.02)) row = setChar(row, x, ',');
      }
      rowsArr[y] = row;
    }
    rowsArr[0] = setChar(rowsArr[0], 0, 'S');
    rowsArr[rows - 1] = setChar(rowsArr[rows - 1], cols - 1, 'F');
    this.def.tiles = rowsArr;
    const kinds = Object.keys(CREATURES);
    this.def.entities = [];
    const free = [];
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const ch = rowsArr[y][x];
        if (ENTITY_CHARS[ch]) continue;
        const ground = tileDef(CHAR_TO_ID[ch]);
        if (!ground.flags.solid && !ground.flags.noCreature) free.push({ x, y });
      }
    }
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n && free.length; i++) {
      const at = free.splice(Math.floor(Math.random() * free.length), 1)[0];
      this.def.entities.push({ kind: kinds[Math.floor(Math.random() * kinds.length)], x: at.x, y: at.y, facing: 'down', axis: 'x' });
    }
  }

  /**
   * Roll until the solver can prove the board, then stop. A random map that cannot be finished is
   * not a starting point, it is a curiosity, and now there is no reason to settle for one.
   */
  randomise() {
    let verdict = null, tries = 0;
    for (; tries < 8; tries++) {
      this.rollBoard();
      const { def: checked, errors } = validateDef(this.def);
      if (errors.length) continue;
      try { verdict = solveStatic(createState(checked), { maxNodes: 20000 }); } catch { verdict = null; }
      if (verdict && verdict.status === 'solved') break;
    }
    this.rebuild();
    this.hud.flash(verdict && verdict.status === 'solved'
      ? `Randomised — solvable in ${verdict.moves.length} presses, after ${tries + 1} ${tries ? 'boards' : 'board'}`
      : 'Randomised — eight boards and none provable, check it yourself');
  }

  rebuild({ skipText = false } = {}) {
    const { def } = this;
    this.route = null;          // any proof belongs to the board it was found on, not this one
    const { def: checked, errors, warnings } = validateDef(def);
    let preview = null;
    if (!errors.length) {
      try { preview = createState(checked); } catch (e) { errors.push(`could not build: ${e.message}`); }
    }
    this.preview = preview;

    const why = preview && unsolvableWhy(preview);
    if (why) warnings.push(`${why} — the finish may be unreachable from the start`);

    // A cheap pass at the harder question. `unsolvableWhy` waves at water because crates exist;
    // this one moves the crates. A small node cap keeps it under a keystroke, and a capped search
    // can still prove a map unsolvable — it just cannot always find the route.
    let proof = null;
    if (preview) {
      try { proof = solveStatic(preview, { maxNodes: 20000 }); } catch { proof = null; }
      if (proof && proof.status === 'unsolvable') {
        warnings.push('no route exists even if every beast steps aside: the crates, ice and liquids do not allow it');
      }
    }

    const err = document.getElementById('edErrors');
    err.hidden = !errors.length;
    err.textContent = errors.join('\n');
    const ok = document.getElementById('edOk');
    const okLines = [];
    if (!errors.length) {
      okLines.push(`${def.size.cols}×${def.size.rows} grid OK · ${preview.creatures.length} creatures · ${preview.total} hearts`);
      if (preview.powers.length) okLines.push(`framers grant: ${preview.powers.map((p) => p.kind).join(', ')}`);
      if (proof && proof.status === 'solved') {
        okLines.push(proof.certain === false
          ? `a route in ${proof.moves.length} presses, but only by holding the current still`
          : `solvable in ${proof.moves.length} presses, crates and ice${proof.currents ? ' and the current' : ''} included`);
      }
    }
    if (warnings.length) okLines.push('warnings: ' + warnings.join('; '));
    ok.hidden = !okLines.length;
    ok.textContent = okLines.join('\n');

    const chips = document.getElementById('edPowers');
    if (chips) {
      [...chips.children].forEach((b, i) => b.classList.toggle('is-active', (def.powers || []).includes(POWER_LIST[i])));
    }

    if (!skipText) {
      const text = document.getElementById('edText');
      if (document.activeElement !== text) text.value = def.tiles.join('\n');
    }
    document.getElementById('edCols').value = def.size.cols;
    document.getElementById('edRows').value = def.size.rows;
    document.getElementById('edName').value = def.name;
    document.getElementById('edMode').value = def.mode || 'realtime';

    const avail = this.canvas.parentElement.clientWidth - 2;
    this.tilePx = Math.max(16, Math.min(40, Math.floor(avail / def.size.cols)));
    this.renderer.fit(def.size.cols, def.size.rows, avail, 900);
    this.tilePx = this.renderer.tilePx;
  }

  playtest() {
    const { def: checked, errors } = validateDef(this.def);
    if (errors.length) return;
    // A playtest has no "next level" to go to, so say where the win card will take the player
    // instead — main.js sets `playtestNote` to the label and the screen to fall back to.
    if (this.playtestNote) {
      this.hud.nextLabel = this.playtestNote.label;
      this.hud.playtestReturn = this.playtestNote.to;
    }
    this.game.loadDef(checked);
    this.show('play');
  }

  /**
   * The full search, uncapped, and the answer in plain words. `solved` is a route the terrain
   * allows; `unsolvable` is a proof that no such route exists; anything else is honesty about
   * mechanics the solver does not model or road it could not finish walking.
   */
  prove() {
    const { def: checked, errors } = validateDef(this.def);
    if (errors.length) { this.hud.flash('Fix the errors before asking for a proof'); return; }
    let st;
    try { st = createState(checked); } catch (e) { this.hud.flash(`Could not build the map: ${e.message}`); return; }

    const r = solveStatic(st, { maxNodes: 400000 });
    let note;
    if (r.status === 'unmodelled') note = `cannot judge this map: ${r.why} are outside the model`;
    else if (r.status === 'unknown') note = `searched ${r.nodes.toLocaleString('en-US')} positions and ran out of road — probably fine, but unproven`;
    else if (r.status === 'unsolvable') note = 'no route: the exit, the gate and the key cannot all be satisfied';
    else note = `solvable in ${r.moves.length} presses: ${r.moves.slice(0, 18).join(' ')}${r.moves.length > 18 ? ' …' : ''}` +
      (r.certain === false ? ' — but only by holding the current still, which the clock will not allow' : '');

    this.rebuild();
    if (r.status === 'solved') this.route = r.path;
    const ok = document.getElementById('edOk');
    ok.hidden = false;
    ok.textContent = (ok.textContent ? ok.textContent + '\n' : '') + 'solver — ' + note;
    this.hud.flash(r.status === 'solved' ? `Solvable in ${r.moves.length} presses` : note);
  }

  /** The map exactly as it would be saved to a file: used by the share link and the tests. */
  exportJson() {
    return JSON.stringify(this.def, null, 2);
  }

  download() {
    const blob = new Blob([JSON.stringify(this.def, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(this.def.name || 'level').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      this.hud.flash('Copied');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      this.hud.flash('Copied');
    }
  }

  /**
   * Adopts a map that already exists — a shipped level, a paste, a share link — so it can be
   * edited. The def is copied: the editor must not scribble on the level being played.
   */
  editDef(def) {
    const copy = JSON.parse(JSON.stringify(def || {}));
    copy.tiles = copy.tiles && copy.tiles.length ? copy.tiles : rowsOf(12, 12, '.');
    copy.size = { cols: copy.tiles[0].length, rows: copy.tiles.length };
    copy.entities = copy.entities || [];
    copy.powers = copy.powers || [];
    copy.name = copy.name || 'My level';
    this.def = copy;
    this.rebuild();
  }

  sync() { this.rebuild(); }

  loop() {
    const frame = (t) => {
      this.time = t;
      if (this.preview) {
        this.renderer.draw(this.preview, t, null);
        if (this.route) this.paintRoute(t);
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /**
   * The route the solver proved, as a dotted walk. A ring marks a press that shoved a Framer, a
   * lettered circle a press that spent a power: those are the places an author needs to look at.
   */
  paintRoute(time) {
    const { ctx } = this.renderer;
    const s = this.renderer.tilePx;
    const pts = this.route;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(246, 214, 122, 0.7)';
    ctx.lineWidth = Math.max(2, s * 0.13);
    ctx.setLineDash([s * 0.2, s * 0.24]);
    ctx.lineDashOffset = -((time / 26) % (s * 0.44));
    ctx.beginPath();
    pts.forEach((p, i) => {
      const cx = (p.x + 0.5) * s, cy = (p.y + 0.5) * s;
      if (i) ctx.lineTo(cx, cy);
      else ctx.moveTo(cx, cy);
    });
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.lineWidth = Math.max(1.5, s * 0.06);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `${Math.round(s * 0.34)}px ui-monospace, monospace`;
    for (const p of pts) {
      if (!p.dir) continue;
      const cx = (p.x + 0.5) * s, cy = (p.y + 0.5) * s;
      if (p.dir.includes(':')) {
        ctx.strokeStyle = 'rgba(140, 220, 255, 0.9)';
        ctx.fillStyle = 'rgba(190, 236, 255, 0.95)';
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillText(p.dir.split(':')[0][0].toUpperCase(), cx, cy);
      } else if (p.pushed) {
        ctx.strokeStyle = 'rgba(246, 214, 122, 0.95)';
        ctx.beginPath();
        ctx.arc(cx, cy, s * 0.22, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}

function rowsOf(cols, rows, fill) {
  return Array.from({ length: rows }, () => new Array(cols).fill(fill).join(''));
}

// Strings are immutable, so every tile edit goes through here.
function setChar(row, x, ch) {
  return row.slice(0, x) + ch + row.slice(x + 1);
}

function blankDef() {
  const tiles = rowsOf(12, 12, '.');
  tiles[0] = setChar(tiles[0], 0, 'S');
  tiles[11] = setChar(tiles[11], 11, 'F');
  return {
    name: 'My level',
    author: '',
    version: 1,
    size: { cols: 12, rows: 12 },
    mode: 'realtime',
    tiles,
    entities: [],
    powers: [],
    pom: { color: '#3b82f6' },
  };
}
