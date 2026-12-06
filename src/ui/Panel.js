// Dark glass high-DPI CanvasTexture panel with poke-able buttons (layout in millimetres).

import * as THREE from 'three';

export const UI = Object.freeze({
  bg: 'rgba(9, 16, 30, 0.86)',
  bg2: 'rgba(20, 34, 60, 0.78)',
  edge: 'rgba(130, 195, 255, 0.38)',
  ink: '#e8f2ff',
  dim: '#8ea3c4',
  cyan: '#22e6ff',
  green: '#2bffb0',
  amber: '#ffb347',
  red: '#ff4d5e',
  violet: '#a66bff',
  font: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
  mono: "ui-monospace, 'Cascadia Mono', Consolas, monospace",
});

const PX_PER_MM = 3.2; // ≈ 3200 px/m → crisp at arm's length on Quest 3
const PRESS_MS = 300;

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export class Panel {
  /** @param {{ width: number, height: number, name?: string }} o width/height in metres */
  constructor({ width, height, name = 'panel' }) {
    this.width = width;
    this.height = height;
    this.wmm = width * 1000;
    this.hmm = height * 1000;
    this.canvas = document.createElement('canvas');
    this.canvas.width = Math.round(this.wmm * PX_PER_MM);
    this.canvas.height = Math.round(this.hmm * PX_PER_MM);
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, toneMapped: false, depthWrite: false, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.material);
    this.mesh.name = name;
    this.mesh.renderOrder = 30;
    this.group = new THREE.Group();
    this.group.name = `${name}Group`;
    this.group.add(this.mesh);
    this.buttons = [];
    this.dirty = true;
    this.lastPress = -1e9;
  }

  get visible() {
    return this.group.visible;
  }

  set visible(v) {
    if (this.group.visible !== v) this.dirty = true;
    this.group.visible = v;
  }

  addButton(b) {
    const btn = { active: false, disabled: false, accent: UI.cyan, size: 0.42, pressedAt: -1e9, ...b };
    this.buttons.push(btn);
    this.dirty = true;
    return btn;
  }

  /** uv (0..1, v up) → button or null. */
  hit(uv, padMm = 4) {
    const x = uv.x * this.wmm;
    const y = (1 - uv.y) * this.hmm;
    let best = null;
    let bestD = Infinity;
    for (const b of this.buttons) {
      if (b.disabled || b.hidden) continue;
      // expanded collider around each button; nearest centre wins on overlap
      if (x < b.x - padMm || x > b.x + b.w + padMm || y < b.y - padMm || y > b.y + b.h + padMm) continue;
      const d = Math.hypot(x - (b.x + b.w / 2), y - (b.y + b.h / 2));
      if (d < bestD) {
        best = b;
        bestD = d;
      }
    }
    return best;
  }

  press(btn) {
    btn.pressedAt = performance.now();
    this.lastPress = btn.pressedAt;
    this.dirty = true;
    btn.onPress?.(btn);
  }

  /** Override to draw content (ctx scaled to millimetres). */
  drawContent() {}

  draw(now = performance.now()) {
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(PX_PER_MM, 0, 0, PX_PER_MM, 0, 0);
    const w = this.wmm;
    const h = this.hmm;
    roundRect(ctx, 0.6, 0.6, w - 1.2, h - 1.2, 5);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(18, 30, 54, 0.9)');
    g.addColorStop(1, UI.bg);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = UI.edge;
    ctx.stroke();
    this.drawContent(ctx, now);
    for (const b of this.buttons) if (!b.hidden) this.drawButton(ctx, b, now);
    this.texture.needsUpdate = true;
    this.dirty = false;
  }

  drawButton(ctx, b, now) {
    const t = Math.min(1, (now - b.pressedAt) / PRESS_MS);
    const pressing = t < 1;
    roundRect(ctx, b.x, b.y, b.w, b.h, Math.min(3, b.h / 3));
    ctx.fillStyle = b.active ? 'rgba(34, 230, 255, 0.24)' : UI.bg2;
    if (pressing) ctx.fillStyle = `rgba(34, 230, 255, ${0.55 * (1 - t) + 0.2})`;
    ctx.fill();
    ctx.lineWidth = b.active || pressing ? 0.7 : 0.4;
    ctx.strokeStyle = b.active || pressing ? b.accent : UI.edge;
    ctx.stroke();
    ctx.fillStyle = b.disabled ? UI.dim : b.color ?? UI.ink;
    ctx.font = `600 ${b.h * b.size}px ${UI.font}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2 + 0.3);
  }

  text(ctx, str, x, y, { size = 5, color = UI.ink, weight = 500, align = 'left', mono = false, baseline = 'alphabetic' } = {}) {
    ctx.font = `${weight} ${size}px ${mono ? UI.mono : UI.font}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillText(str, x, y);
  }

  /** Word-wrap; returns the y after the last line. */
  wrap(ctx, str, x, y, maxW, lineH, opts = {}) {
    ctx.font = `${opts.weight ?? 500} ${opts.size ?? 4.5}px ${UI.font}`;
    let line = '';
    for (const word of String(str).split(' ')) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) {
        this.text(ctx, line, x, y, opts);
        line = word;
        y += lineH;
      } else line = test;
    }
    if (line) this.text(ctx, line, x, y, opts);
    return y + lineH;
  }

  /** Redraw when dirty or animating a press; tactile press depth on the mesh. */
  update(now = performance.now()) {
    if (!this.group.visible) return;
    const since = now - this.lastPress;
    const animating = since < PRESS_MS + 20;
    this.mesh.position.z = animating ? -0.004 * Math.max(0, 1 - since / PRESS_MS) : 0;
    if (this.dirty || animating) this.draw(now);
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.group.removeFromParent();
  }
}
