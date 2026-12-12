// The Pom: a spherical furry creature in a configurable colour, with large white eyes and
// small pupils. Drawn procedurally so a colour change is one value, not a redrawn sprite sheet.

import { shade, withAlpha, hash01, luminance } from './Palette.js';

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
  const a = DIR_ANGLE[facing] ?? -Math.PI / 2;
  const light = shade(color, 0.34);
  const dark = shade(color, -0.34);
  const furColor = shade(color, 0.12);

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
  const bob = Math.sin(time / 420) * R * 0.03;
  ctx.translate(0, bob);

  // Fur: a dense short coat radiating from the silhouette. Two layers so the edge reads as
  // fluffy rather than spiky, and the body circle covers the inner ends.
  ctx.lineCap = 'round';
  for (const layer of [
    { n: 64, inner: 0.72, min: 0.06, max: 0.18, w: 0.11, a: 0.5 },
    { n: 40, inner: 0.86, min: 0.03, max: 0.10, w: 0.09, a: 0.75 },
  ]) {
    for (let i = 0; i < layer.n; i++) {
      const ang = (i / layer.n) * Math.PI * 2 + layer.inner;
      const jitter = hash01(i * 7.3 + layer.inner * 100);
      const len = R * (layer.min + jitter * layer.max);
      const inner = R * layer.inner;
      ctx.strokeStyle = withAlpha(furColor, layer.a + jitter * 0.25);
      ctx.lineWidth = Math.max(1, R * layer.w);
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * inner, Math.sin(ang) * inner);
      ctx.lineTo(Math.cos(ang) * (R + len), Math.sin(ang) * (R + len));
      ctx.stroke();
    }
  }

  // Body.
  const grad = ctx.createRadialGradient(-R * 0.34, -R * 0.4, R * 0.1, 0, 0, R * 1.08);
  grad.addColorStop(0, light);
  grad.addColorStop(0.55, color);
  grad.addColorStop(1, dark);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, Math.PI * 2);
  ctx.fill();

  // Rim light along the fur line.
  ctx.strokeStyle = withAlpha(shade(color, 0.5), 0.35);
  ctx.lineWidth = Math.max(1, R * 0.06);
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.97, 0, Math.PI * 2);
  ctx.stroke();

  if (hurt) {
    ctx.fillStyle = 'rgba(255,70,70,0.30)';
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, Math.PI * 2);
    ctx.fill();
  }

  // --- face ---------------------------------------------------------------
  const fx = Math.cos(a), fy = Math.sin(a);
  const px = -fy, py = fx;              // perpendicular to facing
  const eyeR = R * 0.30;
  const spread = R * 0.36;
  const forward = R * 0.16;

  const eyes = [-1, 1].map((s) => ({
    x: fx * forward + px * spread * s,
    y: fy * forward + py * spread * s,
  }));

  for (const e of eyes) {
    // Large white eye with a thin rim so it reads on pale fur.
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(e.x, e.y, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = withAlpha(dark, 0.55);
    ctx.lineWidth = Math.max(1, R * 0.045);
    ctx.stroke();

    if (dead) {
      ctx.strokeStyle = '#2b2f38';
      ctx.lineWidth = Math.max(1.5, eyeR * 0.34);
      ctx.lineCap = 'round';
      const k = eyeR * 0.5;
      ctx.beginPath();
      ctx.moveTo(e.x - k, e.y - k); ctx.lineTo(e.x + k, e.y + k);
      ctx.moveTo(e.x + k, e.y - k); ctx.lineTo(e.x - k, e.y + k);
      ctx.stroke();
      continue;
    }

    if (blink) {
      ctx.strokeStyle = dark;
      ctx.lineWidth = Math.max(1.5, eyeR * 0.3);
      ctx.beginPath();
      ctx.moveTo(e.x - eyeR * 0.7, e.y);
      ctx.lineTo(e.x + eyeR * 0.7, e.y);
      ctx.stroke();
      continue;
    }

    // Small pupil, biased toward where the Pom is looking.
    const pr = eyeR * 0.42;
    const pux = e.x + fx * eyeR * 0.34;
    const puy = e.y + fy * eyeR * 0.34;
    ctx.fillStyle = luminance(color) > 0.72 ? '#20242c' : '#171a20';
    ctx.beginPath();
    ctx.arc(pux, puy, pr, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(pux - pr * 0.34, puy - pr * 0.4, pr * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}
