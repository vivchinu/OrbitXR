// Zero-dependency Web Audio synth: poke click, slingshot tension, launch rumble, fail buzz, docking chime.

export class AudioFX {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this.tension = null;
    const unlock = () => this.resume();
    window.addEventListener('pointerdown', unlock, { once: false });
    window.addEventListener('keydown', unlock, { once: false });
  }

  resume() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.6;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  _tone(freq, dur, { type = 'sine', gain = 0.2, attack = 0.005, at = 0, slideTo = null } = {}) {
    const ctx = this.resume();
    if (!ctx || !this.enabled) return;
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  _noise(dur, { gain = 0.3, freq = 400, q = 0.7, at = 0, attack = 0.05 } = {}) {
    const ctx = this.resume();
    if (!ctx || !this.enabled) return;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; // brown noise
      d[i] = last * 3.5;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const t = ctx.currentTime + at;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
  }

  click() {
    this._tone(1800, 0.05, { type: 'triangle', gain: 0.12 });
    this._tone(900, 0.07, { type: 'sine', gain: 0.08, at: 0.01 });
  }

  startTension() {
    const ctx = this.resume();
    if (!ctx || this.tension) return;
    const o = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sawtooth';
    o2.type = 'sine';
    o.frequency.value = 70;
    o2.frequency.value = 140;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 500;
    g.gain.value = 0.0001;
    o.connect(f);
    o2.connect(f);
    f.connect(g).connect(this.master);
    o.start();
    o2.start();
    g.gain.exponentialRampToValueAtTime(0.05, ctx.currentTime + 0.1);
    this.tension = { o, o2, g, f };
  }

  setTension(x) {
    if (!this.tension) return;
    const t = this.ctx.currentTime;
    this.tension.o.frequency.setTargetAtTime(70 + x * 160, t, 0.05);
    this.tension.o2.frequency.setTargetAtTime(140 + x * 320, t, 0.05);
    this.tension.f.frequency.setTargetAtTime(400 + x * 1400, t, 0.05);
    this.tension.g.gain.setTargetAtTime(0.03 + x * 0.07, t, 0.05);
  }

  stopTension() {
    if (!this.tension) return;
    const { o, o2, g } = this.tension;
    const t = this.ctx.currentTime;
    g.gain.setTargetAtTime(0.0001, t, 0.05);
    o.stop(t + 0.3);
    o2.stop(t + 0.3);
    this.tension = null;
  }

  launch() {
    this._noise(5.5, { gain: 0.55, freq: 220, attack: 0.25 });
    this._noise(2.5, { gain: 0.35, freq: 1200, attack: 0.05 });
    this._tone(55, 4, { type: 'sawtooth', gain: 0.12, attack: 0.3, slideTo: 38 });
  }

  fail() {
    for (let i = 0; i < 3; i++) this._tone(180, 0.22, { type: 'square', gain: 0.12, at: i * 0.28, slideTo: 140 });
  }

  success() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this._tone(f, 0.9, { type: 'sine', gain: 0.16, at: i * 0.12, attack: 0.01 }));
    this._tone(2093, 1.2, { type: 'triangle', gain: 0.05, at: 0.5 });
  }
}
