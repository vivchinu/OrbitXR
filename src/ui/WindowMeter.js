// Launch-window meter: live ΔRAAN gauge (Red → Amber → Green when |ΔΩ| < 1°) with countdown.

import { Panel, UI } from './Panel.js';
import { getWindowAlignment, LAUNCH_SITES, WINDOW_GREEN_DEG, WINDOW_AMBER_DEG } from '../sim/index.js';

const COLORS = { GREEN: UI.green, AMBER: UI.amber, RED: UI.red };

export class WindowMeter extends Panel {
  constructor({ clock, getSiteId, getIssState }) {
    super({ width: 0.3, height: 0.088, name: 'windowMeter' });
    this.clock = clock;
    this.getSiteId = getSiteId;
    this.getIssState = getIssState;
    this.align = null;
    this.next = 0;
  }

  /** Latest alignment (also used for hints / demo). */
  get status() {
    return this.align?.status ?? 'RED';
  }

  drawContent(ctx) {
    const a = this.align;
    const site = LAUNCH_SITES[this.getSiteId()];
    this.text(ctx, 'LAUNCH WINDOW · ISS PLANE', 5, 10, { size: 3.6, color: UI.dim, weight: 700 });
    this.text(ctx, site?.name ?? '', this.wmm - 5, 10, { size: 3.6, color: UI.dim, weight: 700, align: 'right' });
    if (!a) {
      this.text(ctx, 'Waiting for ISS TLE…', 5, 34, { size: 5, color: UI.dim });
      return;
    }
    if (!a.reachable) {
      this.text(ctx, 'ISS orbit unreachable from this latitude', 5, 34, { size: 4.6, color: UI.red, weight: 600 });
      return;
    }
    const col = COLORS[a.status] ?? UI.red;
    const d = a.deltaRaanDeg;
    // gauge: −30°..+30° with green zone ±1°, amber ±12°
    const gx = 5;
    const gw = this.wmm - 10;
    const gy = 18;
    const gh = 9;
    const span = 30;
    const toX = (v) => gx + ((Math.max(-span, Math.min(span, v)) + span) / (2 * span)) * gw;
    ctx.fillStyle = 'rgba(255, 77, 94, 0.25)';
    ctx.fillRect(gx, gy, gw, gh);
    ctx.fillStyle = 'rgba(255, 179, 71, 0.35)';
    ctx.fillRect(toX(-WINDOW_AMBER_DEG), gy, toX(WINDOW_AMBER_DEG) - toX(-WINDOW_AMBER_DEG), gh);
    ctx.fillStyle = 'rgba(43, 255, 176, 0.75)';
    ctx.fillRect(toX(-WINDOW_GREEN_DEG * 2), gy, toX(WINDOW_GREEN_DEG * 2) - toX(-WINDOW_GREEN_DEG * 2), gh);
    const x = toX(d);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(x, gy - 1);
    ctx.lineTo(x - 2.5, gy - 5);
    ctx.lineTo(x + 2.5, gy - 5);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(x - 0.6, gy, 1.2, gh);
    this.text(ctx, `ΔΩ ${d >= 0 ? '+' : ''}${d.toFixed(2)}°`, 5, 44, { size: 8, weight: 700, mono: true, color: col });
    this.text(ctx, a.status, this.wmm - 5, 44, { size: 8, weight: 800, align: 'right', color: col });
    const mins = a.minutesToNextWindow;
    const cd = a.status === 'GREEN' ? 'WINDOW OPEN — LAUNCH NOW' : Number.isFinite(mins) ? `Next window in ${mins >= 120 ? `${(mins / 60).toFixed(1)} h` : `${mins.toFixed(1)} min`}` : '—';
    this.text(ctx, cd, 5, 58, { size: 4.6, weight: 600, color: a.status === 'GREEN' ? UI.green : UI.ink });
    if (Number.isFinite(a.idealAzimuthDeg)) {
      this.text(ctx, `Ideal azimuth ${a.idealAzimuthDeg.toFixed(1)}° (${a.bestBranch})`, 5, 70, { size: 4, color: UI.dim, mono: true });
    }
    this.text(ctx, 'Tip: scrub 3600× until GREEN, then 1× and launch', 5, 81, { size: 3.3, color: UI.dim });
  }

  update(now) {
    if (this.visible && now > this.next) {
      this.next = now + 200;
      const iss = this.getIssState();
      try {
        this.align = iss ? getWindowAlignment(this.getSiteId(), this.clock.now(), iss) : null;
      } catch {
        this.align = null;
      }
      this.dirty = true;
    }
    super.update(now);
  }
}
