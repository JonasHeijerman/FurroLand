// The grid. Pure data: a flat array of tile ids, row-major. No DOM, no canvas.

import { CHAR_TO_ID, ENTITY_CHARS, tileChar } from '../config/tiles.js';

export function makeBoard(cols, rows, fill = 'floor') {
  return { cols, rows, cells: new Array(cols * rows).fill(fill) };
}

export function inBounds(board, x, y) {
  return x >= 0 && y >= 0 && x < board.cols && y < board.rows;
}

export function getTile(board, x, y) {
  if (!inBounds(board, x, y)) return null;
  return board.cells[y * board.cols + x];
}

export function setTile(board, x, y, id) {
  if (!inBounds(board, x, y)) return false;
  board.cells[y * board.cols + x] = id;
  return true;
}

export function forEachTile(board, cb) {
  for (let y = 0; y < board.rows; y++) {
    for (let x = 0; x < board.cols; x++) cb(board.cells[y * board.cols + x], x, y);
  }
}

export function cloneBoard(board) {
  return { cols: board.cols, rows: board.rows, cells: board.cells.slice() };
}

/**
 * Turns ASCII rows into a board plus a list of entity placements.
 * Characters that name an entity (S, F, E, H, ?, C, K, P) paint `floor` into the grid and are
 * returned in `extras` so the loader can create the entity there.
 *
 * Returns { board, extras, errors }.
 */
export function boardFromRows(rows) {
  const errors = [];
  const extras = [];
  const cols = rows.length ? rows[0].length : 0;
  const board = makeBoard(cols, rows.length);

  rows.forEach((row, y) => {
    if (row.length !== cols) {
      errors.push(`row ${y} is ${row.length} chars wide, expected ${cols}`);
      return;
    }
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ENTITY_CHARS[ch] && ch !== 'o') {
        board.cells[y * cols + x] = 'floor';
        extras.push({ char: ch, kind: ENTITY_CHARS[ch], x, y });
        continue;
      }
      const id = CHAR_TO_ID[ch];
      if (!id) {
        errors.push(`row ${y}, col ${x}: unknown tile character '${ch}'`);
        board.cells[y * cols + x] = 'floor';
        continue;
      }
      board.cells[y * cols + x] = id;
    }
  });

  return { board, extras, errors };
}

/** Inverse of boardFromRows: board + entity placements -> ASCII rows. */
export function boardToRows(board, placements = []) {
  const byPos = new Map();
  for (const p of placements) byPos.set(`${p.x},${p.y}`, p.char);
  const rows = [];
  for (let y = 0; y < board.rows; y++) {
    let line = '';
    for (let x = 0; x < board.cols; x++) {
      const over = byPos.get(`${x},${y}`);
      line += over ? over.char : tileChar(board.cells[y * board.cols + x]);
    }
    rows.push(line);
  }
  return rows;
}
