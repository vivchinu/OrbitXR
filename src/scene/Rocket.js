// Launch complex + multi-stage rocket.
// launchpad.glb: the static Saturn V meshes are hidden (tower/gantry/base stay anchored) and the flying
// stack stands exactly where that vehicle stood. Flight: liftoff → MECO & stage-1 separation (booster
// tumbles away in world space and fades) → stage-2 vacuum burn → handoff to Earth View → orbit → docking.

import * as THREE from 'three';
import { pointInPlane, eciToThree, kmToEarthViewMeters, EARTH_RADIUS_KM } from '../sim/index.js';
import { loadNormalizedGLB } from './ModelLoader.js';
import { createGlowTexture } from './ProceduralTextures.js';

export const ROCKET_HEIGHT_M = 0.17;
export const LAUNCHPAD_SIZE_M = 0.3;
const LIFTOFF_SEC = 3.2;
const MECO_F = 0.4;
const STAGE2_IGNITION_F = 0.42;
const ASCENT_SEC = 3.6;
const DOCK_SEC = 5.0;
const BOOSTER_FADE_SEC = 3.0;
const ORBIT_VISUAL_RAD_S = 0.35;
const GLB_ROCKET_PARTS = /UPPER_STAGES|MAIN_BLK|BLACK_CONES|RED_TEXT|_DEC_/;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _w = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _Y = new THREE.Vector3(0, 1, 0);

/** Stack of four stage groups, all authored in stack coordinates (identity group transforms). */
function buildStack(h) {
  const mat = (o) => new THREE.MeshStandardMaterial({ metalness: 0.3, roughness: 0.45, ...o });
  const r = h * 0.055;
  const stage1Booster = new THREE.Group();
  stage1Booster.name = 'stage1Booster';
  const s1White = mat({ color: 0xf2f4f7 });
  const s1Black = mat({ color: 0x15171c, metalness: 0.4, roughness: 0.5 });
  const body1 = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h * 0.48, 24), s1White);
  body1.position.y = h * 0.26;
  const band1 = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.01, r * 1.01, h * 0.05, 24), s1Black);
  band1.position.y = h * 0.12;
  const nozzle1 = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.8, h * 0.05, 16, 1, true), s1Black);
  stage1Booster.add(body1, band1, nozzle1);
  const finGeo = new THREE.BoxGeometry(r * 0.12, h * 0.12, r * 1.2);
  for (let i = 0; i < 4; i++) {
    const f = new THREE.Mesh(finGeo, s1Black);
    const a = (i * Math.PI) / 2;
    f.position.set(Math.sin(a) * r * 1.3, h * 0.08, Math.cos(a) * r * 1.3);
    f.rotation.y = a;
    stage1Booster.add(f);
  }
  const interstage = new THREE.Group();
  interstage.name = 'interstage';
  const inter = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.94, r, h * 0.05, 24), mat({ color: 0x2a2d33 }));
  inter.position.y = h * 0.525;
  interstage.add(inter);

  const stage2Upper = new THREE.Group();
  stage2Upper.name = 'stage2Upper';
  const body2 = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r * 0.94, h * 0.24, 24), mat({ color: 0xf2f4f7 }));
  body2.position.y = h * 0.67;
  const band2 = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.9, r * 0.9, h * 0.03, 24), mat({ color: 0x22e6ff, emissive: 0x0a5a66 }));
  band2.position.y = h * 0.79;
  const nozzle2 = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.3, r * 0.6, h * 0.06, 16, 1, true), mat({ color: 0x8a8f99, metalness: 0.8, roughness: 0.3 }));
  nozzle2.position.y = h * 0.53;
  stage2Upper.add(body2, band2, nozzle2);

  const payloadCapsule = new THREE.Group();
  payloadCapsule.name = 'payloadCapsule';
  const fairing = new THREE.Mesh(new THREE.ConeGeometry(r * 0.88, h * 0.2, 24), mat({ color: 0xffffff }));
  fairing.position.y = h * 0.905;
  payloadCapsule.add(fairing);

  const group = new THREE.Group();
  group.add(stage1Booster, interstage, stage2Upper, payloadCapsule);
  return { group, stage1Booster, interstage, stage2Upper, payloadCapsule, h };
}

export class Rocket {
  /**
   * @param {{ padAnchor: THREE.Object3D, earthGroup: THREE.Object3D, scene: THREE.Scene,
   *           effects: import('./Effects.js').Effects, audio: import('./AudioFX.js').AudioFX }} o
   */
  constructor({ padAnchor, earthGroup, scene, effects, audio }) {
    this.padAnchor = padAnchor;
    this.earthGroup = earthGroup;
    this.scene = scene;
    this.effects = effects;
    this.audio = audio;

    this.tiltHolder = new THREE.Group();
    this.tiltHolder.position.y = 0.006;
    padAnchor.add(this.tiltHolder);
    this.stack = buildStack(ROCKET_HEIGHT_M);
    this.rocket = this.stack.group;
    this.rocket.name = 'rocket';
    this.tiltHolder.add(this.rocket);
    this.separated = [];
    this.hiddenPadParts = [];

    loadNormalizedGLB('models/launchpad.glb', { targetSize: LAUNCHPAD_SIZE_M, anchorMode: 'bottom' }).then((m) => {
      if (!m) return;
      // Hide the static Saturn V and stand our stack where it stood (tower/gantry/base stay).
      m.updateMatrixWorld(true);
      const box = new THREE.Box3();
      m.traverse((o) => {
        if (o.isMesh && GLB_ROCKET_PARTS.test(o.name)) {
          box.expandByObject(o);
          o.visible = false;
          this.hiddenPadParts.push(o);
        }
      });
      if (!box.isEmpty()) {
        const c = box.getCenter(_a);
        m.position.set(-c.x, 0, -c.z);
        const vehicleH = box.max.y - box.min.y;
        this.tiltHolder.position.y = Math.max(0.006, box.min.y);
        this.rocket.scale.setScalar(THREE.MathUtils.clamp(vehicleH / ROCKET_HEIGHT_M, 0.6, 1.6));
      } else {
        m.position.set(-0.17, 0, 0.03);
      }
      padAnchor.add(m);
      this.padModel = m;
      this.onModelLoaded?.();
    });

    // Earth-view proxy (upper stage + capsule) and payload marker for orbit / docking
    const mini = buildStack(0.03);
    mini.stage1Booster.visible = false;
    mini.interstage.visible = false;
    mini.group.position.y = -0.02;
    this.proxy = new THREE.Group();
    this.proxy.add(mini.group);
    const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: createGlowTexture('170,240,255', 64), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    flame.scale.setScalar(0.025);
    flame.position.y = -0.006;
    this.proxy.add(flame);
    this.proxy.visible = false;
    earthGroup.add(this.proxy);

    this.payload = new THREE.Sprite(new THREE.SpriteMaterial({ map: createGlowTexture('140,240,255', 64), color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.payload.scale.setScalar(0.022);
    this.payload.visible = false;
    earthGroup.add(this.payload);

    this.mode = 'pad';
    this.t = 0;
    this.azimuthDeg = 90;
    this.energy01 = 0.5;
  }

  /** Height of the stack's centre above the pad anchor (m), for grabbing. */
  get centerHeight() {
    return this.tiltHolder.position.y + ROCKET_HEIGHT_M * this.rocket.scale.y * 0.5;
  }

  /** Lean toward the launch azimuth while aiming (pad frame: north = −Z, east = +X). */
  setAim(azimuthDeg, energy01) {
    this.azimuthDeg = azimuthDeg;
    this.energy01 = energy01;
    const az = (azimuthDeg * Math.PI) / 180;
    _dir.set(Math.sin(az), 0, -Math.cos(az));
    _a.crossVectors(_Y, _dir).normalize();
    this.tiltHolder.quaternion.setFromAxisAngle(_a, (4 + energy01 * 10) * (Math.PI / 180));
  }

  /** Re-assemble every stage on the pad (no leaked meshes). */
  reset() {
    this.mode = 'pad';
    this.t = 0;
    for (const s of this.separated) {
      this.rocket.add(s.obj);
      s.obj.position.set(0, 0, 0);
      s.obj.quaternion.identity();
      s.obj.scale.set(1, 1, 1);
      s.obj.visible = true;
      s.obj.traverse((o) => {
        if (o.material) {
          o.material.opacity = 1;
          o.material.transparent = false;
        }
      });
    }
    this.separated = [];
    this.rocket.position.set(0, 0, 0);
    this.rocket.visible = true;
    this.tiltHolder.quaternion.identity();
    this.proxy.visible = false;
    this.payload.visible = false;
    this.payload.scale.setScalar(0.022);
    this.orbit = null;
  }

  launch(orbit, cb) {
    this.orbit = orbit;
    this.cb = cb;
    this.mode = 'liftoff';
    this.t = 0;
    this.audio?.launch();
    // ignition flash + pad smoke ring
    this.padAnchor.getWorldPosition(_w);
    this.effects.pulse(_w, { scale: 0.35, dur: 0.7, color: 0xffd27a });
    this.effects.burst(_w, { count: 90, speed: 0.12, colors: [0x8a8e96, 0x6a6e78, 0xb0b4bb], size: 0.03, life: 2.4, drag: 1.6 });
  }

  dock(issGroup, onDocked) {
    this.dockTarget = issGroup;
    this.onDocked = onDocked;
    this.mode = 'dock';
    this.t = 0;
    // fairing / upper-stage separation before final approach
    this.payload.getWorldPosition(_w);
    this.effects.burst(_w, { count: 40, speed: 0.05, colors: [0xffffff, 0xcfd8e6] });
  }

  _orbitPoint(uDeg, out) {
    const o = this.orbit;
    const p = eciToThree(pointInPlane(o.planeNormalEci, EARTH_RADIUS_KM + o.altitudeKm, uDeg), kmToEarthViewMeters(1));
    return out.set(p.x, p.y, p.z);
  }

  _nozzleWorld(stageGroup, yFrac, out) {
    out.set(0, ROCKET_HEIGHT_M * yFrac, 0);
    return stageGroup.localToWorld(out);
  }

  _separateBooster() {
    const s = this.stack;
    this._nozzleWorld(s.interstage, 0.52, _w);
    this.effects.burst(_w, { count: 60, speed: 0.08, colors: [0xffffff, 0xe6edf5], size: 0.012 });
    this.effects.pulse(_w, { scale: 0.12, dur: 0.5, color: 0xffffff });
    _b.set(0, -1, 0).applyQuaternion(this.rocket.getWorldQuaternion(_q)).multiplyScalar(0.05);
    for (const obj of [s.stage1Booster, s.interstage]) {
      this.scene.attach(obj); // keep world transform, leave the stack
      obj.traverse((o) => {
        if (o.material) o.material.transparent = true;
      });
      this.separated.push({ obj, vel: _b.clone(), spin: new THREE.Vector3(1.3, 0.4, 0.9), age: 0 });
    }
  }

  _updateSeparated(dt) {
    for (const s of this.separated) {
      if (!s.obj.visible) continue;
      s.age += dt;
      s.vel.y -= 0.05 * dt;
      s.obj.position.addScaledVector(s.vel, dt);
      s.obj.rotation.x += s.spin.x * dt * 0.6;
      s.obj.rotation.z += s.spin.z * dt * 0.6;
      const k = Math.max(0, 1 - s.age / BOOSTER_FADE_SEC);
      s.obj.traverse((o) => {
        if (o.material) o.material.opacity = k;
      });
      if (k <= 0) s.obj.visible = false;
    }
  }

  update(dt) {
    this.t += dt;
    this._updateSeparated(dt);
    const sc = this.rocket.scale.y;
    if (this.mode === 'liftoff') {
      const t = this.t;
      const f = t / LIFTOFF_SEC;
      this.rocket.position.y = (0.5 * 0.09 * t * t + 0.01 * t) / sc;
      const az = (this.azimuthDeg * Math.PI) / 180;
      _dir.set(Math.sin(az), 0, -Math.cos(az));
      _a.crossVectors(_Y, _dir).normalize();
      this.tiltHolder.quaternion.setFromAxisAngle(_a, Math.min(0.75, Math.max(0, f - 0.15)));
      _b.set(0, -1, 0).applyQuaternion(this.rocket.getWorldQuaternion(_q));
      if (f < MECO_F) {
        this._nozzleWorld(this.stack.stage1Booster, 0, _w);
        this.effects.exhaust(_w, _b, 2.2 * sc, 3);
        if (t < 1.2) {
          this.padAnchor.getWorldPosition(_a);
          this.effects.exhaust(_a, _Y, 2.5 * sc, 1, { smokeOnly: true });
        }
      } else if (!this.separated.length) {
        this._separateBooster();
      } else if (f >= STAGE2_IGNITION_F) {
        this._nozzleWorld(this.stack.stage2Upper, 0.5, _w);
        this.effects.exhaust(_w, _b, 1.4 * sc, 2, { vacuum: true });
      }
      if (f >= 1) {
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
        this.effects.exhaust(_w, _b, 0.35, 1, { vacuum: true });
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
