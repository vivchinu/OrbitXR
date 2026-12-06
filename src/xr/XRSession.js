// Renderer + immersive-ar session lifecycle (Meta Quest 3 passthrough) with Desktop Preview fallback.

import * as THREE from 'three';

export const AR_SESSION_INIT = Object.freeze({
  requiredFeatures: ['local-floor'],
  // Optional so emulators / older firmware never reject the session.
  optionalFeatures: ['hit-test', 'hand-tracking', 'anchors', 'plane-detection', 'bounded-floor'],
});

export class XRSession {
  /**
   * @param {{ container: HTMLElement, button?: HTMLButtonElement|null, badge?: HTMLElement|null,
   *           onSessionStart?: (session: XRSession) => void, onSessionEnd?: () => void }} opts
   */
  constructor({ container, button = null, badge = null, onSessionStart = () => {}, onSessionEnd = () => {} }) {
    this.container = container;
    this.button = button;
    this.badge = badge;
    this.onSessionStart = onSessionStart;
    this.onSessionEnd = onSessionEnd;
    this.session = null;
    this.arSupported = false;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.setClearColor(0x000000, 0);
    renderer.xr.enabled = true;
    renderer.xr.setReferenceSpaceType('local-floor');
    renderer.xr.setFramebufferScaleFactor(1.0); // native per-eye resolution on Quest
    container.appendChild(renderer.domElement);
    this.renderer = renderer;

    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this._onEnd = () => this._handleEnd();
    this._onClick = () => (this.session ? this.end() : this.start());
    if (button) button.addEventListener('click', this._onClick);
  }

  get isPresenting() {
    return this.renderer.xr.isPresenting;
  }

  /** Feature-detect immersive-ar; updates the Enter AR button and status badge. */
  async detectSupport() {
    let supported = false;
    try {
      supported = !!(await navigator.xr?.isSessionSupported('immersive-ar'));
    } catch {
      supported = false;
    }
    this.arSupported = supported;
    if (!window.isSecureContext) {
      this._setBadge('HTTPS required for WebXR · Desktop Preview', 'warn');
    } else if (supported) {
      this._setBadge('AR ready · Quest passthrough available', 'ok');
    } else {
      this._setBadge('Desktop Preview Mode · no AR headset detected', 'info');
    }
    if (this.button) {
      this.button.hidden = !supported;
      this.button.textContent = 'Enter AR';
    }
    return supported;
  }

  async start() {
    if (this.session || !navigator.xr) return null;
    try {
      const session = await navigator.xr.requestSession('immersive-ar', AR_SESSION_INIT);
      session.addEventListener('end', this._onEnd);
      await this.renderer.xr.setSession(session);
      this.session = session;
      try {
        session.updateRenderState({ depthNear: 0.02, depthFar: 500 });
      } catch (e) {
        console.info(`[XRSession] depth range not applied: ${e.message}`);
      }
      if (this.button) this.button.textContent = 'Exit AR';
      this._setBadge('AR session live', 'ok');
      this.onSessionStart(session);
      return session;
    } catch (err) {
      console.info(`[XRSession] immersive-ar unavailable: ${err.message}`);
      this._setBadge('Could not start AR · staying in Desktop Preview', 'warn');
      return null;
    }
  }

  async end() {
    if (this.session) await this.session.end().catch(() => {});
  }

  resize() {
    if (this.isPresenting) return; // XR owns the framebuffer while presenting
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
  }

  _handleEnd() {
    if (this.session) this.session.removeEventListener('end', this._onEnd);
    this.session = null;
    if (this.button) this.button.textContent = 'Enter AR';
    this._setBadge(this.arSupported ? 'AR ready · Quest passthrough available' : 'Desktop Preview Mode', this.arSupported ? 'ok' : 'info');
    this.resize();
    this.onSessionEnd();
  }

  _setBadge(text, kind) {
    if (!this.badge) return;
    this.badge.textContent = text;
    this.badge.dataset.kind = kind;
  }

  dispose() {
    window.removeEventListener('resize', this._onResize);
    if (this.button) this.button.removeEventListener('click', this._onClick);
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
