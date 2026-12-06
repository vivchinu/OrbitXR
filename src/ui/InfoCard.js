// Info card spawned above a poked planet / Sun / ISS: name, live distance or altitude, period, position.

import * as THREE from 'three';
import { Panel, UI } from './Panel.js';
import { PLANET_META, getSolarSystemState } from '../sim/index.js';

const _p = new THREE.Vector3();
const _c = new THREE.Vector3();

export class InfoCard extends Panel {
  constructor({ worldGroup, camera, clock, getIssState }) {
    super({ width: 0.16, height: 0.1, name: 'infoCard' });
    this.worldGroup = worldGroup;
    this.camera = camera;
    this.clock = clock;
    this.getIssState = getIssState;
    worldGroup.add(this.group);
    this.addButton({ id: 'close', label: '✕', x: this.wmm - 16, y: 4, w: 12, h: 11, size: 0.6, onPress: () => this.hide() });
    this.visible = false;
    this.target = null;
    this.name = '';
    this.next = 0;
    this.lines = [];
  }

  show(name, object) {
    this.name = name;
    this.target = object;
    this.visible = true;
    this.next = 0;
  }

  hide() {
    this.visible = false;
    this.target = null;
  }

  _refresh() {
    const date = this.clock.now();
    const L = [];
    if (this.name === 'ISS') {
      const s = this.getIssState();
      if (s) {
        L.push(['Altitude', `${s.altitudeKm.toFixed(1)} km`]);
        L.push(['Speed', `${s.speedKms.toFixed(2)} km/s`]);
        L.push(['Period', `${(s.periodSec / 60).toFixed(1)} min`]);
        L.push(['Position', `${s.latDeg.toFixed(2)}°, ${s.lonDeg.toFixed(2)}°`]);
        L.push(['Inclination', `${s.inclinationDeg.toFixed(2)}°`]);
      }
    } else if (this.name === 'Sun') {
      const earth = getSolarSystemState(date, { pathSamples: 0 }).bodies.Earth;
      L.push(['Type', 'G2V star']);
      L.push(['Earth distance', `${earth.distanceAu.toFixed(4)} AU`]);
      L.push(['', `${(earth.distanceKm / 1e6).toFixed(2)} M km`]);
    } else {
      const b = getSolarSystemState(date, { pathSamples: 0 }).bodies[this.name];
      const meta = PLANET_META[this.name];
      if (b) {
        if (this.name === 'Moon') L.push(['From Earth', `${(Math.hypot(b.geocentricAu.x, b.geocentricAu.y, b.geocentricAu.z) * 149597870.7).toFixed(0)} km`]);
        else L.push(['From Sun', `${b.distanceAu.toFixed(3)} AU`]);
        L.push(['Period', meta ? `${meta.orbitalPeriodDays.toFixed(meta.orbitalPeriodDays < 1000 ? 1 : 0)} d` : '—']);
        L.push(['Helio XYZ', `${b.helioAu.x.toFixed(2)}, ${b.helioAu.y.toFixed(2)}, ${b.helioAu.z.toFixed(2)}`]);
        if (meta?.radiusKm) L.push(['Radius', `${meta.radiusKm.toLocaleString()} km`]);
      }
    }
    this.lines = L;
    this.dirty = true;
  }

  drawContent(ctx) {
    this.text(ctx, this.name.toUpperCase(), 6, 13, { size: 7, weight: 700, color: UI.cyan });
    let y = 28;
    for (const [k, v] of this.lines) {
      this.text(ctx, k, 6, y, { size: 3.8, color: UI.dim, weight: 600 });
      this.text(ctx, v, this.wmm - 6, y, { size: 4.2, mono: true, align: 'right' });
      y += 13;
    }
  }

  update(now) {
    if (!this.visible || !this.target) return;
    let o = this.target;
    while (o) {
      if (!o.visible) return this.hide();
      o = o.parent;
    }
    this.target.getWorldPosition(_p);
    this.target.getWorldScale(_c);
    this.worldGroup.worldToLocal(_p);
    this.group.position.copy(_p);
    this.group.position.y += 0.075;
    this.camera.getWorldPosition(_c);
    this.worldGroup.worldToLocal(_c);
    this.group.lookAt(_c.x, this.group.position.y, _c.z);
    if (now > this.next) {
      this.next = now + 250;
      this._refresh();
    }
    super.update(now);
  }
}
