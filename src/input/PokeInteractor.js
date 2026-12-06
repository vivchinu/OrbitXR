// Poke routing: index fingertip collision (XR hands), controller ray, desktop click → panels & objects.
// 300 ms global debounce; press is edge-triggered on entering a target.

import * as THREE from 'three';

export const POKE_DEBOUNCE_MS = 300;
const PANEL_FRONT_M = 0.012;
const PANEL_BACK_M = -0.02;

const _local = new THREE.Vector3();
const _wp = new THREE.Vector3();
const _ws = new THREE.Vector3();
const _uv = new THREE.Vector2();

function isVisible(o) {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
}

export class PokeInteractor {
  constructor({ audio } = {}) {
    this.audio = audio;
    this.targets = [];
    this.raycaster = new THREE.Raycaster();
    this.lastPress = -1e9;
    this.inside = { left: null, right: null };
  }

  addPanel(panel) {
    this.targets.push({ kind: 'panel', panel, object: panel.mesh });
    return panel;
  }

  /** Any Object3D (planet, pin, ISS) with a local-space poke radius. */
  addObject(object, onPress, radius = 0.02) {
    this.targets.push({ kind: 'object', object, onPress, radius });
  }

  remove(object) {
    this.targets = this.targets.filter((t) => t.object !== object);
  }

  _fire(t, uv, point) {
    const now = performance.now();
    if (now - this.lastPress < POKE_DEBOUNCE_MS) return false;
    if (t.kind === 'panel') {
      const btn = t.panel.hit(uv);
      if (!btn) return false;
      this.lastPress = now;
      this.audio?.click();
      t.panel.press(btn);
      return true;
    }
    this.lastPress = now;
    this.audio?.click();
    t.onPress(point);
    return true;
  }

  _tipHit(tip) {
    for (const t of this.targets) {
      if (!isVisible(t.object)) continue;
      if (t.kind === 'panel') {
        _local.copy(tip);
        t.object.worldToLocal(_local);
        const p = t.panel;
        if (Math.abs(_local.x) <= p.width / 2 && Math.abs(_local.y) <= p.height / 2 && _local.z <= PANEL_FRONT_M && _local.z >= PANEL_BACK_M) {
          _uv.set(_local.x / p.width + 0.5, _local.y / p.height + 0.5);
          return { t, uv: _uv };
        }
      } else {
        t.object.getWorldPosition(_wp);
        t.object.getWorldScale(_ws);
        if (_wp.distanceTo(tip) < t.radius * Math.max(_ws.x, 0.2)) return { t, uv: null };
      }
    }
    return null;
  }

  /** XR: fingertip pokes (hands) and select-ray pokes (controllers). Returns true if input was consumed. */
  updateHands(hs) {
    let consumed = false;
    for (const key of ['left', 'right']) {
      const h = hs[key];
      if (!h.tracked) {
        this.inside[key] = null;
        continue;
      }
      if (h.source === 'hand') {
        const hit = this._tipHit(h.indexTipPos);
        const obj = hit?.t.object ?? null;
        if (hit && this.inside[key] !== obj) this._fire(hit.t, hit.uv, h.indexTipPos);
        this.inside[key] = obj;
        if (hit) consumed = true;
      } else if (h.source === 'controller' && h.indexPinchStarted) {
        this.raycaster.ray.origin.copy(h.rayOrigin);
        this.raycaster.ray.direction.copy(h.rayDirection);
        if (this._raycast()) consumed = true;
      }
    }
    return consumed;
  }

  /** Desktop click: ndc in [-1, 1]. */
  raycastFromCamera(ndc, camera) {
    this.raycaster.setFromCamera(ndc, camera);
    return this._raycast();
  }

  /** Nearest hit along the current ray among panels (mesh) and objects (sphere radius). */
  _raycast() {
    const ray = this.raycaster.ray;
    let best = null;
    for (const t of this.targets) {
      if (!isVisible(t.object)) continue;
      if (t.kind === 'panel') {
        const hits = this.raycaster.intersectObject(t.object, false);
        if (hits.length && (!best || hits[0].distance < best.d) && t.panel.hit(hits[0].uv)) best = { t, d: hits[0].distance, uv: hits[0].uv.clone(), point: hits[0].point };
      } else {
        t.object.getWorldPosition(_wp);
        t.object.getWorldScale(_ws);
        const r = t.radius * Math.max(_ws.x, 0.2);
        if (ray.distanceSqToPoint(_wp) < r * r) {
          const d = ray.origin.distanceTo(_wp);
          if (!best || d < best.d) best = { t, d, uv: null, point: _wp.clone() };
        }
      }
    }
    return best ? this._fire(best.t, best.uv, best.point) : false;
  }
}
