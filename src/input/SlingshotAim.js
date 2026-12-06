// Slingshot aiming on the pad: pinch-pull (or desktop drag) the rocket → azimuth + energy (150–600 km).
// Holographic azimuth compass with live green notch(es) from getIdealLaunchSolutions, glowing tether,
// dotted ascent preview, live AZ/INC/ALT readout, orbit preview via OrbitRings, stabilization on release.

import * as THREE from 'three';
import {
  LAUNCH_SITES,
  computeLaunchOrbit,
  getIdealLaunchSolutions,
  energyToAltitudeKm,
  altitudeToEnergy01,
  shortestAngleDiffDeg,
  ALTITUDE_MIN_KM,
  ALTITUDE_MAX_KM,
} from '../sim/index.js';
import { AppState } from '../scene/SceneManager.js';
import { Panel, UI } from '../ui/Panel.js';

const COMPASS_R = 0.2;
const MAX_PULL_M = 0.24;
const GRAB_RADIUS_M = 0.12;
const NOTCH_HALF_DEG = 2.5;
const MIN_ENERGY = 0.05;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _plane = new THREE.Plane();
const _n = new THREE.Vector3();

function compassTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  const R = 512;
  ctx.translate(R, R);
  const ring = (r, w, col) => {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.lineWidth = w;
    ctx.strokeStyle = col;
    ctx.stroke();
  };
  const grd = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  grd.addColorStop(0, 'rgba(34,230,255,0.08)');
  grd.addColorStop(0.85, 'rgba(34,230,255,0.04)');
  grd.addColorStop(1, 'rgba(34,230,255,0)');
  ctx.fillStyle = grd;
  ctx.fillRect(-R, -R, 2 * R, 2 * R);
  ring(R * 0.94, 6, 'rgba(120,240,255,0.85)');
  ring(R * 0.62, 2, 'rgba(120,240,255,0.35)');
  for (let d = 0; d < 360; d += 5) {
    const a = (d * Math.PI) / 180;
    const major = d % 30 === 0;
    const r0 = R * (major ? 0.82 : 0.88);
    ctx.beginPath();
    ctx.moveTo(Math.sin(a) * r0, -Math.cos(a) * r0);
    ctx.lineTo(Math.sin(a) * R * 0.94, -Math.cos(a) * R * 0.94);
    ctx.lineWidth = major ? 5 : 2;
    ctx.strokeStyle = 'rgba(160,240,255,0.8)';
    ctx.stroke();
  }
  ctx.fillStyle = '#e8f6ff';
  ctx.font = '700 64px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([t, d]) => {
    const a = (d * Math.PI) / 180;
    ctx.fillText(t, Math.sin(a) * R * 0.72, -Math.cos(a) * R * 0.72);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class AimReadout extends Panel {
  constructor() {
    super({ width: 0.15, height: 0.05, name: 'aimReadout' });
    this.v = null;
  }

  set(v) {
    this.v = v;
    this.dirty = true;
  }

  drawContent(ctx) {
    const v = this.v;
    if (!v) {
      this.text(ctx, 'PINCH & PULL THE ROCKET', this.wmm / 2, 28, { size: 5, weight: 700, align: 'center', color: UI.cyan });
      return;
    }
    const altOk = v.alt >= ALTITUDE_MIN_KM && v.alt <= ALTITUDE_MAX_KM;
    this.text(ctx, `AZ  ${v.az.toFixed(1)}°`, 6, 14, { size: 6, mono: true, weight: 700, color: v.inNotch ? UI.green : UI.ink });
    this.text(ctx, `INC ${v.inc.toFixed(2)}°`, 6, 28, { size: 6, mono: true, weight: 700, color: v.incOk ? UI.green : UI.ink });
    this.text(ctx, `ALT ${v.alt.toFixed(0)} km`, 6, 42, { size: 6, mono: true, weight: 700, color: altOk ? UI.green : UI.amber });
    this.text(ctx, v.inNotch ? 'IN WINDOW' : 'AIM ▸ NOTCH', this.wmm - 6, 14, { size: 3.8, weight: 700, align: 'right', color: v.inNotch ? UI.green : UI.dim });
    this.text(ctx, `target ${v.targetInc?.toFixed(2) ?? '—'}°`, this.wmm - 6, 28, { size: 3.6, align: 'right', color: UI.dim });
    this.text(ctx, '380–440', this.wmm - 6, 42, { size: 3.6, align: 'right', color: UI.dim });
  }
}

export class SlingshotAim {
  constructor({ sceneManager, rocket, rings, audio, clock, getIssState, onLaunch, scene }) {
    this.smgr = sceneManager;
    this.rocket = rocket;
    this.rings = rings;
    this.audio = audio;
    this.clock = clock;
    this.getIssState = getIssState;
    this.onLaunch = onLaunch;
    this.active = false;
    this.az = 90;
    this.energy = 0;
    this.ideal = null;
    this.nextIdeal = 0;
    this.nextOrbit = 0;

    const anchor = sceneManager.pad.anchor;
    this.root = new THREE.Group();
    this.root.name = 'slingshot';
    anchor.add(this.root);

    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(COMPASS_R, 96).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: compassTexture(), transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
    );
    disc.position.y = 0.0045;
    disc.renderOrder = 5;
    this.root.add(disc);

    const notchGeo = new THREE.RingGeometry(COMPASS_R * 0.93, COMPASS_R * 1.12, 12, 1, (-NOTCH_HALF_DEG * Math.PI) / 180, (2 * NOTCH_HALF_DEG * Math.PI) / 180).rotateX(-Math.PI / 2);
    this.notches = [0, 1].map(() => {
      const m = new THREE.Mesh(notchGeo, new THREE.MeshBasicMaterial({ color: 0x2bffb0, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      m.position.y = 0.005;
      m.visible = false;
      this.root.add(m);
      return m;
    });

    this.needle = new THREE.Mesh(
      new THREE.PlaneGeometry(COMPASS_R * 0.95, 0.007).translate(COMPASS_R * 0.475, 0, 0).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    this.needle.position.y = 0.0055;
    this.needle.visible = false;
    this.root.add(this.needle);

    // Dotted ascent preview (pad-local)
    this.previewN = 40;
    const pg = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.previewN * 3), 3));
    this.preview = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xffffff, size: 0.007, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }));
    this.preview.visible = false;
    this.preview.frustumCulled = false;
    this.root.add(this.preview);

    // Tether (world space)
    const tg = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    this.tether = new THREE.Line(tg, new THREE.LineBasicMaterial({ color: 0x7ff6ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.tether.frustumCulled = false;
    this.tether.visible = false;
    scene.add(this.tether);
    this.tetherGlow = new THREE.Mesh(new THREE.SphereGeometry(0.012, 12, 8), new THREE.MeshBasicMaterial({ color: 0x7ff6ff, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.tetherGlow.visible = false;
    scene.add(this.tetherGlow);

    this.readout = new AimReadout();
    this.readout.group.position.set(0.3, 0.2, 0.04);
    this.readout.group.scale.setScalar(1.6);
    this.readout.group.rotation.y = -0.35;
    this.root.add(this.readout.group);
  }

  get site() {
    return LAUNCH_SITES[this.smgr.selectedSiteId];
  }

  canStart() {
    const s = this.smgr.state;
    return (s === AppState.PAD_VIEW || s === AppState.AIMING) && this.rocket.mode === 'pad' && this.smgr.weights.pad > 0.9;
  }

  /** Rocket body centre (world). */
  rocketCenter(out) {
    this.rocket.rocket.getWorldPosition(out);
    _n.set(0, 1, 0).transformDirection(this.smgr.pad.anchor.matrixWorld);
    return out.addScaledVector(_n, this.rocket.centerHeight);
  }

  isNearRocket(p) {
    return this.rocketCenter(_a).distanceTo(p) < GRAB_RADIUS_M;
  }

  tryStartFromHand(h) {
    if (!this.canStart() || !this.isNearRocket(h.indexTipPos)) return false;
    this.handKey = h.handedness;
    this.begin();
    return true;
  }

  begin() {
    if (this.smgr.state === AppState.PAD_VIEW) this.smgr.sm.transition(AppState.AIMING);
    this.active = true;
    this.audio?.startTension();
    this.needle.visible = true;
    this.preview.visible = true;
    this.tether.visible = true;
    this.tetherGlow.visible = true;
  }

  /** XR: follow the pinching hand; release ends. */
  updateHands(hs) {
    const h = hs[this.handKey];
    if (!h?.tracked || !h.indexPinch) return this.release();
    this.move(h.indexTipPos);
  }

  /** Desktop: intersect a camera ray with the pad plane. */
  pointOnPadPlane(ray, out) {
    const anchor = this.smgr.pad.anchor;
    anchor.getWorldPosition(_a);
    _n.set(0, 1, 0).transformDirection(anchor.matrixWorld);
    _plane.setFromNormalAndCoplanarPoint(_n, _a);
    return ray.intersectPlane(_plane, out);
  }

  move(pWorld) {
    const anchor = this.smgr.pad.anchor;
    _b.copy(pWorld);
    anchor.worldToLocal(_b);
    const dx = -_b.x;
    const dz = -_b.z; // launch opposite to the pull
    const pull = Math.hypot(dx, dz);
    this.energy = Math.min(1, pull / MAX_PULL_M);
    if (pull > 0.005) this.az = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
    this.rocket.setAim(this.az, this.energy);
    this.audio?.setTension(this.energy);
    this._updateVisuals(pWorld);
  }

  _nearestSolution() {
    if (!this.ideal?.reachable) return null;
    let best = null;
    for (const s of this.ideal.solutions) {
      const d = Math.abs(shortestAngleDiffDeg(this.az, s.azimuthDeg));
      if (!best || d < best.d) best = { s, d };
    }
    return best;
  }

  _updateVisuals(pWorld) {
    const azR = (this.az * Math.PI) / 180;
    this.needle.rotation.y = Math.PI / 2 - azR;
    this.needle.scale.set(0.35 + 0.65 * this.energy, 1, 1);
    // dotted ascent preview: vertical rise then gravity turn toward the azimuth
    const pos = this.preview.geometry.attributes.position;
    const range = 0.1 + 0.45 * this.energy;
    const height = 0.15 + 0.35 * this.energy;
    for (let i = 0; i < this.previewN; i++) {
      const t = i / (this.previewN - 1);
      const horiz = range * t * t;
      pos.setXYZ(i, Math.sin(azR) * horiz, this.rocket.centerHeight * 2 + height * Math.sin((t * Math.PI) / 2), -Math.cos(azR) * horiz);
    }
    pos.needsUpdate = true;
    // tether
    const tp = this.tether.geometry.attributes.position;
    this.rocketCenter(_a);
    tp.setXYZ(0, _a.x, _a.y, _a.z);
    tp.setXYZ(1, pWorld.x, pWorld.y, pWorld.z);
    tp.needsUpdate = true;
    this.tetherGlow.position.copy(pWorld);
    this.tether.material.opacity = 0.5 + 0.5 * this.energy;
    // orbit + readout (throttled)
    const now = performance.now();
    if (now > this.nextOrbit) {
      this.nextOrbit = now + 90;
      const best = this._nearestSolution();
      const inNotch = !!best && best.d <= NOTCH_HALF_DEG;
      try {
        const orbit = computeLaunchOrbit({ site: this.site, date: this.clock.now(), azimuthDeg: this.az, energy01: Math.max(MIN_ENERGY, this.energy), ascentSamples: 16, ringSegments: 96 });
        this.rings.setPayloadTrajectory(orbit.orbitRingPointsThree, inNotch ? 0x2bffb0 : 0xffffff);
        const targetInc = this.ideal?.targetInclinationDeg;
        this.readout.set({ az: this.az, inc: orbit.inclinationDeg, alt: orbit.altitudeKm, inNotch, targetInc, incOk: targetInc != null && Math.abs(orbit.inclinationDeg - targetInc) < 0.5 });
      } catch {
        /* polar singularities etc. — keep last preview */
      }
    }
  }

  release() {
    if (!this.active) return;
    this.active = false;
    this.audio?.stopTension();
    this.tether.visible = false;
    this.tetherGlow.visible = false;
    if (this.energy < MIN_ENERGY) {
      this.rocket.setAim(this.az, 0);
      this.readout.set(null);
      return;
    }
    // Stabilization: snap into the green notch / nominal altitude band when close
    const best = this._nearestSolution();
    if (best && best.d <= NOTCH_HALF_DEG) this.az = best.s.azimuthDeg;
    const alt = energyToAltitudeKm(this.energy);
    if (alt > ALTITUDE_MIN_KM - 30 && alt < ALTITUDE_MIN_KM + 5) this.energy = altitudeToEnergy01(ALTITUDE_MIN_KM + 10);
    else if (alt < ALTITUDE_MAX_KM + 30 && alt > ALTITUDE_MAX_KM - 5) this.energy = altitudeToEnergy01(ALTITUDE_MAX_KM - 10);
    this.needle.visible = false;
    this.preview.visible = false;
    this.onLaunch?.({ azimuthDeg: this.az, energy01: this.energy });
  }

  /** Auto-aim helper (demo key G): ideal azimuth, 410 km. */
  autoAim() {
    if (!this.ideal?.reachable) return null;
    const best = this.ideal.solutions.reduce((a, b) => (Math.abs(b.deltaRaanDeg) < Math.abs(a.deltaRaanDeg) ? b : a));
    this.az = best.azimuthDeg;
    this.energy = altitudeToEnergy01(410);
    this.rocket.setAim(this.az, this.energy);
    return { azimuthDeg: this.az, energy01: this.energy };
  }

  reset() {
    this.active = false;
    this.audio?.stopTension();
    this.needle.visible = false;
    this.preview.visible = false;
    this.tether.visible = false;
    this.tetherGlow.visible = false;
    this.readout.set(null);
  }

  /** Per frame: refresh notches from the live ideal solutions (4 Hz). */
  update(now) {
    this.readout.update(now);
    if (this.smgr.weights.pad < 0.01 || now < this.nextIdeal) return;
    this.nextIdeal = now + 250;
    const iss = this.getIssState();
    if (!iss) return;
    try {
      this.ideal = getIdealLaunchSolutions(this.site, iss, this.clock.now());
    } catch {
      this.ideal = null;
    }
    this.notches.forEach((m, i) => {
      const s = this.ideal?.reachable ? this.ideal.solutions[i] : null;
      m.visible = !!s;
      if (s) {
        m.rotation.y = Math.PI / 2 - (s.azimuthDeg * Math.PI) / 180;
        const close = Math.abs(s.deltaRaanDeg) < 1;
        m.material.color.set(close ? 0x2bffb0 : 0x1d8f6a);
        m.material.opacity = close ? 0.95 : 0.55;
      }
    });
  }
}
