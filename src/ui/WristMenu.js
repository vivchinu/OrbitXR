// Left palm-up wrist menu (Reset Scene / Recenter AR / Toggle Hints) + onboarding hint strip.

import * as THREE from 'three';
import { Panel, UI } from './Panel.js';

const _p = new THREE.Vector3();
const _c = new THREE.Vector3();

export class WristMenu extends Panel {
  constructor({ scene, camera, onReset, onRecenter, onToggleHints, onToggleUI, onToggleMission }) {
    super({ width: 0.12, height: 0.115, name: 'wristMenu' });
    this.camera = camera;
    const bw = this.wmm - 8;
    this.addButton({ id: 'reset', label: '⟲ Reset Scene', x: 4, y: 12, w: bw, h: 17, size: 0.36, onPress: () => onReset?.() });
    this.addButton({ id: 'recenter', label: '⌖ Recenter AR', x: 4, y: 32, w: bw, h: 17, size: 0.36, onPress: () => onRecenter?.() });
    this.addButton({ id: 'hints', label: '💡 Toggle Hints', x: 4, y: 52, w: bw, h: 17, size: 0.36, onPress: () => onToggleHints?.() });
    this.addButton({ id: 'ui', label: '▣ Show / Hide UI', x: 4, y: 72, w: bw, h: 17, size: 0.36, onPress: () => onToggleUI?.() });
    this.addButton({ id: 'mission', label: '🛰 Mission Report', x: 4, y: 92, w: bw, h: 17, size: 0.36, onPress: () => onToggleMission?.() });
    scene.add(this.group);
    this.visible = false;
    this.pinned = false; // desktop: shown at a fixed spot via the M key / HUD button
    this.hideAt = 0;
  }

  drawContent(ctx) {
    this.text(ctx, 'MENU', 5, 8, { size: 3.6, color: UI.dim, weight: 700 });
  }

  /** Desktop fallback: toggle at a fixed world pose. */
  togglePinned(worldPos) {
    this.pinned = !this.pinned;
    this.visible = this.pinned;
    if (this.pinned) {
      this.group.position.copy(worldPos);
      this.camera.getWorldPosition(_c);
      this.group.lookAt(_c);
    }
  }

  /** XR: follow the left palm while palm-up (short grace period so pokes can land). */
  updateFromHand(left, now) {
    if (this.pinned) return;
    if (left?.tracked && left.source === 'hand' && left.palmUp) {
      _p.copy(left.palmPos).addScaledVector(left.palmNormal, 0.09);
      this.group.position.lerp(_p, this.visible ? 0.35 : 1);
      this.camera.getWorldPosition(_c);
      this.group.lookAt(_c);
      this.visible = true;
      this.hideAt = now + 700;
    } else if (this.visible && now > this.hideAt) {
      this.visible = false;
    }
  }
}

const HINTS = {
  PLACING: 'Pinch (or click) the glowing reticle to place the solar system on your table',
  SOLAR_VIEW: 'Middle-pinch & spread two hands (or press 2) to zoom into Earth · poke a planet for info',
  EARTH_VIEW: 'Pick a launch site (poke a pin or the site strip), then middle-pinch up / press 3 for the Pad',
  PAD_VIEW: 'Pinch & pull the rocket back to aim (desktop: drag the rocket) — release to launch',
  AIMING: 'Aim through the green notch · pull distance sets altitude (aim for 380–440 km)',
  LAUNCHING: 'Liftoff! Gravity turn in progress…',
  EVALUATING: 'Orbit insertion — checking plane, inclination, altitude and phasing…',
  SUCCESS: 'Docked! Retry from another site, or go back to Earth',
  FAIL: 'Missed — scrub 3600× until the Window Meter turns GREEN, then launch again',
};

export class HintStrip extends Panel {
  constructor() {
    super({ width: 0.46, height: 0.026, name: 'hintStrip' });
    this.state = 'PLACING';
    this.enabled = true;
  }

  setState(state) {
    if (state !== this.state) {
      this.state = state;
      this.dirty = true;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    this.visible = this.enabled;
  }

  drawContent(ctx) {
    this.text(ctx, '●', 7, this.hmm / 2 + 0.3, { size: 4, color: UI.cyan, baseline: 'middle', align: 'center' });
    this.text(ctx, HINTS[this.state] ?? '', 13, this.hmm / 2 + 0.3, { size: 4.6, weight: 600, baseline: 'middle' });
  }
}
