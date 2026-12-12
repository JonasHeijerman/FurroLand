// The bitmap factory. Every sprite in the game is a hand-drawn pixel grid (strings of
// characters keyed into a palette) turned once into an offscreen canvas, textured with
// seeded noise and edge bevels, and cached. The renderer blits those canvases 1:1 at
// device resolution, so pixels stay crisp at any tile size and any device pixel ratio.
//
// Nothing here reads game state; it is pure art plumbing.

const CACHE = new Map();

let dpr = 1;

/** Called by the Renderer whenever the canvas backing size changes. */
export function setPixelScale(scale) {
  const next = Math.min(3, Math.max(1, scale || 1));
  if (next !== dpr) {
    dpr = next;
    CACHE.clear();
  }
}

export function invalidatePixelCache() {
  CACHE.clear();
}

/** Device-pixel size for a sprite that occupies `s` CSS pixels. */
export function texSize(s) {
  return Math.max(8, Math.round(s * dpr));
}

/**
 * Get (or build once) a cached sprite canvas. `build(ctx, size)` draws into a
 * size×size device-pixel canvas; the key must change whenever the art does.
 */
export function makeSprite(key, size, build) {
  let c = CACHE.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    build(c.getContext('2d'), size);
    CACHE.set(key, c);
  }
  return c;
}

/** Integer device-pixel bounds of art cell `i` of `n` across `size`. */
function cellSpan(i, n, size) {
  const a = Math.round((i * size) / n);
  const b = Math.round(((i + 1) * size) / n);
  return [a, b - a];
}

/**
 * Paint a character grid. Unmapped or space characters are transparent. Cells get
 * integer bounds, so the art never smears even when the canvas is mid-shake.
 */
export function paintGrid(ctx, grid, palette, size, ox = 0, oy = 0) {
  const rows = grid.length;
  for (let y = 0; y < rows; y++) {
    const row = grid[y];
    for (let x = 0; x < row.length; x++) {
      const col = palette[row[x]];
      if (!col) continue;
      const [px, pw] = cellSpan(x, row.length, size);
      const [py, ph] = cellSpan(y, rows, size);
      ctx.fillStyle = col;
      ctx.fillRect(ox + px, oy + py, pw, ph);
    }
  }
}

/**
 * Seeded speckle noise over the painted cells: the grain that keeps flat colour from
 * reading as plastic. Deterministic — the same seed always gives the same speckle.
 */
export function addNoise(ctx, grid, palette, size, seed, opts = {}) {
  const { light = 0.08, dark = 0.10, chance = 0.28 } = opts;
  const rows = grid.length;
  for (let y = 0; y < rows; y++) {
    const row = grid[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (!palette[ch]) continue;
      const h = hash2(x, y, seed);
      if (h > chance) continue;
      const [px, pw] = cellSpan(x, row.length, size);
      const [py, ph] = cellSpan(y, rows, size);
      ctx.fillStyle = h < chance * 0.45 ? `rgba(255,244,214,${light})` : `rgba(12,8,4,${dark})`;
      ctx.fillRect(px, py, pw, ph);
    }
  }
}

/**
 * Bevel for sprites with transparent surroundings: cells with air above get a warm
 * highlight, cells with air below get a cool shadow. One pass, every sprite reads
 * carved instead of sticker-flat.
 */
export function addBevel(ctx, grid, palette, size, opts = {}) {
  const { light = 0.30, dark = 0.26, sides = 0.12 } = opts;
  const rows = grid.length;
  for (let y = 0; y < rows; y++) {
    const row = grid[y];
    for (let x = 0; x < row.length; x++) {
      if (!palette[row[x]]) continue;
      const [px, pw] = cellSpan(x, row.length, size);
      const [py, ph] = cellSpan(y, rows, size);
      const airAbove = !palette[cellAt(grid, x, y - 1)];
      const airBelow = !palette[cellAt(grid, x, y + 1)];
      if (airAbove) {
        ctx.fillStyle = `rgba(255,240,200,${light})`;
        ctx.fillRect(px, py, pw, Math.max(1, Math.round(ph * 0.45)));
      }
      if (airBelow) {
        ctx.fillStyle = `rgba(10,6,2,${dark})`;
        ctx.fillRect(px, py + ph - Math.max(1, Math.round(ph * 0.45)), pw, Math.max(1, Math.round(ph * 0.45)));
      }
      const airLeft = !palette[cellAt(grid, x - 1, y)];
      const airRight = !palette[cellAt(grid, x + 1, y)];
      if (airLeft) {
        ctx.fillStyle = `rgba(255,240,200,${sides})`;
        ctx.fillRect(px, py, Math.max(1, Math.round(pw * 0.4)), ph);
      }
      if (airRight) {
        ctx.fillStyle = `rgba(10,6,2,${sides})`;
        ctx.fillRect(px + pw - Math.max(1, Math.round(pw * 0.4)), py, Math.max(1, Math.round(pw * 0.4)), ph);
      }
    }
  }
}

function cellAt(grid, x, y) {
  if (y < 0 || y >= grid.length) return null;
  const row = grid[y];
  if (x < 0 || x >= row.length) return null;
  return row[x];
}

/** Rotate a square character grid 90° clockwise (for arrows, chevrons). */
export function rotateGridCW(grid) {
  const n = grid.length;
  const out = Array.from({ length: n }, () => Array(n));
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) out[x][n - 1 - y] = grid[y][x];
  }
  return out.map((r) => r.join(''));
}

/** Deterministic per-cell pseudo-random in [0,1). */
export function hash2(x, y, seed) {
  let h = (x * 374761393 + y * 668265263 + seed * 2246822519) | 0;
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Paint a few loose pixels (sparks, drips, glints) on top of a sprite. */
export function speckle(ctx, grid, palette, size, seed, count, color, alpha = 0.8) {
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  const rows = grid.length;
  for (let i = 0; i < count; i++) {
    const x = Math.floor(hash2(i, seed, 7) * rows);
    const y = Math.floor(hash2(i, seed, 13) * rows);
    if (!palette[cellAt(grid, x, y)]) continue;
    const [px, pw] = cellSpan(x, rows, size);
    const [py, ph] = cellSpan(y, rows, size);
    ctx.fillRect(px, py, pw, ph);
  }
  ctx.globalAlpha = 1;
}
