// HUD and overlays. Pure DOM plumbing; it never decides anything about the game.

import { Store } from '../io/Store.js';
import { powerName } from '../config/powers.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor() {
    this.el = {
      level: $('hudLevel'), lives: $('hudLives'), hearts: $('hudHearts'),
      shots: $('hudShots'), powers: $('hudPowers'), time: $('hudTime'),
      moves: $('hudMoves'), score: $('hudScore'), best: $('hudBest'), mode: $('hudMode'),
      toast: $('toast'), overlay: $('overlay'), overlayTitle: $('overlayTitle'),
      overlayBody: $('overlayBody'), overlayPrimary: $('overlayPrimary'),
      overlaySecondary: $('overlaySecondary'), overlayThird: $('overlayThird'),
    };
    this.prev = {};
    this.toastTimer = 0;
    // What the win overlay's main button is called: "Next level" for the shipped set, and something
    // else when there isn't one — a playtest goes back to the editor, a pasted map to the list.
    this.nextLabel = 'Next level';
    // The end-of-set overlay, kept so unpausing can put it back.
    this.finishedOverlay = null;
    // Set when the level being played has no place to go on to: a playtest returns to the editor,
    // a pasted or shared map returns to the list.
    this.playtestReturn = null;
  }

  setLevel(state) {
    this.el.level.textContent = state.name;
    if (this.el.mode) this.el.mode.hidden = state.mode !== 'turn';
    this.el.best.textContent = fmtScore(Store.get(`best:${state.name}`, 0)) || '—';
    this.prev = {};
    this.hideOverlay();
    this.hint(state.def && state.def.hint);
  }

  update(s) {
    this.lastState = s;
    set(this.el.lives, '♥'.repeat(Math.max(0, s.lives)) || '—');
    set(this.el.hearts, s.total ? `${s.collected}/${s.total}` : '—');
    set(this.el.shots, String(s.shots));
    set(this.el.powers, s.inventory.length ? s.inventory.map(powerName).join(' ') : '—');
    set(this.el.time, fmtTime(s.elapsedMs));
    set(this.el.moves, String(s.moves));
    set(this.el.score, fmtScore(s.score));
    const best = Store.get(`best:${s.name}`, 0);
    set(this.el.best, fmtScore(best) || '—');
  }

  setStatus(status) {
    this.status = status;
    // The win card quotes the run, so put the numbers on the bar before reading them back off it.
    if (this.lastState) this.update(this.lastState);
    if (status === 'won') {
      this.showOverlay({
        title: 'Level clear',
        body: `${this.el.score.textContent} points · ${this.el.moves.textContent} moves · ` +
          `${fmtTime((this.lastState && this.lastState.elapsedMs) || 0)}`,
        primary: this.nextLabel,
        secondary: 'Replay',
        third: 'Level select',
      });
    } else if (status === 'gameover') {
      this.showOverlay({
        title: 'The Pom is gone',
        body: 'Out of lives. Try a different route.',
        primary: 'Restart',
        secondary: 'Level select',
      });
    } else if (status === 'paused') {
      this.showOverlay({ title: 'Paused', body: 'Press P to walk again.', primary: 'Resume', secondary: 'Restart' });
    } else if (status === 'finished') {
      this.showOverlay(this.finishedOverlay || {
        title: 'That is the last one',
        body: 'Open the editor and make your own.',
        primary: 'Level select',
        secondary: 'Replay',
        third: 'Editor',
      });
    } else {
      this.hideOverlay();
    }
  }

  flash(msg, ms = 1400) {
    this.el.toast.textContent = msg;
    this.el.toast.classList.remove('wide');
    this.el.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.el.toast.classList.remove('show'), ms);
  }

  /** A level's one-line tip: long enough to read, gone before it is in the way. */
  hint(msg) {
    if (!msg) return;
    this.el.toast.textContent = msg;
    this.el.toast.classList.add('show', 'wide');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.el.toast.classList.remove('show'), 5200);
  }

  setMuted(m) {
    const btn = $('muteBtn');
    btn.classList.toggle('off', m);
    btn.textContent = m ? '⨯' : '♪';
    btn.title = m ? 'Unmute (M)' : 'Mute (M)';
  }

  showOverlay({ title, body, primary, secondary, third }) {
    this.el.overlayTitle.textContent = title;
    this.el.overlayBody.textContent = body;
    this.el.overlayPrimary.textContent = primary;
    this.el.overlaySecondary.textContent = secondary;
    this.el.overlayThird.hidden = !third;
    if (third) this.el.overlayThird.textContent = third;
    this.el.overlay.hidden = false;
  }

  /** The card is gone, so the buttons underneath it must answer for a live board, not for whatever
   *  card was up last. */
  hideOverlay() {
    this.el.overlay.hidden = true;
    this.status = 'playing';
  }
}

function set(el, value) {
  if (!el || el.textContent === value) return;
  el.textContent = value;
  el.classList.remove('bump');
  void el.offsetWidth;
  el.classList.add('bump');
}

function fmtTime(ms) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function fmtScore(n) {
  return n ? n.toLocaleString('en-US') : '';
}
