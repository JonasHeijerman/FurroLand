// Procedural tile, item and creature art — now as bitmaps. Every sprite is a hand-drawn
// pixel grid (or a small raster recipe) turned once into an offscreen canvas, grain with
// seeded noise, carved with edge bevels, and cached at device resolution. The look is
// chunky 8-bit with painterly detail: warm light from the top left, cool shadow at the
// bottom right, and enough grain that nothing reads as flat vector.

import { TILES, tileDef } from '../config/tiles.js';
import { creatureDef } from '../config/creatures.js';
import { shade, withAlpha, mix } from './Palette.js';
import {
  makeSprite, texSize, paintGrid, addNoise, addBevel, rotateGridCW, hash2, speckle,
} from './PixelArt.js';

// ---------------------------------------------------------------- helpers

const blit = (ctx, tex, x, y, s) => ctx.drawImage(tex, x, y, s, s);

/** Cache-and-return a square sprite texture at device resolution for CSS size s. */
function tex(key, s, build) {
  const size = texSize(s);
  return makeSprite(`${key}|${size}`, size, (c, n) => build(c, n));
}

// ---------------------------------------------------------------- tiles

const FLOOR_GRIDS = [
  [
    'bbbbbbbbbbbbbbbb',
    'beeeeeeebeeeeeee',
    'baaaaaaabaaaaaaa',
    'baaaaaaabaaaaaaa',
    'baagaaaabaaaaaaa',
    'baaaaaaabaaaaaaa',
    'baaaaaaabacaaaaa',
    'bfffffffbfffffff',
    'bbbbbbbbbbbbbbbb',
    'beeeeeeebeeeeeee',
    'baaaaaaabaaaaaaa',
    'baacaaaabaaaaaaa',
    'baaaaaaabaaaaaca',
    'baaaaaaabaaaaaaa',
    'baaaaaaabaaaaaaa',
    'bfffffffbfffffff',
  ],
  [
    'bbbbbbbbbbbbbbbb',
    'beeeeeeebeeeeeee',
    'baaaaaaabaaaaaaa',
    'baaaaaaabaaaaaaa',
    'baaaaaaagbaaaaaa',
    'baaaaaaaggbaaaaa',
    'baaaaaaabagaaaaa',
    'bfffffffbfffffff',
    'bbbbbbbbbbbbbbbb',
    'beeeeeeebeeeeeee',
    'baaaaaaabaaaaaaa',
    'baacaaabaaaaacaa',
    'baaaaaaabaaaaaca',
    'baaaaaaabaaaaaaa',
    'baaaaaabbaaaaaaa',
    'bfffffffbfffffff',
  ],
];

// Row builders: every row is exactly 16 cells, so a grid can never be ragged.
const rowOf = (fn) => Array.from({ length: 16 }, (_, x) => fn(x)).join('');
const rows16 = (fn) => Array.from({ length: 16 }, (_, y) => rowOf((x) => fn(x, y)));

const ROCK_GRID = rows16((x, y) => {
  // dressed stone: lit top and left edges, shadowed bottom and right, speckled face
  if (y === 0) return 'h';
  if (y === 1 && x < 9) return 'h';
  if (x === 0 && y < 7) return 'h';
  if (y === 15 || x === 15) return 'd';
  if (y === 14 && x > 4) return 'd';
  if (x === 14 && y > 8) return 'd';
  const h = hash2(x, y, 3);
  if (h > 0.93) return 'c';
  return 'a';
});

const ROCK_CRACK_B = [
  [5, 6], [6, 7], [6, 8], [7, 9], [7, 10],
];

const WATER_GRID = rows16((x, y) => {
  if (y === 0) return 'h';
  if (y >= 14) return 'b';
  // two crawling ripple lines, plus surface sparkles
  if ((y === 4 || y === 5) && (x + y * 5) % 7 < 3) return 'r';
  if ((y === 9 || y === 10) && (x + y * 3 + 2) % 8 < 3) return 'r';
  if (hash2(x, y, 11) > 0.93) return 'c';
  return 'a';
});

const LAVA_GRID = rows16((x, y) => {
  // a web of cracks in cooled crust; bright cells are where the glow breaks through
  const crackA = (x + y * 2) % 11 < 1;
  const crackB = (x * 2 - y + 16) % 13 < 1;
  const h = hash2(x, y, 23);
  if (crackA || crackB) return h > 0.55 ? 'y' : 'e';
  if (h > 0.9) return 'd';
  return 'a';
});

const BRIDGE_GRID = rows16((x, y) => {
  if (y === 0 || y === 15) return 'd';
  if (x === 0 || x === 15) return 'd';
  if (y === 5 || y === 10) return 'g';
  if (y === 1 || y === 6 || y === 11) return 'h';
  if (x === 2 || x === 13) return 'n';
  return 'a';
});

const SAND_GRID = [
  'aaaaaaaaaaaaaaaa',
  'aaadaaaaaaaadaaa',
  'aaaaaaaaaaaaaaaa',
  'aaaaadaaacaaaaaa',
  'aaacaaaaadaaaaaa',
  'aaaaaaaaaaaaaaaa',
  'aaaaaadaacaaaaaa',
  'aaaadaaaaaaaaaaa',
  'aaaaaaaaacadaaaa',
  'aaadaaaaaaaaaaad',
  'aaaaaaaaaaaaaaaa',
  'aaaaacaaaaadaaaa',
  'aaaadaacaaaaaaaa',
  'aaaaaaaaaaaaaaaa',
  'aaadaaaaaaaadaaa',
  'aaaaaaaacaaaaaaa',
];

const ICE_GRID = rows16((x, y) => {
  const border = x === 0 || y === 0 || x === 15 || y === 15;
  if (border) return 'f';
  // sheen streaks running down-right, one broad crack, a little frost bloom
  const d1 = x - y;
  if (d1 === 3 || d1 === 4 || d1 === 9 || d1 === 10) return 'w';
  if ((x + 2 * y) % 17 === 5) return 'd';
  if (hash2(x, y, 31) > 0.9) return 'w';
  return 'a';
});

const GRASS_GRID = rows16((x, y) => {
  if (y >= 13) return hash2(x, y, 43) > 0.5 ? 'd' : 'a';
  // blades of grass: vertical strokes with bright tips, rooted in soil at the bottom
  const blade = x % 3 === 1;
  if (blade && y >= 4 && y <= 9 && !(y === 9 && x % 6 === 4)) return y === 4 ? 'G' : 'g';
  if (y === 12 && x % 3 === 0) return 'd';
  if (hash2(x, y, 47) > 0.9) return 'G';
  return 'a';
});

const TREE_GRID = [
  'ckkcckkkcckkcckk',
  'kcccccckccccckkk',
  'ccccckkccccckkkc',
  'ccCccccccckkkccc',
  'cCcccCcccccckccc',
  'ccccccccccckkkkk',
  'ccckkcccccccckkc',
  'cckkkkkkccccckkc',
  'cckkkkkkkccccccc',
  'cckkkkkkkkcccccc',
  'cckkkkkkkkkkcccc',
  'cckkkkkkkkkkcccc',
  'cckkkkttkkkkcccc',
  'cckkkkttkkkkkccc',
  'cckkkktttkkkkccc',
  'cckkkkttkkkkcccc',
];

const SPIKE_GRID = [
  'bbbbbbbbbbbbbbbb',
  'bbbbbbbbbbbbbbbb',
  '...l....l....l..',
  '..lmd..lmd..lmd.',
  '..lmd..lmd..lmd.',
  '..lmd..lmd..lmd.',
  '..lmd..lmd..lmd.',
  '..lmd..lmd..lmd.',
  '..lmd..lmd..lmd.',
  '..lmd..lmd..lmd.',
  '..ddd..ddd..ddd.',
  'bbbpbbbbbbbpbbbp'.slice(0, 16),
  'bbbbbbbbbbbbbbbb',
  'bbbbbbbbbbbbbbbb',
  'bbbbbbbbbbbbbbbb',
  'bbbbbbbbbbbbbbbb',
];

const WARP_GRID = null; // built by raster recipe below

const ARROW_UP = [
  '................',
  '................',
  '.......gg.......',
  '......gggg......',
  '.....gggggg.....',
  '....wggggggg....',
  '...gggggggggg...',
  '.......gg.......',
  '.......gg.......',
  '.......gg.......',
  '.......gg.......',
  '.......gg.......',
  '.......gg.......',
  '.......gg.......',
  '................',
  '................',
];

// ---------------------------------------------------------------- tile palettes

function tilePalette(id) {
  const def = tileDef(id);
  const base = def.color;
  const edge = def.edge;
  switch (id) {
    case 'floor':
      return { a: base, b: shade(base, -0.42), c: shade(base, 0.22), e: shade(base, 0.10), f: shade(base, -0.20), g: shade(base, -0.3) };
    case 'rock':
      return { a: base, h: shade(edge, 0.14), d: shade(base, -0.34), c: shade(base, 0.2), k: shade(base, -0.55) };
    case 'water':
    case 'current_up':
    case 'current_down':
    case 'current_left':
    case 'current_right':
      return {
        a: base, b: shade(base, -0.25), c: shade(base, 0.14), h: shade(edge, 0.2),
        r: mix(edge, '#cfe9ff', 0.5), d: shade(base, -0.4),
      };
    case 'lava':
      return { a: shade(base, -0.38), e: edge, y: '#ffd27a', d: shade(base, -0.52) };
    case 'bridge':
      return {
        a: shade(base, 0.05), b: base, d: shade(base, -0.38), h: shade(edge, 0.16),
        g: shade(base, -0.55), n: shade(edge, 0.34),
      };
    case 'sand':
      return { a: base, c: shade(base, 0.24), d: shade(base, -0.3) };
    case 'ice':
      return {
        a: base, f: shade(edge, -0.28), w: '#eef8ff', d: mix(base, '#3f6d94', 0.6),
      };
    case 'grass':
      return { a: base, g: shade(edge, -0.08), G: shade(edge, 0.22), d: shade(base, -0.4) };
    case 'tree':
      return { c: base, C: shade(edge, 0.24), k: shade(base, -0.24), t: '#5a3f28' };
    case 'spike':
      return { b: shade(base, -0.45), p: shade(base, -0.12), l: shade(edge, 0.3), m: edge, d: shade(edge, -0.42) };
    case 'warp':
      return { h: '#0d1017', p: edge, q: shade(edge, 0.32), v: shade(edge, -0.35) };
    default: {
      const arrow = def.flags.arrow;
      if (arrow) return { a: shade(base, 0.02), g: edge, w: shade(edge, 0.35), d: shade(edge, -0.3) };
      return { a: base };
    }
  }
}

const TILE_NOISE = {
  floor: { light: 0.05, dark: 0.09, chance: 0.22 },
  rock: { light: 0.07, dark: 0.11, chance: 0.3 },
  water: { light: 0.05, dark: 0.07, chance: 0.18 },
  lava: { light: 0.06, dark: 0.14, chance: 0.34 },
  bridge: { light: 0.06, dark: 0.12, chance: 0.3 },
  sand: { light: 0.14, dark: 0.16, chance: 0.5 },
  ice: { light: 0.06, dark: 0.05, chance: 0.14 },
  grass: { light: 0.07, dark: 0.1, chance: 0.26 },
  tree: { light: 0.08, dark: 0.12, chance: 0.3 },
  spike: { light: 0.05, dark: 0.09, chance: 0.2 },
  warp: { light: 0.05, dark: 0.08, chance: 0.2 },
};

function tileVariant(id, gx, gy) {
  const seed = gx * 91 + gy * 137;
  const h = hash2(gx, gy, 17);
  return { seed, variant: h > 0.5 ? 1 : 0, flip: hash2(gx, gy, 29) > 0.5 };
}

function waterFrame(time) {
  return Math.floor(time / 340) % 2;
}

function buildWaterGrid(frame) {
  // Two ripple phases: shift the dash rows so the surface crawls.
  const g = WATER_GRID.map((r) => r.split(''));
  const shift = frame === 0 ? 0 : 2;
  for (const row of [4, 5, 9, 10]) {
    const g2 = g[row].slice();
    for (let x = 0; x < 16; x++) g[row][x] = g2[(x + shift) % 16];
    // second ripple line keeps its own phase for a less metronomic surface
    if (row >= 9) {
      const g3 = g[row].slice();
      for (let x = 0; x < 16; x++) g[row][x] = g3[(x + (shift + 1) % 16) % 16];
    }
  }
  return g.map((r) => r.join(''));
}

function buildCurrentGrid(flow, frame) {
  // Water base, then three chevrons marching downstream (apex leading the flow).
  const g = buildWaterGrid(frame).map((r) => r.split(''));
  const vertical = flow === 'up' || flow === 'down';
  const sign = flow === 'down' || flow === 'right' ? 1 : -1;
  const phase = frame % 3;
  for (let i = 0; i < 3; i++) {
    const along = 1 + ((i * 5 + phase * 2) % 13);
    // apex, then the two arms sweeping back against the flow
    const pts = [[0, 0], [-2 * sign, -1], [-2 * sign, 1]];
    for (const [da, dc] of pts) {
      const pos = along + da;
      if (pos < 1 || pos > 14) continue;
      let px, py;
      if (vertical) { px = 8 + dc; py = sign > 0 ? pos : 15 - pos; }
      else { py = 8 + dc; px = sign > 0 ? pos : 15 - pos; }
      if (px >= 1 && px <= 14 && py >= 1 && py <= 14) g[py][px] = 'c';
    }
  }
  return g.map((r) => r.join(''));
}

function buildWarp(ctx, n, frame) {
  // A hole ringed by runes: raster so the circle stays true at any size.
  const c = n / 16;
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = x + 0.5 - 8, dy = y + 0.5 - 8;
      const d = Math.hypot(dx, dy);
      let col = null;
      if (d < 5.1) {
        col = hash2(x, y, 5) > 0.82 ? '#1a1030' : '#0d1017';
        // swirl arms, rotating with the frame
        const ang = Math.atan2(dy, dx);
        const arm = ((ang / (Math.PI * 2)) * 3 + d * 0.22 + frame * 0.33) % 1;
        if (d > 1.2 && d < 4.6 && arm < 0.12) col = '#241a45';
      } else if (d < 6.9) {
        const ang = Math.atan2(dy, dx);
        const lit = ((ang / (Math.PI * 2)) * 6 + frame * 0.5) % 1;
        col = lit < 0.5 ? (hash2(x, y, 9) > 0.6 ? '#7a5cc8' : '#69c6d8') : '#4a3a80';
        col = lit < 0.18 ? '#b9a6ff' : col;
      }
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(Math.round((x * n) / 16), Math.round((y * n) / 16),
        Math.max(1, Math.round(((x + 1) * n) / 16) - Math.round((x * n) / 16)),
        Math.max(1, Math.round(((y + 1) * n) / 16) - Math.round((y * n) / 16)));
    }
  }
}

export function drawTile(ctx, id, x, y, s, time = 0, gx = 0, gy = 0) {
  drawTileBitmap(ctx, id, x, y, s, time, gx, gy);
}

function drawTileBitmap(ctx, id, x, y, s, time, gx, gy) {
  const def = tileDef(id);
  const { seed, variant, flip } = tileVariant(id, gx, gy);
  const pal = tilePalette(id);

  if (id.startsWith('current_')) {
    const flow = def.flags.current;
    const frame = Math.floor(time / 260) % 3;
    const grid = buildCurrentGrid(flow, frame);
    const t = tex(`tile:${id}:${frame}`, s, (c, n) => {
      paintGrid(c, grid, pal, n);
      addNoise(c, grid, pal, n, seed + 3, TILE_NOISE.water);
    });
    blit(ctx, t, x, y, s);
    return;
  }

  if (id === 'water') {
    const frame = waterFrame(time);
    const grid = buildWaterGrid(frame);
    const t = tex(`tile:water:${frame}`, s, (c, n) => {
      paintGrid(c, grid, pal, n);
      addNoise(c, grid, pal, n, seed, TILE_NOISE.water);
    });
    blit(ctx, t, x, y, s);
    return;
  }

  if (id === 'warp') {
    const frame = Math.floor(time / 420) % 2;
    const t = tex(`tile:warp:${frame}`, s, (c, n) => buildWarp(c, n, frame));
    blit(ctx, t, x, y, s);
    return;
  }

  if (id === 'lava') {
    const frame = Math.floor(time / 380) % 3;
    const heat = [shade('#e0632c', -0.12), '#e0632c', shade('#e0632c', 0.14)][frame];
    const p = { ...pal, e: heat, y: frame === 1 ? '#ffd27a' : '#f5b45e' };
    const t = tex(`tile:lava:${frame}`, s, (c, n) => {
      paintGrid(c, LAVA_GRID, p, n);
      addNoise(c, LAVA_GRID, p, n, seed, TILE_NOISE.lava);
      speckle(c, LAVA_GRID, p, n, seed + 11, 4, '#ffd27a', 0.5 + frame * 0.15);
    });
    blit(ctx, t, x, y, s);
    return;
  }

  if (def.flags.arrow) {
    let grid = ARROW_UP;
    const dir = def.flags.arrow;
    const spins = dir === 'right' ? 1 : dir === 'down' ? 2 : dir === 'left' ? 3 : 0;
    for (let i = 0; i < spins; i++) grid = rotateGridCW(grid);
    const floorPal = tilePalette('floor');
    const t = tex(`tile:arrow:${dir}`, s, (c, n) => {
      paintGrid(c, FLOOR_GRIDS[0], floorPal, n);
      paintGrid(c, grid, pal, n);
      addNoise(c, FLOOR_GRIDS[0], floorPal, n, seed, { light: 0.04, dark: 0.08, chance: 0.18 });
    });
    blit(ctx, t, x, y, s);
    return;
  }

  let grid;
  switch (id) {
    case 'floor':
      grid = variant ? FLOOR_GRIDS[1] : FLOOR_GRIDS[0];
      break;
    case 'rock': {
      grid = ROCK_GRID.slice();
      if (variant) {
        for (const [px, py] of ROCK_CRACK_B) {
          const row = grid[py].split('');
          row[px] = 'k';
          grid[py] = row.join('');
        }
      }
      break;
    }
    case 'bridge': grid = BRIDGE_GRID; break;
    case 'sand': grid = SAND_GRID; break;
    case 'ice': grid = ICE_GRID; break;
    case 'grass': grid = GRASS_GRID; break;
    case 'tree': grid = TREE_GRID; break;
    default: grid = SPIKE_GRID;
  }

  const noiseOpts = TILE_NOISE[id] || { light: 0.05, dark: 0.09, chance: 0.24 };
  const t = tex(`tile:${id}:${variant}`, s, (c, n) => {
    paintGrid(c, grid, pal, n);
    addNoise(c, grid, pal, n, seed, noiseOpts);
  });
  blit(ctx, t, x, y, s);
}

// ---------------------------------------------------------------- items

const CRATE_GRID = [
  '..DDDDDDDDDDDD..',
  '.DLLLLLLLLLLLLD.',
  '.DLaaaaaaaaaaLD.',
  '.DLaaaLaaaLaaLD.',
  '.DLaaLaaaaaLaLD.',
  '.DLaaLaadaaLaLD.',
  '.DLaaLaadaaLaLD.',
  '.DLaaLaaaaaLaLD.',
  '.DLaaaLaaaLaaLD.',
  '.DLaaaaaaaaaaLD.',
  '.DLaaaaaaaaaaLD.',
  '.DLLLLLLLLLLLLD.',
  '.DFFFFFFFFFFFFD.',
  '.DDDDDDDDDDDDDD.',
  '..DDDDDDDDDDDD..',
  '................',
];

const HEART_GRID = [
  '................',
  '................',
  '..rrr......rrr..',
  '.rwwrrr..rrrrrr.',
  '.rrrrrrrrrrrrrr.',
  '.rwrrrrrrrrrrrr.',
  '.rrrrrrrrrrrrrr.',
  '.rrrrrrrrrrrrrr.',
  '..rrrrrrrrrrrr..',
  '...rrrrrrrrrr...',
  '....rrrrrrrr....',
  '.....rrrrrr.....',
  '......rrrr......',
  '.......rr.......',
  '.......dd.......',
  '................',
];

const CHEST_CLOSED_GRID = [
  '................',
  '..oooooooooooo..',
  '.oLLLLLLLLLLLLo.',
  '.oLWWWWWWWWWWLo.',
  '.oLWWWWGGWWWWLo.',
  '.oWWWWWWWWWWWWo.',
  '.oWWWWWWGGWWWWo.',
  '.oWWWWWWGKWWWWo.',
  '.oWWWWWWWWWWWWo.',
  '.oWWWWWWWWWWWWo.',
  '.oLWWWWWWWWWWLo.',
  '.oooooooooooooo.',
  '..oWWWWWWWWWWo..',
  '..oooooooooooo..',
  '................',
  '................',
];

const CHEST_OPEN_GRID = [
  '................',
  '.oooooooooooooo.',
  '.oGGGGGGGGGGGGo.',
  '.oKKKKKKKKKKKKo.',
  '.oKGGKKKKGGKKKo.',
  '.oKKKKKKKKKKKKo.',
  '.oWWWWWWWWWWWWo.',
  '.oWWWWWWWWWWWWo.',
  '.oWWWWWWGGWWWWo.',
  '.oWWWWWWGKWWWWo.',
  '.oLWWWWWWWWWWLo.',
  '.oooooooooooooo.',
  '..oWWWWWWWWWWo..',
  '..oooooooooooo..',
  '................',
  '................',
];

const KEY_GRID = [
  '................',
  '................',
  '.ooo............',
  'oGGo.ggggggg....',
  'oGGo.ggggggg....',
  '.ooo...ddd......',
  '.......ddd......',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
  '................',
];

const ITEM_PALETTES = {
  crate: {
    D: shade('#1c7a4c', -0.4), F: '#1c7a4c', a: '#3ab877', L: shade('#48d08a', 0.18),
    d: shade('#1c7a4c', -0.55), Y: '#ffd76a',
  },
  heart: { r: '#ff4d5e', w: '#ff9db0', d: shade('#ff4d5e', -0.4) },
  heartShot: { r: '#ff6b8a', w: '#ffc2cf', d: shade('#ff6b8a', -0.4) },
  chest: {
    o: '#3a2a12', w: '#9c7320', W: '#9c7320', L: '#c8992f', G: '#ffd76a', g: '#b8862f', K: '#241a0c',
  },
  key: { o: '#4a3512', G: '#fff3c0', g: '#ffd76a', d: '#b8862f' },
};

export function drawCrate(ctx, x, y, s, time = 0) {
  const pal = ITEM_PALETTES.crate;
  const t = tex(`item:crate`, s, (c, n) => {
    paintGrid(c, CRATE_GRID, pal, n);
    addBevel(c, CRATE_GRID, pal, n);
    addNoise(c, CRATE_GRID, pal, n, 7, { light: 0.05, dark: 0.1, chance: 0.18 });
    // corner bolts, baked in so they stay put while the crate slides
    const cell = n / 16;
    c.fillStyle = pal.Y;
    for (const [bx, by] of [[2.4, 1.4], [12.6, 1.4], [2.4, 12.6], [12.6, 12.6]]) {
      c.fillRect(Math.round(bx * cell), Math.round(by * cell), Math.max(1, Math.round(cell * 0.9)), Math.max(1, Math.round(cell * 0.9)));
    }
  });
  blit(ctx, t, x, y, s);
}

export function drawEgg(ctx, x, y, s, time = 0, floating = false, scale = 1) {
  const t = tex(`item:egg`, s, (c, n) => drawEggRaster(c, n));
  ctx.save();
  if (floating) ctx.translate(0, Math.sin(time / 300) * s * 0.045);
  // ground shadow
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(x + s / 2, y + s * 0.82, s * 0.24 * scale, s * 0.07 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  const d = s * scale;
  ctx.drawImage(t, x + (s - d) / 2, y + (s - d) / 2, d, d);
  ctx.restore();
}

function drawEggRaster(ctx, n) {
  const pal = { o: '#8a744e', a: '#fffaf0', b: '#efe4ca', c: '#d8c8a4', s: '#9a7b52' };
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = (x + 0.5 - 8) / 5.1;
      const dy = (y + 0.5 - 8) / 6.3;
      const d = dx * dx + dy * dy;
      let col = null;
      if (d < 0.72) {
        col = y < 6 ? pal.a : y < 10 ? pal.b : pal.c;
        const h = hash2(x, y, 21);
        if (h > 0.88 && y > 3 && y < 12) col = pal.s;
        else if (h < 0.12) col = shade(pal.a, 0.0);
      } else if (d < 1.0) {
        col = pal.o;
      }
      if (!col) continue;
      const c = n / 16;
      ctx.fillStyle = col;
      ctx.fillRect(Math.round(x * c), Math.round(y * c),
        Math.max(1, Math.round((x + 1) * c) - Math.round(x * c)),
        Math.max(1, Math.round((y + 1) * c) - Math.round(y * c)));
    }
  }
}

export function drawHeart(ctx, x, y, s, time = 0, shot = false) {
  const pulse = 1 + Math.sin(time / 300) * 0.06;
  const pal = shot ? ITEM_PALETTES.heartShot : ITEM_PALETTES.heart;
  const key = `item:heart:${shot}`;
  const t = tex(key, s, (c, n) => {
    paintGrid(c, HEART_GRID, pal, n);
    addBevel(c, HEART_GRID, pal, n, { light: 0.35, dark: 0.3 });
  });
  const d = s * 0.96 * pulse;
  // soft glow behind, then the bitmap
  ctx.save();
  ctx.fillStyle = withAlpha(pal.r, 0.16 + 0.08 * Math.sin(time / 300));
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s / 2, s * 0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.drawImage(t, x + (s - d) / 2, y + (s - d) / 2, d, d);
  ctx.restore();
}

export function drawChest(ctx, x, y, s, open) {
  const pal = ITEM_PALETTES.chest;
  const grid = open ? CHEST_OPEN_GRID : CHEST_CLOSED_GRID;
  const t = tex(`item:chest:${open}`, s, (c, n) => {
    paintGrid(c, grid, pal, n);
    addBevel(c, grid, pal, n);
    addNoise(c, grid, pal, n, 13, { light: 0.06, dark: 0.1, chance: 0.2 });
  });
  blit(ctx, t, x, y, s);
  if (open) {
    // a warm glimmer off the gold inside
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = 'rgba(255,215,106,0.18)';
    ctx.beginPath();
    ctx.arc(x + s / 2, y + s * 0.34, s * 0.24, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

export function drawKey(ctx, x, y, s, time = 0) {
  const pal = ITEM_PALETTES.key;
  const t = tex('item:key', s, (c, n) => {
    paintGrid(c, KEY_GRID, pal, n);
    addBevel(c, KEY_GRID, pal, n, { light: 0.4, dark: 0.3, sides: 0.16 });
  });
  ctx.save();
  ctx.translate(x + s / 2, y + s / 2);
  ctx.rotate(Math.sin(time / 500) * 0.18);
  ctx.drawImage(t, -s / 2, -s / 2, s, s);
  ctx.restore();
}

export function drawPower(ctx, x, y, s, time = 0) {
  const frame = Math.floor(time / 240) % 2;
  const t = tex(`item:power:${frame}`, s, (c, n) => {
    const c0 = n / 2;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dx = x + 0.5 - 8, dy = y + 0.5 - 8;
        const d = Math.hypot(dx, dy);
        const rr = 4.6 + frame * 0.8;
        let col = null;
        if (d < 1.6) col = '#ffffff';
        else if (d < 3.1) col = '#bfe9ff';
        else if (d < rr) col = '#8fd8ff';
        else if (d < rr + 1.1 && ((x + y + frame) % 3 === 0)) col = withAlpha('#8fd8ff', 0.7);
        if (!col) continue;
        ctx.fillStyle = col;
        ctx.fillRect(Math.round(x * c0), Math.round(y * c0),
          Math.max(1, Math.round((x + 1) * c0) - Math.round(x * c0)),
          Math.max(1, Math.round((y + 1) * c0) - Math.round(y * c0)));
      }
    }
  });
  ctx.save();
  ctx.fillStyle = withAlpha('#8fd8ff', 0.18 + 0.1 * frame);
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s / 2, s * 0.36, 0, Math.PI * 2);
  ctx.fill();
  ctx.drawImage(t, x, y, s, s);
  ctx.restore();
}

export function drawBall(ctx, x, y, s, time = 0, kindColor = '#888', life = 1) {
  const t = tex(`item:ball:${kindColor}`, s, (c, n) => {
    const pal = {
      o: shade(kindColor, -0.45), a: shade(kindColor, 0.5), b: kindColor, c: shade(kindColor, -0.15),
    };
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dx = (x + 0.5 - 8) / 5.4;
        const dy = (y + 0.5 - 8) / 6.2;
        const d = dx * dx + dy * dy;
        let col = null;
        if (d < 0.7) col = y < 6 ? pal.a : y < 11 ? pal.b : pal.c;
        else if (d < 0.98) col = pal.o;
        if (!col) continue;
        const c0 = n / 16;
        c.fillStyle = col;
        c.fillRect(Math.round(x * c0), Math.round(y * c0),
          Math.max(1, Math.round((x + 1) * c0) - Math.round(x * c0)),
          Math.max(1, Math.round((y + 1) * c0) - Math.round(y * c0)));
      }
    }
  });
  const cx = x + s / 2, cy = y + s / 2;
  const r = s * 0.32;
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.95, r * 0.75, r * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.drawImage(t, x + s * 0.18, y + s * 0.18, s * 0.64, s * 0.64);
  if (life < 0.66) {
    ctx.strokeStyle = 'rgba(50,32,22,0.8)';
    ctx.lineWidth = Math.max(1, s * 0.035);
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.5, cy - r * 0.2);
    ctx.lineTo(cx - r * 0.1, cy + r * 0.1);
    ctx.lineTo(cx + r * 0.3, cy - r * 0.25);
    if (life < 0.33) {
      ctx.moveTo(cx, cy + r * 0.5);
      ctx.lineTo(cx + r * 0.2, cy + r * 0.1);
    }
    ctx.stroke();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- creatures

const BOULDER_GRID = [
  '......aaaa......',
  '....hhhhhaaa....',
  '..hhhhhhaaaaa...',
  '.hhhhhaaaaadda..',
  '.hhhhaaaaaaadda.',
  '.hhhaaaaaaadda..',
  '.hhaaaaaaaddaa..',
  '.hkaaaaaaadda...',
  '.hkaaaaakadda...',
  '..aaaaaaddaa....',
  '..aaaaadddda....',
  '...aaaaadda.....',
  '....aaddda......',
  '......dd........',
  '................',
  '................',
];

const HOPPER_GRID = [
  '..dd........dd..',
  '..ddd......ddd..',
  '..dddddddddddd..',
  '.dhhhhhhhhhdddd.',
  '.dhhhhhhhhhdddd.',
  '.dhhhhhhhhdddddd',
  '.daaaaaaaaaddddd',
  '.daaaaaaaaaddddd',
  '.daaaaaaaaaddddd',
  '.daaaaaaaaaddddd',
  '.daaaaaaaaaddddd',
  '..daaaaaaaadddd.',
  '..dddddddddddd..',
  '....dddddddd....',
  '................',
  '................',
];

const HEAVE_GRID = [
  '................',
  '...aaaaaaaaaaa..',
  '..ahhhhhhhhhha..',
  '..ahaaaaaaaaaa..',
  '..ahaaaaaaaaaad.',
  '..aaaaaaaaaaad..',
  '..aaaaaaaaaaad..',
  '..aaaaaaaaaaad..',
  '..dddddddddddd..',
  '..dkkkkkkkkkkd..',
  '..dkdkdkdkdkkd..',
  '..dddddddddddd..',
  '..aaaaaaaaaaad..',
  '...aaaaaaaaaaa..',
  '................',
  '................',
];

const SKULL_GRID = [
  '................',
  '...aaaaaaaaaa...',
  '..aaaaaaaaaaaa..',
  '..aaaaaaaaaaaa..',
  '..akkkkaakkkka..',
  '..akkkkaakkkka..',
  '..aaaaaaaaaaaa..',
  '......akk.......',
  '......akk.......',
  '..aaaaaaaaaaaa..',
  '..aaaaaaaaaaaa..',
  '...aakaakaaka...',
  '...aaaaaaaaaa...',
  '....aaaaaaaa....',
  '................',
  '................',
];

const SPITTER_GRID = [
  '...d...d...d....',
  '...d...d...d....',
  '..ddd.ddd.ddd...',
  '..daaaaaaaaaaad.',
  '.daaaaaaaaaaaad.',
  '.daahhhhhhaaaad.',
  '.daaaaaaaaaaaad.',
  '.daaaaaaaaaaaad.',
  '.daaaaaaaaaaaad.',
  '.daaaaaaaaaaaad.',
  '.daaaaaaaaaaaad.',
  '.daaaaaaaaaaaad.',
  '..daaaaaaaaaaad.',
  '...dddddddddd...',
  '................',
  '................',
];

const WARDEN_GRID = [
  '.......dd.......',
  '......dddd......',
  '......dddd......',
  '.....dddddd.....',
  '.....dddddd.....',
  '....dddddddd....',
  '...daaaaaaaad...',
  '...daaaaaaaad...',
  '..daaaaaaaaaad..',
  '..daaaaaaaaaad..',
  '.daaaaaaaaaaaad.',
  '.daaaaaaaaaaaad.',
  'daaaaaaaaaaaaaad',
  'dddddddddddddddd',
  '................',
  '................',
];

function creaturePalette(kind, dormant) {
  const def = creatureDef(kind);
  if (dormant) {
    return {
      a: shade(def.color, -0.42), h: shade(def.color, -0.2), d: shade(def.dark, -0.25),
      k: shade(def.dark, -0.45), m: shade(def.color, -0.35),
    };
  }
  return {
    a: def.color, h: shade(def.color, 0.24), d: def.dark, k: shade(def.dark, -0.3),
    m: shade(def.color, -0.12),
  };
}

function drawEyesPixel(ctx, n, facing, opts = {}) {
  // Two pixel eyes with pupils that lean toward the facing. Drawn in art-pixel cells.
  const { sleeping = false, pupil = '#171a20', sclera = '#ffffff' } = opts;
  const c = n / 16;
  const rect = (x, y, w, h, col) => {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x * c), Math.round(y * c),
      Math.max(1, Math.round(w * c)), Math.max(1, Math.round(h * c)));
  };
  const rowShift = facing === 'up' ? -1.4 : facing === 'down' ? 1.2 : 0;
  const colShift = facing === 'left' ? -1 : facing === 'right' ? 1 : 0;
  for (const ex of [3.4, 9.6]) {
    if (sleeping) {
      rect(ex, 8 + rowShift * 0.4, 3, 0.8, '#2b2f38');
      continue;
    }
    rect(ex, 7 + rowShift, 3, 3, sclera);
    rect(ex + 1 + colShift * 0.7, 8 + rowShift + (facing === 'up' ? -0.4 : facing === 'down' ? 0.4 : 0), 1, 1, pupil);
    rect(ex + 0.5, 7.4 + rowShift, 0.8, 0.8, withAlpha('#ffffff', 0.9));
  }
}

function drawCreatureBitmap(ctx, kind, x, y, s, opts = {}) {
  const { facing = 'down', sleeping = false, dormant = false } = opts;
  const pal = creaturePalette(kind, dormant);

  if (kind === 'charger') {
    // Rolling sphere with concentric tread bands — raster so the curves stay smooth-ish.
    const t = tex(`cr:${kind}:${dormant}`, s, (c, n) => {
      for (let yy = 0; yy < 16; yy++) {
        for (let xx = 0; xx < 16; xx++) {
          const dx = xx + 0.5 - 8, dy = yy + 0.5 - 8;
          const d = Math.hypot(dx, dy);
          let col = null;
          if (d < 6.1) {
            col = pal.a;
            const band = Math.abs(((d * 1.15) % 3.2) - 1.6);
            if (band < 0.75 && d > 1.4) col = pal.d;
            if (dx + dy < -5.5) col = pal.h;
            if (dx + dy > 6.5) col = shade(pal.d, -0.15);
          } else if (d < 6.9) {
            col = shade(pal.d, -0.2);
          }
          if (!col) continue;
          const c0 = n / 16;
          c.fillStyle = col;
          c.fillRect(Math.round(xx * c0), Math.round(yy * c0),
            Math.max(1, Math.round((xx + 1) * c0) - Math.round(xx * c0)),
            Math.max(1, Math.round((yy + 1) * c0) - Math.round(yy * c0)));
        }
      }
    });
    blit(ctx, t, x, y, s);
    creatureShadow(ctx, x, y, s);
    if (!sleeping && !dormant) {
      ctx.save();
      ctx.translate(x, y);
      drawEyesPixel(ctx, s, facing);
      ctx.restore();
    }
    return;
  }

  const grid = {
    boulder: BOULDER_GRID, hopper: HOPPER_GRID, heave: HEAVE_GRID,
    skull: SKULL_GRID, spitter: SPITTER_GRID, warden: WARDEN_GRID,
  }[kind];

  if (!grid) {
    // gazer and anything unknown: a staring sphere
    const t = tex(`cr:gazer:${facing}:${dormant}`, s, (c, n) => drawGazerRaster(c, n, facing, pal));
    blit(ctx, t, x, y, s);
    creatureShadow(ctx, x, y, s);
    return;
  }

  const t = tex(`cr:${kind}:${dormant}`, s, (c, n) => {
    paintGrid(c, grid, pal, n);
    addBevel(c, grid, pal, n, { light: 0.26, dark: 0.3, sides: 0.14 });
    addNoise(c, grid, pal, n, kind.length * 31 + (dormant ? 7 : 0), { light: 0.06, dark: 0.1, chance: 0.22 });
  });
  blit(ctx, t, x, y, s);
  creatureShadow(ctx, x, y, s);
  ctx.save();
  ctx.translate(x, y);
  if (kind !== 'skull' && kind !== 'gazer') drawEyesPixel(ctx, s, facing, { sleeping: sleeping || dormant });
  if (kind === 'skull' && !sleeping && !dormant) {
    // the Skull's sockets smoulder when it is awake
    const c0 = s / 16;
    ctx.fillStyle = withAlpha('#ff5a4d', 0.55);
    ctx.fillRect(Math.round(3.4 * c0), Math.round(4.3 * c0), Math.round(3.2 * c0), Math.round(1.8 * c0));
    ctx.fillRect(Math.round(9.4 * c0), Math.round(4.3 * c0), Math.round(3.2 * c0), Math.round(1.8 * c0));
  }
  ctx.restore();
}

function creatureShadow(ctx, x, y, s) {
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.beginPath();
  ctx.ellipse(x + s / 2, y + s * 0.88, s * 0.3, s * 0.09, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawGazerRaster(ctx, n, facing, pal) {
  const c0 = n / 16;
  const cell = (x, y, col) => {
    ctx.fillStyle = col;
    ctx.fillRect(Math.round(x * c0), Math.round(y * c0),
      Math.max(1, Math.round((x + 1) * c0) - Math.round(x * c0)),
      Math.max(1, Math.round((y + 1) * c0) - Math.round(y * c0)));
  };
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = x + 0.5 - 8, dy = y + 0.5 - 8;
      const d = Math.hypot(dx, dy);
      let col = null;
      if (d < 6.2) {
        col = pal.a;
        if (dx + dy < -5) col = pal.h;
        else if (dx + dy > 6) col = shade(pal.d, -0.1);
        // big central eye
        const ex = dx, ey = dy * 1.12;
        const ed = Math.hypot(ex, ey);
        if (ed < 3.1) {
          col = '#ffffff';
          const a = { up: -Math.PI / 2, down: Math.PI / 2, left: Math.PI, right: 0 }[facing] ?? Math.PI / 2;
          const px2 = Math.cos(a) * 1.1, py2 = Math.sin(a) * 1.1;
          if (Math.hypot(ex - px2, ey - py2) < 1.5) col = '#171a20';
        } else if (ed < 3.7) {
          col = pal.d;
        }
      } else if (d < 7.1) {
        // knobbly rim
        const bump = Math.floor(((Math.atan2(dy, dx) + Math.PI) / (Math.PI * 2)) * 8);
        col = bump % 2 === 0 ? pal.d : shade(pal.a, -0.25);
      }
      if (!col) continue;
      cell(x, y, col);
    }
  }
}

export function drawCreature(ctx, kind, x, y, s, opts = {}) {
  drawCreatureBitmap(ctx, kind, x, y, s, opts);
}

// ---------------------------------------------------------------- projectiles

export function drawProjectile(ctx, kind, x, y, s, time = 0) {
  if (kind === 'sword') {
    const cx = x + s / 2, cy = y + s / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(time / 90);
    ctx.strokeStyle = '#e6ecf5';
    ctx.lineWidth = Math.max(1.5, s * 0.07);
    ctx.beginPath();
    ctx.moveTo(-s * 0.26, 0); ctx.lineTo(s * 0.26, 0);
    ctx.moveTo(-s * 0.2, 0); ctx.lineTo(-s * 0.3, -s * 0.08);
    ctx.stroke();
    ctx.restore();
    return;
  }
  const frame = Math.floor(time / 90) % 2;
  const t = tex(`proj:fire:${frame}`, s, (c, n) => {
    const c0 = n / 16;
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const dx = x + 0.5 - 8, dy = y + 0.5 - 8;
        const d = Math.hypot(dx, dy);
        const rr = 4.4 + frame * 0.5;
        let col = null;
        if (d < 1.4) col = '#fff6d8';
        else if (d < rr * 0.55) col = '#ffd27a';
        else if (d < rr) col = '#ff9d3c';
        else if (d < rr + 1.3) col = withAlpha('#ff5a1e', 0.55);
        if (!col) continue;
        c.fillStyle = col;
        c.fillRect(Math.round(x * c0), Math.round(y * c0),
          Math.max(1, Math.round((x + 1) * c0) - Math.round(x * c0)),
          Math.max(1, Math.round((y + 1) * c0) - Math.round(y * c0)));
      }
    }
  });
  blit(ctx, t, x, y, s);
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w + 0, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Dev-time sanity: every grid must be rectangular and every character resolvable.
export function validateGrids() {
  const bad = [];
  const check = (name, grid, pal) => {
    const w = grid[0].length;
    grid.forEach((row, i) => {
      if (row.length !== w) bad.push(`${name} row ${i}: ${row.length} != ${w}`);
      for (const ch of row) {
        if (ch !== '.' && ch !== ' ' && pal && !pal[ch]) bad.push(`${name} row ${i}: no palette for '${ch}'`);
      }
    });
  };
  const fp = tilePalette('floor');
  check('floor0', FLOOR_GRIDS[0], fp);
  check('floor1', FLOOR_GRIDS[1], fp);
  check('rock', ROCK_GRID, tilePalette('rock'));
  check('water', WATER_GRID, tilePalette('water'));
  check('lava', LAVA_GRID, tilePalette('lava'));
  check('bridge', BRIDGE_GRID, tilePalette('bridge'));
  check('sand', SAND_GRID, tilePalette('sand'));
  check('ice', ICE_GRID, tilePalette('ice'));
  check('grass', GRASS_GRID, tilePalette('grass'));
  check('tree', TREE_GRID, tilePalette('tree'));
  check('spike', SPIKE_GRID, tilePalette('spike'));
  check('arrow', ARROW_UP, { g: 1, w: 1 });
  check('crate', CRATE_GRID, ITEM_PALETTES.crate);
  check('heart', HEART_GRID, ITEM_PALETTES.heart);
  check('chest', CHEST_CLOSED_GRID, ITEM_PALETTES.chest);
  check('chestOpen', CHEST_OPEN_GRID, ITEM_PALETTES.chest);
  check('key', KEY_GRID, ITEM_PALETTES.key);
  check('boulder', BOULDER_GRID, creaturePalette('boulder', false));
  check('hopper', HOPPER_GRID, creaturePalette('hopper', false));
  check('heave', HEAVE_GRID, creaturePalette('heave', false));
  check('skull', SKULL_GRID, creaturePalette('skull', false));
  check('spitter', SPITTER_GRID, creaturePalette('spitter', false));
  check('warden', WARDEN_GRID, creaturePalette('warden', false));
  return bad;
}
