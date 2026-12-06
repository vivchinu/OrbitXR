// Launch pad model + multi-stage rocket: aim tilt, liftoff, gravity turn along the ascent arc,
// Pad → Earth handoff, orbit coast, and rendezvous/docking with the ISS on SUCCESS.

import * as THREE from 'three';
import { pointInPlane, eciToThree, kmToEarthViewMeters, EARTH_RADIUS_KM } from '../sim/index.js';
import { loadNormalizedGLB } from './ModelLoader.js';
import { createGlowTexture } from './ProceduralTextures.js';

export const ROCKET_HEIGHT_M = 0.07;
const LIFTOFF_SEC = 1.7;
const ASCENT_SEC = 3.6;
const DOCK_SEC = 5.0;
const ORBIT_VISUAL_RAD_S = 0.35;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _w = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _Y = new THREE.Vector3(0, 1, 0);

function buildRocket(h = ROCKET_HEIGHT_M) {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf2f4f7, metalness: 0.25, roughness: 0.4 });
  const black = new THREE.MeshStandardMaterial({ color: 0x15171c, metalness: 0.4, roughness: 0.5 });
  const accent = new THREE.MeshStandardMaterial({ color: 0x22e6ff, emissive: 0x0a5a66, metalness: 0.3, roughness: 0.4 });
  const r = h * 0.055;
  const stage1 = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h * 0.5, 20), white);
  stage1.position.y = h * 0.25;
  const band1 = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.01, r * 1.01, h * 0.04, 20), black);
  band1.position.y = h * 0.42;
  const stage2 = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r, h * 0.26, 20), white);
  stage2.position.y = h * 0.63;
  const band2 = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.9, r * 0.9, h * 0.03, 20), accent);
  band2.position.y = h * 0.765;
  const fairing = new THREE.Mesh(new THREE.ConeGeometry(r * 0.88, h * 0.22, 20), white);
  fairing.position.y = h * 0.89;
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.75, h * 0.05, 14, 1, true), black);
  nozzle.position.y = -h * 0.02;
  g.add(stage1, band1, stage2, band2, fairing, nozzle);
  const finGeo = new THREE.BoxGeometry(r * 0.12, h * 0.12, r * 1.2);
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(finGeo, black);
    const a = (i * Math.PI) / 2;
    f.position.set(Math.sin(a) * r * 1.3, h * 0.06, Math.cos(a) * r * 1.3);
    f.rotation.y = a;
    g.add(f);
  }
  return g;
}

export class Rocket {
  /**
   * @param {{ padAnchor: THREE.Object3D, earthGroup: THREE.Object3D, effects: import('./Effects.js').Effects, audio: import('./AudioFX.js').AudioFX }} o
   */
  constructor({ padAnchor, earthGroup, effects, audio }) {
    this.padAnchor = padAnchor;
    this.earthGroup = earthGroup;
    this.effects = effects;
    this.audio = audio;

    this.tiltHolder = new THREE.Group();
    this.rocket = buildRocket();
    this.rocket.name = 'rocket';
    this.tiltHolder.add(this.rocket);
    this.tiltHolder.position.y = 0.004;
    padAnchor.add(this.tiltHolder);
    this.hitRadius = 0.06;

    loadNormalizedGLB('models/launchpad.glb', { targetSize: 0.12, anchorMode: 'bottom' }).then((m) => {
      if (!m) return;
      m.position.set(-0.085, 0.004, 0.015);
      m.rotation.y = Math.PI / 6;
      padAnchor.add(m);
      this.padModel = m;
      this.onModelLoaded?.();
    });

    // Earth-view proxy (small rocket + glow) and payload marker for orbit / docking
    const glow = createGlowTexture('140,240,255', 64);
    this.proxy = new THREE.Group();
    const mini = buildRocket(0.018);
    mini.position.y = -0.009;
    this.proxy.add(mini);
    const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: createGlowTexture('255,190,90', 64), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    flame.scale.setScalar(0.02);
    flame.position.y = -0.012;
    this.proxy.add(flame);
    this.proxy.visible = false;
    earthGroup.add(this.proxy);

    this.payload = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.payload.scale.setScalar(0.022);
    this.payload.visible = false;
    earthGroup.add(this.payload);

    this.mode = 'pad';
    this.t = 0;
    this.azimuthDeg = 90;
    this.energy01 = 0.5;
  }

  get worldPosition() {
    return this.rocket.getWorldPosition(new THREE.Vector3());
  }

  /** Lean toward the launch azimuth while aiming (pad frame: north = −Z, east = +X). */
  setAim(azimuthDeg, energy01) {
    this.azimuthDeg = azimuthDeg;
    this.energy01 = energy01;
    const az = (azimuthDeg * Math.PI) / 180;
    _dir.set(Math.sin(az), 0, -Math.cos(az));
    const lean = (4 + energy01 * 10) * (Math.PI / 180);
    _a.crossVectors(_Y, _dir).normalize();
    this.tiltHolder.quaternion.setFromAxisAngle(_a, lean);
  }

  reset() {
    this.mode = 'pad';
    this.t = 0;
    this.rocket.position.set(0, 0, 0);
    this.rocket.visible = true;
    this.tiltHolder.quaternion.identity();
    this.proxy.visible = false;
    this.payload.visible = false;
    this.orbit = null;
  }

  /**
   * @param {object} orbit computeLaunchOrbit result
   * @param {{ onHandoff: () => void, onInserted: () => void }} cb
   */
  launch(orbit, cb) {
    this.orbit = orbit;
    this.cb = cb;
    this.mode = 'liftoff';
    this.t = 0;
    this.audio?.launch();
  }

  /** Begin rendezvous toward the ISS model (earthGroup-local positions). */
  dock(issGroup, onDocked) {
    this.dockTarget = issGroup;
    this.onDocked = onDocked;
    this.dockFrom = this.payload.position.clone();
    this.mode = 'dock';
    this.t = 0;
  }

  _orbitPoint(uDeg, out) {
    const o = this.orbit;
    const p = eciToThree(pointInPlane(o.planeNormalEci, EARTH_RADIUS_KM + o.altitudeKm, uDeg), kmToEarthViewMeters(1));
    return out.set(p.x, p.y, p.z);
  }

  update(dt) {
    this.t += dt;
    if (this.mode === 'liftoff') {
      const t = this.t;
      this.rocket.position.y = 0.5 * 0.11 * t * t + 0.004 * t;
      const az = (this.azimuthDeg * Math.PI) / 180;
      _dir.set(Math.sin(az), 0, -Math.cos(az));
      _a.crossVectors(_Y, _dir).normalize();
      this.tiltHolder.quaternion.setFromAxisAngle(_a, Math.min(0.5, t * 0.18));
      this.rocket.getWorldPosition(_w);
      _b.set(0, -1, 0).applyQuaternion(this.rocket.getWorldQuaternion(_q));
      this.effects.exhaust(_w, _b, 1, 2.2);
      if (t >= LIFTOFF_SEC) {
        this.mode = 'ascent';
        this.t = 0;
        this.rocket.visible = false;
        this.proxy.visible = true;
        this.cb?.onHandoff?.();
      }
    } else if (this.mode === 'ascent') {
      const pts = this.orbit.ascentPointsThree;
      const f = Math.min(1, this.t / ASCENT_SEC);
      const e = 1 - (1 - f) * (1 - f);
      const x = e * (pts.length - 1);
      const i = Math.min(pts.length - 2, Math.floor(x));
      const k = x - i;
      _a.set(pts[i].x, pts[i].y, pts[i].z);
      _b.set(pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
      this.proxy.position.lerpVectors(_a, _b, k);
      _dir.subVectors(_b, _a).normalize();
      this.proxy.quaternion.setFromUnitVectors(_Y, _dir);
      if (this.proxy.parent?.visible) {
        this.proxy.getWorldPosition(_w);
        _b.copy(_dir).negate().transformDirection(this.earthGroup.matrixWorld);
        this.effects.exhaust(_w, _b, 0.35, 1);
      }
      if (f >= 1) {
        this.mode = 'orbit';
        this.t = 0;
        this.proxy.visible = false;
        this.payload.visible = true;
        this.u = this.orbit.insertionArgLatDeg;
        this._orbitPoint(this.u, this.payload.position);
        this.payload.getWorldPosition(_w);
        this.effects.pulse(_w, { scale: 0.05 });
        this.cb?.onInserted?.();
      }
    } else if (this.mode === 'orbit') {
      this.u += (ORBIT_VISUAL_RAD_S * dt * 180) / Math.PI;
      this._orbitPoint(this.u, this.payload.position);
      this.payload.material.opacity = 0.75 + 0.25 * Math.sin(this.t * 6);
    } else if (this.mode === 'dock') {
      const f = Math.min(1, this.t / DOCK_SEC);
      const e = f * f * (3 - 2 * f);
      // spiral in along the orbit, then close the final metres onto the ISS
      this._orbitPoint(this.u + e * 40, _a);
      _b.copy(this.dockTarget.position);
      this.payload.position.lerpVectors(_a, _b, Math.min(1, e * 1.15));
      this.payload.scale.setScalar(0.022 * (1 - 0.5 * e));
      if (f >= 1) {
        this.mode = 'docked';
        this.payload.visible = false;
        this.dockTarget.getWorldPosition(_w);
        this.effects.burst(_w);
        this.effects.pulse(_w, { scale: 0.12, dur: 1.4, color: 0xffd54a });
        this.audio?.success();
        this.onDocked?.();
      }
    }
  }
}
