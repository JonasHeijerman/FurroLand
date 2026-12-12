// The Pom: a spherical furry creature in a configurable colour, with large white eyes and
// small pupils. Now a bitmap: a 24×24 raster recipe bakes the fur coat, the top-left
// light and the face into one cached sprite per (colour, facing, expression). Colour is
// still a single config value — the whole coat is derived from that one hex string.

import { shade } from './Palette.js';
import { makeSprite, texSize, hash2 } from './PixelArt.js';

const DIR_ANGLE = { up: -Math.PI / 2, down: Math.PI / 2, left: Math.PI, right: 0 };

export function drawPom(ctx, cx, cy, r, opts = {}) {
  const {
    color = '#3b82f6',
    facing = 'up',
    time = 0,
    squash = 0,     // 0..1, peaks mid-step
    dead = false,
    hurt = false,
    blink = false,
    scale = 1,
  } = opts;

  const R = r * scale;
  const face = dead ? 'dead' : blink ? 'blink' : 'open';
  const tex = pomTexture(color, facing, face, R);

  ctx.save();
  ctx.translate(cx, cy);

  // Ground shadow: keeps the sphere reading as a solid object on the grid.
  ctx.fillStyle = 'rgba(0,0,0,0.30)';
  ctx.beginPath();
  ctx.ellipse(0, R * 0.72, R * 0.78, R * 0.26, 0, 0, Math.PI * 2);
  ctx.fill();

  // Step squash: a little vertical compression, a little horizontal spread.
  const sq = squash * 0.14;
  ctx.scale(1 + sq, 1 - sq);

  // Idle bob.
  ctx.translate(0, Math.sin(time / 420) * R * 0.03);

  // The sprite covers the body plus its fur fringe.
  const d = R * 2.7;
  ctx.drawImage(tex, -d / 2, -d / 2, d, d);

  if (hurt) {
    ctx.fillStyle = 'rgba(255,70,70,0.30)';
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.02, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function pomTexture(color, facing, face, R) {
  const size = texSize(R * 2.7);
  return makeSprite(`pom|${color}|${facing}|${face}|${size}`, size, (c, n) => {
    buildPom(c, n, color, facing, face);
  });
}

const A = 24;          // art-pixel resolution of the Pom sprite
const MID = A / 2;
const R0 = 8.7;        // body radius in art pixels

function buildPom(c, n, color, facing, face) {
  const light = shade(color, 0.38);
  const base = color;
  const dark = shade(color, -0.34);
  const furLight = shade(color, 0.2);
  const furDark = shade(color, -0.16);
  const cell = n / A;

  const fill = (x, y, col) => {
    c.fillStyle = col;
    c.fillRect(Math.round(x * cell), Math.round(y * cell),
      Math.max(1, Math.round((x + 1) * cell) - Math.round(x * cell)),
      Math.max(1, Math.round((y + 1) * cell) - Math.round(y * cell)));
  };

  // --- coat ---------------------------------------------------------------
  for (let y = 0; y < A; y++) {
    for (let x = 0; x < A; x++) {
      const dx = x + 0.5 - MID, dy = y + 0.5 - MID;
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const sector = Math.floor(((ang + Math.PI) / (Math.PI * 2)) * 28);
      const jitter = hash2(sector, 7, 13);
      const rEdge = R0 - 1.1 + jitter * 2.7;
      if (dist > rEdge + 0.45) continue;

      const h = hash2(x, y, 5);
      let col;
      if (dist > R0 - 1.7) {
        // the fringe: dense short strands, lighter where the light falls
        col = h > 0.55 ? furLight : h > 0.25 ? base : furDark;
        if (dx + dy < -R0 * 0.8) col = shade(furLight, 0.18);
        if (dx + dy > R0 * 1.1) col = shade(furDark, -0.12);
      } else {
        // body: a soft top-left key light falling into shadow
        const t = 1 - (dist / R0) * 0.3 + (-dx - dy) / (R0 * 5.5);
        col = t > 0.74 ? light : t > 0.44 ? base : dark;
        if (h > 0.94) col = light;
        else if (h < 0.07) col = dark;
      }
      fill(x, y, col);
    }
  }

  // --- face ---------------------------------------------------------------
  const a = DIR_ANGLE[facing] ?? -Math.PI / 2;
  const fx = Math.cos(a), fy = Math.sin(a);
  const px = -fy, py = fx;

  for (const sgn of [-1, 1]) {
    const ex = MID + fx * 2.5 + px * 3.8 * sgn;
    const ey = MID + fy * 2.5 + py * 3.8 * sgn;

    for (let y = 0; y < A; y++) {
      for (let x = 0; x < A; x++) {
        const dx = x + 0.5 - ex, dy = y + 0.5 - ey;
        const ed = Math.hypot(dx, dy * 1.06);
        let col = null;
        if (face !== 'blink') {
          if (ed < 3.35) col = shade(color, -0.5);            // rim so the eye reads on pale fur
          if (ed < 2.85) col = '#ffffff';                     // the big white of the eye
        }

        if (col && face === 'open') {
          // pupil, biased toward the facing, with a glint
          const pux = fx * 1.15, puy = fy * 1.15;
          if (Math.hypot(dx - pux, dy - puy) < 1.45) col = '#171a20';
          if (Math.hypot(dx - pux + 0.6, dy - puy - 0.7) < 0.5) col = '#ffffff';
        }
        if (col && face === 'dead') {
          // X eyes: two crossing strokes across the white
          if (ed < 2.6 && Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.62 && Math.abs(dx) < 2.3) {
            col = '#2b2f38';
          }
        }
        if (face === 'blink' && ed < 3.2 && Math.abs(dy) < 0.62 && Math.abs(dx) < 2.7) {
          // a closed lid: a dark lash line where the eye was
          col = shade(color, -0.55);
        }
        if (!col) continue;
        fill(x, y, col);
      }
    }
  }
}
