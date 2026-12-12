// Procedural sound. No audio files: every effect is synthesised on demand, and the whole thing
// degrades to silence if the browser refuses an AudioContext before a user gesture.

export class Audio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.engine = null;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.5;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.5;
  }

  tone({ freq = 440, type = 'sine', dur = 0.12, gain = 0.3, slide = 0, delay = 0, attack = 0.005 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise({ dur = 0.2, gain = 0.2, filter = 800, delay = 0 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const bq = this.ctx.createBiquadFilter();
    bq.type = 'lowpass';
    bq.frequency.value = filter;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(bq).connect(g).connect(this.master);
    src.start(t0);
  }

  play(event) {
    switch (event.type) {
      case 'step': this.tone({ freq: 200, type: 'triangle', dur: 0.045, gain: 0.06 }); break;
      case 'blocked': this.tone({ freq: 120, type: 'square', dur: 0.05, gain: 0.05 }); break;
      case 'push': this.tone({ freq: 160, type: 'sawtooth', dur: 0.09, gain: 0.1, slide: -40 }); break;
      case 'board': this.tone({ freq: 330, slide: 180, dur: 0.12, gain: 0.12, type: 'sine' }); break;
      case 'ride': case 'drift': this.noise({ dur: 0.08, gain: 0.05, filter: 900 }); break;
      case 'disembark': this.tone({ freq: 260, slide: 120, dur: 0.1, gain: 0.1, type: 'sine' }); break;
      case 'eggBreak': this.noise({ dur: 0.18, gain: 0.2, filter: 2600 }); this.tone({ freq: 500, slide: -260, dur: 0.16, gain: 0.12, type: 'square' }); break;
      case 'sink': this.noise({ dur: 0.3, gain: 0.16, filter: 500 }); this.tone({ freq: 320, slide: -220, dur: 0.3, gain: 0.12, type: 'sine' }); break;
      case 'heart': this.tone({ freq: 660, type: 'sine', dur: 0.1, gain: 0.22 }); this.tone({ freq: 990, type: 'sine', dur: 0.12, gain: 0.18, delay: 0.07 }); break;
      case 'shotHeart': [660, 880, 1320].forEach((f, i) => this.tone({ freq: f, type: 'sine', dur: 0.12, gain: 0.2, delay: i * 0.06 })); break;
      case 'gate': [523, 659, 784, 1046].forEach((f, i) => this.tone({ freq: f, type: 'triangle', dur: 0.16, gain: 0.18, delay: i * 0.07 })); break;
      case 'chestOpen': this.tone({ freq: 300, type: 'square', dur: 0.12, gain: 0.12 }); this.noise({ dur: 0.2, gain: 0.1, filter: 1800 }); break;
      case 'key': [784, 988, 1175, 1568].forEach((f, i) => this.tone({ freq: f, type: 'sine', dur: 0.18, gain: 0.2, delay: i * 0.08 })); break;
      case 'shot': this.tone({ freq: 900, slide: -700, dur: 0.14, gain: 0.16, type: 'square' }); break;
      case 'ball': this.tone({ freq: 420, slide: 260, dur: 0.16, gain: 0.16, type: 'triangle' }); break;
      case 'knock': this.noise({ dur: 0.22, gain: 0.2, filter: 2400 }); this.tone({ freq: 200, slide: -120, dur: 0.2, gain: 0.14, type: 'sawtooth' }); break;
      case 'hatch': this.tone({ freq: 300, slide: 300, dur: 0.16, gain: 0.14, type: 'square' }); break;
      case 'immune': this.tone({ freq: 180, type: 'square', dur: 0.14, gain: 0.12 }); break;
      case 'sleep': this.tone({ freq: 500, slide: -300, dur: 0.3, gain: 0.1, type: 'sine' }); break;
      case 'wake': this.tone({ freq: 140, slide: 180, dur: 0.25, gain: 0.16, type: 'sawtooth' }); break;
      case 'fire': this.noise({ dur: 0.25, gain: 0.14, filter: 1200 }); break;
      case 'float': this.tone({ freq: 700, slide: -300, dur: 0.2, gain: 0.1, type: 'sine' }); break;
      case 'slide': this.noise({ dur: 0.14, gain: 0.055, filter: 3200 }); break;
      case 'sunk': this.noise({ dur: 0.4, gain: 0.18, filter: 420 }); break;
      case 'shove': this.tone({ freq: 90, type: 'square', dur: 0.12, gain: 0.16 }); break;
      case 'hurt':
        if (event.cause === 'drown') { this.noise({ dur: 0.5, gain: 0.22, filter: 400 }); this.tone({ freq: 240, slide: -180, dur: 0.5, gain: 0.16, type: 'sine' }); }
        else if (event.cause === 'lava') { this.noise({ dur: 0.4, gain: 0.24, filter: 900 }); this.tone({ freq: 120, slide: -60, dur: 0.4, gain: 0.2, type: 'sawtooth' }); }
        else this.tone({ freq: 320, slide: -260, dur: 0.3, gain: 0.2, type: 'square' });
        break;
      case 'death': [440, 330, 262, 196].forEach((f, i) => this.tone({ freq: f, type: 'triangle', dur: 0.22, gain: 0.2, delay: i * 0.11 })); break;
      case 'gameover': [392, 330, 262, 196, 147].forEach((f, i) => this.tone({ freq: f, type: 'sawtooth', dur: 0.3, gain: 0.18, delay: i * 0.16 })); break;
      case 'win': [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone({ freq: f, type: 'triangle', dur: 0.26, gain: 0.2, delay: i * 0.12 })); break;
      case 'power': this.tone({ freq: 500, slide: 500, dur: 0.25, gain: 0.16, type: 'sine' }); break;
      case 'powerUsed': this.tone({ freq: 700, slide: 400, dur: 0.2, gain: 0.16, type: 'triangle' }); break;
      default: break;
    }
  }
}
