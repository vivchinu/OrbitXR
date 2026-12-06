// Planet, Earth, ISS and Pad-horizon meshes with high-fidelity procedural shaders.
// Asset Auto-Upgrade Rule: every file under public/textures and public/models is optional; we probe
// with a HEAD request (one per asset, cached) and fall back to procedural content with zero console errors.

import * as THREE from 'three';
import { PLANET_META, PLANET_NAMES, LAUNCH_SITES, getSiteState, getLocalENUInEci, eciToThree } from '../sim/index.js';
import { EARTH_GLOBE_RADIUS_M } from '../sim/index.js';
import {
  createEarthMaskTexture,
  createCityLightsTexture,
  createPlanetTexture,
  createRingTexture,
  createGlowTexture,
} from './ProceduralTextures.js';

// ── Optional assets ─────────────────────────────────────────────────────────
import { assetExists, loadNormalizedGLB } from './ModelLoader.js';
export { assetExists };

const texLoader = new THREE.TextureLoader();

/** Load `textures/<name>` if present, else resolve null (silently). */
export async function loadOptionalTexture(name, { srgb = true } = {}) {
  const url = await assetExists(`textures/${name}`, ['image/']);
  if (!url) {
    console.info(`[assets] textures/${name} missing → procedural`);
    return null;
  }
  try {
    const tex = await texLoader.loadAsync(url);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = 4;
    tex.wrapS = THREE.RepeatWrapping;
    return tex;
  } catch {
    console.info(`[assets] textures/${name} failed to decode → procedural`);
    return null;
  }
}

// ── GLSL chunks ─────────────────────────────────────────────────────────────
const NOISE_GLSL = /* glsl */ `
vec3 mod289(vec3 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 mod289(vec4 x){return x - floor(x*(1.0/289.0))*289.0;}
vec4 permute(vec4 x){return mod289(((x*34.0)+10.0)*x);}
vec4 taylorInvSqrt(vec4 r){return 1.79284291400159 - 0.85373472095314*r;}
float snoise(vec3 v){
  const vec2 C = vec2(1.0/6.0, 1.0/3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0)*2.0 + 1.0;
  vec4 s1 = floor(b1)*2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw*sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw*sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 nrm = taylorInvSqrt(vec4(dot(p0,p0), dot(p1,p1), dot(p2,p2), dot(p3,p3)));
  p0 *= nrm.x; p1 *= nrm.y; p2 *= nrm.z; p3 *= nrm.w;
  vec4 m = max(0.5 - vec4(dot(x0,x0), dot(x1,x1), dot(x2,x2), dot(x3,x3)), 0.0);
  m = m * m;
  return 105.0 * dot(m*m, vec4(dot(p0,x0), dot(p1,x1), dot(p2,x2), dot(p3,x3)));
}
float fbm(vec3 p){
  float a = 0.5; float s = 0.0;
  for (int k = 0; k < 4; k++) { s += a * snoise(p); p = p * 2.03 + vec3(1.7, -3.1, 2.3); a *= 0.5; }
  return s;
}
`;

const SPHERE_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vObjNormal;
varying vec3 vWorldPos;
uniform vec3 uSunDir;
varying vec3 vSunW;
varying vec3 vWorldNormal;
void main() {
  vUv = uv;
  vSunW = mat3(modelMatrix) * uSunDir;
  vObjNormal = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const EARTH_FRAG = /* glsl */ `
uniform sampler2D uMask;
uniform sampler2D uNight;
uniform sampler2D uDayMap;
uniform float uUseDayMap;
uniform vec3 uSunDir;      // object (Earth-fixed) space
uniform float uOpacity;
uniform vec3 uCapDir;      // object space; used by the Pad View horizon patch
uniform float uCapCos;     // < -1.5 disables the cap fade
uniform float uCapFeather;
varying vec2 vUv;
varying vec3 vObjNormal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunW;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(vObjNormal);
  vec4 mask = texture2D(uMask, vUv);
  float land = smoothstep(0.42, 0.58, mask.r);
  float ice = mask.g;
  float shelf = texture2D(uMask, vUv, 4.5).r;
  float latDeg = degrees(asin(clamp(n.y, -1.0, 1.0)));
  float alat = abs(latDeg);
  float h1 = fbm(n * 5.0);
  float h2 = snoise(n * 34.0);

  // Land biomes
  vec3 forest = vec3(0.035, 0.12, 0.04);
  vec3 grass  = vec3(0.16, 0.22, 0.07);
  vec3 desert = vec3(0.55, 0.38, 0.19);
  vec3 rock   = vec3(0.24, 0.19, 0.14);
  vec3 tundra = vec3(0.26, 0.26, 0.21);
  vec3 snow   = vec3(0.86, 0.90, 0.96);
  float arid = clamp(exp(-pow((alat - 24.0) / 10.0, 2.0)) * 1.25 + h1 * 0.7 - 0.35, 0.0, 1.0);
  vec3 landC = mix(forest, grass, smoothstep(-0.25, 0.45, h1));
  landC = mix(landC, desert, arid);
  landC = mix(landC, tundra, smoothstep(50.0, 64.0, alat));
  landC = mix(landC, rock, smoothstep(0.3, 0.75, h2 * 0.5 + h1 * 0.6) * 0.45);
  landC = mix(landC, snow, max(ice, smoothstep(68.0, 76.0, alat)));
  landC *= 0.88 + 0.22 * h2;

  // Oceans with continental shelves and polar sea ice
  vec3 deep = vec3(0.004, 0.02, 0.075);
  vec3 midO = vec3(0.008, 0.06, 0.16);
  vec3 shallow = vec3(0.025, 0.2, 0.28);
  vec3 oceanC = mix(deep, midO, smoothstep(0.0, 0.3, shelf) + 0.08 * h1);
  oceanC = mix(oceanC, shallow, smoothstep(0.35, 0.95, shelf) * 0.75);
  float seaIce = smoothstep(76.0, 84.0, alat + h1 * 4.0);
  oceanC = mix(oceanC, snow * 0.9, seaIce);

  vec3 albedo = mix(oceanC, landC, land);
  if (uUseDayMap > 0.5) albedo = texture2D(uDayMap, vUv).rgb;

  // Day / night terminator lighting
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(vSunW);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndl = dot(N, L);
  float dayAmt = smoothstep(-0.12, 0.2, ndl);
  vec3 H = normalize(L + V);
  float water = (1.0 - land) * (1.0 - seaIce);
  float spec = pow(max(dot(N, H), 0.0), 70.0) * water;
  vec3 lit = albedo * (max(ndl, 0.0) * 1.3 + 0.03);
  lit += vec3(1.0, 0.93, 0.8) * spec * 1.2 * dayAmt;
  lit += vec3(0.95, 0.38, 0.12) * exp(-pow(ndl / 0.11, 2.0)) * 0.07; // twilight band
  vec3 cities = texture2D(uNight, vUv).rgb * vec3(1.0, 0.82, 0.55);
  float nightAmt = 1.0 - smoothstep(-0.2, 0.04, ndl);
  vec3 color = lit + cities * nightAmt * 1.6;

  float alpha = uOpacity;
  if (uCapCos > -1.5) alpha *= smoothstep(uCapCos, uCapCos + uCapFeather, dot(n, uCapDir));
  gl_FragColor = vec4(color, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const CLOUD_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform float uTime;
uniform float uOpacity;
uniform sampler2D uCloudMap;
uniform float uUseCloudMap;
varying vec2 vUv;
varying vec3 vObjNormal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunW;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(vObjNormal);
  float cover;
  if (uUseCloudMap > 0.5) {
    cover = texture2D(uCloudMap, vUv).r;
  } else {
    vec3 p = n * 2.6 + vec3(uTime * 0.004, 0.0, uTime * 0.002);
    float warp = fbm(p * 1.7);
    float c = fbm(p * 2.2 + warp * 0.9) * 0.5 + 0.5;
    float lat = abs(n.y);
    float band = 0.55 + 0.25 * exp(-pow((lat - 0.78) / 0.14, 2.0)) + 0.2 * exp(-pow(lat / 0.1, 2.0)) - 0.25 * exp(-pow((lat - 0.42) / 0.12, 2.0));
    cover = smoothstep(0.52, 0.78, c * band + 0.18);
  }
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(vSunW);
  float ndl = dot(N, L);
  float day = smoothstep(-0.15, 0.25, ndl);
  vec3 col = vec3(1.0) * (0.06 + 1.05 * max(ndl, 0.0));
  float alpha = cover * 0.9 * (0.18 + 0.82 * day) * uOpacity;
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const ATMO_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform float uOpacity;
varying vec3 vObjNormal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunW;
void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(vSunW);
  float fres = pow(1.0 - max(dot(N, V), 0.0), 2.6);
  float sunlit = smoothstep(-0.4, 0.45, dot(N, L));
  vec3 col = mix(vec3(0.18, 0.45, 1.0), vec3(0.55, 0.85, 1.0), fres);
  float alpha = fres * (0.12 + 0.88 * sunlit) * 1.25 * uOpacity;
  gl_FragColor = vec4(col * alpha, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SUN_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOpacity;
varying vec3 vObjNormal;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vSunW;
${NOISE_GLSL}
void main() {
  vec3 n = normalize(vObjNormal);
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float gran = fbm(n * 7.0 + vec3(0.0, uTime * 0.05, 0.0)) * 0.5 + 0.5;
  float spots = smoothstep(0.62, 0.8, snoise(n * 2.2 + uTime * 0.01) * 0.5 + 0.5);
  float limb = pow(max(dot(N, V), 0.0), 0.45);
  vec3 col = mix(vec3(1.0, 0.42, 0.06), vec3(1.0, 0.86, 0.45), gran);
  col *= (0.55 + 0.75 * limb) * (1.0 - spots * 0.35);
  gl_FragColor = vec4(col * 1.8, uOpacity);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SITE_COLOR = new THREE.Color(0xffb347);
const SITE_SELECTED_COLOR = new THREE.Color(0x22e6ff);

// ── Earth ───────────────────────────────────────────────────────────────────
let earthTextures = null;
function getEarthTextures() {
  if (!earthTextures) {
    const mask = createEarthMaskTexture();
    earthTextures = {
      mask: mask.texture,
      night: createCityLightsTexture(mask.canvas),
      day: null,
      clouds: null,
    };
  }
  return earthTextures;
}

/** Earth day/night terminator material. Each mesh gets its own instance (independent fade/cap). */
export function createEarthMaterial({ capDir = null, capCos = -2, capFeather = 0.01 } = {}) {
  const tx = getEarthTextures();
  return new THREE.ShaderMaterial({
    uniforms: {
      uMask: { value: tx.mask },
      uNight: { value: tx.night },
      uDayMap: { value: tx.day ?? tx.mask },
      uUseDayMap: { value: tx.day ? 1 : 0 },
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: 1 },
      uCapDir: { value: capDir ? capDir.clone() : new THREE.Vector3(0, 1, 0) },
      uCapCos: { value: capCos },
      uCapFeather: { value: capFeather },
    },
    vertexShader: SPHERE_VERT,
    fragmentShader: EARTH_FRAG,
  });
}

const earthMaterials = new Set();
function trackEarthMaterial(m) {
  earthMaterials.add(m);
  return m;
}

/** Upgrade every Earth material in-place when real textures exist (earth_day.jpg, earth_night.jpg). */
export async function upgradeEarthTextures() {
  const tx = getEarthTextures();
  const [day, night, clouds] = await Promise.all([
    loadOptionalTexture('earth_day.jpg'),
    loadOptionalTexture('earth_night.jpg'),
    loadOptionalTexture('earth_clouds.png', { srgb: false }),
  ]);
  if (day) tx.day = day;
  if (night) tx.night = night;
  if (clouds) tx.clouds = clouds;
  for (const m of earthMaterials) {
    if (day) {
      m.uniforms.uDayMap.value = day;
      m.uniforms.uUseDayMap.value = 1;
    }
    if (night) m.uniforms.uNight.value = night;
    if (clouds && m.uniforms.uCloudMap) {
      m.uniforms.uCloudMap.value = clouds;
      m.uniforms.uUseCloudMap.value = 1;
    }
  }
}

/** Earth View globe: root (inertial) → spin (Earth-fixed, rotation.y = GMST) → surface, clouds, pins. */
export class EarthGlobe {
  constructor({ radius = EARTH_GLOBE_RADIUS_M } = {}) {
    this.radius = radius;
    this.root = new THREE.Group();
    this.root.name = 'earthGlobe';
    this.spin = new THREE.Group();
    this.spin.name = 'earthSpin';
    this.root.add(this.spin);

    this.material = trackEarthMaterial(createEarthMaterial());
    this.surface = new THREE.Mesh(new THREE.SphereGeometry(radius, 96, 64), this.material);
    this.surface.name = 'earthSurface';
    this.spin.add(this.surface);

    const tx = getEarthTextures();
    this.cloudMaterial = trackEarthMaterial(
      new THREE.ShaderMaterial({
        uniforms: {
          uSunDir: { value: new THREE.Vector3(1, 0, 0) },
          uTime: { value: 0 },
          uOpacity: { value: 1 },
          uCloudMap: { value: tx.clouds ?? tx.mask },
          uUseCloudMap: { value: tx.clouds ? 1 : 0 },
        },
        vertexShader: SPHERE_VERT,
        fragmentShader: CLOUD_FRAG,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.clouds = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.012, 72, 48), this.cloudMaterial);
    this.clouds.name = 'earthClouds';
    this.clouds.renderOrder = 2;
    this.spin.add(this.clouds);

    this.atmoMaterial = new THREE.ShaderMaterial({
      uniforms: { uSunDir: { value: new THREE.Vector3(1, 0, 0) }, uOpacity: { value: 1 } },
      vertexShader: SPHERE_VERT,
      fragmentShader: ATMO_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.atmosphere = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.045, 64, 48), this.atmoMaterial);
    this.atmosphere.name = 'earthAtmosphere';
    this.atmosphere.renderOrder = 3;
    this.spin.add(this.atmosphere); // uses Earth-fixed sun dir like the surface

    this._buildSitePins();
    this.selectedSiteId = null;
  }

  _buildSitePins() {
    this.pins = new Map();
    const glowTex = createGlowTexture('255,190,90', 128);
    const stemGeo = new THREE.CylinderGeometry(0.0006, 0.0006, 0.012, 6).translate(0, 0.006, 0);
    const headGeo = new THREE.SphereGeometry(0.0024, 12, 8).translate(0, 0.0125, 0);
    const date = new Date(0);
    for (const id of Object.keys(LAUNCH_SITES)) {
      const s = getSiteState(id, date);
      const p = s.positionEarthFixedThree; // radius = EARTH_GLOBE_RADIUS_M
      const pin = new THREE.Group();
      pin.name = `site:${id}`;
      pin.position.set(p.x, p.y, p.z).multiplyScalar(this.radius / EARTH_GLOBE_RADIUS_M);
      pin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), pin.position.clone().normalize());
      const mat = new THREE.MeshBasicMaterial({ color: SITE_COLOR, toneMapped: false, transparent: true });
      const stem = new THREE.Mesh(stemGeo, mat);
      const head = new THREE.Mesh(headGeo, mat);
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: glowTex, color: SITE_COLOR, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }),
      );
      glow.scale.setScalar(0.016);
      glow.position.y = 0.0125;
      pin.add(stem, head, glow);
      pin.userData = { mat, glow, siteId: id };
      this.spin.add(pin);
      this.pins.set(id, pin);
    }
  }

  setSelectedSite(id) {
    this.selectedSiteId = id;
    for (const [sid, pin] of this.pins) {
      const c = sid === id ? SITE_SELECTED_COLOR : SITE_COLOR;
      pin.userData.mat.color.copy(c);
      pin.userData.glow.material.color.copy(c);
    }
  }

  /**
   * @param {number} gmstRad Earth rotation (Three Y)
   * @param {THREE.Vector3} sunDirFixed Earth→Sun unit vector in Earth-fixed (object) coordinates
   */
  update(gmstRad, sunDirFixed, timeSec) {
    this.spin.rotation.y = gmstRad;
    this.material.uniforms.uSunDir.value.copy(sunDirFixed);
    this.atmoMaterial.uniforms.uSunDir.value.copy(sunDirFixed);
    // clouds drift slowly relative to the ground; rotate the sun into the cloud frame
    const drift = timeSec * 0.004;
    this.clouds.rotation.y = drift;
    this.cloudMaterial.uniforms.uSunDir.value.copy(sunDirFixed).applyAxisAngle(_Y, -drift);
    this.cloudMaterial.uniforms.uTime.value = timeSec;
    const pulse = 0.75 + 0.25 * Math.sin(timeSec * 3);
    for (const pin of this.pins.values()) pin.userData.glow.material.opacity = 0.9 * pulse;
  }

  dispose() {
    disposeTree(this.root);
    earthMaterials.delete(this.material);
    earthMaterials.delete(this.cloudMaterial);
  }
}

const _Y = new THREE.Vector3(0, 1, 0);

// ── Solar system ────────────────────────────────────────────────────────────
/** Visual radii (m) for the Solar View (not to scale, readable on a table). */
export const SOLAR_VIEW_RADII = Object.freeze({
  Sun: 0.042, Mercury: 0.0055, Venus: 0.0085, Earth: 0.011, Mars: 0.0068,
  Jupiter: 0.024, Saturn: 0.02, Uranus: 0.0135, Neptune: 0.013, Moon: 0.0032,
});

const PLANET_LOOK = {
  Mercury: { kind: 'rocky', seed: 3 },
  Venus: { kind: 'venus', seed: 4 },
  Mars: { kind: 'mars', seed: 6 },
  Jupiter: { kind: 'banded', seed: 5, storm: true },
  Saturn: { kind: 'banded', seed: 8 },
  Uranus: { kind: 'ice', seed: 9 },
  Neptune: { kind: 'ice', seed: 10 },
  Moon: { kind: 'moon', seed: 11 },
};

const SUN_LIGHT_INTENSITY = 2.6;
const OBLIQUITY_RAD = (23.4393 * Math.PI) / 180;

export class SolarSystemMeshes {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'solarBodies';
    this.bodies = new Map();

    // Sun
    this.sunMaterial = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uOpacity: { value: 1 } },
      vertexShader: SPHERE_VERT,
      fragmentShader: SUN_FRAG,
    });
    this.sun = new THREE.Mesh(new THREE.SphereGeometry(SOLAR_VIEW_RADII.Sun, 48, 32), this.sunMaterial);
    this.sun.name = 'Sun';
    const coronaTex = createGlowTexture('255,170,70', 256);
    this.corona = new THREE.Sprite(new THREE.SpriteMaterial({ map: coronaTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85 }));
    this.corona.scale.setScalar(SOLAR_VIEW_RADII.Sun * 5.2);
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: coronaTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.25, color: 0xffd9a0 }));
    this.halo.scale.setScalar(SOLAR_VIEW_RADII.Sun * 11);
    this.sunLight = new THREE.PointLight(0xfff1dc, SUN_LIGHT_INTENSITY, 0, 0);
    this.group.add(this.sun, this.corona, this.halo, this.sunLight);

    // Planets
    for (const name of PLANET_NAMES) {
      const r = SOLAR_VIEW_RADII[name];
      let material;
      if (name === 'Earth') {
        material = trackEarthMaterial(createEarthMaterial());
      } else {
        const look = PLANET_LOOK[name];
        material = new THREE.MeshStandardMaterial({
          map: createPlanetTexture(look.kind, PLANET_META[name].colorHex, look.seed, { storm: !!look.storm }),
          roughness: 0.92,
          metalness: 0,
        });
      }
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(r, name === 'Earth' ? 48 : 32, name === 'Earth' ? 32 : 20), material);
      mesh.name = name;
      this.group.add(mesh);
      this.bodies.set(name, mesh);
    }

    // Saturn rings (ecliptic-relative tilt ≈ 26.7°)
    const ringGeo = new THREE.RingGeometry(SOLAR_VIEW_RADII.Saturn * 1.25, SOLAR_VIEW_RADII.Saturn * 2.3, 96, 1);
    const pos = ringGeo.attributes.position;
    const uv = ringGeo.attributes.uv;
    const rIn = SOLAR_VIEW_RADII.Saturn * 1.25;
    const rOut = SOLAR_VIEW_RADII.Saturn * 2.3;
    for (let i = 0; i < pos.count; i++) {
      const rr = Math.hypot(pos.getX(i), pos.getY(i));
      uv.setXY(i, (rr - rIn) / (rOut - rIn), 0.5);
    }
    const ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ map: createRingTexture(), transparent: true, side: THREE.DoubleSide, depthWrite: false, opacity: 0.9 }),
    );
    const ringHolder = new THREE.Group();
    ringHolder.rotation.x = OBLIQUITY_RAD; // undo the solar-group ecliptic flattening for the ring frame
    ring.rotation.x = -Math.PI / 2 + (26.7 * Math.PI) / 180;
    ringHolder.add(ring);
    this.bodies.get('Saturn').add(ringHolder);

    // Moon
    const moon = new THREE.Mesh(
      new THREE.SphereGeometry(SOLAR_VIEW_RADII.Moon, 20, 14),
      new THREE.MeshStandardMaterial({ map: createPlanetTexture('moon', PLANET_META.Moon.colorHex, 11), roughness: 1 }),
    );
    moon.name = 'Moon';
    this.group.add(moon);
    this.bodies.set('Moon', moon);

    // Earth highlight ring (in the ecliptic plane)
    const hlHolder = new THREE.Group();
    hlHolder.rotation.x = OBLIQUITY_RAD;
    this.earthHighlight = new THREE.Mesh(
      new THREE.RingGeometry(SOLAR_VIEW_RADII.Earth * 1.9, SOLAR_VIEW_RADII.Earth * 2.1, 64).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }),
    );
    hlHolder.add(this.earthHighlight);
    this.bodies.get('Earth').add(hlHolder);
    this._earthHighlightHolder = hlHolder;

    this.upgradeTextures();
  }

  async upgradeTextures() {
    const names = ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Moon'];
    await Promise.all(
      names.map(async (n) => {
        const tex = await loadOptionalTexture(`${n.toLowerCase()}.jpg`);
        if (tex) {
          const m = this.bodies.get(n).material;
          m.map?.dispose();
          m.map = tex;
          m.needsUpdate = true;
        }
      }),
    );
    const sunTex = await loadOptionalTexture('sun.jpg');
    if (sunTex) {
      this.sun.material = new THREE.MeshBasicMaterial({ map: sunTex, transparent: true });
      this.sunMaterial.dispose();
    }
  }

  get earthMesh() {
    return this.bodies.get('Earth');
  }

  /**
   * @param {object} state getSolarSystemState(date, { pathSamples: 0 })
   * @param {number} gmstRad
   * @param {THREE.Vector3} sunDirFixed Earth-fixed sun direction (for the Earth shader)
   */
  update(state, gmstRad, sunDirFixed, timeSec, dt) {
    for (const [name, mesh] of this.bodies) {
      const b = state.bodies[name];
      if (!b) continue;
      mesh.position.set(b.positionThree.x, b.positionThree.y, b.positionThree.z);
      if (name !== 'Earth') mesh.rotation.y += dt * (name === 'Jupiter' || name === 'Saturn' ? 0.9 : 0.35);
    }
    const earth = this.earthMesh;
    earth.rotation.y = gmstRad;
    this._earthHighlightHolder.rotation.y = -gmstRad; // keep the ring steady while Earth spins
    earth.material.uniforms.uSunDir.value.copy(sunDirFixed);
    this.earthHighlight.material.opacity = 0.35 + 0.25 * Math.sin(timeSec * 2.4);
    if (this.sunMaterial.uniforms) this.sunMaterial.uniforms.uTime.value = timeSec;
    const flicker = 1 + 0.04 * Math.sin(timeSec * 1.7) + 0.02 * Math.sin(timeSec * 5.3);
    this.corona.scale.setScalar(SOLAR_VIEW_RADII.Sun * 5.2 * flicker);
  }

  setLightIntensity(w) {
    this.sunLight.intensity = SUN_LIGHT_INTENSITY * w;
  }

  dispose() {
    disposeTree(this.group);
    earthMaterials.delete(this.earthMesh.material);
  }
}

// ── ISS ─────────────────────────────────────────────────────────────────────
/** Visual span of the ISS in Earth View (m); exaggerated for readability. */
export const ISS_VISUAL_SPAN_M = 0.022;
/** Normalized size for public/models/iss.glb. */
export const ISS_GLB_SIZE_M = 0.038;

function solarPanelTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 96;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1c3d78';
  ctx.fillRect(0, 0, 32, 96);
  ctx.strokeStyle = '#d9a441';
  ctx.lineWidth = 1;
  for (let y = 0; y <= 96; y += 6) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(32, y);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(16, 0);
  ctx.lineTo(16, 96);
  ctx.stroke();
  ctx.strokeRect(0.5, 0.5, 31, 95);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class ISSModel {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'ISS';
    this.body = this._buildProcedural();
    this.group.add(this.body);

    this.beacon = new THREE.Mesh(
      new THREE.SphereGeometry(0.0007, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xff3344, toneMapped: false, transparent: true }),
    );
    this.beacon.position.set(0, 0.0016, -0.008);
    this.halo = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: createGlowTexture('120,235,255', 128), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55 }),
    );
    this.halo.scale.setScalar(0.03);
    this.group.add(this.beacon, this.halo);
    this.group.visible = false;
    this.upgrade();
  }

  _buildProcedural() {
    const s = ISS_VISUAL_SPAN_M / 0.028; // authored at 0.028 m span
    const g = new THREE.Group();
    const metal = new THREE.MeshStandardMaterial({ color: 0xc9ced6, metalness: 0.75, roughness: 0.35 });
    const module = new THREE.MeshStandardMaterial({ color: 0xe9e6dd, metalness: 0.2, roughness: 0.55 });
    const panel = new THREE.MeshStandardMaterial({
      map: solarPanelTexture(),
      metalness: 0.55,
      roughness: 0.3,
      emissive: 0x0a1a3a,
      side: THREE.DoubleSide,
    });
    const radiator = new THREE.MeshStandardMaterial({ color: 0xf4f4f4, roughness: 0.6, side: THREE.DoubleSide });

    // Integrated truss (cross-track = local X)
    const truss = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.0011, 0.0011), metal);
    g.add(truss);
    // Pressurized modules along velocity (local +Z)
    const cyl = (len, r) => new THREE.CylinderGeometry(r, r, len, 12).rotateX(Math.PI / 2);
    const core = new THREE.Mesh(cyl(0.017, 0.00105), module);
    core.position.set(0, -0.0012, 0.001);
    const node = new THREE.Mesh(cyl(0.006, 0.0011), module);
    node.rotation.y = Math.PI / 2;
    node.position.set(0, -0.0012, 0.004);
    const lab = new THREE.Mesh(cyl(0.004, 0.0009), module);
    lab.rotation.y = Math.PI / 2;
    lab.position.set(0.004, -0.0012, 0.0065);
    g.add(core, node, lab);
    // 4 pairs of solar array wings at the truss ends
    const wingGeo = new THREE.PlaneGeometry(0.0032, 0.0095).rotateX(-Math.PI / 2);
    for (const x of [-0.0132, -0.0098, 0.0098, 0.0132]) {
      for (const z of [-0.0056, 0.0056]) {
        const w = new THREE.Mesh(wingGeo, panel);
        w.position.set(x, 0, z);
        g.add(w);
      }
    }
    // Radiators
    const radGeo = new THREE.PlaneGeometry(0.0022, 0.0042).rotateX(-Math.PI / 2);
    for (const x of [-0.0045, 0.0045]) {
      const r = new THREE.Mesh(radGeo, radiator);
      r.position.set(x, 0.0004, -0.0035);
      r.rotation.z = Math.PI / 2;
      g.add(r);
    }
    g.scale.setScalar(s);
    return g;
  }

  async upgrade() {
    const glb = await loadNormalizedGLB('models/iss.glb', { targetSize: ISS_GLB_SIZE_M, anchorMode: 'center' });
    if (!glb) return; // procedural ISS stays (seamless fallback while loading / if missing)
    this.group.remove(this.body);
    disposeTree(this.body);
    this.body = glb;
    this.group.add(glb);
    this.onUpgrade?.();
  }

  /** Place at the propagated position (Earth View meters), nose along velocity, top radial-out. */
  update(issState, timeSec) {
    const p = issState.positionThree;
    this.group.position.set(p.x, p.y, p.z);
    const v = eciToThree(issState.velocityEciKms);
    _fwd.set(v.x, v.y, v.z).normalize();
    _up.set(p.x, p.y, p.z).normalize();
    _right.crossVectors(_up, _fwd).normalize();
    _up.crossVectors(_fwd, _right);
    _basis.makeBasis(_right, _up, _fwd);
    this.group.quaternion.setFromRotationMatrix(_basis);
    const blink = (timeSec % 1.2) < 0.12;
    this.beacon.material.opacity = blink ? 1 : 0.12;
    this.halo.material.opacity = 0.45 + 0.15 * Math.sin(timeSec * 2.2);
    this.group.visible = true;
  }

  dispose() {
    disposeTree(this.group);
  }
}

const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _right = new THREE.Vector3();
const _basis = new THREE.Matrix4();

// ── Pad View horizon patch ─────────────────────────────────────────────────
export const PAD_ZOOM = 14;
const PAD_CAP_DEG = 7;
const PAD_FEATHER_DEG = 3.5;

/**
 * Curved horizon patch of the Earth around a launch site, shown at PAD_ZOOM × the Earth View scale.
 * The frame is Earth-fixed and oriented so the site's local up = +Y and local north = −Z.
 */
export class PadHorizon {
  constructor() {
    this.group = new THREE.Group();
    this.group.name = 'padView';
    this.frame = new THREE.Group(); // Earth-fixed frame, scaled by PAD_ZOOM
    this.group.add(this.frame);
    this.anchor = new THREE.Group(); // launch pad origin (Part 4 mounts the rocket here), unscaled
    this.anchor.name = 'padAnchor';
    this.group.add(this.anchor);
    this.cap = null;
    this.material = null;

    // Launch pad marker (unscaled, meters)
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x22e6ff, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    this.padRing = new THREE.Mesh(new THREE.RingGeometry(0.032, 0.036, 64).rotateX(-Math.PI / 2), ringMat);
    this.padRing.position.y = 0.0015;
    const deck = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.03, 0.004, 32),
      new THREE.MeshStandardMaterial({ color: 0x6d7178, roughness: 0.85, metalness: 0.1, transparent: true }),
    );
    deck.position.y = 0.002;
    this.anchor.add(deck, this.padRing);
    this.light = new THREE.DirectionalLight(0xfff3e0, 0);
    this.group.add(this.light, this.light.target);
    this.siteId = null;
  }

  /** Rebuild for a site. Earth-fixed basis: e = east, u = up, −n = south (Three +Z points toward the user). */
  setSite(siteId) {
    if (this.siteId === siteId) return;
    this.siteId = siteId;
    const site = LAUNCH_SITES[siteId];
    if (this.cap) {
      this.frame.remove(this.cap);
      this.cap.geometry.dispose();
      this.material.dispose();
      earthMaterials.delete(this.material);
    }
    const enu = getLocalENUInEci(site.lat, site.lon, 0); // gmst = 0 → Earth-fixed
    const e = toV3(eciToThree(enu.east));
    const n = toV3(eciToThree(enu.north));
    const u = toV3(eciToThree(enu.up));
    this.siteUpLocal = u.clone();
    _basis.makeBasis(e, u, n.clone().negate());
    this.alignQuat = new THREE.Quaternion().setFromRotationMatrix(_basis).invert(); // maps site up → +Y
    this.frame.quaternion.copy(this.alignQuat);
    this.frame.scale.setScalar(PAD_ZOOM);
    this.frame.position.set(0, -EARTH_GLOBE_RADIUS_M * PAD_ZOOM, 0);

    // Partial sphere around the site with absolute equirectangular UVs
    const span = PAD_CAP_DEG + 1;
    const latS = Math.max(-89, site.lat - span);
    const latN = Math.min(89, site.lat + span);
    const lonSpan = span / Math.max(0.2, Math.cos((site.lat * Math.PI) / 180));
    const phiStart = Math.PI + ((site.lon - lonSpan) * Math.PI) / 180;
    const phiLength = ((2 * lonSpan) * Math.PI) / 180;
    const thetaStart = ((90 - latN) * Math.PI) / 180;
    const thetaLength = ((latN - latS) * Math.PI) / 180;
    const geo = new THREE.SphereGeometry(EARTH_GLOBE_RADIUS_M, 96, 64, phiStart, phiLength, thetaStart, thetaLength);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, (phiStart + uv.getX(i) * phiLength) / (2 * Math.PI), 1 - (thetaStart + (1 - uv.getY(i)) * thetaLength) / Math.PI);
    }
    const capCos = Math.cos((PAD_CAP_DEG * Math.PI) / 180);
    this.material = trackEarthMaterial(
      createEarthMaterial({ capDir: u, capCos, capFeather: Math.cos(((PAD_CAP_DEG - PAD_FEATHER_DEG) * Math.PI) / 180) - capCos }),
    );
    this.material.transparent = true;
    this.cap = new THREE.Mesh(geo, this.material);
    this.cap.name = `padHorizon:${siteId}`;
    this.frame.add(this.cap);
    this.onRebuild?.();
  }

  /** sunDirFixed: Earth-fixed sun direction (shared with the globe). */
  update(sunDirFixed, timeSec) {
    if (!this.material) return;
    this.material.uniforms.uSunDir.value.copy(sunDirFixed);
    this.light.position.copy(sunDirFixed).applyQuaternion(this.alignQuat).multiplyScalar(2);
    this.padRing.material.opacity = 0.55 + 0.3 * Math.sin(timeSec * 3);
  }

  dispose() {
    disposeTree(this.group);
    if (this.material) earthMaterials.delete(this.material);
  }
}

const toV3 = (v) => new THREE.Vector3(v.x, v.y, v.z);

/** Dispose geometries, materials and textures under a node. */
export function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose?.();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose();
      if (m.uniforms) for (const u of Object.values(m.uniforms)) if (u.value?.isTexture && u.value !== earthTextures?.mask && u.value !== earthTextures?.night) u.value.dispose();
      m.dispose();
    }
  });
  root.removeFromParent();
}
