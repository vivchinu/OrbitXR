// Mission report: 5-check pass/fail list, failure reason or success telemetry, Retry / Back to Earth.

import { Panel, UI } from './Panel.js';

export class MissionReport extends Panel {
  constructor({ onRetry, onBack }) {
    super({ width: 0.4, height: 0.27, name: 'missionReport' });
    this.addButton({ id: 'retry', label: '↻ Retry Launch', x: 8, y: this.hmm - 26, w: 120, h: 18, size: 0.38, onPress: () => onRetry?.() });
    this.addButton({ id: 'back', label: '🌍 Back to Earth', x: this.wmm - 128, y: this.hmm - 26, w: 120, h: 18, size: 0.38, onPress: () => onBack?.() });
    this.addButton({ id: 'hide', label: '✕ HIDE', x: this.wmm - 64, y: 4, w: 58, h: 15, size: 0.42, onPress: () => this.hide(), accent: UI.red });
    this.result = null;
    this.visible = false;
  }

  /** MISSION toggle (console / HUD / M key / wrist menu): reopen or hide whenever a result exists. */
  toggle() {
    if (!this.result) return false;
    this.visible = !this.visible;
    this.dirty = true;
    return this.visible;
  }

  /** Mission cleared: nothing left to reopen. */
  clear() {
    this.result = null;
    this.visible = false;
  }

  show(result) {
    this.result = result;
    this.visible = true;
    this.dirty = true;
  }

  hide() {
    this.visible = false;
  }

  drawContent(ctx) {
    const r = this.result;
    if (!r) return;
    const ok = r.success;
    this.text(ctx, ok ? 'MISSION SUCCESS · DOCKED WITH ISS' : 'MISSION FAILED', 8, 16, { size: 8.2, weight: 800, color: ok ? UI.green : UI.red });
    this.text(ctx, `${r.report.siteName} · ${r.report.date.toISOString().replace('T', ' ').slice(0, 19)} UTC`, 8, 27, { size: 4.4, color: UI.dim, mono: true });
    let y = 42;
    for (const c of r.checks) {
      this.text(ctx, c.pass ? '✓' : '✗', 10, y, { size: 7, weight: 800, color: c.pass ? UI.green : UI.red, align: 'center' });
      this.text(ctx, c.label, 18, y, { size: 5, weight: 600 });
      const v = typeof c.value === 'number' ? (c.id === 'altitude' ? `${c.value.toFixed(1)} km` : c.id === 'phasing' ? `${Number.isFinite(c.value) ? c.value.toFixed(1) : '∞'} orb` : `${c.value >= 0 && c.id !== 'reachable' ? '+' : ''}${c.value.toFixed(2)}°`) : '';
      this.text(ctx, v, 250, y, { size: 4.6, mono: true, align: 'right', color: c.pass ? UI.ink : UI.red });
      this.text(ctx, c.threshold, this.wmm - 8, y, { size: 4, color: UI.dim, align: 'right', mono: true });
      y += 13;
    }
    y += 4;
    ctx.fillStyle = UI.edge;
    ctx.fillRect(8, y - 6, this.wmm - 16, 0.4);
    if (ok) {
      const rp = r.report;
      const rows = [
        ['Inclination', `${rp.inclinationDeg.toFixed(2)}° (Δ ${rp.deltaInclinationDeg.toFixed(2)}°)`],
        ['Plane ΔΩ', `${rp.deltaRaanDeg.toFixed(2)}°`],
        ['Altitude', `${rp.altitudeKm.toFixed(0)} km`],
        ['Time to dock', `${(rp.timeToDockMin / 60).toFixed(1)} h (${rp.timeToDockMin.toFixed(0)} min)`],
      ];
      for (const [k, v] of rows) {
        this.text(ctx, k, 10, y + 4, { size: 4.6, color: UI.dim, weight: 600 });
        this.text(ctx, v, 150, y + 4, { size: 4.8, mono: true });
        y += 11;
      }
    } else {
      const msg = r.primaryFailure?.message ?? 'Launch did not meet the rendezvous criteria.';
      y = this.wrap(ctx, msg, 10, y + 4, this.wmm - 20, 7.5, { size: 5, weight: 600, color: UI.amber });
      this.wrap(ctx, 'Scrub time at 3600× until the Window Meter turns GREEN, then aim through the green notch.', 10, y + 2, this.wmm - 20, 6.5, { size: 4.2, color: UI.dim });
    }
  }
}
