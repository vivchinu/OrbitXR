// Middle-finger pinch moves the scene (worldGroup):
//   1 hand (left OR right): translate by the hand's world delta (lightly smoothed).
//   2 hands: translate by the midpoint delta + scale by hand distance (about the midpoint), and step
//            SOLAR ⇄ EARTH ⇄ PAD when the spread crosses thresholds.
// Index pinch is NOT used here (reserved for slingshot aim + poke). Desktop: zoomIn / zoomOut.

import * as THREE from 'three';
import { AppState } from '../scene/SceneManager.js';

const VIEWS = [AppState.SOLAR_VIEW, AppState.EARTH_VIEW, AppState.PAD_VIEW];
export const SCALE_MIN = 0.25;
export const SCALE_MAX = 3.5;
const SMOOTH = 0.45; // fraction of the remaining offset applied per frame
const VIEW_IN_RATIO = 1.7;
const VIEW_OUT_RATIO = 0.6;

const _t = new THREE.Vector3();
const _mid = new THREE.Vector3();

const finite = (v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);

export class ZoomController {
  constructor({ sceneManager, placer }) {
    this.sm = sceneManager;
    this.placer = placer;
    this.two = null;
    this.one = null;
  }

  _step(dir) {
    const i = VIEWS.indexOf(this.sm.state);
    if (i < 0) return false;
    const j = Math.max(0, Math.min(VIEWS.length - 1, i + dir));
    if (j === i) return false;
    return this.sm.goToView(VIEWS[j]);
  }

  zoomIn() {
    return this._step(1);
  }

  zoomOut() {
    return this._step(-1);
  }

  /** Middle-pinch move/scale. Returns true while a middle-pinch gesture is active. */
  update(hs) {
    const wg = this.sm.worldGroup;
    const L = hs.left;
    const R = hs.right;
    const lm = L.tracked && L.middlePinch;
    const rm = R.tracked && R.middlePinch;

    if (lm && rm) {
      this.one = null;
      _mid.addVectors(L.middleTipPos, R.middleTipPos).multiplyScalar(0.5);
      const d = Math.max(1e-3, L.middleTipPos.distanceTo(R.middleTipPos));
      if (!this.two) {
        this.placer?.releaseAnchor?.();
        this.two = { mid0: _mid.clone(), d0: d, dView: d, pos0: wg.position.clone(), s0: wg.scale.x };
      }
      const g = this.two;
      const s = THREE.MathUtils.clamp(g.s0 * (d / g.d0), SCALE_MIN, SCALE_MAX);
      // keep the point under the hands fixed while scaling
      _t.copy(g.pos0).sub(g.mid0).multiplyScalar(s / g.s0).add(_mid);
      if (finite(_t) && Number.isFinite(s)) {
        wg.position.lerp(_t, SMOOTH);
        wg.scale.setScalar(THREE.MathUtils.lerp(wg.scale.x, s, SMOOTH));
      }
      const r = d / g.dView;
      if (r > VIEW_IN_RATIO) {
        this.zoomIn();
        g.dView = d;
      } else if (r < VIEW_OUT_RATIO) {
        this.zoomOut();
        g.dView = d;
      }
      return true;
    }
    this.two = null;

    const h = rm ? R : lm ? L : null;
    if (h) {
      if (!this.one || this.one.hand !== h.handedness) {
        this.placer?.releaseAnchor?.();
        this.one = { hand: h.handedness, p0: h.middleTipPos.clone(), pos0: wg.position.clone() };
      }
      _t.copy(h.middleTipPos).sub(this.one.p0).add(this.one.pos0);
      if (finite(_t)) wg.position.lerp(_t, SMOOTH);
      return true;
    }
    this.one = null;
    return false;
  }
}
