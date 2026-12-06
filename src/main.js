// LaunchWindow XR bootstrap: SimClock + ISSTracker + XR shell + scene, with a Desktop Preview mode.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { simClock, ISSTracker, LAUNCH_SITES, LAUNCH_SITE_IDS } from './sim/index.js';
import { XRSession } from './xr/XRSession.js';
import { HitTestPlacer, DEFAULT_TABLE_HEIGHT_M, DEFAULT_TABLE_DISTANCE_M } from './xr/HitTestPlacer.js';
import { HandTracking } from './xr/HandTracking.js';
import { SceneManager, AppState, EARTH_CENTER } from './scene/SceneManager.js';

const BASE = (import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/');
const BG = new THREE.Color(0x04070f);
const TABLE = new THREE.Vector3(0, DEFAULT_TABLE_HEIGHT_M, -DEFAULT_TABLE_DISTANCE_M);

// ── Core objects ────────────────────────────────────────────────────────────
const appEl = document.getElementById('app');
const hudEl = document.getElementById('desktop-hud');
const scene = new THREE.Scene();
scene.background = BG;

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.01, 200);
camera.position.set(0, 1.42, -0.18);

const tracker = new ISSTracker();
let tleStatus = 'loading…';
tracker
  .load({ fallbackUrl: `${BASE}data/iss_fallback.tle` })
  .then((t) => {
    tleStatus = t.source;
  })
  .catch((err) => {
    tleStatus = 'unavailable';
    console.info(`[main] ISS TLE unavailable: ${err.message}`);
  });

const xr = new XRSession({
  container: appEl,
  button: document.getElementById('enter-ar'),
  badge: document.getElementById('xr-status'),
  onSessionStart: (session) => onXRStart(session),
  onSessionEnd: () => onXREnd(),
});
const { renderer } = xr;

const sceneManager = new SceneManager({ scene, clock: simClock, tracker });
const placer = new HitTestPlacer({
  renderer,
  scene,
  worldGroup: sceneManager.worldGroup,
  onPlace: () => sceneManager.onPlaced(),
});
const hands = new HandTracking({ renderer, scene });

// ── Desktop-only dressing: starfield + table disc (hidden in AR so passthrough shows) ──
const desktopOnly = new THREE.Group();
desktopOnly.name = 'desktopOnly';
scene.add(desktopOnly);
desktopOnly.add(makeStarfield(), makeTableDisc());

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(TABLE.x, TABLE.y + EARTH_CENTER.y, TABLE.z);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 0.15;
controls.maxDistance = 4;
controls.update();

function makeStarfield() {
  const N = 2600;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  let seed = 4242;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const u = rnd() * 2 - 1;
    const a = rnd() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    pos.set([r * Math.cos(a) * 60, u * 60, r * Math.sin(a) * 60], i * 3);
    c.setHSL(0.58 + (rnd() - 0.5) * 0.15, 0.4, 0.55 + rnd() * 0.4);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const stars = new THREE.Points(g, new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }));
  stars.name = 'starfield';
  return stars;
}

function makeTableDisc() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  g.addColorStop(0, 'rgba(40,70,120,0.35)');
  g.addColorStop(0.8, 'rgba(25,45,85,0.18)');
  g.addColorStop(1, 'rgba(25,45,85,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(0.8, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }),
  );
  disc.position.copy(TABLE);
  disc.position.y -= 0.001;
  disc.name = 'tableDisc';
  return disc;
}

// ── Resolution for world-unit lines ─────────────────────────────────────────
const _size = new THREE.Vector2();
function updateLineResolution() {
  const session = xr.session;
  const layer = session?.renderState?.baseLayer;
  if (layer) sceneManager.setLineResolution(layer.framebufferWidth / 2, layer.framebufferHeight);
  else {
    renderer.getDrawingBufferSize(_size);
    sceneManager.setLineResolution(_size.x, _size.y);
  }
}
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  updateLineResolution();
});
updateLineResolution();

// ── XR lifecycle ────────────────────────────────────────────────────────────
function onXRStart(session) {
  scene.background = null; // passthrough: the real room shows through
  desktopOnly.visible = false;
  controls.enabled = false;
  hudEl.style.display = 'none';
  sceneManager.resetPlacement();
  placer.onSessionStart(session);
  updateLineResolution();
}

function onXREnd() {
  placer.onSessionEnd();
  scene.background = BG;
  desktopOnly.visible = true;
  controls.enabled = true;
  hudEl.style.display = '';
  sceneManager.resetPlacement();
  placer.reset();
  updateLineResolution();
}

// ── Desktop input: click to place, keys for views/time/sites ───────────────
let downX = 0;
let downY = 0;
let downT = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  downX = e.clientX;
  downY = e.clientY;
  downT = performance.now();
});
renderer.domElement.addEventListener('pointerup', (e) => {
  const click = Math.hypot(e.clientX - downX, e.clientY - downY) < 6 && performance.now() - downT < 400;
  if (click && !xr.isPresenting && sceneManager.state === AppState.PLACING) placer.place(null);
});

function ensurePlaced() {
  if (!sceneManager.placed && !xr.isPresenting) placer.place(null);
}

function setView(state) {
  ensurePlaced();
  sceneManager.goToView(state);
}

function selectSite(id) {
  sceneManager.setSelectedSite(id);
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const k = e.key.toLowerCase();
  if (k === 'enter' || k === 'p') ensurePlaced();
  else if (k === 's') setView(AppState.SOLAR_VIEW);
  else if (k === 'e') setView(AppState.EARTH_VIEW);
  else if (k === 'd') setView(AppState.PAD_VIEW);
  else if (k === ' ') {
    simClock.togglePause();
    e.preventDefault();
  } else if (k === 'l') simClock.snapToLive();
  else if (k >= '1' && k <= '5') selectSite(LAUNCH_SITE_IDS[Number(k) - 1]);
});

// ── Desktop HUD ─────────────────────────────────────────────────────────────
const SITE_SHORT = { kennedy: 'KSC', baikonur: 'BAIKONUR', sriharikota: 'SHAR', tanegashima: 'TNSC', kourou: 'KOUROU' };
const hud = buildHud();

function buildHud() {
  hudEl.innerHTML = '';
  const row = (label) => {
    const r = document.createElement('div');
    r.className = 'row';
    const l = document.createElement('span');
    l.className = 'label';
    l.textContent = label;
    r.appendChild(l);
    hudEl.appendChild(r);
    return r;
  };
  const button = (parent, text, title, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    b.addEventListener('click', onClick);
    parent.appendChild(b);
    return b;
  };

  const viewRow = row('VIEW');
  const views = {
    SOLAR_VIEW: button(viewRow, 'SOLAR', 'Solar View (S)', () => setView(AppState.SOLAR_VIEW)),
    EARTH_VIEW: button(viewRow, 'EARTH', 'Earth View (E)', () => setView(AppState.EARTH_VIEW)),
    PAD_VIEW: button(viewRow, 'PAD', 'Pad View (D)', () => setView(AppState.PAD_VIEW)),
  };

  const timeRow = row('TIME');
  const speeds = {};
  for (const s of [1, 60, 3600, 86400]) {
    speeds[s] = button(timeRow, `${s}×`, `${s}× simulation speed`, () => {
      simClock.setSpeed(s);
      simClock.play();
    });
  }
  const live = button(timeRow, 'LIVE', 'Snap to real time (L)', () => simClock.snapToLive());
  const pause = button(timeRow, '❚❚', 'Pause / resume (Space)', () => simClock.togglePause());

  const siteRow = row('SITE');
  const sites = {};
  LAUNCH_SITE_IDS.forEach((id, i) => {
    sites[id] = button(siteRow, SITE_SHORT[id], `${LAUNCH_SITES[id].name} (${i + 1})`, () => selectSite(id));
  });

  const telemetry = document.createElement('div');
  telemetry.className = 'telemetry';
  hudEl.appendChild(telemetry);
  const hint = document.createElement('div');
  hint.className = 'hint';
  hudEl.appendChild(hint);
  return { views, speeds, live, pause, sites, telemetry, hint };
}

const fmtLat = (v) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? 'N' : 'S'}`;
const fmtLon = (v) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? 'E' : 'W'}`;
const fmtHand = (h) => {
  if (!h.tracked) return `${h.handedness[0].toUpperCase()} —`;
  return `${h.handedness[0].toUpperCase()}[${h.source}] idx${h.indexPinch ? '●' : '○'} ${(h.indexPinchDistance * 100).toFixed(1)}cm  mid${h.middlePinch ? '●' : '○'} ${(h.middlePinchDistance * 100).toFixed(1)}cm  palm${h.palmUp ? '↑' : '↓'}`;
};

let hudNext = 0;
function updateHud(now) {
  if (now < hudNext || xr.isPresenting) return;
  hudNext = now + 200;
  const st = simClock.getState();
  const state = sceneManager.state;
  for (const [k, b] of Object.entries(hud.views)) b.classList.toggle('active', state === k || (k === 'PAD_VIEW' && state === AppState.AIMING));
  for (const [s, b] of Object.entries(hud.speeds)) b.classList.toggle('active', !st.isLive && st.speed === Number(s));
  hud.live.classList.toggle('active', st.isLive);
  hud.pause.classList.toggle('active', st.paused);
  for (const [id, b] of Object.entries(hud.sites)) b.classList.toggle('active', sceneManager.selectedSiteId === id);

  const utc = st.iso.replace('T', ' ').slice(0, 19);
  const iss = sceneManager.issState;
  const issLine = iss
    ? `ISS ${fmtLat(iss.latDeg)} ${fmtLon(iss.lonDeg)}  ${iss.altitudeKm.toFixed(1)} km  ${iss.speedKms.toFixed(2)} km/s  i=${iss.inclinationDeg.toFixed(2)}°  Ω=${iss.raanDeg.toFixed(2)}°${iss.isApprox ? '  (Predicted approx.)' : ''}`
    : 'ISS —';
  const hs = hands.getHandState();
  hud.telemetry.textContent =
    `${utc} UTC  ·  ${st.paused ? 'PAUSED' : `${st.speed}×`}${st.isLive ? '  · LIVE' : ''}  ·  ${state}\n` +
    `${issLine}  ·  TLE ${tleStatus}\n` +
    `HANDS ${fmtHand(hs.left)}  |  ${fmtHand(hs.right)}`;
  hud.hint.textContent =
    state === AppState.PLACING ? 'Click the glowing reticle (or press Enter) to place the scene on the table.' : 'Drag to orbit · scroll to zoom · S/E/D views · 1–5 sites · Space pause · L live';
}

// ── XR gesture debug (Part 3): index pinch places, middle pinch cycles views ──
const VIEW_CYCLE = [AppState.SOLAR_VIEW, AppState.EARTH_VIEW, AppState.PAD_VIEW, AppState.EARTH_VIEW];
let viewCycleIndex = 0;
function handleXRGestures(frame) {
  const { left, right } = hands.getHandState();
  if (sceneManager.state === AppState.PLACING) {
    if (left.indexPinchStarted || right.indexPinchStarted) placer.place(frame);
    return;
  }
  if (left.middlePinchStarted || right.middlePinchStarted) {
    viewCycleIndex = (viewCycleIndex + 1) % VIEW_CYCLE.length;
    sceneManager.goToView(VIEW_CYCLE[viewCycleIndex]);
  }
}

// ── Main loop (setAnimationLoop is mandatory for WebXR) ─────────────────────
let lastMs = null;
renderer.setAnimationLoop((timeMs, frame) => {
  const dt = lastMs === null ? 0 : Math.min(0.1, Math.max(0, (timeMs - lastMs) / 1000));
  lastMs = timeMs;
  const nowSec = performance.now() / 1000;

  if (frame) {
    hands.update(frame);
    placer.update(frame, nowSec);
    handleXRGestures(frame);
  } else {
    hands.update(undefined);
    placer.updateDesktop(nowSec);
    controls.update();
  }

  sceneManager.update(dt, nowSec);
  updateHud(performance.now());
  renderer.render(scene, camera);
});

xr.detectSupport();
console.info('[LaunchWindow XR] ready', { arSupported: '(detecting)', base: BASE });
