// Table placement: WebXR viewer hit-test → glowing reticle → anchored scene root.
// Fallback: default tabletop pose (y = 0.85 m, 0.95 m in front) after 3 s without a surface, or on desktop.

import * as THREE from 'three';

export const DEFAULT_TABLE_HEIGHT_M = 0.85;
export const DEFAULT_TABLE_DISTANCE_M = 0.95;
export const HIT_TEST_FALLBACK_SEC = 3;

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _camPos = new THREE.Vector3();
const _camDir = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _yawQuat = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

function makeReticle() {
  const group = new THREE.Group();
  group.name = 'placementReticle';
  const mk = (inner, outer, opacity) =>
    new THREE.MeshBasicMaterial({
      color: 0x22e6ff,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
  const outerRing = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.118, 64).rotateX(-Math.PI / 2), mk(0, 0, 0.9));
  const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.062, 0.067, 48).rotateX(-Math.PI / 2), mk(0, 0, 0.7));
  const pulse = new THREE.Mesh(new THREE.RingGeometry(0.118, 0.13, 64).rotateX(-Math.PI / 2), mk(0, 0, 0.35));
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.008, 20).rotateX(-Math.PI / 2), mk(0, 0, 0.9));
  // four tick marks
  const tickGeo = new THREE.PlaneGeometry(0.004, 0.022).rotateX(-Math.PI / 2);
  const tickMat = mk(0, 0, 0.85);
  for (let i = 0; i < 4; i++) {
    const t = new THREE.Mesh(tickGeo, tickMat);
    const a = (i * Math.PI) / 2;
    t.position.set(Math.sin(a) * 0.088, 0, Math.cos(a) * 0.088);
    t.rotation.y = a;
    group.add(t);
  }
  group.add(outerRing, innerRing, pulse, dot);
  group.userData = { pulse, innerRing };
  group.renderOrder = 10;
  return group;
}

export class HitTestPlacer {
  /**
   * @param {{ renderer: THREE.WebGLRenderer, scene: THREE.Scene, worldGroup: THREE.Object3D,
   *           onPlace?: () => void }} opts
   */
  constructor({ renderer, scene, worldGroup, onPlace = () => {} }) {
    this.renderer = renderer;
    this.worldGroup = worldGroup;
    this.onPlace = onPlace;
    this.reticle = makeReticle();
    this.reticle.matrixAutoUpdate = false;
    this.reticle.visible = false;
    scene.add(this.reticle);

    this.placed = false;
    this.surfaceFound = false;
    this.usingFallback = false;
    this.hitTestSource = null;
    this.lastHitResult = null;
    this.anchor = null;
    this.session = null;
    this.sessionStartMs = 0;
    this._onSelect = (e) => this.place(e.frame);
  }

  /** Begin hit testing for a new XR session; scene must be (re)placed. */
  onSessionStart(session) {
    this.reset();
    this.session = session;
    this.sessionStartMs = performance.now();
    session.addEventListener('select', this._onSelect);
    if (typeof session.requestHitTestSource === 'function') {
      session
        .requestReferenceSpace('viewer')
        .then((viewerSpace) => session.requestHitTestSource({ space: viewerSpace }))
        .then((source) => {
          if (this.session === session) this.hitTestSource = source;
          else source.cancel();
        })
        .catch((err) => console.info(`[HitTestPlacer] hit-test unavailable (${err.message}) → tabletop fallback`));
    }
  }

  onSessionEnd() {
    if (this.session) this.session.removeEventListener('select', this._onSelect);
    this.hitTestSource?.cancel?.();
    this.hitTestSource = null;
    this.session = null;
    this.anchor?.delete?.();
    this.anchor = null;
  }

  reset() {
    this.placed = false;
    this.surfaceFound = false;
    this.usingFallback = false;
    this.lastHitResult = null;
    this.anchor?.delete?.();
    this.anchor = null;
    this.reticle.visible = false;
  }

  get canPlace() {
    return !this.placed && this.reticle.visible;
  }

  /** XR frame update (hit test, reticle, anchor tracking). */
  update(frame, timeSec) {
    const refSpace = this.renderer.xr.getReferenceSpace();
    if (this.placed) {
      if (this.anchor && frame && refSpace && frame.trackedAnchors?.has(this.anchor)) {
        const pose = frame.getPose(this.anchor.anchorSpace, refSpace);
        if (pose) this._applyPose(_mat.fromArray(pose.transform.matrix), true);
      }
      return;
    }

    let hit = false;
    if (frame && refSpace && this.hitTestSource) {
      const results = frame.getHitTestResults(this.hitTestSource);
      if (results.length > 0) {
        const pose = results[0].getPose(refSpace);
        if (pose) {
          this.reticle.matrix.fromArray(pose.transform.matrix);
          this._levelReticle();
          this.lastHitResult = results[0];
          this.surfaceFound = true;
          this.usingFallback = false;
          hit = true;
        }
      }
    }
    if (!hit) {
      const waited = (performance.now() - this.sessionStartMs) / 1000;
      if (!frame || waited > HIT_TEST_FALLBACK_SEC || !this.hitTestSource) {
        this._setFallbackPose(!!frame);
        this.usingFallback = true;
        this.lastHitResult = null;
      }
    }
    this.reticle.visible = hit || this.usingFallback;
    this._animateReticle(timeSec);
  }

  /** Desktop preview: reticle sits at the default tabletop pose. */
  updateDesktop(timeSec) {
    if (this.placed) return;
    this._setFallbackPose(false);
    this.usingFallback = true;
    this.reticle.visible = true;
    this._animateReticle(timeSec);
  }

  /**
   * Anchor the scene root at the reticle. `frame` (active XRFrame) enables anchors when supported.
   * Returns true if placement happened.
   */
  place(frame) {
    if (this.placed || !this.reticle.visible) return false;
    _mat.copy(this.reticle.matrix);
    this._applyPose(_mat, false);
    this.placed = true;
    this.reticle.visible = false;

    const refSpace = this.renderer.xr.getReferenceSpace();
    try {
      let anchorPromise = null;
      if (this.lastHitResult?.createAnchor) {
        anchorPromise = this.lastHitResult.createAnchor();
      } else if (frame?.createAnchor && refSpace && typeof XRRigidTransform !== 'undefined') {
        this.worldGroup.matrix.decompose(_pos, _quat, _scale);
        anchorPromise = frame.createAnchor(
          new XRRigidTransform({ x: _pos.x, y: _pos.y, z: _pos.z }, { x: _quat.x, y: _quat.y, z: _quat.z, w: _quat.w }),
          refSpace,
        );
      }
      anchorPromise
        ?.then((anchor) => {
          if (this.placed && this.session) this.anchor = anchor;
          else anchor.delete?.();
        })
        .catch(() => {
          /* anchors unsupported → fixed world matrix */
        });
    } catch {
      /* fixed world matrix */
    }
    this.onPlace();
    return true;
  }

  /** Apply a placement pose to the world root, yawed so the scene faces the viewer. */
  _applyPose(matrix, keepYaw) {
    matrix.decompose(_pos, _quat, _scale);
    if (!keepYaw) {
      this._faceViewerYaw(_pos, _yawQuat);
      this._placementYaw = _yawQuat.clone();
    }
    this.worldGroup.position.copy(_pos);
    this.worldGroup.quaternion.copy(this._placementYaw ?? _yawQuat.identity());
    this.worldGroup.updateMatrix();
  }

  _faceViewerYaw(targetPos, outQuat) {
    const cam = this.renderer.xr.isPresenting ? this.renderer.xr.getCamera() : null;
    if (!cam) return outQuat.identity();
    cam.getWorldPosition(_camPos);
    const yaw = Math.atan2(_camPos.x - targetPos.x, _camPos.z - targetPos.z);
    return outQuat.setFromAxisAngle(_up, yaw);
  }

  /** Remove tilt from a hit pose so the reticle (and scene) is level. */
  _levelReticle() {
    this.reticle.matrix.decompose(_pos, _quat, _scale);
    this._faceViewerYaw(_pos, _quat);
    this.reticle.matrix.compose(_pos, _quat, _scale.set(1, 1, 1));
  }

  _setFallbackPose(inXR) {
    if (inXR) {
      const cam = this.renderer.xr.getCamera();
      cam.getWorldPosition(_camPos);
      cam.getWorldDirection(_camDir);
      _camDir.y = 0;
      if (_camDir.lengthSq() < 1e-6) _camDir.set(0, 0, -1);
      _camDir.normalize();
      _pos.copy(_camPos).addScaledVector(_camDir, DEFAULT_TABLE_DISTANCE_M);
      _pos.y = DEFAULT_TABLE_HEIGHT_M;
      this._faceViewerYaw(_pos, _quat);
    } else {
      _pos.set(0, DEFAULT_TABLE_HEIGHT_M, -DEFAULT_TABLE_DISTANCE_M);
      _quat.identity();
    }
    this.reticle.matrix.compose(_pos, _quat, _scale.set(1, 1, 1));
  }

  _animateReticle(timeSec = 0) {
    const { pulse, innerRing } = this.reticle.userData;
    const p = (timeSec * 0.8) % 1;
    pulse.scale.setScalar(1 + p * 0.35);
    pulse.material.opacity = 0.4 * (1 - p);
    innerRing.material.opacity = 0.55 + 0.25 * Math.sin(timeSec * 4);
  }

  /** Drop the XR anchor but keep the current pose (lets the user grab/move the scene). */
  releaseAnchor() {
    this.anchor?.delete?.();
    this.anchor = null;
  }

  dispose() {
    this.onSessionEnd();
    this.reticle.removeFromParent();
    this.reticle.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
  }
}
