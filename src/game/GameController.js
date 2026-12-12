// Glue between the pure core and the browser: owns the frame loop, input gating, undo,
// pause, and the presentation of events.

import { createState, movePom, fireShot, usePower, snapshot, restore } from '../core/Rules.js';
import { advance, advanceTurn } from '../core/Sim.js';
import { Renderer } from '../render/Renderer.js';
import { Effects } from '../render/Effects.js';
import { Audio } from './Audio.js';
import { Input } from './Input.js';
import { Store } from '../io/Store.js';
import { DEFAULTS } from '../config/defaults.js';
import { creatureDef } from '../config/creatures.js';
import { getTile } from '../core/Board.js';
import { tileDef } from '../config/tiles.js';

const MAX_UNDO = 60;

export class GameController {
  constructor({ canvas, hud, input }) {
    this.renderer = new Renderer(canvas);
    this.canvas = canvas;
    this.effects = new Effects();
    this.audio = new Audio();
    this.input = input;
    this.hud = hud;
    this.state = null;
    this.undoStack = [];
    this.paused = false;
    this.finished = false;      // the whole set is walked: the overlay is the end-of-run one
    this.last = 0;
    this.running = false;
    this.onScreenChange = () => {};
    this.shotBeam = null;

    input.on('shot', () => this.doShot());
    input.on('power', () => this.doPower());
    input.on('undo', () => this.undo());
    input.on('restart', () => this.restart());
    input.on('pause', () => this.togglePause());
    input.on('mute', () => this.toggleMute());
  }

  loadDef(def) {
    this.def = def;
    this.state = createState(def);
    this.undoStack = [];
    this.paused = false;
    this.finished = false;
    this.effects.clear();
    this.renderer.fit(this.state.board.cols, this.state.board.rows,
      this.canvas.parentElement.clientWidth, this.canvas.parentElement.clientHeight);
    this.hud.setLevel(this.state);
    this.hud.setStatus('playing');
    this.onScreenChange('game');
    return this.state;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const frame = (ts) => {
      if (!this.running) return;
      const dt = Math.min(50, Math.max(0, ts - this.last));
      this.last = ts;
      this.update(dt);
      this.renderer.draw(this.state, ts, this.effects);
      this.drawOverlays(ts);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  stop() { this.running = false; }

  update(dt) {
    if (!this.state) return;
    this.effects.update(dt);
    if (this.paused) return;

    const st = this.state;

    if (st.status === 'playing') {
      const dir = this.input.take();
      if (dir && (!st.pom.anim || !st.pom.anim.active)) {
        const snap = snapshot(st);
        const before = { x: st.pom.x, y: st.pom.y, lives: st.lives };
        const events = [];
        movePom(st, dir, events);
        if (st.pom.x !== before.x || st.pom.y !== before.y || st.lives !== before.lives) {
          this.undoStack.push(snap);
          if (this.undoStack.length > MAX_UNDO) this.undoStack.shift();
        }
        // Turn mode: the world answers each completed step with exactly one move of its own.
        if (st.mode === 'turn' && (st.pom.x !== before.x || st.pom.y !== before.y)) {
          advanceTurn(st, events);
        }
        this.handleEvents(events);
      }
    }

    const events = [];
    advance(st, dt, events);
    this.handleEvents(events);
    this.hud.update(st);
  }

  handleEvents(events) {
    const s = this.tilePx();
    for (const ev of events) {
      this.audio.play(ev);
      const px = ev.x !== undefined ? ev.x * s + s / 2 : 0;
      const py = ev.y !== undefined ? ev.y * s + s / 2 : 0;

      switch (ev.type) {
        case 'push': this.effects.kick(2.5); break;
        case 'board': this.effects.ring(px, py, '#fff2cc', s * 0.42); break;
        case 'drift': case 'ride': this.effects.puff(px, py, '#bfe4ff'); break;
        case 'disembark': this.effects.burst(px, py, '#fff2cc', 8, 60); break;
        case 'eggBreak': this.effects.burst(px, py, '#efe2c4', 16, 110); this.effects.kick(4); break;
        case 'sink': this.effects.burst(px, py, '#7fd3ff', 16, 70); this.effects.ring(px, py, '#bfe4ff', s * 0.5); break;
        case 'heart': this.effects.burst(px, py, '#ff5f76', 14, 90); this.effects.ring(px, py, '#ff8fa0', s * 0.4); break;
        case 'shotHeart': this.effects.burst(px, py, '#ffd76a', 20, 120); break;
        case 'gate': this.effects.screenFlash('#5ce6a8'); this.hud.flash('The gate opens'); break;
        case 'key': this.effects.burst(px, py, '#ffd76a', 22, 130); this.effects.screenFlash('#ffe08a'); this.hud.flash('Exit unlocked'); break;
        case 'ball': this.effects.ring(px, py, '#ffffff', s * 0.45); break;
        case 'knock': this.effects.burst(px, py, '#ffffff', 18, 150); this.effects.kick(5); break;
        case 'hatch': this.effects.burst(px, py, '#fff2cc', 10, 80); break;
        case 'immune': this.effects.ring(px, py, '#9aa6bb', s * 0.5); this.hud.flash('That one is immune'); break;
        case 'sleep': this.effects.puff(px, py, '#c8e6ff'); break;
        case 'wake': this.effects.burst(px, py, '#ff9c6b', 12, 70); this.hud.flash('Something woke up'); this.effects.kick(4); break;
        case 'fire': this.effects.puff(px, py, '#ffb066'); break;
        case 'float': this.effects.ring(px, py, '#bfe4ff', s * 0.4); break;
        case 'slide': this.effects.puff(px, py, '#dff0ff'); break;
        case 'sunk': this.effects.burst(px, py, '#6fa8d8', 16, 60); break;
        case 'shove': this.effects.kick(6); this.effects.burst(px, py, '#c9a0e8', 10, 90); break;
        case 'hurt':
          this.effects.kick(9);
          this.effects.screenFlash(ev.cause === 'lava' ? '#ff5a2a' : '#ff3b3b');
          this.effects.burst(px, py, '#ff6b6b', 20, 130);
          break;
        case 'death': this.hud.setStatus('dead'); break;
        case 'gameover': this.hud.setStatus('gameover'); this.saveBest(); break;
        case 'win':
          this.hud.setStatus('won');
          this.effects.screenFlash('#8effc9');
          this.saveBest();
          break;
        case 'shot':
          this.shotBeam = { from: ev.from, to: ev.to, dir: ev.dir, age: 0 };
          break;
        case 'power': this.hud.flash(`Power: ${ev.kind}`); break;
        case 'locked': this.hud.flash('The exit is locked'); break;
        case 'return': case 'warp': this.effects.ring(px, py, creatureDef(ev.kind).color, s * 0.5); break;
        case 'clear': this.effects.screenFlash('#ffffff'); this.hud.flash('The monsters are gone'); break;
        default: break;
      }
    }
  }

  drawOverlays(time) {
    if (!this.shotBeam) return;
    const ctx = this.renderer.ctx;
    const s = this.tilePx();
    this.shotBeam.age += 16;
    const t = this.shotBeam.age / 180;
    if (t >= 1) { this.shotBeam = null; return; }
    const from = this.shotBeam.from;
    const to = this.shotBeam.to || { x: from.x + (this.shotBeam.dir === 'right' ? 8 : this.shotBeam.dir === 'left' ? -8 : 0), y: from.y + (this.shotBeam.dir === 'down' ? 8 : this.shotBeam.dir === 'up' ? -8 : 0) };
    ctx.save();
    ctx.globalAlpha = 1 - t;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = Math.max(1.5, s * 0.08);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(from.x * s + s / 2, from.y * s + s / 2);
    ctx.lineTo(to.x * s + s / 2, to.y * s + s / 2);
    ctx.stroke();
    ctx.restore();
  }

  tilePx() { return this.renderer.tilePx; }

  doShot() {
    if (!this.state || this.paused) return;
    this.audio.unlock();
    const events = [];
    fireShot(this.state, events);
    this.handleEvents(events);
  }

  doPower() {
    if (!this.state || this.paused) return;
    const events = [];
    usePower(this.state, events);
    this.handleEvents(events);
  }

  undo() {
    if (!this.state || !this.undoStack.length) return;
    restore(this.state, this.undoStack.pop());
    this.effects.clear();
    this.hud.setStatus('playing');
    this.hud.update(this.state);
  }

  restart() {
    if (!this.def) return;
    this.loadDef(this.def);
  }

  /**
   * The end of the shipped set. Not a win overlay any more: there is no next level, so the buttons
   * point back at the level list, at the last level and at the editor. Unpausing must put this back
   * rather than the win card it replaced.
   */
  markFinished() {
    this.finished = true;
    this.paused = false;
    this.hud.setStatus('finished');
  }

  /**
   * Pausing a run that is already over is a no-op on the card: a level that has been won, a set that
   * has been finished and a Pom that has run out of lives all keep their own overlay, because the
   * only thing the player can do next is choose where to go.
   */
  togglePause() {
    if (!this.state) return;
    if (!this.paused) {
      if (this.state.status === 'won' || this.state.status === 'gameover' || this.finished) return;
      this.paused = true;
      this.hud.setStatus('paused');
      return;
    }
    this.paused = false;
    this.hud.setStatus(this.finished ? 'finished' : this.state.status);
  }

  toggleMute() {
    this.audio.unlock();
    const next = !this.audio.muted;
    this.audio.setMuted(next);
    Store.set('muted', next);
    this.hud.setMuted(next);
  }

  saveBest() {
    if (this.state.status !== 'won') return;
    const key = `best:${this.state.name}`;
    const best = Store.get(key, 0);
    if (this.state.score > best) Store.set(key, this.state.score);
  }

  resize() {
    if (!this.state) return;
    this.renderer.fit(this.state.board.cols, this.state.board.rows,
      this.canvas.parentElement.clientWidth, this.canvas.parentElement.clientHeight);
  }
}
