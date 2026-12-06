// Orbit visuals: planet orbits (Solar View), ISS orbital plane ribbon + rim, ISS ground track, and the
// payload trajectory slot used by Part 4. Lines are Line2/LineMaterial in world units (crisp in XR).

import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { getSolarSystemState, PLANET_NAMES } from '../sim/index.js';

const DAY_MS = 86400000;
/** Recompute planet orbit paths after this much simulated drift. */
const PLANET_PATH_REFRESH_MS = 20 * DAY_MS;
/** Refresh ISS rim/ground-track geometry at most this often (real seconds)… */
const ISS_GEOMETRY_REFRESH_SEC = 0.25;
/** …or immediately when sim time jumps by more than this. */
const ISS_TIME_JUMP_MS = 5 * 60000;
const GROUND_TRACK_RADIUS_SCALE = 1.006 / 1.004; // tracker lifts by 1.004; spec asks for 1.006×

const RIBBON_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const RIBBON_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
uniform vec3 uColorA;
uniform vec3 uColorB;
varying vec2 vUv;
void main() {
  float across = abs(vUv.y - 0.5) * 2.0;            // 0 at centre line, 1 at ribbon edges
  float core = pow(1.0 - across, 2.2);
  float flow = 0.65 + 0.35 * sin(vUv.x * 6.2831853 * 6.0 - uTime * 1.6);
  vec3 col = mix(uColorA, uColorB, 0.5 + 0.5 * sin(vUv.x * 6.2831853 * 2.0 + uTime * 0.4));
  float a = core * flow * 0.55 * uOpacity;
  gl_FragColor = vec4(col * a, a);
  #include <colorspace_fragment>
}
`;
const DISC_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.55, r) * 0.07 * uOpacity;
  vec3 col = vec3(0.1, 0.9, 0.75);
  gl_FragColor = vec4(col * a, a);
  #include <colorspace_fragment>
}
`;

/** Annulus in the XZ plane (normal +Y), radius ~1, with uv.x = angle fraction, uv.y = across. */
function makeRibbonGeometry(halfWidth = 0.012, segments = 256) {
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const a = t * Math.PI * 2;
    const c = Math.cos(a);
    const s = -Math.sin(a);
    pos.push(c * (1 - halfWidth), 0, s * (1 - halfWidth), c * (1 + halfWidth), 0, s * (1 + halfWidth));
    uv.push(t, 0, t, 1);
    if (i < segments) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const flatten = (pts, out = []) => {
  out.length = 0;
  for (const p of pts) out.push(p.x, p.y, p.z);
  return out;
};

export class OrbitRings {
  /**
   * @param {{ solarGroup: THREE.Object3D, earthGroup: THREE.Object3D, earthSpin: THREE.Object3D }} groups
   */
  constructor({ solarGroup, earthGroup, earthSpin }) {
    this.solarGroup = solarGroup;
    this.earthGroup = earthGroup;
    this.earthSpin = earthSpin;
    this.materials = [];
    this._scratch = [];

    // Planet orbits
    this.planetOrbits = new THREE.Group();
    this.planetOrbits.name = 'planetOrbits';
    solarGroup.add(this.planetOrbits);
    this.planetLines = new Map();
    for (const name of PLANET_NAMES) {
      const isEarth = name === 'Earth';
      const mat = this._lineMaterial({
        color: isEarth ? 0x22e6ff : 0x9fb3d9,
        linewidth: isEarth ? 0.0019 : 0.0011,
        opacity: isEarth ? 0.75 : 0.3,
      });
      const line = new Line2(new LineGeometry(), mat);
      line.name = `orbit:${name}`;
      line.frustumCulled = false;
      this.planetOrbits.add(line);
      this.planetLines.set(name, line);
    }
    this._planetPathTime = -Infinity;

    // ISS orbital plane: ribbon + faint disc (oriented per frame) and a bright rim (Line2 from tracker points)
    this.issPlane = new THREE.Group();
    this.issPlane.name = 'issOrbitalPlane';
    this.ribbonMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 1 },
        uColorA: { value: new THREE.Color(0x22e6ff) },
        uColorB: { value: new THREE.Color(0x2bffb0) },
      },
      vertexShader: RIBBON_VERT,
      fragmentShader: RIBBON_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.ribbon = new THREE.Mesh(makeRibbonGeometry(), this.ribbonMaterial);
    this.discMaterial = new THREE.ShaderMaterial({
      uniforms: { uOpacity: { value: 1 } },
      vertexShader: RIBBON_VERT,
      fragmentShader: DISC_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.disc = new THREE.Mesh(new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2), this.discMaterial);
    this.issPlane.add(this.ribbon, this.disc);
    this.issPlane.visible = false;
    earthGroup.add(this.issPlane);

    this.issRim = new Line2(new LineGeometry(), this._lineMaterial({ color: 0x7ff6ff, linewidth: 0.0016, opacity: 0.95 }));
    this.issRim.name = 'issOrbitRim';
    this.issRim.frustumCulled = false;
    this.issRim.visible = false;
    earthGroup.add(this.issRim);

    // Ground track (Earth-fixed, rotates with the globe), dashed with a fading tail
    this.groundTrackMaterial = this._lineMaterial({
      color: 0xffffff,
      linewidth: 0.0015,
      opacity: 0.95,
      vertexColors: true,
      dashed: true,
      dashSize: 0.011,
      gapSize: 0.006,
    });
    this.groundTrack = new Line2(new LineGeometry(), this.groundTrackMaterial);
    this.groundTrack.name = 'issGroundTrack';
    this.groundTrack.frustumCulled = false;
    this.groundTrack.scale.setScalar(GROUND_TRACK_RADIUS_SCALE);
    this.groundTrack.visible = false;
    earthSpin.add(this.groundTrack);

    // Payload trajectory slot (Part 4)
    this.payloadMaterial = this._lineMaterial({ color: 0xffffff, linewidth: 0.002, opacity: 0.95 });
    this.payload = new Line2(new LineGeometry(), this.payloadMaterial);
    this.payload.name = 'payloadTrajectory';
    this.payload.frustumCulled = false;
    this.payload.visible = false;
    earthGroup.add(this.payload);

    this._issLastRealSec = -Infinity;
    this._issLastSimMs = NaN;
  }

  _lineMaterial({ color, linewidth, opacity, vertexColors = false, dashed = false, dashSize = 0.01, gapSize = 0.005 }) {
    const m = new LineMaterial({
      color,
      linewidth,
      worldUnits: true,
      transparent: true,
      opacity,
      vertexColors,
      dashed,
      dashSize,
      gapSize,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      alphaToCoverage: false,
    });
    this.materials.push(m);
    return m;
  }

  /** LineMaterial needs the render target size (aspect) even in world-unit mode. */
  setResolution(width, height) {
    for (const m of this.materials) m.resolution.set(width, height);
  }

  /** Planet orbit paths, refreshed only after large simulated-time drift. */
  updatePlanetOrbits(date) {
    const t = date.getTime();
    if (Math.abs(t - this._planetPathTime) < PLANET_PATH_REFRESH_MS) return;
    this._planetPathTime = t;
    const state = getSolarSystemState(date, { pathSamples: 160 });
    for (const name of PLANET_NAMES) {
      const pts = state.bodies[name].orbitPathThree;
      const arr = flatten(pts, this._scratch);
      arr.push(pts[0].x, pts[0].y, pts[0].z); // close the loop
      const line = this.planetLines.get(name);
      line.geometry.dispose();
      line.geometry = new LineGeometry().setPositions(arr);
      line.computeLineDistances();
    }
  }

  /**
   * @param {Date} date sim time
   * @param {import('../sim/ISSTracker.js').ISSTracker} tracker
   * @param {object} issState tracker.getState(date)
   * @param {number} realSec real (wall) seconds, for throttling
   */
  updateIss(date, tracker, issState, realSec) {
    // Plane orientation every frame (cheap): ribbon/disc normal = ISS orbital plane normal.
    const n = issState.planeNormalThree;
    _n.set(n.x, n.y, n.z);
    this.issPlane.quaternion.setFromUnitVectors(_Y, _n);
    const p = issState.positionThree;
    this.issPlane.scale.setScalar(Math.hypot(p.x, p.y, p.z));
    this.ribbonMaterial.uniforms.uTime.value = realSec;
    this.issPlane.visible = true;

    const simMs = date.getTime();
    const jumped = !(Math.abs(simMs - this._issLastSimMs) < ISS_TIME_JUMP_MS);
    if (!jumped && realSec - this._issLastRealSec < ISS_GEOMETRY_REFRESH_SEC) return;
    this._issLastRealSec = realSec;
    this._issLastSimMs = simMs;

    const rim = tracker.getOrbitRingPoints(date, 192);
    this.issRim.geometry.dispose();
    this.issRim.geometry = new LineGeometry().setPositions(flatten(rim, this._scratch));
    this.issRim.visible = true;

    const track = tracker.getGroundTrack(date, 128).pointsEarthFixedThree;
    const colors = [];
    const amber = new THREE.Color(0xffb347);
    for (let i = 0; i < track.length; i++) {
      const f = 1 - i / (track.length - 1); // bright at the ISS, fading toward one orbit ahead
      const k = 0.15 + 0.85 * f * f;
      colors.push(amber.r * k, amber.g * k, amber.b * k);
    }
    this.groundTrack.geometry.dispose();
    const g = new LineGeometry().setPositions(flatten(track, this._scratch));
    g.setColors(colors);
    this.groundTrack.geometry = g;
    this.groundTrack.computeLineDistances();
    this.groundTrack.visible = true;
  }

  hideIss() {
    this.issPlane.visible = false;
    this.issRim.visible = false;
    this.groundTrack.visible = false;
  }

  /** Part 4 slingshot preview: points in Earth View meters (inertial, earthGroup frame). */
  setPayloadTrajectory(pointsThree, color = 0xffffff) {
    if (!pointsThree?.length) return this.clearPayloadTrajectory();
    this.payload.geometry.dispose();
    this.payload.geometry = new LineGeometry().setPositions(flatten(pointsThree, this._scratch));
    this.payload.computeLineDistances();
    this.payloadMaterial.color.set(color);
    this.payload.visible = true;
  }

  clearPayloadTrajectory() {
    this.payload.visible = false;
  }

  dispose() {
    for (const obj of [this.planetOrbits, this.issPlane, this.issRim, this.groundTrack, this.payload]) {
      obj.traverse((o) => o.geometry?.dispose());
      obj.removeFromParent();
    }
    for (const m of this.materials) m.dispose();
    this.ribbonMaterial.dispose();
    this.discMaterial.dispose();
  }
}

const _Y = new THREE.Vector3(0, 1, 0);
const _n = new THREE.Vector3();
