// Normalized GLB loading + PBR environment lighting for AR passthrough.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const BASE = (import.meta.env?.BASE_URL ?? '/').replace(/\/?$/, '/');
const existsCache = new Map();

/** HEAD-probe a public asset (cached). Vite's SPA fallback serves index.html for misses, so check type. */
export function assetExists(path, typePrefixes) {
  const url = BASE + path.replace(/^\//, '');
  if (!existsCache.has(url)) {
    existsCache.set(
      url,
      fetch(url, { method: 'HEAD', cache: 'no-cache' })
        .then((r) => {
          const type = (r.headers.get('content-type') || '').toLowerCase();
          return r.ok && !type.includes('text/html') && (!typePrefixes || typePrefixes.some((p) => type.startsWith(p)));
        })
        .catch(() => false),
    );
  }
  return existsCache.get(url).then((ok) => (ok ? url : null));
}

const loader = new GLTFLoader();

/**
 * Load a GLB from public/ (e.g. 'models/iss.glb'), scale its largest dimension to `targetSize` (m)
 * and anchor it: 'center' → bounding-box centre at origin, 'bottom' → base centred on origin.
 * Returns a wrapper Group, or null if the file is missing / fails (silent; procedural fallback).
 */
export async function loadNormalizedGLB(path, { targetSize = 0.1, anchorMode = 'center' } = {}) {
  const url = await assetExists(path, ['model/', 'application/octet-stream', 'application/gltf']);
  if (!url) {
    console.info(`[assets] ${path} missing → procedural`);
    return null;
  }
  try {
    const gltf = await loader.loadAsync(url);
    const root = gltf.scene;
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const s = targetSize / (Math.max(size.x, size.y, size.z) || 1);
    root.scale.multiplyScalar(s);
    root.updateMatrixWorld(true);
    box.setFromObject(root);
    const c = box.getCenter(new THREE.Vector3());
    if (anchorMode === 'bottom') root.position.set(-c.x, -box.min.y, -c.z);
    else root.position.sub(c);
    root.traverse((o) => {
      if (o.isMesh && o.material) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if ('envMapIntensity' in m) m.envMapIntensity = 1.25;
        }
      }
    });
    const wrapper = new THREE.Group();
    wrapper.name = `glb:${path}`;
    wrapper.add(root);
    return wrapper;
  } catch (err) {
    console.info(`[assets] ${path} failed to load (${err.message}) → procedural`);
    return null;
  }
}

/** RoomEnvironment PMREM + hemisphere fill: bright, crisp PBR in passthrough. */
export function setupEnvironment(renderer, scene) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environment = env;
  scene.environmentIntensity = 0.9;
  const hemi = new THREE.HemisphereLight(0xe3eeff, 0x2a2219, 0.75);
  hemi.name = 'hemiFill';
  scene.add(hemi);
  return { env, hemi };
}
