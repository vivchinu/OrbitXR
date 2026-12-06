// Main XR control console: every desktop HUD row as big poke-able buttons (≥ 6 cm wide) + live telemetry.
// Placed at arm's reach in front of the user, tilted ~25°, slightly below chest level.

import * as THREE from 'three';
import { Panel, UI } from './Panel.js';
import { LAUNCH_SITE_IDS } from '../sim/index.js';

const SITE_SHORT = { kennedy: 'KSC', baikonur: 'BAIKONUR', sriharikota: 'SHAR', tanegashima: 'TNSC', kourou: 'KOUROU' };
const ROW_H = 44;
const GAP = 6;
const X0 = 84;

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _l = new THREE.Vector3();
const BAR_W = 0.42;
const BAR_H = 0.022;

/** Small floating pill that brings the console back. */
export class ShowUIPill extends Panel {
  constructor({ onShow }) {
    super({ width: 0.15, height: 0.05, name: 'showUiPill' });
    this.addButton({ id: 'show', label: '◉ SHOW UI', x: 5, y: 6, w: 140, h: 38, size: 0.42, onPress: () => onShow(), accent: UI.cyan });
    this.visible = false;
  }
}

export class ControlConsole extends Panel {
  /**
   * @param {{ actions: object, getState: () => object }} o
   * actions: setView(id), zoomIn(), zoomOut(), setSpeed(s), live(), togglePause(), selectSite(id),
   *          jumpToWindow(), autoLaunch(), toggleMenu(), reset()
   * getState(): { view, speed, paused, isLive, site, telemetry: string[] }
   */
  constructor({ actions, getState }) {
    super({ width: 0.64, height: 0.37, name: 'controlConsole' });
    this.getState = getState;
    this.rows = [];
    const row = (label, y, items) => {
      this.rows.push({ label, y });
      let x = X0;
      return items.map(([id, text, w, onPress, extra = {}]) => {
        const b = this.addButton({ id, label: text, x, y, w, h: ROW_H, size: 0.36, onPress, ...extra });
        x += w + GAP;
        return b;
      });
    };
    this.viewBtns = row('VIEW', 24, [
      ['SOLAR_VIEW', 'SOLAR', 112, () => actions.setView('SOLAR_VIEW')],
      ['EARTH_VIEW', 'EARTH', 112, () => actions.setView('EARTH_VIEW')],
      ['PAD_VIEW', 'PAD', 112, () => actions.setView('PAD_VIEW')],
      ['zoomOut', '−', 92, () => actions.zoomOut(), { size: 0.6 }],
      ['zoomIn', '+', 92, () => actions.zoomIn(), { size: 0.6 }],
    ]);
    this.timeBtns = row('TIME', 24 + (ROW_H + 10), [
      ['1', '1×', 80, () => actions.setSpeed(1)],
      ['60', '60×', 80, () => actions.setSpeed(60)],
      ['3600', '3600×', 92, () => actions.setSpeed(3600)],
      ['86400', '86400×', 100, () => actions.setSpeed(86400)],
      ['live', 'LIVE', 80, () => actions.live(), { accent: UI.red }],
      ['pause', '⏸', 80, () => actions.togglePause(), { size: 0.5 }],
    ]);
    this.siteBtns = row(
      'SITE',
      24 + 2 * (ROW_H + 10),
      LAUNCH_SITE_IDS.map((id) => [id, SITE_SHORT[id], 98, () => actions.selectSite(id)]),
    );
    this.demoBtns = row('DEMO', 24 + 3 * (ROW_H + 10), [
      ['window', 'WINDOW', 104, () => actions.jumpToWindow(), { accent: UI.green }],
      ['auto', 'AUTO-LAUNCH', 132, () => actions.autoLaunch(), { accent: UI.amber }],
      ['mission', 'MISSION', 100, () => actions.toggleMission(), { accent: UI.cyan }],
      ['menu', 'MENU', 84, () => actions.toggleMenu()],
      ['reset', 'RESET', 90, () => actions.reset(), { accent: UI.red }],
    ]);
    this.addButton({ id: 'hide', label: '✕ HIDE', x: this.wmm - 96, y: 3, w: 90, h: 17, size: 0.5, onPress: () => this.setHidden(true), accent: UI.red });

    // Glowing grab bar above the top edge: pinch (index or middle) to drag the console anywhere.
    this.bar = new THREE.Mesh(
      new THREE.PlaneGeometry(BAR_W, BAR_H),
      new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    this.bar.position.set(0, this.height / 2 + 0.028, 0);
    this.bar.renderOrder = 31;
    this.bar.frustumCulled = false;
    this.group.add(this.bar);

    this.pill = new ShowUIPill({ onShow: () => this.setHidden(false) });
    this.hidden = false;
    this.telemetry = [];
    this.next = 0;
    this.visible = false;
  }

  /** Hide → console (and its poke colliders) off, SHOW UI pill on at the lower-left. */
  setHidden(h) {
    this.hidden = h;
    if (h) {
      _l.set(-this.width / 2 - 0.04, -this.height / 2 - 0.05, 0.02);
      this.group.localToWorld(_l);
      this.pill.group.position.copy(_l);
      this.pill.group.quaternion.copy(this.group.quaternion);
    }
    this.visible = !h;
    this.pill.visible = h;
  }

  toggleHidden() {
    this.setHidden(!this.hidden);
  }

  /** True when a fingertip (world) is on the grab bar. */
  isGrabPoint(worldPos) {
    _l.copy(worldPos);
    this.bar.worldToLocal(_l);
    const s = this.group.scale.x || 1;
    return Math.abs(_l.x) < BAR_W / 2 + 0.02 && Math.abs(_l.y) < BAR_H / 2 + 0.025 && Math.abs(_l.z) * s < 0.06;
  }

  /** On release: yaw toward the viewer with the comfortable 25° tilt. */
  faceCamera(camera) {
    camera.getWorldPosition(_p);
    _d.subVectors(_p, this.group.position);
    _d.y = 0;
    if (_d.lengthSq() < 1e-6) return;
    this.group.rotation.set(-THREE.MathUtils.degToRad(25), Math.atan2(_d.x, _d.z), 0, 'YXZ');
  }

  drawContent(ctx) {
    this.text(ctx, 'LAUNCHWINDOW XR · MISSION CONSOLE', 10, 14, { size: 9, weight: 800, color: UI.cyan });
    for (const r of this.rows) this.text(ctx, r.label, 12, r.y + ROW_H / 2, { size: 11, weight: 800, color: UI.dim, baseline: 'middle' });
    const y0 = 24 + 4 * (ROW_H + 10) + 6;
    ctx.fillStyle = UI.edge;
    ctx.fillRect(10, y0 - 6, this.wmm - 20, 0.6);
    this.telemetry.forEach((line, i) => {
      const color = i === 0 && /GREEN/.test(line) ? UI.green : i === 0 && /AMBER/.test(line) ? UI.amber : i === 0 && /RED/.test(line) ? UI.red : UI.ink;
      this.text(ctx, line, 12, y0 + 12 + i * 15, { size: 7.5, mono: true, weight: 600, color });
    });
  }

  /** Arm's reach in front of the viewer (~0.6 m), below chest, tilted back ~25°. */
  placeInFront(camera) {
    camera.getWorldPosition(_p);
    _d.set(0, 0, -1).applyQuaternion(camera.getWorldQuaternion(_q));
    _d.y = 0;
    if (_d.lengthSq() < 1e-6) _d.set(0, 0, -1);
    _d.normalize();
    this.group.position.copy(_p).addScaledVector(_d, 0.6);
    this.group.position.y -= 0.42;
    this.group.rotation.set(-THREE.MathUtils.degToRad(25), Math.atan2(-_d.x, -_d.z), 0, 'YXZ');
    this.hidden = false;
    this.visible = true;
    this.pill.visible = false;
  }

  /** Leave XR / reset: everything off. */
  hideAll() {
    this.hidden = false;
    this.visible = false;
    this.pill.visible = false;
  }

  update(now) {
    this.pill.update(now);
    if (this.visible) this.bar.material.opacity = 0.55 + 0.25 * Math.sin(now * 0.004);
    if (this.visible && now > this.next) {
      this.next = now + 200;
      const s = this.getState();
      for (const b of this.viewBtns) b.active = b.id === s.view;
      const speeds = { 1: '1', 60: '60', 3600: '3600', 86400: '86400' };
      for (const b of this.timeBtns) {
        if (b.id === 'live') b.active = s.isLive;
        else if (b.id === 'pause') {
          b.active = s.paused;
          b.label = s.paused ? '▶' : '⏸';
        } else b.active = !s.isLive && speeds[s.speed] === b.id;
      }
      for (const b of this.siteBtns) b.active = b.id === s.site;
      for (const b of this.demoBtns) if (b.id === 'mission') {
        b.disabled = !s.hasMission;
        b.active = s.missionVisible;
      }
      this.telemetry = s.telemetry;
      this.dirty = true;
    }
    super.update(now);
  }
}
