// Time controls: pause/play, speed presets, ±1 orbit, calendar toggle, LIVE, UTC clock, approx badge.

import { Panel, UI } from './Panel.js';

export class TimePanel extends Panel {
  constructor({ clock, onToggleCalendar, getIssApprox }) {
    super({ width: 0.34, height: 0.088, name: 'timePanel' });
    this.clock = clock;
    this.getIssApprox = getIssApprox;
    const y = 30;
    const h = 13;
    let x = 4;
    const add = (label, w, onPress, extra = {}) => {
      const b = this.addButton({ id: label, label, x, y, w, h, onPress, ...extra });
      x += w + 2;
      return b;
    };
    this.pauseBtn = add('⏸', 16, () => clock.togglePause());
    this.speedBtns = [1, 60, 3600, 86400].map((s) =>
      add(`${s}×`, s >= 3600 ? 25 : 19, () => {
        clock.setSpeed(s);
        if (clock.paused) clock.togglePause();
      }),
    );
    x = 4;
    const y2 = 48;
    const add2 = (label, w, onPress, extra = {}) => {
      const b = this.addButton({ id: label, label, x, y: y2, w, h: 13, onPress, ...extra });
      x += w + 2;
      return b;
    };
    add2('⏮ −1 Orb', 38, () => clock.stepOrbit(-1));
    add2('⏭ +1 Orb', 38, () => clock.stepOrbit(1));
    this.dateBtn = add2('📅 Date', 34, () => onToggleCalendar?.());
    this.liveBtn = add2('🔴 LIVE', 34, () => clock.snapToLive(), { accent: UI.red });
    this.y3 = 68;
    this.lastKey = '';
  }

  drawContent(ctx) {
    const st = this.clock.getState();
    this.text(ctx, 'SIM TIME · UTC', 5, 9, { size: 3.6, color: UI.dim, weight: 700 });
    this.text(ctx, st.iso.replace('T', '  ').slice(0, 21), 5, 22, { size: 8, mono: true, weight: 600 });
    const status = st.paused ? 'PAUSED' : st.isLive ? 'LIVE' : `${st.speed}×`;
    this.text(ctx, status, this.wmm - 5, 9, { size: 4, color: st.isLive ? UI.red : st.paused ? UI.amber : UI.cyan, weight: 700, align: 'right' });
    if (this.getIssApprox?.()) {
      this.text(ctx, 'PREDICTED (APPROX.)', this.wmm - 5, 22, { size: 3.8, color: UI.amber, weight: 700, align: 'right' });
    }
    this.text(ctx, 'Scrub 3600× to sweep the launch window · ±1 Orb jumps 92 min', 5, 80, { size: 3.3, color: UI.dim });
  }

  update(now) {
    const st = this.clock.getState();
    const key = `${Math.floor(st.timeMs / 1000)}|${st.paused}|${st.speed}|${st.isLive}|${this.getIssApprox?.()}`;
    if (key !== this.lastKey) {
      this.lastKey = key;
      this.pauseBtn.label = st.paused ? '▶' : '⏸';
      this.speedBtns.forEach((b, i) => (b.active = !st.isLive && st.speed === [1, 60, 3600, 86400][i]));
      this.liveBtn.active = st.isLive;
      this.dirty = true;
    }
    super.update(now);
  }
}
