// Procedural tile, item and creature art. No image assets anywhere in this project: every
// sprite is canvas primitives, which keeps the download tiny and lets colours be data.

import { TILES, tileDef } from '../config/tiles.js';
import { creatureDef } from '../config/creatures.js';
import { shade, withAlpha, hash01 } from './Palette.js';

export function drawTile(ctx, id, x, y, s, time = 0, gx = 0, gy = 0) {
  const def = tileDef(id);
  const base = def.color;
  ctx.fillStyle = base;
  ctx.fillRect(x, y, s, s);

  const seed = gx * 91 + gy * 137;

  switch (id) {
    case 'floor': {
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      ctx.fillRect(x, y, s, 1);
      ctx.fillRect(x, y, 1, s);
      if (hash01(seed) > 0.86) {
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.arc(x + s * (0.3 + hash01(seed + 1) * 0.4), y + s * (0.3 + hash01(seed + 2) * 0.4), s * 0.03, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'rock': {
      const g = ctx.createLinearGradient(x, y, x + s, y + s);
      g.addColorStop(0, shade(def.edge, 0.12));
      g.addColorStop(1, shade(base, -0.25));
      ctx.fillStyle = g;
      roundRect(ctx, x + s * 0.06, y + s * 0.06, s * 0.88, s * 0.88, s * 0.18);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      for (let i = 0; i < 4; i++) {
        const hx = x + s * (0.2 + hash01(seed + i) * 0.6);
        const hy = y + s * (0.2 + hash01(seed + i + 40) * 0.6);
        ctx.beginPath();
        ctx.arc(hx, hy, s * 0.045, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'water': {
      const g = ctx.createLinearGradient(x, y, x, y + s);
      g.addColorStop(0, shade(def.edge, 0.05));
      g.addColorStop(1, shade(base, -0.2));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
      ctx.strokeStyle = withAlpha('#bfe4ff', 0.28);
      ctx.lineWidth = Math.max(1, s * 0.045);
      for (let i = 0; i < 2; i++) {
        const yy = y + s * (0.32 + i * 0.34);
        const ph = (time / 620) + gx * 0.7 + gy * 0.4 + i;
        ctx.beginPath();
        for (let k = 0; k <= 8; k++) {
          const t = k / 8;
          const px = x + s * t;
          const py = yy + Math.sin(ph + t * 4.2) * s * 0.055;
          k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.stroke();
      }
      break;
    }
    case 'current_up':
    case 'current_down':
    case 'current_left':
    case 'current_right': {
      // Water with a flow: the same body as still water, plus chevrons marching downstream.
      const g = ctx.createLinearGradient(x, y, x, y + s);
      g.addColorStop(0, shade(def.edge, 0.05));
      g.addColorStop(1, shade(base, -0.2));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);

      const flow = def.flags.current;
      const vertical = flow === 'up' || flow === 'down';
      const sign = flow === 'down' || flow === 'right' ? 1 : -1;
      const phase = (time / 520) % 1;
      const w = s * 0.15, hgt = s * 0.09;
      ctx.strokeStyle = withAlpha('#a8e0ff', 0.45);
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        const u = (i + phase) / 3;
        if (vertical) {
          const py = y + (sign > 0 ? s * u : s * (1 - u));
          const cx = x + s / 2;
          ctx.beginPath();
          ctx.moveTo(cx - w, py - sign * hgt);
          ctx.lineTo(cx, py + sign * hgt);
          ctx.lineTo(cx + w, py - sign * hgt);
          ctx.stroke();
        } else {
          const px = x + (sign > 0 ? s * u : s * (1 - u));
          const cy = y + s / 2;
          ctx.beginPath();
          ctx.moveTo(px - sign * hgt, cy - w);
          ctx.lineTo(px + sign * hgt, cy);
          ctx.moveTo(px + sign * hgt, cy);
          ctx.lineTo(px - sign * hgt, cy + w);
          ctx.stroke();
        }
      }
      break;
    }
    case 'lava': {      const g = ctx.createLinearGradient(x, y, x, y + s);
      g.addColorStop(0, '#f08a3c');
      g.addColorStop(1, shade(base, -0.15));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
      for (let i = 0; i < 3; i++) {
        const ph = time / 900 + hash01(seed + i) * 6.28;
        const bx = x + s * (0.2 + hash01(seed + i * 3) * 0.6);
        const by = y + s * (0.25 + hash01(seed + i * 5) * 0.5);
        const rr = s * (0.06 + 0.05 * Math.abs(Math.sin(ph)));
        ctx.fillStyle = withAlpha('#ffd27a', 0.5);
        ctx.beginPath();
        ctx.arc(bx, by, rr, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'bridge': {
      ctx.fillStyle = shade(base, 0.06);
      for (let i = 0; i < 3; i++) ctx.fillRect(x + s * 0.06, y + s * (0.14 + i * 0.26), s * 0.88, s * 0.18);
      ctx.strokeStyle = shade(def.edge, 0.2);
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.strokeRect(x + s * 0.04, y + s * 0.06, s * 0.92, s * 0.88);
      break;
    }
    case 'sand': {
      ctx.fillStyle = withAlpha('#fff3c4', 0.35);
      for (let i = 0; i < 9; i++) {
        ctx.beginPath();
        ctx.arc(x + s * hash01(seed + i), y + s * hash01(seed + i + 30), s * 0.022, 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'ice': {
      const g = ctx.createLinearGradient(x, y, x + s, y + s);
      g.addColorStop(0, shade(def.edge, -0.16));
      g.addColorStop(0.5, base);
      g.addColorStop(1, shade(base, -0.2));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
      // sheen: two bright diagonal streaks and a frost rim
      ctx.strokeStyle = withAlpha('#ffffff', 0.42);
      ctx.lineWidth = Math.max(1, s * 0.055);
      ctx.lineCap = 'round';
      for (let i = 0; i < 2; i++) {
        const o = s * (0.34 + i * 0.3);
        ctx.beginPath();
        ctx.moveTo(x + o, y + s * 0.08);
        ctx.lineTo(x + s * 0.08, y + o);
        ctx.stroke();
      }
      ctx.strokeStyle = withAlpha('#ffffff', 0.2);
      ctx.lineWidth = Math.max(1, s * 0.04);
      ctx.strokeRect(x + s * 0.05, y + s * 0.05, s * 0.9, s * 0.9);
      // a crack or two, stable per tile
      if (hash01(seed) > 0.5) {
        ctx.strokeStyle = withAlpha('#3f6d94', 0.55);
        ctx.lineWidth = Math.max(1, s * 0.03);
        ctx.beginPath();
        ctx.moveTo(x + s * 0.2, y + s * 0.78);
        ctx.lineTo(x + s * 0.46, y + s * 0.52);
        ctx.lineTo(x + s * 0.6, y + s * 0.7);
        ctx.lineTo(x + s * 0.82, y + s * 0.44);
        ctx.stroke();
      }
      break;
    }
    case 'grass': {
      ctx.strokeStyle = shade(def.edge, 0.18);
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.lineCap = 'round';
      for (let i = 0; i < 5; i++) {
        const bx = x + s * (0.15 + hash01(seed + i) * 0.7);
        const by = y + s * (0.55 + hash01(seed + i + 11) * 0.35);
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(bx + (hash01(seed + i + 3) - 0.5) * s * 0.18, by - s * 0.26);
        ctx.stroke();
      }
      break;
    }
    case 'tree': {
      ctx.fillStyle = '#5a3f28';
      ctx.fillRect(x + s * 0.44, y + s * 0.55, s * 0.12, s * 0.34);
      const g = ctx.createRadialGradient(x + s * 0.42, y + s * 0.36, s * 0.05, x + s * 0.5, y + s * 0.44, s * 0.42);
      g.addColorStop(0, shade(def.edge, 0.28));
      g.addColorStop(1, shade(base, -0.2));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x + s * 0.5, y + s * 0.42, s * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + s * 0.3, y + s * 0.55, s * 0.2, 0, Math.PI * 2);
      ctx.arc(x + s * 0.7, y + s * 0.55, s * 0.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'spike': {
      ctx.fillStyle = '#1b1f27';
      ctx.fillRect(x, y, s, s);
      ctx.fillStyle = def.edge;
      for (let i = 0; i < 3; i++) {
        const sx = x + s * (0.14 + i * 0.28);
        ctx.beginPath();
        ctx.moveTo(sx, y + s * 0.82);
        ctx.lineTo(sx + s * 0.12, y + s * 0.28);
        ctx.lineTo(sx + s * 0.24, y + s * 0.82);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'warp': {
      ctx.fillStyle = '#0d1017';
      ctx.beginPath();
      ctx.arc(x + s / 2, y + s / 2, s * 0.34, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = withAlpha(def.edge, 0.5 + 0.3 * Math.sin(time / 380));
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.beginPath();
      ctx.arc(x + s / 2, y + s / 2, s * 0.26, 0, Math.PI * 2);
      ctx.stroke();
      break;
    }
    default:
      if (def.flags.arrow) drawArrow(ctx, x, y, s, def.flags.arrow, def.edge);
  }
}

function drawArrow(ctx, x, y, s, dir, color) {
  ctx.save();
  ctx.translate(x + s / 2, y + s / 2);
  ctx.rotate({ up: -Math.PI / 2, down: Math.PI / 2, left: Math.PI, right: 0 }[dir]);
  ctx.fillStyle = withAlpha(color, 0.85);
  ctx.beginPath();
  ctx.moveTo(-s * 0.22, -s * 0.2);
  ctx.lineTo(s * 0.1, -s * 0.2);
  ctx.lineTo(s * 0.1, -s * 0.34);
  ctx.lineTo(s * 0.3, 0);
  ctx.lineTo(s * 0.1, s * 0.34);
  ctx.lineTo(s * 0.1, s * 0.2);
  ctx.lineTo(-s * 0.22, s * 0.2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawCrate(ctx, x, y, s, time = 0) {
  const inset = s * 0.1;
  const g = ctx.createLinearGradient(x, y, x + s, y + s);
  g.addColorStop(0, '#48d08a');
  g.addColorStop(1, '#1c7a4c');
  ctx.fillStyle = g;
  roundRect(ctx, x + inset, y + inset, s - inset * 2, s - inset * 2, s * 0.12);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = Math.max(1, s * 0.04);
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.22, y + s * 0.5);
  ctx.lineTo(x + s * 0.5, y + s * 0.22);
  ctx.lineTo(x + s * 0.78, y + s * 0.5);
  ctx.lineTo(x + s * 0.5, y + s * 0.78);
  ctx.closePath();
  ctx.fill();
}

export function drawEgg(ctx, x, y, s, time = 0, floating = false, scale = 1) {
  const cx = x + s / 2, cy = y + s / 2;
  const r = s * 0.3 * scale;
  ctx.save();
  if (floating) ctx.translate(0, Math.sin(time / 300) * s * 0.045);

  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.92, r * 0.78, r * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();

  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, '#fffaf0');
  g.addColorStop(1, '#cdbc99');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.85, r, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(110,92,62,0.6)';
  ctx.lineWidth = Math.max(1, s * 0.035);
  ctx.stroke();

  // Speckles: an egg, not a bubble.
  ctx.fillStyle = 'rgba(150,120,80,0.45)';
  for (const [ox, oy, rr] of [[-0.26, -0.08, 0.11], [0.2, 0.24, 0.08], [0.06, -0.42, 0.06]]) {
    ctx.beginPath();
    ctx.arc(cx + r * ox, cy + r * oy, r * rr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawHeart(ctx, x, y, s, time = 0, shot = false) {
  const pulse = 1 + Math.sin(time / 300) * 0.05;
  const cx = x + s / 2, cy = y + s / 2;
  const r = s * 0.3 * pulse;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = shot ? '#ff6b8a' : '#ff4d5e';
  ctx.shadowColor = 'rgba(255,80,110,0.55)';
  ctx.shadowBlur = s * 0.22;
  ctx.beginPath();
  ctx.moveTo(0, r * 0.95);
  ctx.bezierCurveTo(-r * 1.5, -r * 0.35, -r * 0.55, -r * 1.35, 0, -r * 0.5);
  ctx.bezierCurveTo(r * 0.55, -r * 1.35, r * 1.5, -r * 0.35, 0, r * 0.95);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath();
  ctx.ellipse(-r * 0.45, -r * 0.4, r * 0.2, r * 0.14, -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawChest(ctx, x, y, s, open) {
  const inset = s * 0.16;
  ctx.fillStyle = open ? '#7a5a2a' : '#c8992f';
  roundRect(ctx, x + inset, y + s * 0.36, s - inset * 2, s * 0.44, s * 0.08);
  ctx.fill();
  ctx.fillStyle = open ? '#5c421d' : '#9c7320';
  ctx.beginPath();
  if (open) {
    ctx.moveTo(x + inset, y + s * 0.36);
    ctx.lineTo(x + s * 0.2, y + s * 0.12);
    ctx.lineTo(x + s * 0.8, y + s * 0.12);
    ctx.lineTo(x + s - inset, y + s * 0.36);
    ctx.closePath();
    ctx.fill();
  } else {
    roundRect(ctx, x + inset, y + s * 0.22, s - inset * 2, s * 0.2, s * 0.08);
    ctx.fill();
    ctx.fillStyle = '#ffe08a';
    ctx.fillRect(x + s * 0.45, y + s * 0.34, s * 0.1, s * 0.18);
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = Math.max(1, s * 0.035);
  roundRect(ctx, x + inset, y + s * 0.36, s - inset * 2, s * 0.44, s * 0.08);
  ctx.stroke();
}

export function drawKey(ctx, x, y, s, time = 0) {
  ctx.save();
  ctx.translate(x + s / 2, y + s / 2);
  ctx.rotate(Math.sin(time / 500) * 0.15);
  ctx.strokeStyle = '#ffd76a';
  ctx.lineWidth = Math.max(2, s * 0.09);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(-s * 0.14, 0, s * 0.13, 0, Math.PI * 2);
  ctx.moveTo(-s * 0.01, 0);
  ctx.lineTo(s * 0.26, 0);
  ctx.moveTo(s * 0.16, 0);
  ctx.lineTo(s * 0.16, s * 0.13);
  ctx.moveTo(s * 0.26, 0);
  ctx.lineTo(s * 0.26, s * 0.15);
  ctx.stroke();
  ctx.restore();
}

export function drawPower(ctx, x, y, s, time = 0) {
  const cx = x + s / 2, cy = y + s / 2;
  const pulse = 0.5 + 0.5 * Math.sin(time / 260);
  ctx.fillStyle = withAlpha('#8fd8ff', 0.25 + pulse * 0.3);
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#dff3ff';
  ctx.lineWidth = Math.max(1.5, s * 0.06);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + time / 900;
    const rr = i % 2 ? s * 0.14 : s * 0.27;
    const px = cx + Math.cos(a) * rr, py = cy + Math.sin(a) * rr;
    i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
}

/** A balled creature: an egg in its own colours, cracking as the timer runs down. */
export function drawBall(ctx, x, y, s, time = 0, kindColor = '#888', life = 1) {
  const cx = x + s / 2, cy = y + s / 2;
  const r = s * 0.32;
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.4, r * 0.1, cx, cy, r);
  g.addColorStop(0, '#fffdf5');
  g.addColorStop(1, shade(kindColor, -0.1));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r * 0.9, r, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = withAlpha(shade(kindColor, -0.4), 0.8);
  ctx.lineWidth = Math.max(1, s * 0.035);
  ctx.stroke();

  if (life < 0.66) {
    ctx.strokeStyle = 'rgba(60,40,30,0.75)';
    ctx.lineWidth = Math.max(1, s * 0.03);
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
}

export function drawCreature(ctx, kind, x, y, s, opts = {}) {
  const def = creatureDef(kind);
  const { facing = 'down', sleeping = false, dormant = false, time = 0 } = opts;
  const cx = x + s / 2, cy = y + s / 2;
  const r = s * 0.34;
  const body = dormant ? shade(def.color, -0.35) : def.color;
  const dark = def.dark;

  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + r * 0.85, r * 0.8, r * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();

  switch (kind) {
    case 'boulder': {
      // A lumpy stone, deliberately not a rounded square: it must never read as a crate.
      const pts = [[-0.98, -0.10], [-0.60, -0.84], [0.34, -0.94], [0.96, -0.32], [0.76, 0.62], [-0.28, 0.88], [-0.94, 0.40]];
      ctx.fillStyle = body;
      ctx.beginPath();
      pts.forEach(([ax, ay], i) => {
        const vx = cx + ax * r, vy = cy + ay * r * 0.94;
        if (i === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
      });
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.lineWidth = Math.max(1, s * 0.04);
      ctx.stroke();
      ctx.strokeStyle = withAlpha(dark, 0.6);
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.55, cy - r * 0.52);
      ctx.lineTo(cx + r * 0.08, cy + r * 0.10);
      ctx.lineTo(cx + r * 0.70, cy - r * 0.24);
      ctx.moveTo(cx + r * 0.08, cy + r * 0.10);
      ctx.lineTo(cx - r * 0.12, cy + r * 0.72);
      ctx.stroke();
      break;
    }
    case 'hopper': {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(cx, cy + r * 0.1, r * 0.95, r * 0.8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dark;
      for (const sx of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * r * 0.5, cy - r * 0.5);
        ctx.lineTo(cx + sx * r * 0.95, cy - r * 1.15);
        ctx.lineTo(cx + sx * r * 0.15, cy - r * 0.75);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'charger': {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.ellipse(cx, cy, r, r * 0.85, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.lineWidth = Math.max(1, s * 0.045);
      for (let i = -1; i <= 1; i++) {
        ctx.beginPath();
        ctx.arc(cx, cy, r * (0.4 + i * 0.22), -0.9, 0.9);
        ctx.stroke();
      }
      break;
    }
    case 'heave': {
      ctx.fillStyle = body;
      roundRect(ctx, cx - r, cy - r, r * 2, r * 2, r * 0.45);
      ctx.fill();
      ctx.fillStyle = dark;
      roundRect(ctx, cx - r * 0.6, cy + r * 0.2, r * 1.2, r * 0.6, r * 0.25);
      ctx.fill();
      break;
    }
    case 'skull': {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy - r * 0.1, r * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = dark;
      ctx.fillRect(cx - r * 0.45, cy + r * 0.55, r * 0.9, r * 0.4);
      break;
    }
    case 'spitter': {
      ctx.fillStyle = body;
      roundRect(ctx, cx - r * 0.9, cy - r * 0.7, r * 1.8, r * 1.5, r * 0.5);
      ctx.fill();
      ctx.fillStyle = dark;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.5 + i * r * 0.5, cy - r * 0.7);
        ctx.lineTo(cx - r * 0.35 + i * r * 0.5, cy - r * 1.15);
        ctx.lineTo(cx - r * 0.2 + i * r * 0.5, cy - r * 0.7);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
    case 'gazer': {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = dark;
      ctx.lineWidth = Math.max(1, s * 0.05);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2 + time / 700;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * r * 1.05, cy + Math.sin(a) * r * 1.05, r * 0.22, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'warden': {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 1.1);
      ctx.lineTo(cx + r, cy + r * 0.7);
      ctx.lineTo(cx - r, cy + r * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = dark;
      ctx.fillRect(cx - r * 0.15, cy - r * 1.5, r * 0.3, r * 0.5);
      break;
    }
    default: {
      ctx.fillStyle = body;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Eyes: shared across kinds so the roster reads as one world.
  if (!sleeping && !dormant) {
    const a = { up: -Math.PI / 2, down: Math.PI / 2, left: Math.PI, right: 0 }[facing] ?? Math.PI / 2;
    const fx = Math.cos(a), fy = Math.sin(a);
    const px = -fy, py = fx;
    for (const sgn of [-1, 1]) {
      const ex = cx + fx * r * 0.2 + px * r * 0.34 * sgn;
      const ey = cy + fy * r * 0.2 + py * r * 0.34 * sgn;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(ex, ey, r * 0.26, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#171a20';
      ctx.beginPath();
      ctx.arc(ex + fx * r * 0.1, ey + fy * r * 0.1, r * 0.11, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.strokeStyle = '#2b2f38';
    ctx.lineWidth = Math.max(1.2, r * 0.12);
    ctx.lineCap = 'round';
    for (const sgn of [-1, 1]) {
      const ex = cx + sgn * r * 0.34, ey = cy - r * 0.05;
      ctx.beginPath();
      ctx.moveTo(ex - r * 0.14, ey);
      ctx.lineTo(ex + r * 0.14, ey);
      ctx.stroke();
    }
  }

  ctx.restore();
}

export function drawProjectile(ctx, kind, x, y, s, time = 0) {
  const cx = x + s / 2, cy = y + s / 2;
  if (kind === 'sword') {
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
  const g = ctx.createRadialGradient(cx, cy, s * 0.02, cx, cy, s * 0.3);
  g.addColorStop(0, '#fff1b8');
  g.addColorStop(0.5, '#ff9d3c');
  g.addColorStop(1, 'rgba(255,90,30,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(cx, cy, s * 0.3 * (1 + 0.08 * Math.sin(time / 60)), 0, Math.PI * 2);
  ctx.fill();
}

export function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
