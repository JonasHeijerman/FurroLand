// Boot: build the controller, wire navigation, load the shipped level set, and honour a
// share link in the URL hash.

import { GameController } from './game/GameController.js';
import { Hud } from './game/Hud.js';
import { Input } from './game/Input.js';
import { loadManifest, loadManifestEntry, readDroppedFile } from './io/MapLoader.js';
import { createState } from './core/Rules.js';
import { Renderer } from './render/Renderer.js';
import { mapFromHash } from './io/Share.js';
import { Store } from './io/Store.js';
import { LEGEND } from './io/MapSerializer.js';
import { CREATURES } from './config/creatures.js';
import { EditorController } from './editor/EditorController.js';

const canvas = document.getElementById('board');
const hud = new Hud();
const input = new Input();
input.attach(document.getElementById('stage'));

const game = new GameController({ canvas, hud, input });
game.onScreenChange = (kind) => {
  if (kind === 'game') hud.hideOverlay();
};

let manifest = [];
let currentIndex = 0;

// ---------------------------------------------------------------- navigation
const screens = ['play', 'levels', 'editor', 'help'];
function show(name) {
  for (const s of screens) {
    document.getElementById(`screen-${s}`).classList.toggle('is-active', s === name);
  }
  for (const b of document.querySelectorAll('.nav [data-nav]')) {
    b.classList.toggle('is-active', b.dataset.nav === name);
  }
  if (name === 'editor') editor?.sync();
  if (name === 'play') game.resize();
}
for (const b of document.querySelectorAll('.nav [data-nav]')) {
  b.addEventListener('click', () => show(b.dataset.nav));
}

// ---------------------------------------------------------------- controls
for (const b of document.querySelectorAll('.dpad-btn')) {
  const dir = b.dataset.dir;
  const down = (e) => { e.preventDefault(); input.pressDir(dir); };
  const up = (e) => { e.preventDefault(); input.releaseDir(dir); };
  b.addEventListener('pointerdown', down);
  b.addEventListener('pointerup', up);
  b.addEventListener('pointerleave', up);
  b.addEventListener('pointercancel', up);
}
document.getElementById('btnShot').addEventListener('click', () => game.doShot());
// A tap on the board is a magic shot: on a phone there is no space bar under the thumb.
input.on('tap', () => game.doShot());
document.getElementById('btnPower').addEventListener('click', () => game.doPower());
document.getElementById('btnUndo').addEventListener('click', () => game.undo());
document.getElementById('btnRestart').addEventListener('click', () => game.restart());
document.getElementById('btnEdit').addEventListener('click', () => {
  if (!editor) return;
  editor.editDef(game.state.def);
  show('editor');
  hud.flash(`Editing “${game.state.name}”`);
});
document.getElementById('btnPause').addEventListener('click', () => game.togglePause());
// A real-time board keeps moving while you read another tab, and the creatures do not wait.
// Put the level down for you instead, so coming back is never a funeral.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !game.paused && game.state && game.state.status === 'playing') game.togglePause();
});
document.getElementById('muteBtn').addEventListener('click', () => game.toggleMute());

/**
 * What the overlay's buttons do depends on why the overlay is up — and each one does what its label
 * says. A win offers the next level, a replay of this one and the list. The end of the set has no
 * next level, so it offers the list, a replay and the editor. Death offers a restart and the list.
 */
const overlayActions = () => {
  const replay = () => game.restart();
  const toLevels = () => show('levels');
  const toEditor = () => show('editor');
  switch (hud.status) {
    case 'won': return { replay, levels: toLevels, onward: () => nextLevel() };
    case 'finished': return { replay, levels: toLevels, onward: toEditor };
    case 'paused': return { replay, levels: () => game.togglePause(), onward: () => game.togglePause() };
    default: return { replay, levels: toLevels, onward: replay };   // dead, gameover, anything else
  }
};
// The card's buttons are laid out by what the run just did, so each one is read by its own slot.
const OVERLAY_SLOTS = {
  won: ['onward', 'replay', 'levels'],
  finished: ['levels', 'replay', 'onward'],
  gameover: ['replay', 'levels'],
  dead: ['replay', 'levels'],
  paused: ['onward', 'replay'],
};
const OVERLAY_BUTTONS = [hud.el.overlayPrimary, hud.el.overlaySecondary, hud.el.overlayThird];
OVERLAY_BUTTONS.forEach((el, slot) => {
  el.addEventListener('click', () => {
    const names = OVERLAY_SLOTS[hud.status] || OVERLAY_SLOTS.gameover;
    const fn = overlayActions()[names[slot]];
    if (fn) fn();
  });
});
// Enter is the same as the highlighted button, so the end of a run can be walked away from without
// finding the mouse.
input.on('enter', () => {
  if (!hud.el.overlay.hidden) hud.el.overlayPrimary.click();
});

// Unlock audio on the first gesture, as browsers require.
const unlock = () => { game.audio.unlock(); game.audio.setMuted(Store.get('muted', false)); };
window.addEventListener('pointerdown', unlock, { once: true });
window.addEventListener('keydown', unlock, { once: true });

// ---------------------------------------------------------------- levels
const THUMB_PX = 7;

/**
 * A seven-pixel-per-tile preview of the level, drawn by the same renderer the game plays with,
 * so the card shows the map as it will be seen. Painted after the card appears: thirteen maps
 * should never hold up the list.
 */
async function paintThumb(canvas, entry) {
  try {
    const { def, errors } = await loadManifestEntry(entry);
    if (!def || errors.length) return;
    const state = createState(def);
    const cols = state.board.cols, rows = state.board.rows;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(cols * THUMB_PX * dpr);
    canvas.height = Math.round(rows * THUMB_PX * dpr);
    const r = new Renderer(canvas);
    r.tilePx = THUMB_PX;
    r.cols = cols;
    r.rows = rows;
    r.dpr = dpr;
    r.draw(state, 0, null);
    canvas.classList.add('ready');
  } catch {
    // A map that will not build should not take the rest of the list down with it.
  }
}

async function buildLevelList() {
  const list = document.getElementById('levelList');
  list.textContent = '';
  let cleared = 0;
  manifest.forEach((entry, i) => {
    const card = document.createElement('button');
    card.className = 'level-card';
    const best = Store.get(`best:${entry.name}`, 0);
    card.innerHTML = `
      <canvas class="thumb" width="${(entry.size?.cols ?? 12) * THUMB_PX}" height="${(entry.size?.rows ?? 12) * THUMB_PX}"></canvas>
      <span class="card-body">
        <h4></h4>
        <div class="meta"></div>
        <div class="tags"></div>
        <div class="best"></div>
      </span>`;
    paintThumb(card.querySelector('.thumb'), entry);
    card.querySelector('h4').textContent = entry.name;
    card.querySelector('.meta').textContent =
      `${entry.author || 'unknown'} · ${entry.size?.cols ?? '?'}×${entry.size?.rows ?? '?'}`;
    const tags = card.querySelector('.tags');
    for (const t of entry.tags || []) {
      const s = document.createElement('span');
      s.className = 'tag';
      s.textContent = t;
      tags.appendChild(s);
    }
    card.querySelector('.best').textContent = best ? `best ${best.toLocaleString('en-US')}` : '';
    if (best) cleared++;
    card.addEventListener('click', () => playIndex(i));
    list.appendChild(card);
  });
  // A tally, so a long set is navigable at a glance and a finished run says so.
  const line = document.getElementById('levelProgress');
  if (line) line.textContent = manifest.length ? `${cleared} of ${manifest.length} cleared` : '';
}

// Where the win overlay's main button goes when there is no next level to walk on to: back to the
// editor after a playtest, back to the list after a map that was pasted, dropped or shared.
const RETURN_LABEL = { levels: 'Back to the level list', editor: 'Back to the editor' };

async function playIndex(i) {
  const entry = manifest[i];
  if (!entry) return;
  const { def, errors, warnings } = await loadManifestEntry(entry);
  if (!def || errors.length) {
    reportErrors(['`' + entry.file + '`', ...errors, ...warnings]);
    return;
  }
  currentIndex = i;
  hud.playtestReturn = entry.file === null ? 'levels' : null;
  hud.nextLabel = entry.file === null ? RETURN_LABEL.levels
    : i + 1 < manifest.length ? 'Next level' : 'Finish the set';
  game.loadDef(def);
  show('play');
}

const clearedCount = () => manifest.filter((e) => Store.get(`best:${e.name}`, 0) > 0).length;
const runPoints = () => manifest.reduce((n, e) => n + Store.get(`best:${e.name}`, 0), 0);

/**
 * The end of the set is a screen of its own, not a win card with nowhere to go. It tallies the run
 * and offers the three things still possible: the level list, another walk at the last level, and
 * the editor.
 */
function nextLevel() {
  const where = hud.playtestReturn;
  if (where) { hud.playtestReturn = null; show(where); return; }
  if (currentIndex + 1 < manifest.length) { playIndex(currentIndex + 1); return; }
  const last = manifest[currentIndex];
  hud.finishedOverlay = {
    title: 'That is the last one',
    body: `${clearedCount()} of ${manifest.length} cleared · ${runPoints().toLocaleString('en-US')} points across the set. ` +
      'Open the editor and make your own.',
    primary: 'Level select',
    secondary: `Replay ${last ? last.name : 'the last level'}`,
    third: 'Editor',
  };
  game.markFinished();
}

function reportErrors(lines) {
  const pre = document.getElementById('importErrors');
  pre.hidden = false;
  pre.textContent = lines.join('\n');
  show('levels');
}

// ---------------------------------------------------------------- import
document.getElementById('btnPasteLoad').addEventListener('click', async () => {
  const text = document.getElementById('pasteMap').value.trim();
  if (!text) return;
  const { parseMap } = await import('./io/MapSerializer.js');
  const { def, errors, warnings } = parseMap(text);
  if (!def || errors.length) return reportErrors(['Could not load that map:', ...errors, ...warnings]);
  manifest.push({ name: def.name, author: def.author, file: null, def, size: def.size, tags: ['custom'] });
  buildLevelList();
  playIndex(manifest.length - 1);
});

const filePick = document.getElementById('filePick');
document.getElementById('btnDropPick').addEventListener('click', () => filePick.click());
filePick.addEventListener('change', async () => {
  const f = filePick.files?.[0];
  if (f) await acceptFile(f);
  filePick.value = '';
});

async function acceptFile(file) {
  const { def, errors, warnings } = await readDroppedFile(file);
  if (!def || errors.length) return reportErrors([`Could not load ${file.name}:`, ...errors, ...warnings]);
  manifest.push({ name: def.name, author: def.author, file: null, def, size: def.size, tags: ['custom'] });
  buildLevelList();
  playIndex(manifest.length - 1);
}

window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  const f = e.dataTransfer?.files?.[0];
  if (f) acceptFile(f);
});

// ---------------------------------------------------------------- help
function buildLegend() {
  const tiles = document.getElementById('helpTiles');
  for (const item of LEGEND) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="ch"></span><span><span class="nm"></span> <span class="nt"></span></span>`;
    li.querySelector('.ch').textContent = item.char;
    li.querySelector('.nm').textContent = item.name;
    li.querySelector('.nt').textContent = `— ${item.note}`;
    tiles.appendChild(li);
  }
  const cr = document.getElementById('helpCreatures');
  for (const [id, c] of Object.entries(CREATURES)) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="ch">◆</span><span><span class="nm"></span> <span class="nt"></span></span>`;
    li.querySelector('.nm').textContent = c.name;
    li.querySelector('.nt').textContent = describeCreature(c);
    cr.appendChild(li);
  }
}

function describeCreature(c) {
  const bits = [];
  if (c.lethal) bits.push('a touch is fatal');
  if (c.shoves) bits.push('shoves you into danger');
  if (c.ranged === 'fire') bits.push('breathes fire down its line of sight');
  if (c.ranged === 'sword') bits.push('throws a sword down its line of sight');
  if (c.ranged) bits.push('its fire is stopped by rock and by a crate');
  if (c.stare) bits.push('its stare is lethal, and blocked by rock and crates');
  if (c.dormantUntilGate) bits.push('inert until the last heart is taken');
  if (c.sleepsOnTouch) bits.push('falls asleep for good when touched');
  if (c.shotImmune) bits.push('immune to magic shots and to a blast');
  if (c.brain === 'static') bits.push('never moves');
  bits.push(`after ${c.homage.toLowerCase()} of Eggerland`);
  return '— ' + bits.join(', ');
}

// ---------------------------------------------------------------- boot
let editor = null;

async function boot() {
  buildLegend();
  manifest = await loadManifest();
  await buildLevelList();

  const shared = mapFromHash();
  if (shared) {
    const { validateDef } = await import('./io/MapSerializer.js');
    const { def, errors } = validateDef(shared);
    if (def && !errors.length) {
      manifest.push({ name: def.name, author: def.author, file: null, def, size: def.size, tags: ['shared'] });
      await buildLevelList();
      await playIndex(manifest.length - 1);
    } else {
      reportErrors(['That share link is broken:', ...errors]);
    }
  } else if (manifest.length) {
    await playIndex(0);
  }

  const { EditorController: EC } = await import('./editor/EditorController.js');
  editor = new EC({ game, hud, show });
  editor.playtestNote = { label: RETURN_LABEL.editor, to: 'editor' };

  // Test hook: advance the world without depending on requestAnimationFrame, which browsers
  // throttle to ~1 Hz for an occluded tab. `drive` presses a direction, steps the clock, releases.
  const step = (dt = 16) => game.update(dt);
  const drive = (dir, ms = 200) => {
    input.pressDir(dir);
    for (let t = 0; t < ms; t += 16) game.update(16);
    input.releaseDir(dir);
    for (let t = 0; t < 40; t += 16) game.update(16);
  };

  window.FURROLAND = { game, hud, input, editor, manifest: () => manifest, playIndex, step, drive, show, refreshLevels: () => buildLevelList() };

  game.start();

  if (/selftest/.test(location.hash)) {
    game.stop(); // the harness steps the clock itself, so the frame loop must not race it
    const { runIntegration } = await import('../tests/integration.js?v=' + Date.now());
    try {
      window.SELFTEST = await runIntegration(window.FURROLAND);
    } catch (e) {
      window.SELFTEST = { total: 0, passed: 0, failed: 1, lines: ['harness error: ' + (e && e.stack ? e.stack : e)] };
    }
    game.start();
  }
}

boot();

window.addEventListener('resize', () => { game.resize(); editor?.sync(); });
