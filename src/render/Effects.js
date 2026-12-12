// Particles and transient flourishes. Lives entirely in the render layer: the rules never
// know about it, so removing every effect cannot change a single game outcome.

import { withAlpha, hash01 } from './Palette.js';

export class Effects {
  constructor() {
    this.particles = [];
    this.rings = [];
    this.shake = 0;
    this.flash = null;
  }

  clear() {
    this.particles = [];
    this.rings = [];
    this.shake = 0;
    this.flash = null;
  }

  burst(x, y, color, count = 14, speed = 90) {
    for (let i = 0; i < count; i++) {
      const a = hash01(i * 3.1 + x) * Math.PI * 2;
      const v = speed * (0.35 + hash01(i * 7.7 + y) * 0.8);
      this.particles.push({
        x, y,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        life: 420 + hash01(i) * 260, age: 0,
        r: 1.5 + hash01(i + 9) * 2.5,
        color,
      });
    }
  }

  ring(x, y, color, radius = 26, life = 420) {
    this.rings.push({ x, y, color, radius, life, age: 0 });
  }

  puff(x, y, color) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      this.particles.push({
        x, y, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40 - 20,
        life: 380, age: 0, r: 3, color,
      });
    }
  }

  kick(amount = 6) {
    this.shake = Math.max(this.shake, amount);
  }

  screenFlash(color, life = 260) {
    this.flash = { color, life, age: 0 };
  }

  update(dt) {
    const s = dt / 1000;
    for (const p of this.particles) {
      p.age += dt;
      p.x += p.vx * s;
      p.y += p.vy * s;
      p.vy += 140 * s;
      p.vx *= 0.98;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    for (const r of this.rings) r.age += dt;
    this.rings = this.rings.filter((r) => r.age < r.life);
    this.shake *= Math.pow(0.86, dt / 16.67);
    if (this.shake < 0.2) this.shake = 0;
    if (this.flash) {
      this.flash.age += dt;
      if (this.flash.age >= this.flash.life) this.flash = null;
    }
  }

  draw(ctx) {
    for (const r of this.rings) {
      const t = r.age / r.life;
      ctx.strokeStyle = withAlpha(r.color, (1 - t) * 0.8);
      ctx.lineWidth = 2 + (1 - t) * 3;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius * (0.3 + t * 0.9), 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const p of this.particles) {
      const t = p.age / p.life;
      ctx.fillStyle = withAlpha(p.color, 1 - t);
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1 - t * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    if (this.flash) {
      const t = this.flash.age / this.flash.life;
      ctx.fillStyle = withAlpha(this.flash.color, (1 - t) * 0.35);
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    }
  }
}
