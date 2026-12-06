// View zoom (SOLAR ⇄ EARTH ⇄ PAD) by 2-hand middle-pinch spread or 1-hand middle-pinch vertical drag,
// plus empty-space index pinch-drag to move (1 hand) / rotate (2 hands) the scene. Desktop: zoomIn/zoomOut.

import * as THREE from 'three';
import { AppState } from '../scene/SceneManager.js';

const VIEWS = [AppState.SOLAR_VIEW, AppState.EARTH_VIEW, AppState.PAD_VIEW];
const SPREAD_IN = 1.3;
const SPREAD_OUT = 0.77;
const LIFT_M = 0.07;

const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _Y = new THREE.Vector3(0, 1, 0);

export class ZoomController {
  constructor({ sceneManager, placer }) {
    this.sm = sceneManager;
    this.placer = placer;
    this.two = null;
    this.one = null;
    this.grab = null;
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

  /** Middle-pinch zoom. Returns true while a zoom gesture is active. */
  update(hs) {
    const L = hs.left;
    const R = hs.right;
    if (L.tracked && R.tracked && L.middlePinch && R.middlePinch) {
      this.one = null;
      const d = L.middleTipPos.distanceTo(R.middleTipPos);
      if (!this.two) this.two = { d0: d };
      const ratio = d / Math.max(1e-3, this.two.d0);
      if (ratio > SPREAD_IN) {
        this.zoomIn();
        this.two.d0 = d;
      } else if (ratio < SPREAD_OUT) {
        this.zoomOut();
        this.two.d0 = d;
      }
      return true;
    }
    this.two = null;
    const h = R.tracked && R.middlePinch ? R : L.tracked && L.middlePinch ? L : null;
    if (h) {
      if (!this.one || this.one.hand !== h.handedness) this.one = { hand: h.handedness, y0: h.middleTipPos.y };
      const dy = h.middleTipPos.y - this.one.y0;
      if (dy > LIFT_M) {
        this.zoomIn();
        this.one.y0 = h.middleTipPos.y;
      } else if (dy < -LIFT_M) {
        this.zoomOut();
        this.one.y0 = h.middleTipPos.y;
      }
      return true;
    }
    this.one = null;
    return false;
  }

  /** Empty-space index pinch-drag: 1 hand translates, 2 hands rotate (yaw) about their midpoint. */
  updateGrab(hs) {
    const wg = this.sm.worldGroup;
    const L = hs.left;
    const R = hs.right;
    const both = L.tracked && R.tracked && L.indexPinch && R.indexPinch;
    const startedAny = L.indexPinchStarted || R.indexPinchStarted;
    if (!this.grab && startedAny) {
      this.placer?.releaseAnchor?.();
      this.grab = this._begin(hs, both);
    } else if (this.grab && both !== this.grab.both && (L.indexPinch || R.indexPinch)) {
      this.grab = this._begin(hs, both); // re-base when the second hand joins/leaves
    }
    if (!this.grab) return false;
    if (!L.indexPinch && !R.indexPinch) {
      this.grab = null;
      return false;
    }
    if (this.grab.both) {
      _d.subVectors(R.indexTipPos, L.indexTipPos);
      const a = Math.atan2(_d.x, _d.z);
      _q.setFromAxisAngle(_Y, a - this.grab.a0);
      wg.quaternion.copy(this.grab.q0).premultiply(_q);
      _d.copy(this.grab.p0).sub(this.grab.mid0).applyQuaternion(_q).add(this.grab.mid0);
      wg.position.copy(_d);
    } else {
      const h = this.grab.hand === 'left' ? L : R;
      wg.position.copy(this.grab.p0).add(_d.subVectors(h.indexTipPos, this.grab.h0));
    }
    return true;
  }

  _begin(hs, both) {
    const wg = this.sm.worldGroup;
    const g = { both, p0: wg.position.clone(), q0: wg.quaternion.clone() };
    if (both) {
      _d.subVectors(hs.right.indexTipPos, hs.left.indexTipPos);
      g.a0 = Math.atan2(_d.x, _d.z);
      g.mid0 = hs.left.indexTipPos.clone().add(hs.right.indexTipPos).multiplyScalar(0.5);
    } else {
      const h = hs.right.indexPinch ? hs.right : hs.left;
      g.hand = h.handedness;
      g.h0 = h.indexTipPos.clone();
    }
    return g;
  }
}
