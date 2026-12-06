// Scene root + app state machine + nested Solar / Earth / Pad views with smooth zoom transitions.
//
// Graph:  scene → worldGroup (anchored on the table by HitTestPlacer) → viewRoot
//           ├─ solarGroup (rotation.x = −ε → ecliptic flat on the table)  Sun, planets, orbits
//           ├─ earthGroup (inertial, Y = celestial north)                    globe, ISS, ISS plane, payload
//           │    └─ earthGlobe → earthSpin (rotation.y = GMST)                surface, clouds, pins, ground track
//           └─ padView (Earth-fixed horizon patch, site up = +Y)              padAnchor for Part 4
// Transitions: a continuous `level` (0 = Solar, 1 = Earth, 2 = Pad) eases toward the state's target.
// Solar→Earth: the solar system scales up around the Solar-View Earth until it coincides with the globe.
// Earth→Pad:  the globe scales/rotates around the selected site until it coincides with the horizon patch.

import * as THREE from 'three';
import {
  simClock as defaultClock,
  getSolarSystemState,
  getSunDirection,
  getEarthRotationRad,
  getSiteState,
  LAUNCH_SITES,
  EARTH_GLOBE_RADIUS_M,
} from '../sim/index.js';
import { EarthGlobe, SolarSystemMeshes, ISSModel, PadHorizon, PAD_ZOOM, SOLAR_VIEW_RADII, upgradeEarthTextures } from './PlanetMeshes.js';
import { OrbitRings } from './OrbitRings.js';
import { StateMachine, AppState } from './stateMachine.js';

export { AppState };

export const OBLIQUITY_RAD = (23.4393 * Math.PI) / 180;
/** Positions relative to the placed table origin (m). */
export const SOLAR_BASE = new THREE.Vector3(0, 0.16, 0);
export const EARTH_CENTER = new THREE.Vector3(0, 0.3, 0);
export const PAD_CENTER = new THREE.Vector3(0, 0.05, 0);
const ZOOM_SOLAR = EARTH_GLOBE_RADIUS_M / SOLAR_VIEW_RADII.Earth;
const TRANSITION_RATE = 2.6; // 1/s exponential approach

export const VIEW_LEVEL = Object.freeze({
  PLACING: 0,
  SOLAR_VIEW: 0,
  EARTH_VIEW: 1,
  PAD_VIEW: 2,
  AIMING: 2,
  LAUNCHING: 2,
  EVALUATING: 1,
  SUCCESS: 1,
  FAIL: 1,
});

const smooth01 = (t) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};
const band = (a, b, x) => smooth01((x - a) / (b - a));

/** Cross-fades every material under a root (opacity or uOpacity), hiding the root at zero. */
class Fader {
  constructor(root) {
    this.root = root;
    this.w = -1;
    this.refresh();
  }

  refresh() {
    const seen = new Set();
    this.entries = [];
    this.root.traverse((o) => {
      const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
      for (const m of mats) {
        if (seen.has(m)) continue;
        seen.add(m);
        const u = m.uniforms?.uOpacity;
        // Remember the authored opacity once, so a re-scan while faded never captures a faded value.
        m.userData.fadeBase ??= { base: u ? u.value : m.opacity, transparent: m.transparent };
        this.entries.push({ m, u, ...m.userData.fadeBase });
      }
    });
    const w = this.w;
    this.w = -1;
    if (w >= 0) this.set(w);
  }

  set(w) {
    if (Math.abs(w - this.w) < 1e-4) return;
    this.w = w;
    this.root.visible = w > 0.003;
    for (const e of this.entries) {
      if (e.u) e.u.value = e.base * w;
      else e.m.opacity = e.base * w;
      e.m.transparent = e.transparent || w < 0.999;
    }
  }
}

const _sunInertial = new THREE.Vector3();
const _sunFixed = new THREE.Vector3();
const _earthOffset = new THREE.Vector3();
const _spinQ = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _qId = new THREE.Quaternion();
const _siteInGroup = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _Y = new THREE.Vector3(0, 1, 0);

export class SceneManager {
  /**
   * @param {{ scene: THREE.Scene, clock?: import('../sim/SimClock.js').SimClock,
   *           tracker?: import('../sim/ISSTracker.js').ISSTracker }} opts
   */
  constructor({ scene, clock = defaultClock, tracker = null }) {
    this.scene = scene;
    this.clock = clock;
    this.tracker = tracker;

    this.worldGroup = new THREE.Group();
    this.worldGroup.name = 'worldGroup';
    this.worldGroup.visible = false;
    scene.add(this.worldGroup);
    this.viewRoot = new THREE.Group();
    this.viewRoot.name = 'viewRoot';
    this.worldGroup.add(this.viewRoot);
    this.worldGroup.add(new THREE.AmbientLight(0x8fa3c8, 0.14));

    // Solar View
    this.solarGroup = new THREE.Group();
    this.solarGroup.name = 'solarGroup';
    this.solarGroup.rotation.x = -OBLIQUITY_RAD; // equatorial (ECI) frame → ecliptic flat on the table
    this.solarTilt = this.solarGroup.quaternion.clone();
    this.solar = new SolarSystemMeshes();
    this.solarGroup.add(this.solar.group);
    this.viewRoot.add(this.solarGroup);

    // Earth View
    this.earthGroup = new THREE.Group();
    this.earthGroup.name = 'earthGroup';
    this.earth = new EarthGlobe();
    this.earthGroup.add(this.earth.root);
    this.iss = new ISSModel();
    this.earthGroup.add(this.iss.group);
    this.earthSun = new THREE.DirectionalLight(0xfff4e6, 0);
    this.earthGroup.add(this.earthSun, this.earthSun.target);
    this.viewRoot.add(this.earthGroup);

    // Pad View
    this.pad = new PadHorizon();
    this.pad.group.position.copy(PAD_CENTER);
    this.viewRoot.add(this.pad.group);

    this.rings = new OrbitRings({ solarGroup: this.solarGroup, earthGroup: this.earthGroup, earthSpin: this.earth.spin });

    this.faders = {
      solar: new Fader(this.solarGroup),
      earth: new Fader(this.earthGroup),
      pad: new Fader(this.pad.group),
    };
    this.iss.onUpgrade = () => this.faders.earth.refresh();
    this.pad.onRebuild = () => this.faders?.pad.refresh();

    this.sm = new StateMachine(AppState.PLACING);
    this.level = 0;
    this.targetLevel = 0;
    this.sm.onChange((to) => {
      this.targetLevel = VIEW_LEVEL[to] ?? this.targetLevel;
    });

    this.padSiteLocal = new THREE.Vector3();
    this.setSelectedSite('kennedy');

    this.issState = null;
    this.weights = { solar: 1, earth: 0, pad: 0 };
    upgradeEarthTextures().catch(() => {});
  }

  get state() {
    return this.sm.state;
  }

  get placed() {
    return this.worldGroup.visible;
  }

  setTracker(tracker) {
    this.tracker = tracker;
  }

  setSelectedSite(siteId) {
    if (!LAUNCH_SITES[siteId]) return;
    this.selectedSiteId = siteId;
    this.earth.setSelectedSite(siteId);
    this.pad.setSite(siteId);
    const p = getSiteState(siteId, new Date(0)).positionEarthFixedThree;
    this.padSiteLocal.set(p.x, p.y, p.z);
  }

  /** Called by HitTestPlacer once the world root sits on the table. */
  onPlaced() {
    this.worldGroup.visible = true;
    if (this.sm.state === AppState.PLACING) this.sm.transition(AppState.SOLAR_VIEW);
    this.level = this.targetLevel = VIEW_LEVEL[this.sm.state];
  }

  /** New XR session or exit: scene must be placed again. */
  resetPlacement() {
    this.worldGroup.visible = false;
    this.sm.reset(AppState.PLACING);
  }

  /** Walk legal transitions to a view state (e.g. SOLAR → PAD goes via EARTH). */
  goToView(state) {
    if (!this.placed) return false;
    return this.sm.goTo(state);
  }

  /** Re-scan materials after meshes are added (rocket, GLBs, aim UI). */
  refreshFaders() {
    for (const f of Object.values(this.faders)) f.refresh();
  }

  setLineResolution(w, h) {
    this.rings.setResolution(w, h);
  }

  /**
   * Per-frame update.
   * @param {number} dtSec real seconds since last frame (drives SimClock)
   * @param {number} timeSec real seconds (animation phase)
   */
  update(dtSec, timeSec) {
    this.clock.tick(dtSec);
    const date = this.clock.now();

    const k = 1 - Math.exp(-dtSec * TRANSITION_RATE);
    if (!Number.isFinite(this.targetLevel)) this.targetLevel = 1;
    this.level += (this.targetLevel - this.level) * k;
    if (!Number.isFinite(this.level)) this.level = this.targetLevel; // a view always stays visible
    if (Math.abs(this.targetLevel - this.level) < 1e-4) this.level = this.targetLevel;
    const L = this.level;
    const wSolar = 1 - band(0.15, 0.85, L);
    const wEarth = L <= 1 ? band(0.15, 0.85, L) : 1 - band(1.15, 1.85, L);
    const wPad = band(1.15, 1.85, L);
    this.weights.solar = wSolar;
    this.weights.earth = wEarth;
    this.weights.pad = wPad;

    // Shared astronomy for this instant
    const gmst = getEarthRotationRad(date);
    const sun = getSunDirection(date).three;
    _sunInertial.set(sun.x, sun.y, sun.z);
    _sunFixed.copy(_sunInertial).applyAxisAngle(_Y, -gmst); // inertial → Earth-fixed

    // Solar View
    if (L < 1) {
      const solarState = getSolarSystemState(date, { pathSamples: 0 });
      this.solar.update(solarState, gmst, _sunFixed, timeSec, dtSec);
      this.rings.updatePlanetOrbits(date);
    }
    this.solar.setLightIntensity(wSolar);

    // Earth View
    this.earth.update(gmst, _sunFixed, timeSec);
    this.earthSun.position.copy(_sunInertial).multiplyScalar(2);
    this.earthSun.intensity = 2.4 * wEarth;
    if (this.tracker?.satrec) {
      try {
        this.issState = this.tracker.getState(date);
        if (wEarth > 0.003) {
          this.iss.update(this.issState, timeSec);
          this.rings.updateIss(date, this.tracker, this.issState, timeSec);
        }
      } catch (err) {
        this.issState = null;
        this.iss.group.visible = false;
        this.rings.hideIss();
      }
    } else {
      this.iss.group.visible = false;
      this.rings.hideIss();
    }

    // Pad View
    this.pad.update(_sunFixed, timeSec);
    this.pad.light.intensity = 2.2 * wPad;

    this._applyViewTransforms(L, gmst);
    this.faders.solar.set(wSolar);
    this.faders.earth.set(wEarth);
    this.faders.pad.set(wPad);
  }

  _applyViewTransforms(L, gmst) {
    // Solar group zooms around its Earth until that Earth coincides with the Earth View globe.
    const e = smooth01(L);
    const s = Math.pow(ZOOM_SOLAR, e);
    _earthOffset.copy(this.solar.earthMesh.position).applyQuaternion(this.solarTilt).multiplyScalar(s);
    this.solarGroup.scale.setScalar(s);
    _tmp.copy(EARTH_CENTER).sub(_earthOffset);
    this.solarGroup.position.copy(SOLAR_BASE).lerp(_tmp, e);

    if (L <= 1) {
      // Globe rides on the Solar-View Earth, matching its size and axial tilt.
      this.earthGroup.position.copy(this.solarGroup.position).add(_earthOffset);
      this.earthGroup.scale.setScalar(s / ZOOM_SOLAR);
      this.earthGroup.quaternion.slerpQuaternions(this.solarTilt, _qId, e);
      return;
    }

    // Earth → Pad: rotate the selected site to "up", scale by PAD_ZOOM, and move it to the pad centre.
    const v = smooth01(L - 1);
    const sp = Math.pow(PAD_ZOOM, v);
    _spinQ.setFromAxisAngle(_Y, gmst);
    _q.copy(_spinQ).invert().premultiply(this.pad.alignQuat); // Q = align · S⁻¹
    this.earthGroup.quaternion.slerpQuaternions(_qId, _q, v);
    _siteInGroup.copy(this.padSiteLocal).applyQuaternion(_spinQ);
    _tmp.copy(EARTH_CENTER).add(_siteInGroup).lerp(PAD_CENTER, v); // where the site should be
    this.earthGroup.scale.setScalar(sp);
    this.earthGroup.position.copy(_tmp).sub(_siteInGroup.applyQuaternion(this.earthGroup.quaternion).multiplyScalar(sp));
  }

  dispose() {
    this.rings.dispose();
    this.solar.dispose();
    this.earth.dispose();
    this.iss.dispose();
    this.pad.dispose();
    this.worldGroup.removeFromParent();
  }
}
