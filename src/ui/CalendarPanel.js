// Calendar: Day / Month / Year −/+ steppers, Hour bar 00–23 UTC, Close.

import { Panel, UI } from './Panel.js';

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export class CalendarPanel extends Panel {
  constructor({ clock }) {
    super({ width: 0.34, height: 0.1, name: 'calendarPanel' });
    this.clock = clock;
    const cols = [
      { key: 'day', x: 6 },
      { key: 'month', x: 112 },
      { key: 'year', x: 218 },
    ];
    for (const c of cols) {
      this.addButton({ id: `${c.key}-`, label: '−', x: c.x, y: 16, w: 22, h: 14, size: 0.7, onPress: () => clock.adjustCalendar({ [c.key]: -1 }) });
      this.addButton({ id: `${c.key}+`, label: '+', x: c.x + 76, y: 16, w: 22, h: 14, size: 0.7, onPress: () => clock.adjustCalendar({ [c.key]: 1 }) });
    }
    this.hourBtns = [];
    const bw = (this.wmm - 12) / 24;
    for (let h = 0; h < 24; h++) {
      this.hourBtns.push(
        this.addButton({
          id: `h${h}`,
          label: String(h).padStart(2, '0'),
          x: 6 + h * bw,
          y: 50,
          w: bw - 0.8,
          h: 13,
          size: 0.36,
          onPress: () => {
            const d = clock.now();
            clock.adjustCalendar({ hour: h - d.getUTCHours() });
          },
        }),
      );
    }
    this.addButton({ id: 'close', label: 'Close', x: this.wmm - 36, y: 76, w: 30, h: 14, onPress: () => (this.visible = false) });
    this.visible = false;
    this.lastKey = '';
  }

  drawContent(ctx) {
    const d = this.clock.now();
    this.text(ctx, 'SET DATE · UTC', 6, 9, { size: 3.6, color: UI.dim, weight: 700 });
    const vals = [String(d.getUTCDate()).padStart(2, '0'), MONTHS[d.getUTCMonth()], String(d.getUTCFullYear())];
    const labels = ['DAY', 'MONTH', 'YEAR'];
    [6, 112, 218].forEach((x, i) => {
      this.text(ctx, vals[i], x + 49, 26, { size: 8, weight: 700, align: 'center', mono: true });
      this.text(ctx, labels[i], x + 49, 35, { size: 3, color: UI.dim, weight: 700, align: 'center' });
    });
    this.text(ctx, 'HOUR (UTC)', 6, 46, { size: 3.4, color: UI.dim, weight: 700 });
    this.text(ctx, `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`, 6, 86, { size: 5.5, mono: true, weight: 600, color: UI.cyan });
  }

  update(now) {
    if (this.visible) {
      const d = this.clock.now();
      const key = `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}-${d.getUTCHours()}-${d.getUTCMinutes()}`;
      if (key !== this.lastKey) {
        this.lastKey = key;
        this.hourBtns.forEach((b, h) => (b.active = h === d.getUTCHours()));
        this.dirty = true;
      }
    }
    super.update(now);
  }
}
