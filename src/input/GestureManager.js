// Priority router for XR hand/controller input:
//   AIMING lock (slingshot) > PokeInteractor > ZoomController > SlingshotAim start > empty-space grab.
// Also drives the left palm-up wrist menu and placement while PLACING.

import { AppState } from '../scene/SceneManager.js';

export class GestureManager {
  constructor({ hands, poke, zoom, slingshot, sceneManager, wristMenu, placer }) {
    Object.assign(this, { hands, poke, zoom, slingshot, sceneManager, wristMenu, placer });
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
    if (this.poke.updateHands(hs)) return;
    if (this.zoom.update(hs)) return;
    for (const h of [hs.right, hs.left]) {
      if (h.tracked && h.indexPinchStarted && this.slingshot.tryStartFromHand(h)) return;
    }
    this.zoom.updateGrab(hs);
  }
}
