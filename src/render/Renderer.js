// Draws the world. Reads state, owns nothing the rules depend on.

import { getTile } from '../core/Board.js';
import { tileDef } from '../config/tiles.js';
import { creatureDef, CREATURES } from '../config/creatures.js';
import { DEFAULTS } from '../config/defaults.js';
import { drawTile, drawCrate, drawEgg, drawHeart, drawChest, drawKey, drawPower, drawCreature, drawBall, drawProjectile } from './Sprites.js';
import { drawPom } from './Pom.js';
import { withAlpha, shade, hash01 } from './Palette.js';
import { setPixelScale, invalidatePixelCache } from './PixelArt.js';

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tilePx = DEFAULTS.tilePx;
    this.dpr = 1;
  }

  fit(cols, rows, availW, availH) {
    const px = Math.max(
      DEFAULTS.minTilePx,
      Math.min(DEFAULTS.maxTilePx, Math.floor(Math.min(availW / cols, availH / rows))),
    );
    this.tilePx = px;
    this.cols = cols;
    this.rows = rows;
    const w = px * cols, h = px * rows;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    setPixelScale(dpr);
    if (px !== this.tilePx || dpr !== this.dpr) invalidatePixelCache();
    this.tilePx = px;
    this.cols = cols;
    this.rows = rows;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    return px;
  }

  draw(state, time, effects) {
    const { ctx } = this;
    const s = this.tilePx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;

    const shake = effects ? effects.shake : 0;
    if (shake) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    }

    const w = s * this.cols, h = s * this.rows;
    ctx.clearRect(-8, -8, w + 16, h + 16);

    // --- tiles ------------------------------------------------------------
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.cols; x++) {
        drawTile(ctx, getTile(state.board, x, y), x * s, y * s, s, time, x, y);
      }
    }

    // --- exit -------------------------------------------------------------
    const unlocked = state.gateOpen && state.hasKey;
    drawExit(ctx, state.finish.x * s, state.finish.y * s, s, unlocked, time);

    // --- stare beams ------------------------------------------------------
    // Beams arrive tile by tile in ray order, so grouping by origin turns them into one band.
    const bands = new Map();
    for (const b of state.beams) {
      const key = `${b.kind}:${b.ox},${b.oy}:${b.dir}`;
      const band = bands.get(key);
      if (!band) bands.set(key, { ...b, ex: b.x, ey: b.y });
      else { band.ex = b.x; band.ey = b.y; }
    }
    for (const band of bands.values()) drawBeam(ctx, band, s, time);

    // --- pickups ----------------------------------------------------------
    for (const p of state.powers) if (!p.taken) drawPower(ctx, p.x * s, p.y * s, s, time);
    for (const h of state.hearts) if (!h.taken) drawHeart(ctx, h.x * s, h.y * s, s, time, h.shot);
    if (state.key && !state.key.taken) drawKey(ctx, state.key.x * s, state.key.y * s, s, time);
    if (state.chest && !state.chest.taken) drawChest(ctx, state.chest.x * s, state.chest.y * s, s, state.chest.open);

    // --- crates -----------------------------------------------------------
    for (const c of state.crates) drawCrate(ctx, c.x * s, c.y * s, s, time);

    // --- eggs -------------------------------------------------------------
    // A ridden egg sits under the Pom, which is exactly the picture we want.
    for (const e of state.eggs) {
      const afloat = !!tileDef(getTile(state.board, e.x, e.y)).flags.liquid;
      // The shell being ridden is drawn oversized so it peeks out from under the furball.
      const ridden = state.pom.egg === e.id;
      drawEgg(ctx, e.x * s, e.y * s, s, time, afloat, ridden ? 1.5 : 1);
    }

    // --- respawn warnings -------------------------------------------------
    for (const c of state.creatures) {
      if (!c.gone || c.cleared) continue;
      const hx = c.homeX * s, hy = c.homeY * s;
      const t = 1 - Math.max(0, c.goneMs) / DEFAULTS.shots.respawnDelayMs;
      ctx.strokeStyle = withAlpha(creatureDef(c.kind).color, 0.35 + 0.45 * Math.abs(Math.sin(time / 220)));
      ctx.lineWidth = Math.max(1, s * 0.05);
      ctx.strokeRect(hx + s * 0.16, hy + s * 0.16, s * 0.68, s * 0.68);
      ctx.fillStyle = withAlpha(creatureDef(c.kind).color, 0.12);
      ctx.fillRect(hx + s * 0.16, hy + s * 0.16, s * 0.68 * t, s * 0.68);
    }

    // --- creatures --------------------------------------------------------
    for (const c of state.creatures) {
      if (c.gone) continue;
      const px = c.x * s, py = c.y * s;
      if (c.ballMs > 0) {
        const life = c.floating ? c.floatMs / DEFAULTS.shots.ballLifeMs : c.ballMs / DEFAULTS.shots.ballLifeMs;
        drawBall(ctx, px, py, s, time, creatureDef(c.kind).color, Math.max(0, Math.min(1, life)));
        if (c.floating) {
          ctx.strokeStyle = withAlpha('#bfe4ff', 0.6);
          ctx.lineWidth = Math.max(1, s * 0.04);
          ctx.beginPath();
          ctx.arc(px + s / 2, py + s / 2, s * 0.42, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        drawCreature(ctx, c.kind, px, py, s, {
          facing: c.facing, sleeping: c.sleeping, dormant: c.dormant, time,
        });
      }
    }

    // --- projectiles ------------------------------------------------------
    for (const p of state.projectiles) drawProjectile(ctx, p.kind, p.x * s, p.y * s, s, time);

    // --- the Pom ----------------------------------------------------------
    const pomPos = pomScreenPos(state, s, time);
    const color = state.def?.pom?.color || DEFAULTS.player.color;
    const dying = state.status === 'dead' || state.status === 'gameover';
    const blink = (time % 3600) > 3420;
    drawPom(ctx, pomPos.x, pomPos.y, s * 0.42, {
      color,
      facing: state.pom.facing,
      time,
      squash: pomPos.squash,
      dead: dying,
      hurt: state.invulnMs > 0 && Math.floor(time / 90) % 2 === 0,
      blink,
      scale: dying ? 0.85 : 1,
    });

    if (effects) effects.draw(ctx);

    drawAmbient(ctx, w, h, time);
  }
}

/**
 * The Indy pass: a warm torch-glow over the middle of the board, cool shade in the
 * corners, and a few dust motes drifting through the light. Subtle enough to sit
 * behind the gameplay, strong enough to make the whole board feel carved and lit.
 */
function drawAmbient(ctx, w, h, time) {
  const flick = 0.022 * Math.sin(time / 137) + 0.014 * Math.sin(time / 61 + 2.1);
  const g = ctx.createRadialGradient(
    w / 2, h * 0.44, Math.min(w, h) * 0.18,
    w / 2, h * 0.5, Math.max(w, h) * 0.78,
  );
  g.addColorStop(0, `rgba(255,196,110,${0.055 + flick})`);
  g.addColorStop(0.52, 'rgba(255,176,92,0.012)');
  g.addColorStop(1, 'rgba(8,5,2,0.36)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // dust motes: deterministic paths, slow drift, a couple of larger flecks
  ctx.fillStyle = 'rgba(255,222,170,0.10)';
  for (let i = 0; i < 14; i++) {
    const sp = 0.004 + hash01(i + 50) * 0.007;
    const px = (hash01(i) * w + time * sp) % w;
    const py = (hash01(i + 9) * h + time * 0.0026 + Math.sin(time / 2400 + i) * 5) % h;
    const sz = hash01(i + 20) > 0.72 ? 2 : 1;
    ctx.fillRect(px, py, sz, sz);
  }
}

function pomScreenPos(state, s, time) {
  const a = state.pom.anim;
  if (a && a.active) {
    const t = Math.min(1, a.t / a.dur);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    return {
      x: (state.pom.x - (state.pom.x - a.fromX) * (1 - e)) * s + s / 2,
      y: (state.pom.y - (state.pom.y - a.fromY) * (1 - e)) * s + s / 2,
      squash: Math.sin(t * Math.PI),
    };
  }
  return { x: state.pom.x * s + s / 2, y: state.pom.y * s + s / 2, squash: 0 };
}

function drawBeam(ctx, b, s, time) {
  const color = creatureDef(b.kind).color;
  const x0 = (b.ox + 0.5) * s, y0 = (b.oy + 0.5) * s;
  const x1 = (b.ex + 0.5) * s, y1 = (b.ey + 0.5) * s;
  const thick = s * 0.36;
  const pulse = 0.5 + 0.5 * Math.sin(time / 190);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const grad = ctx.createLinearGradient(x0, y0, x1, y1);
  grad.addColorStop(0, withAlpha(color, 0.5));
  grad.addColorStop(1, withAlpha(color, 0.10 + 0.10 * pulse));
  ctx.fillStyle = grad;
  if (b.dir === 'left' || b.dir === 'right') {
    ctx.fillRect(Math.min(x0, x1), y0 - thick / 2, Math.abs(x1 - x0), thick);
  } else {
    ctx.fillRect(x0 - thick / 2, Math.min(y0, y1), thick, Math.abs(y1 - y0));
  }

  // A bright core line, so the beam reads as light and not as a painted floor tile.
  ctx.strokeStyle = withAlpha('#ffffff', 0.22 + 0.18 * pulse);
  ctx.lineWidth = Math.max(1, s * 0.07);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
  ctx.restore();
}

/** The finish is a doorway: open and glowing when the gate is unlocked, barred when it is not. */
function drawExit(ctx, x, y, s, unlocked, time) {
  const cx = x + s / 2;
  const w = s * 0.62;
  const bottom = y + s * 0.84;
  const top = bottom - s * 0.72;
  const r = w / 2;

  const arch = () => {
    ctx.beginPath();
    ctx.moveTo(cx - r, bottom);
    ctx.lineTo(cx - r, top + r);
    ctx.arc(cx, top + r, r, Math.PI, 0);
    ctx.lineTo(cx + r, bottom);
    ctx.closePath();
  };

  ctx.save();
  arch();
  if (unlocked) {
    const pulse = 0.5 + 0.5 * Math.sin(time / 300);
    // a lit doorway: lantern-gold, the way every treasure hunt ends
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    g.addColorStop(0, '#fff3cf');
    g.addColorStop(0.55, '#ffd27a');
    g.addColorStop(1, '#b8862f');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.shadowColor = withAlpha('#ffcf6a', 0.55 + 0.35 * pulse);
    ctx.shadowBlur = s * 0.55;
    ctx.strokeStyle = '#fff6dc';
    ctx.lineWidth = Math.max(1.5, s * 0.055);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // a step inside the door, so it reads as a way out rather than a token
    ctx.fillStyle = withAlpha('#3a2a12', 0.4);
    ctx.fillRect(cx - r * 0.62, bottom - s * 0.14, r * 1.24, s * 0.1);
  } else {
    // barred and cold: dressed stone with iron bars
    ctx.fillStyle = 'rgba(96,88,74,0.55)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(150,140,120,0.65)';
    ctx.lineWidth = Math.max(1.5, s * 0.055);
    ctx.stroke();
    ctx.clip();
    ctx.strokeStyle = 'rgba(70,64,54,0.9)';
    ctx.lineWidth = Math.max(1, s * 0.05);
    for (let i = 1; i <= 2; i++) {
      const bx = cx - r + (w * i) / 3;
      ctx.beginPath();
      ctx.moveTo(bx, top);
      ctx.lineTo(bx, bottom);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(120,110,92,0.5)';
    ctx.beginPath();
    ctx.moveTo(cx - r, top + s * 0.24);
    ctx.lineTo(cx + r, top + s * 0.24);
    ctx.stroke();
  }
  ctx.restore();
}
