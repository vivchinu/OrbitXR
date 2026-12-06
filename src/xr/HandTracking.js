// LaunchWindow XR — HandTracking
// Manual XRHand joint-distance pinch detection with hysteresis (CLAUDE.md §4),
// controller select/squeeze fallback, and lightweight instanced debug visuals.
// No per-frame allocation: all scratch objects live at module scope.

import * as THREE from 'three';

export const PINCH_ENGAGE_M = 0.022;
export const PINCH_RELEASE_M = 0.038;
export const PALM_UP_DOT = 0.72;

// XRHand joint names (WebXR Hand Input spec order), 25 per hand.
const JOINT_NAMES = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];
const JOINT_COUNT = JOINT_NAMES.length; // 25

const RAY_LENGTH_M = 0.6;
const SPHERE_RADIUS_M = 0.004;
const RING_RADIUS_M = 0.009;
const RING_TUBE_M = 0.0012;

// Ring colors are premultiplied by intended opacity (additive blending: color*opacity is what is added).
const COLOR_IDLE = new THREE.Color(1, 1, 1).multiplyScalar(0.5);
const COLOR_INDEX = new THREE.Color(0x22e6ff);
const COLOR_MIDDLE = new THREE.Color(0xa66bff);

// ---- module-level scratch (no allocation in update) ----
const _v0 = new THREE.Vector3();
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q0 = new THREE.Quaternion();
const _m0 = new THREE.Matrix4();
const _zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
const _one = new THREE.Vector3(1, 1, 1);
const _up = new THREE.Vector3(0, 1, 0);

function makeSnapshot(handedness) {
  return {
    handedness,
    source: 'none',
    tracked: false,
    wristPos: new THREE.Vector3(),
    palmPos: new THREE.Vector3(),
    thumbTipPos: new THREE.Vector3(),
    indexTipPos: new THREE.Vector3(),
    middleTipPos: new THREE.Vector3(),
    palmNormal: new THREE.Vector3(0, 1, 0),
    palmUp: false,
    indexPinch: false,
    middlePinch: false,
    indexPinchStarted: false,
    indexPinchEnded: false,
    middlePinchStarted: false,
    middlePinchEnded: false,
    indexPinchDistance: Infinity,
    middlePinchDistance: Infinity,
    rayOrigin: new THREE.Vector3(),
    rayDirection: new THREE.Vector3(0, 0, -1),
  };
}

function validJoint(hand, name) {
  const j = hand.joints[name];
  return j !== undefined && j.visible ? j : null;
}

export class HandTracking {
  constructor({ renderer, scene }) {
    this.renderer = renderer;
    this.scene = scene;
    this._visible = true;

    this._state = { left: makeSnapshot('left'), right: makeSnapshot('right') };

    // ---- shared debug resources (created once) ----
    this._rayGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0, -RAY_LENGTH_M),
    ]);
    this._rayMaterial = new THREE.LineBasicMaterial({
      color: 0x22e6ff,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });

    // Per-index XR slots. Handedness comes from the 'connected' event, never from the index.
    this._slots = [];
    for (let i = 0; i < 2; i++) {
      const hand = renderer.xr.getHand(i);
      const controller = renderer.xr.getController(i);
      scene.add(hand);
      scene.add(controller);

      const ray = new THREE.Line(this._rayGeometry, this._rayMaterial);
      ray.name = 'HandTracking.ray';
      ray.visible = false;
      ray.frustumCulled = false;
      controller.add(ray);

      const slot = {
        index: i,
        hand,
        controller,
        ray,
        connected: false,
        handedness: null, // 'left' | 'right' | null
        source: 'none',   // 'hand' | 'controller' | 'none'
        selectPressed: false,
        selectStartPending: false,
        selectEndPending: false,
        squeezePressed: false,
        squeezeStartPending: false,
        squeezeEndPending: false,
        listeners: null,
      };

      const onConnected = (event) => {
        const data = event.data;
        if (!data) return;
        slot.connected = true;
        slot.handedness = data.handedness === 'left' || data.handedness === 'right' ? data.handedness : null;
        slot.source = data.hand ? 'hand' : 'controller';
        this._resetButtons(slot);
      };
      const onDisconnected = () => {
        slot.connected = false;
        slot.handedness = null;
        slot.source = 'none';
        this._resetButtons(slot);
      };
      const onSelectStart = () => {
        if (slot.source !== 'controller') return;
        slot.selectPressed = true;
        slot.selectStartPending = true;
      };
      const onSelectEnd = () => {
        if (slot.source !== 'controller') return;
        if (slot.selectPressed) slot.selectEndPending = true;
        slot.selectPressed = false;
      };
      const onSqueezeStart = () => {
        if (slot.source !== 'controller') return;
        slot.squeezePressed = true;
        slot.squeezeStartPending = true;
      };
      const onSqueezeEnd = () => {
        if (slot.source !== 'controller') return;
        if (slot.squeezePressed) slot.squeezeEndPending = true;
        slot.squeezePressed = false;
      };

      // three dispatches connection events on targetRay, grip and hand groups alike;
      // listen on the controller (targetRay) only to avoid double handling.
      controller.addEventListener('connected', onConnected);
      controller.addEventListener('disconnected', onDisconnected);
      controller.addEventListener('selectstart', onSelectStart);
      controller.addEventListener('selectend', onSelectEnd);
      controller.addEventListener('squeezestart', onSqueezeStart);
      controller.addEventListener('squeezeend', onSqueezeEnd);
      slot.listeners = { onConnected, onDisconnected, onSelectStart, onSelectEnd, onSqueezeStart, onSqueezeEnd };

      this._slots.push(slot);
    }

    // ---- debug visuals ----
    this._debugGroup = new THREE.Group();
    this._debugGroup.name = 'HandTracking.debug';
    scene.add(this._debugGroup);

    // 25 joints x 2 hands in one InstancedMesh (instances 0..24 = left, 25..49 = right).
    this._jointGeometry = new THREE.SphereGeometry(SPHERE_RADIUS_M, 8, 6);
    this._jointMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });
    this._jointMesh = new THREE.InstancedMesh(this._jointGeometry, this._jointMaterial, JOINT_COUNT * 2);
    this._jointMesh.name = 'HandTracking.joints';
    this._jointMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._jointMesh.frustumCulled = false;
    for (let i = 0; i < JOINT_COUNT * 2; i++) this._jointMesh.setMatrixAt(i, _zeroMatrix);
    this._jointMesh.instanceMatrix.needsUpdate = true;
    this._debugGroup.add(this._jointMesh);

    // Fingertip rings: one InstancedMesh, 4 instances: left-index, left-middle, right-index, right-middle.
    this._ringGeometry = new THREE.TorusGeometry(RING_RADIUS_M, RING_TUBE_M, 6, 20);
    this._ringMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this._ringMesh = new THREE.InstancedMesh(this._ringGeometry, this._ringMaterial, 4);
    this._ringMesh.name = 'HandTracking.rings';
    this._ringMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._ringMesh.frustumCulled = false;
    for (let i = 0; i < 4; i++) {
      this._ringMesh.setMatrixAt(i, _zeroMatrix);
      this._ringMesh.setColorAt(i, COLOR_IDLE);
    }
    this._ringMesh.instanceMatrix.needsUpdate = true;
    if (this._ringMesh.instanceColor) this._ringMesh.instanceColor.needsUpdate = true;
    this._debugGroup.add(this._ringMesh);
  }

  _resetButtons(slot) {
    slot.selectPressed = false;
    slot.selectStartPending = false;
    slot.selectEndPending = false;
    slot.squeezePressed = false;
    slot.squeezeStartPending = false;
    slot.squeezeEndPending = false;
  }

  _findSlot(handedness) {
    for (let i = 0; i < this._slots.length; i++) {
      const s = this._slots[i];
      if (s.connected && s.handedness === handedness) return s;
    }
    return null;
  }

  update(frame) {
    const inXR = frame !== undefined && frame !== null;
    this._updateHand(this._state.left, inXR ? this._findSlot('left') : null, 0);
    this._updateHand(this._state.right, inXR ? this._findSlot('right') : null, 1);

    // Controller rays: visible only for controller sources while debug visuals are on.
    for (let i = 0; i < this._slots.length; i++) {
      const s = this._slots[i];
      s.ray.visible = inXR && this._visible && s.connected && s.source === 'controller' && s.controller.visible;
    }

    this._jointMesh.instanceMatrix.needsUpdate = true;
    this._ringMesh.instanceMatrix.needsUpdate = true;
    if (this._ringMesh.instanceColor) this._ringMesh.instanceColor.needsUpdate = true;
  }

  _updateHand(snap, slot, handIdx) {
    const wasIndex = snap.indexPinch;
    const wasMiddle = snap.middlePinch;

    // Edge flags are valid only for the frame in which they occur.
    snap.indexPinchStarted = false;
    snap.indexPinchEnded = false;
    snap.middlePinchStarted = false;
    snap.middlePinchEnded = false;

    let tracked = false;

    if (slot !== null && slot.source === 'hand') {
      tracked = this._updateFromHand(snap, slot, handIdx);
      if (tracked) {
        snap.source = 'hand';
        // Hysteresis: engage < ENGAGE, release > RELEASE, otherwise hold.
        let idx = wasIndex;
        if (snap.indexPinchDistance < PINCH_ENGAGE_M) idx = true;
        else if (snap.indexPinchDistance > PINCH_RELEASE_M) idx = false;
        let mid = wasMiddle;
        if (snap.middlePinchDistance < PINCH_ENGAGE_M) mid = true;
        else if (snap.middlePinchDistance > PINCH_RELEASE_M) mid = false;
        snap.indexPinch = idx;
        snap.middlePinch = mid;
        snap.indexPinchStarted = idx && !wasIndex;
        snap.indexPinchEnded = !idx && wasIndex;
        snap.middlePinchStarted = mid && !wasMiddle;
        snap.middlePinchEnded = !mid && wasMiddle;
      }
    } else if (slot !== null && slot.source === 'controller' && slot.controller.visible) {
      tracked = true;
      snap.source = 'controller';
      const c = slot.controller;
      c.updateWorldMatrix(true, false);
      c.matrixWorld.decompose(_v0, _q0, _v1);
      snap.wristPos.copy(_v0);
      snap.palmPos.copy(_v0);
      snap.thumbTipPos.copy(_v0);
      snap.indexTipPos.copy(_v0);
      snap.middleTipPos.copy(_v0);
      snap.rayOrigin.copy(_v0);
      snap.rayDirection.set(0, 0, -1).applyQuaternion(_q0).normalize();
      // Controller "palm" faces down the grip; approximate with the controller's local -Y.
      snap.palmNormal.set(0, -1, 0).applyQuaternion(_q0).normalize();
      snap.palmUp = snap.palmNormal.dot(_up) > PALM_UP_DOT;
      snap.indexPinchDistance = Infinity;
      snap.middlePinchDistance = Infinity;

      // Latched button state; edges captured by the event handlers since last update.
      snap.indexPinch = slot.selectPressed;
      snap.middlePinch = slot.squeezePressed;
      snap.indexPinchStarted = slot.selectStartPending;
      snap.indexPinchEnded = slot.selectEndPending || (wasIndex && !slot.selectPressed && !slot.selectStartPending);
      snap.middlePinchStarted = slot.squeezeStartPending;
      snap.middlePinchEnded = slot.squeezeEndPending || (wasMiddle && !slot.squeezePressed && !slot.squeezeStartPending);
      slot.selectStartPending = false;
      slot.selectEndPending = false;
      slot.squeezeStartPending = false;
      slot.squeezeEndPending = false;
    }

    if (!tracked) {
      snap.source = slot !== null ? slot.source : 'none';
      snap.tracked = false;
      snap.palmUp = false;
      snap.indexPinchDistance = Infinity;
      snap.middlePinchDistance = Infinity;
      // Tracking lost while pinched: release and emit the Ended edge once.
      snap.indexPinch = false;
      snap.middlePinch = false;
      snap.indexPinchEnded = wasIndex;
      snap.middlePinchEnded = wasMiddle;
      if (slot !== null && slot.source === 'controller') {
        slot.selectStartPending = false;
        slot.selectEndPending = false;
        slot.squeezeStartPending = false;
        slot.squeezeEndPending = false;
      }
      this._hideHandDebug(handIdx);
      return;
    }

    snap.tracked = true;
    if (snap.source === 'controller') this._hideHandDebug(handIdx);
    this._updateRings(snap, slot, handIdx);
  }

  // Reads joints into the snapshot. Returns false if the essential joints are not tracked.
  _updateFromHand(snap, slot, handIdx) {
    const hand = slot.hand;
    if (!hand.visible) return false;

    const wrist = validJoint(hand, 'wrist');
    const thumbTip = validJoint(hand, 'thumb-tip');
    const indexTip = validJoint(hand, 'index-finger-tip');
    const middleTip = validJoint(hand, 'middle-finger-tip');
    if (wrist === null || thumbTip === null || indexTip === null || middleTip === null) return false;

    wrist.getWorldPosition(snap.wristPos);
    thumbTip.getWorldPosition(snap.thumbTipPos);
    indexTip.getWorldPosition(snap.indexTipPos);
    middleTip.getWorldPosition(snap.middleTipPos);

    const middleMeta = validJoint(hand, 'middle-finger-metacarpal');
    if (middleMeta !== null) middleMeta.getWorldPosition(snap.palmPos);
    else snap.palmPos.copy(snap.wristPos).add(snap.middleTipPos).multiplyScalar(0.5);

    // Palm normal: cross(indexMeta - wrist, pinkyMeta - wrist).
    // Right hand palm-up, fingers forward (-Z): index side is +X, pinky side is -X
    //   → (+s,0,-1) x (-s,0,-1) = (0, +2s, 0) = +Y (out of palm). Left hand mirrors → flip sign.
    const indexMeta = validJoint(hand, 'index-finger-metacarpal');
    const pinkyMeta = validJoint(hand, 'pinky-finger-metacarpal');
    if (indexMeta !== null && pinkyMeta !== null) {
      indexMeta.getWorldPosition(_v0).sub(snap.wristPos);
      pinkyMeta.getWorldPosition(_v1).sub(snap.wristPos);
      _v2.crossVectors(_v0, _v1);
      if (snap.handedness === 'left') _v2.negate();
      if (_v2.lengthSq() > 1e-12) {
        snap.palmNormal.copy(_v2).normalize();
        snap.palmUp = snap.palmNormal.dot(_up) > PALM_UP_DOT;
      } else {
        snap.palmUp = false;
      }
    } else {
      snap.palmUp = false;
    }

    snap.indexPinchDistance = snap.thumbTipPos.distanceTo(snap.indexTipPos);
    snap.middlePinchDistance = snap.thumbTipPos.distanceTo(snap.middleTipPos);

    // Index-finger ray: wrist → index tip.
    snap.rayOrigin.copy(snap.wristPos);
    _v0.subVectors(snap.indexTipPos, snap.wristPos);
    if (_v0.lengthSq() > 1e-12) snap.rayDirection.copy(_v0).normalize();

    // Joint debug spheres.
    const base = handIdx * JOINT_COUNT;
    for (let i = 0; i < JOINT_COUNT; i++) {
      const j = hand.joints[JOINT_NAMES[i]];
      if (this._visible && j !== undefined && j.visible) {
        j.getWorldPosition(_v0);
        _m0.compose(_v0, _q0.identity(), _one);
        this._jointMesh.setMatrixAt(base + i, _m0);
      } else {
        this._jointMesh.setMatrixAt(base + i, _zeroMatrix);
      }
    }
    return true;
  }

  _updateRings(snap, slot, handIdx) {
    const ri = handIdx * 2;
    if (!this._visible || snap.source !== 'hand') {
      this._ringMesh.setMatrixAt(ri, _zeroMatrix);
      this._ringMesh.setMatrixAt(ri + 1, _zeroMatrix);
      return;
    }
    const hand = slot.hand;
    // Torus axis is local Z; joint -Z runs along the bone, so the ring encircles the fingertip.
    const indexTip = hand.joints['index-finger-tip'];
    indexTip.getWorldQuaternion(_q0);
    _m0.compose(snap.indexTipPos, _q0, _one);
    this._ringMesh.setMatrixAt(ri, _m0);
    this._ringMesh.setColorAt(ri, snap.indexPinch ? COLOR_INDEX : COLOR_IDLE);

    const middleTip = hand.joints['middle-finger-tip'];
    middleTip.getWorldQuaternion(_q0);
    _m0.compose(snap.middleTipPos, _q0, _one);
    this._ringMesh.setMatrixAt(ri + 1, _m0);
    this._ringMesh.setColorAt(ri + 1, snap.middlePinch ? COLOR_MIDDLE : COLOR_IDLE);
  }

  _hideHandDebug(handIdx) {
    const base = handIdx * JOINT_COUNT;
    for (let i = 0; i < JOINT_COUNT; i++) this._jointMesh.setMatrixAt(base + i, _zeroMatrix);
    this._ringMesh.setMatrixAt(handIdx * 2, _zeroMatrix);
    this._ringMesh.setMatrixAt(handIdx * 2 + 1, _zeroMatrix);
  }

  getHandState() {
    return this._state;
  }

  setVisible(visible) {
    this._visible = !!visible;
    this._debugGroup.visible = this._visible;
    if (!this._visible) {
      for (let i = 0; i < this._slots.length; i++) this._slots[i].ray.visible = false;
    }
  }

  dispose() {
    for (let i = 0; i < this._slots.length; i++) {
      const s = this._slots[i];
      const l = s.listeners;
      if (l) {
        s.controller.removeEventListener('connected', l.onConnected);
        s.controller.removeEventListener('disconnected', l.onDisconnected);
        s.controller.removeEventListener('selectstart', l.onSelectStart);
        s.controller.removeEventListener('selectend', l.onSelectEnd);
        s.controller.removeEventListener('squeezestart', l.onSqueezeStart);
        s.controller.removeEventListener('squeezeend', l.onSqueezeEnd);
        s.listeners = null;
      }
      s.controller.remove(s.ray);
      if (s.hand.parent) s.hand.parent.remove(s.hand);
      if (s.controller.parent) s.controller.parent.remove(s.controller);
    }
    this._slots.length = 0;

    if (this._debugGroup.parent) this._debugGroup.parent.remove(this._debugGroup);
    this._debugGroup.remove(this._jointMesh);
    this._debugGroup.remove(this._ringMesh);
    this._jointMesh.dispose();
    this._ringMesh.dispose();

    this._jointGeometry.dispose();
    this._jointMaterial.dispose();
    this._ringGeometry.dispose();
    this._ringMaterial.dispose();
    this._rayGeometry.dispose();
    this._rayMaterial.dispose();
  }
}
