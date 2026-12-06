// Priority router for XR hand/controller input:
//   AIMING lock (slingshot) > console drag > PokeInteractor (index fingertip) >
//   middle-pinch move/scale (ZoomController) > index-pinch slingshot start.
// Index pinch is reserved for aiming (and grabbing the console bar); middle pinch moves the scene,
// so moving the scene can never fire a launch or press a button.

import * as THREE from 'three';
import { AppState } from '../scene/SceneManager.js';

const _off = new THREE.Vector3();

export class GestureManager {
  constructor({ hands, poke, zoom, slingshot, sceneManager, wristMenu, placer, controlConsole, camera }) {
    Object.assign(this, { hands, poke, zoom, slingshot, sceneManager, wristMenu, placer, controlConsole, camera });
    this.consoleDrag = null;
  }

  _updateConsoleDrag(hs) {
    const c = this.controlConsole;
    if (!c) return false;
    if (this.consoleDrag) {
      const h = hs[this.consoleDrag.hand];
      if (!h.tracked || !(h.indexPinch || h.middlePinch)) {
        c.faceCamera(this.camera);
        this.consoleDrag = null;
        return true;
      }
      c.group.position.copy(h[this.consoleDrag.tip]).add(this.consoleDrag.offset);
      return true;
    }
    if (!c.visible) return false;
    for (const h of [hs.right, hs.left]) {
      if (!h.tracked) continue;
      const tip = h.indexPinchStarted ? 'indexTipPos' : h.middlePinchStarted ? 'middleTipPos' : null;
      if (tip && c.isGrabPoint(h[tip])) {
        _off.copy(c.group.position).sub(h[tip]);
        this.consoleDrag = { hand: h.handedness, tip, offset: _off.clone() };
        return true;
      }
    }
    return false;
  }

  update(frame, now) {
    const hs = this.hands.getHandState();
    this.wristMenu?.updateFromHand(hs.left, now);

    if (this.sceneManager.state === AppState.PLACING) {
      if (hs.left.indexPinchStarted || hs.right.indexPinchStarted) this.placer.place(frame);
      return;
    }
    if (this.slingshot.active) {
      this.slingshot.updateHands(hs);
      return;
    }
    if (this._updateConsoleDrag(hs)) return;
    if (this.poke.updateHands(hs)) return;
    if (this.zoom.update(hs)) return;
    for (const h of [hs.right, hs.left]) {
      if (h.tracked && h.indexPinchStarted && this.slingshot.tryStartFromHand(h)) return;
    }
  }
}
