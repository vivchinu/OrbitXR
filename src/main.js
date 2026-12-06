// LaunchWindow XR bootstrap: SimClock + ISSTracker + XR shell + scene + input + 3D UI + mission flow.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  simClock,
  ISSTracker,
  LAUNCH_SITES,
  LAUNCH_SITE_IDS,
  computeLaunchOrbit,
  evaluateLaunch,
  findNextLaunchWindow,
  getIdealLaunchSolutions,
  altitudeToEnergy01,
} from './sim/index.js';
import { XRSession } from './xr/XRSession.js';
import { HitTestPlacer, DEFAULT_TABLE_HEIGHT_M, DEFAULT_TABLE_DISTANCE_M } from './xr/HitTestPlacer.js';
import { HandTracking } from './xr/HandTracking.js';
import { SceneManager, AppState, EARTH_CENTER } from './scene/SceneManager.js';
import { SOLAR_VIEW_RADII } from './scene/PlanetMeshes.js';
import { setupEnvironment } from './scene/ModelLoader.js';
import { AudioFX } from './scene/AudioFX.js';
import { Effects } from './scene/Effects.js';
import { Rocket } from './scene/Rocket.js';
import { PokeInteractor } from './input/PokeInteractor.js';
import { ZoomController } from './input/ZoomController.js';
import { SlingshotAim } from './input/SlingshotAim.js';
import { GestureManager } from './input/GestureManager.js';
import { TimePanel } from './ui/TimePanel.js';
import { CalendarPanel } from './ui/CalendarPanel.js';
import { SitePicker } from './ui/SitePicker.js';
import { InfoCard } from './ui/InfoCard.js';
import { WindowMeter } from './ui/WindowMeter.js';
import { MissionReport } from './ui/MissionReport.js';
import { WristMenu, HintStrip } from './ui/WristMenu.js';
import { ControlConsole } from './ui/ControlConsole.js';

const BASE = (import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/');
const BG = new THREE.Color(0x04070f);
const TABLE = new THREE.Vector3(0, DEFAULT_TABLE_HEIGHT_M, -DEFAULT_TABLE_DISTANCE_M);
const DEMO_ALT_KM = 410;
/** AR room scale: Earth 0.40 m → 0.68 m, Solar View ~2.2 m wide, ISS ~6.5 cm. */
const XR_SCENE_SCALE = 1.7;
const XR_UI_SCALE = 1.9;

// ── Core objects ────────────────────────────────────────────────────────────
const appEl = document.getElementById('app');
const hudEl = document.getElementById('desktop-hud');
const scene = new THREE.Scene();
scene.background = BG;

const camera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.02, 500);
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
setupEnvironment(renderer, scene);

const audio = new AudioFX();
const effects = new Effects(scene);
const sceneManager = new SceneManager({ scene, clock: simClock, tracker });
const { sm } = sceneManager;
const getIssState = () => sceneManager.issState;

const placer = new HitTestPlacer({
  renderer,
  scene,
  worldGroup: sceneManager.worldGroup,
  onPlace: () => {
    sceneManager.onPlaced();
    if (xr.isPresenting) controlConsole.placeInFront(camera);
  },
});
const hands = new HandTracking({ renderer, scene });

const rocket = new Rocket({ padAnchor: sceneManager.pad.anchor, earthGroup: sceneManager.earthGroup, scene, effects, audio });
rocket.onModelLoaded = () => {
  sceneManager.refreshFaders();
  hardenScene();
};

// ── Input ───────────────────────────────────────────────────────────────────
const poke = new PokeInteractor({ audio });
const zoom = new ZoomController({ sceneManager, placer });
const slingshot = new SlingshotAim({
  sceneManager,
  rocket,
  rings: sceneManager.rings,
  audio,
  clock: simClock,
  getIssState,
  onLaunch: (p) => launch(p),
  scene,
});
sceneManager.refreshFaders();

// ── 3D UI (on the table, facing the viewer at +Z) ──────────────────────────
const uiRoot = new THREE.Group();
uiRoot.name = 'uiRoot';
sceneManager.worldGroup.add(uiRoot);
const place = (panel, x, y, z, rx, ry = 0) => {
  panel.group.position.set(x, y, z);
  panel.group.rotation.set(rx, ry, 0, 'YXZ');
  uiRoot.add(panel.group);
  poke.addPanel(panel);
  return panel;
};

const calendar = place(new CalendarPanel({ clock: simClock }), 0, 0.17, 0.36, -0.4);
const timePanel = place(new TimePanel({ clock: simClock, onToggleCalendar: () => (calendar.visible = !calendar.visible), getIssApprox: () => !!getIssState()?.isApprox }), 0, 0.07, 0.42, -0.75);
const sitePicker = place(new SitePicker({ getSelected: () => sceneManager.selectedSiteId, onSelect: (id) => selectSite(id) }), -0.36, 0.07, 0.38, -0.75, 0.3);
const windowMeter = place(new WindowMeter({ clock: simClock, getSiteId: () => sceneManager.selectedSiteId, getIssState }), 0.36, 0.07, 0.38, -0.75, -0.3);
const hints = place(new HintStrip(), 0, 0.6, 0.2, 0);
const report = place(new MissionReport({ onRetry: () => retryMission(), onBack: () => backToEarth() }), 0, 0.44, 0.24, 0);
const infoCard = new InfoCard({ worldGroup: sceneManager.worldGroup, camera, clock: simClock, getIssState });
poke.addPanel(infoCard);
const wristMenu = new WristMenu({
  scene,
  camera,
  onReset: () => resetScene(),
  onRecenter: () => recenter(),
  onToggleHints: () => hints.toggle(),
  onToggleUI: () => toggleUI(),
  onToggleMission: () => toggleMission(),
});
poke.addPanel(wristMenu);

// XR mission console: every desktop HUD row as big poke-able buttons + live telemetry
const controlConsole = new ControlConsole({
  actions: {
    setView: (v) => setView(v),
    zoomIn: () => zoom.zoomIn(),
    zoomOut: () => zoom.zoomOut(),
    setSpeed: (s) => {
      simClock.setSpeed(s);
      if (simClock.paused) simClock.togglePause();
    },
    live: () => simClock.snapToLive(),
    togglePause: () => simClock.togglePause(),
    selectSite: (id) => selectSite(id),
    jumpToWindow: () => jumpToWindow(),
    autoLaunch: () => autoLaunch(),
    toggleMenu: () => toggleConsoleMenu(),
    toggleMission: () => toggleMission(),
    reset: () => resetScene(),
  },
  getState: () => {
    const st = simClock.getState();
    return { view: sm.state === AppState.AIMING ? 'PAD_VIEW' : sm.state, speed: st.speed, paused: st.paused, isLive: st.isLive, site: sceneManager.selectedSiteId, hasMission: !!report.result, missionVisible: report.visible, telemetry: telemetryLines() };
  },
});
scene.add(controlConsole.group, controlConsole.pill.group);
poke.addPanel(controlConsole);
poke.addPanel(controlConsole.pill);

/** H key / wrist menu: XR → console ⇄ SHOW UI pill; desktop → HUD + table panels. */
function toggleUI() {
  if (xr.isPresenting) {
    if (controlConsole.visible || controlConsole.pill.visible) controlConsole.toggleHidden();
    else controlConsole.placeInFront(camera);
    return;
  }
  uiHidden = !uiHidden;
  hudEl.style.display = uiHidden ? 'none' : '';
  uiRoot.visible = !uiHidden;
}
let uiHidden = false;

/** MISSION toggle: reopen / hide the report whenever a mission result exists. */
function toggleMission() {
  if (!report.toggle()) return;
  if (xr.isPresenting) {
    // float it just above the console, facing the user
    _consoleMenuPos.set(0, controlConsole.height / 2 + 0.2, 0.03);
    report.group.position.copy(controlConsole.group.localToWorld(_consoleMenuPos));
    uiRoot.worldToLocal(report.group.position);
  }
}

/** Nothing scaled, animated or GLB-loaded may vanish to frustum culling; glows never write depth. */
function hardenScene() {
  scene.traverse((o) => {
    o.frustumCulled = false;
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.blending === THREE.AdditiveBlending || (m.userData.fadeBase ? m.userData.fadeBase.transparent : m.transparent)) {
        if (m.depthWrite) {
          m.depthWrite = false;
          m.needsUpdate = true;
        }
        if (o.renderOrder === 0) o.renderOrder = m.blending === THREE.AdditiveBlending ? 20 : 10;
      }
    }
  });
}
const panels = [calendar, timePanel, sitePicker, windowMeter, hints, report, infoCard, wristMenu, controlConsole];
hardenScene();
setTimeout(hardenScene, 4000); // after iss.glb / launchpad.glb have streamed in
setTimeout(hardenScene, 10000);

const _consoleMenuPos = new THREE.Vector3();
function toggleConsoleMenu() {
  _consoleMenuPos.set(0.42, 0.12, 0.02);
  controlConsole.group.localToWorld(_consoleMenuPos);
  wristMenu.togglePinned(_consoleMenuPos);
}

function telemetryLines() {
  const st = simClock.getState();
  const a = windowMeter.align;
  const iss = getIssState();
  return [
    `${st.iso.replace('T', ' ').slice(0, 19)} UTC · ${st.paused ? 'PAUSED' : `${st.speed}×`}${st.isLive ? ' LIVE' : ''} · ${sm.state} · ${a?.reachable ? `WINDOW ${a.status} ΔΩ ${a.deltaRaanDeg.toFixed(2)}°` : 'WINDOW —'}`,
    iss ? `ISS ${iss.latDeg.toFixed(2)}°, ${iss.lonDeg.toFixed(2)}° · ${iss.altitudeKm.toFixed(1)} km · i ${iss.inclinationDeg.toFixed(2)}° · Ω ${iss.raanDeg.toFixed(2)}°${iss.isApprox ? ' (APPROX.)' : ''}` : 'ISS —',
  ];
}

// Poke-able bodies: planets, Sun, ISS (info cards) and globe pins (site select)
for (const [name, mesh] of sceneManager.solar.bodies) poke.addObject(mesh, () => infoCard.show(name, mesh), (SOLAR_VIEW_RADII[name] ?? 0.01) * 1.8);
poke.addObject(sceneManager.solar.sun, () => infoCard.show('Sun', sceneManager.solar.sun), SOLAR_VIEW_RADII.Sun * 1.3);
poke.addObject(sceneManager.iss.group, () => infoCard.show('ISS', sceneManager.iss.group), 0.025);
sitePicker.registerPins(poke, sceneManager.earth.pins);

const gestures = new GestureManager({ hands, poke, zoom, slingshot, sceneManager, wristMenu, placer, controlConsole, camera });

// ── Mission flow: AIMING → LAUNCHING → EVALUATING → SUCCESS | FAIL → EARTH_VIEW ──
let mission = null;

function launch({ azimuthDeg, energy01 }) {
  const iss = getIssState();
  if (!iss || rocket.mode !== 'pad') return false;
  if (sm.state === AppState.PAD_VIEW) sm.transition(AppState.AIMING);
  if (sm.state !== AppState.AIMING) return false;
  const date = simClock.now();
  const site = LAUNCH_SITES[sceneManager.selectedSiteId];
  const orbit = computeLaunchOrbit({ site, date, azimuthDeg, energy01 });
  const result = evaluateLaunch({ site, date, launchOrbit: orbit, issState: iss });
  mission = { orbit, result };
  sm.transition(AppState.LAUNCHING);
  sceneManager.rings.setPayloadTrajectory(orbit.orbitRingPointsThree, result.success ? 0x2bffb0 : 0xff4d5e);
  rocket.launch(orbit, {
    onHandoff: () => {
      sceneManager.targetLevel = 1; // smooth PAD → EARTH while the rocket climbs
    },
    onInserted: () => {
      if (sm.state !== AppState.LAUNCHING) return;
      sm.transition(AppState.EVALUATING);
      setTimeout(() => finishEvaluation(mission), 1200);
    },
  });
  return true;
}

function finishEvaluation(m) {
  if (!m || m !== mission || sm.state !== AppState.EVALUATING) return;
  if (m.result.success) {
    sm.transition(AppState.SUCCESS);
    rocket.dock(sceneManager.iss.group, () => setTimeout(() => mission === m && report.show(m.result), 1200));
  } else {
    sm.transition(AppState.FAIL);
    audio.fail();
    setTimeout(() => mission === m && report.show(m.result), 1500);
  }
}

function clearMission() {
  mission = null;
  report.clear();
  rocket.reset();
  slingshot.reset();
  sceneManager.rings.clearPayloadTrajectory();
}

function backToEarth() {
  clearMission();
  if (sm.state === AppState.SUCCESS || sm.state === AppState.FAIL) sm.transition(AppState.EARTH_VIEW);
}

function retryMission() {
  backToEarth();
  sceneManager.goToView(AppState.PAD_VIEW);
}

function resetScene() {
  clearMission();
  infoCard.hide();
  calendar.visible = false;
  if (sceneManager.placed) sm.reset(AppState.SOLAR_VIEW);
  simClock.snapToLive();
}

function recenter() {
  clearMission();
  infoCard.hide();
  sceneManager.resetPlacement();
  placer.reset();
  controlConsole.hideAll();
  if (!xr.isPresenting) placer.place(null);
}

/** Demo: jump the clock to 2 min before the next Kennedy window that passes all 5 checks. */
function jumpToWindow() {
  if (!tracker.satrec) return;
  ensurePlaced();
  if (mission) backToEarth();
  selectSite('kennedy');
  const site = LAUNCH_SITES.kennedy;
  const get = (d) => tracker.getState(d);
  const energy01 = altitudeToEnergy01(DEMO_ALT_KM);
  const passes = (d, branch) => {
    const iss = get(d);
    const sol = getIdealLaunchSolutions(site, iss, d).solutions.find((s) => s.branch === branch);
    if (!sol) return false;
    const orbit = computeLaunchOrbit({ site, date: d, azimuthDeg: sol.azimuthDeg, energy01, ascentSamples: 4, ringSegments: 8 });
    return evaluateLaunch({ site, date: d, launchOrbit: orbit, issState: iss }).success;
  };
  let t = simClock.now();
  let first = null;
  for (let i = 0; i < 60; i++) {
    const w = findNextLaunchWindow(site, t, get);
    if (!w) break;
    first ??= w;
    const ms = w.date.getTime();
    if ([-60, 0, 60].every((s) => passes(new Date(ms + s * 1000), w.branch))) {
      first = w;
      break;
    }
    t = new Date(ms + 30 * 60000);
  }
  if (!first) return;
  simClock.setDate(new Date(first.date.getTime() - 120000));
  simClock.setSpeed(1);
  if (simClock.paused) simClock.togglePause();
  sceneManager.goToView(AppState.PAD_VIEW);
  console.info(`[demo] window ${first.date.toISOString()} (${first.branch}, az ${first.azimuthDeg.toFixed(1)}°)`);
}

/** Demo: aim at the ideal azimuth / 410 km and launch. */
function autoLaunch() {
  if (!sceneManager.placed) return;
  if (sm.state !== AppState.PAD_VIEW && sm.state !== AppState.AIMING) sceneManager.goToView(AppState.PAD_VIEW);
  const iss = getIssState();
  if (!iss) return;
  slingshot.ideal = getIdealLaunchSolutions(LAUNCH_SITES[sceneManager.selectedSiteId], iss, simClock.now());
  const p = slingshot.autoAim();
  if (p) launch(p);
}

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
controls.maxDistance = 12;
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

// ── Resolution for world-unit lines + particle sizing ──────────────────────
const _size = new THREE.Vector2();
function updateLineResolution() {
  const layer = xr.session?.renderState?.baseLayer;
  if (layer) {
    sceneManager.setLineResolution(layer.framebufferWidth / 2, layer.framebufferHeight);
    effects.setPixelScale(layer.framebufferHeight / 2);
  } else {
    renderer.getDrawingBufferSize(_size);
    sceneManager.setLineResolution(_size.x, _size.y);
    effects.setPixelScale(_size.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))));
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
  wristMenu.pinned = false;
  wristMenu.visible = false;
  sceneManager.worldGroup.scale.setScalar(XR_SCENE_SCALE);
  wristMenu.group.scale.setScalar(XR_UI_SCALE);
  infoCard.group.scale.setScalar(XR_UI_SCALE / XR_SCENE_SCALE);
  controlConsole.hideAll();
  clearMission();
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
  sceneManager.worldGroup.scale.setScalar(1);
  wristMenu.group.scale.setScalar(1);
  infoCard.group.scale.setScalar(1);
  controlConsole.hideAll();
  clearMission();
  sceneManager.resetPlacement();
  placer.reset();
  updateLineResolution();
}

// ── Desktop input: click = poke / place, drag rocket = slingshot, Ctrl+wheel = zoom ──
const _ndc = new THREE.Vector2();
const _ray = new THREE.Raycaster();
const _hit = new THREE.Vector3();
let downX = 0;
let downY = 0;
let downT = 0;
let desktopAiming = false;

function setNdc(e) {
  const r = renderer.domElement.getBoundingClientRect();
  _ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  _ray.setFromCamera(_ndc, camera);
}

window.addEventListener(
  'pointerdown',
  (e) => {
    if (e.target !== renderer.domElement || xr.isPresenting) return;
    downX = e.clientX;
    downY = e.clientY;
    downT = performance.now();
    setNdc(e);
    if (slingshot.canStart() && _ray.ray.distanceToPoint(slingshot.rocketCenter(_hit)) < 0.1) {
      desktopAiming = true;
      controls.enabled = false;
      slingshot.begin();
      e.stopPropagation();
    }
  },
  { capture: true },
);
window.addEventListener('pointermove', (e) => {
  if (!desktopAiming) return;
  setNdc(e);
  if (slingshot.pointOnPadPlane(_ray.ray, _hit)) slingshot.move(_hit);
});
window.addEventListener('pointerup', (e) => {
  if (desktopAiming) {
    desktopAiming = false;
    controls.enabled = !xr.isPresenting;
    slingshot.release();
    return;
  }
  if (e.target !== renderer.domElement || xr.isPresenting) return;
  const click = Math.hypot(e.clientX - downX, e.clientY - downY) < 6 && performance.now() - downT < 400;
  if (!click) return;
  setNdc(e);
  if (poke.raycastFromCamera(_ndc, camera)) return;
  if (sm.state === AppState.PLACING) placer.place(null);
});
window.addEventListener(
  'wheel',
  (e) => {
    if (!e.ctrlKey || xr.isPresenting) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.deltaY < 0) zoom.zoomIn();
    else zoom.zoomOut();
  },
  { capture: true, passive: false },
);

function ensurePlaced() {
  if (!sceneManager.placed && !xr.isPresenting) placer.place(null);
}

function setView(state) {
  ensurePlaced();
  if (mission && (sm.state === AppState.SUCCESS || sm.state === AppState.FAIL)) backToEarth();
  sceneManager.goToView(state);
}

function selectSite(id) {
  if (sm.state === AppState.LAUNCHING || sm.state === AppState.EVALUATING) return;
  sceneManager.setSelectedSite(id);
  sceneManager.refreshFaders();
}

const _menuPos = new THREE.Vector3();
function toggleDesktopMenu() {
  ensurePlaced();
  _menuPos.set(0.36, 0.22, 0.4);
  sceneManager.worldGroup.localToWorld(_menuPos);
  wristMenu.togglePinned(_menuPos);
}

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 'enter' || k === 'p') ensurePlaced();
  else if (k === '1') setView(AppState.SOLAR_VIEW);
  else if (k === '2') setView(AppState.EARTH_VIEW);
  else if (k === '3') setView(AppState.PAD_VIEW);
  else if (k === ' ') {
    simClock.togglePause();
    e.preventDefault();
  } else if (k === 'w') jumpToWindow();
  else if (k === 'r') resetScene();
  else if (k === 'g') autoLaunch();
  else if (k === 'l') simClock.snapToLive();
  else if (k === 'c') calendar.visible = !calendar.visible;
  else if (k === 'm') toggleMission();
  else if (k === 'n') toggleDesktopMenu();
  else if (k === 'h') toggleUI();
  else if (k === '+' || k === '=') zoom.zoomIn();
  else if (k === '-') zoom.zoomOut();
  else if (k === '[' || k === ']') {
    const i = LAUNCH_SITE_IDS.indexOf(sceneManager.selectedSiteId);
    selectSite(LAUNCH_SITE_IDS[(i + (k === ']' ? 1 : LAUNCH_SITE_IDS.length - 1)) % LAUNCH_SITE_IDS.length]);
  }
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
    SOLAR_VIEW: button(viewRow, 'SOLAR', 'Solar View (1)', () => setView(AppState.SOLAR_VIEW)),
    EARTH_VIEW: button(viewRow, 'EARTH', 'Earth View (2)', () => setView(AppState.EARTH_VIEW)),
    PAD_VIEW: button(viewRow, 'PAD', 'Pad View (3)', () => setView(AppState.PAD_VIEW)),
  };
  button(viewRow, '−', 'Zoom out (− or Ctrl+wheel)', () => zoom.zoomOut());
  button(viewRow, '+', 'Zoom in (+ or Ctrl+wheel)', () => zoom.zoomIn());

  const timeRow = row('TIME');
  const speeds = {};
  for (const s of [1, 60, 3600, 86400]) {
    speeds[s] = button(timeRow, `${s}×`, `${s}× simulation speed`, () => {
      simClock.setSpeed(s);
      if (simClock.paused) simClock.togglePause();
    });
  }
  const live = button(timeRow, 'LIVE', 'Snap to real time (L)', () => simClock.snapToLive());
  const pause = button(timeRow, '❚❚', 'Pause / resume (Space)', () => simClock.togglePause());

  const siteRow = row('SITE');
  const sites = {};
  LAUNCH_SITE_IDS.forEach((id) => {
    sites[id] = button(siteRow, SITE_SHORT[id], `${LAUNCH_SITES[id].name} ([ / ])`, () => selectSite(id));
  });

  const demoRow = row('DEMO');
  button(demoRow, 'WINDOW', 'Jump to 2 min before the next green Kennedy window (W)', () => jumpToWindow());
  button(demoRow, 'AUTO-LAUNCH', 'Aim at the ideal azimuth, 410 km, and launch (G)', () => autoLaunch());
  button(demoRow, 'MISSION', 'Show / hide mission report (M)', () => toggleMission());
  button(demoRow, 'MENU', 'Wrist menu (N)', () => toggleDesktopMenu());
  button(demoRow, 'RESET', 'Reset scene (R)', () => resetScene());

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
  const state = sm.state;
  for (const [k, b] of Object.entries(hud.views)) b.classList.toggle('active', state === k || (k === 'PAD_VIEW' && state === AppState.AIMING));
  for (const [s, b] of Object.entries(hud.speeds)) b.classList.toggle('active', !st.isLive && st.speed === Number(s));
  hud.live.classList.toggle('active', st.isLive);
  hud.pause.classList.toggle('active', st.paused);
  for (const [id, b] of Object.entries(hud.sites)) b.classList.toggle('active', sceneManager.selectedSiteId === id);

  const utc = st.iso.replace('T', ' ').slice(0, 19);
  const iss = getIssState();
  const issLine = iss
    ? `ISS ${fmtLat(iss.latDeg)} ${fmtLon(iss.lonDeg)}  ${iss.altitudeKm.toFixed(1)} km  ${iss.speedKms.toFixed(2)} km/s  i=${iss.inclinationDeg.toFixed(2)}°  Ω=${iss.raanDeg.toFixed(2)}°${iss.isApprox ? '  (Predicted approx.)' : ''}`
    : 'ISS —';
  const a = windowMeter.align;
  const win = a?.reachable ? `WINDOW ${a.status} ΔΩ ${a.deltaRaanDeg.toFixed(2)}°` : 'WINDOW —';
  const hs = hands.getHandState();
  hud.telemetry.textContent =
    `${utc} UTC  ·  ${st.paused ? 'PAUSED' : `${st.speed}×`}${st.isLive ? '  · LIVE' : ''}  ·  ${state}  ·  ${win}\n` +
    `${issLine}  ·  TLE ${tleStatus}\n` +
    `HANDS ${fmtHand(hs.left)}  |  ${fmtHand(hs.right)}`;
  hud.hint.textContent =
    state === AppState.PLACING
      ? 'Click the glowing reticle (or press Enter) to place the scene on the table.'
      : 'Drag to orbit · click panels/planets/pins · drag the rocket to aim · 1/2/3 views · Space pause · W window · G auto-launch · R reset';
}

// ── Main loop (setAnimationLoop is mandatory for WebXR) ─────────────────────
const UI_VIEW_STATES = new Set([AppState.EARTH_VIEW, AppState.PAD_VIEW, AppState.AIMING, AppState.LAUNCHING, AppState.EVALUATING]);
let lastMs = null;
renderer.setAnimationLoop((timeMs, frame) => {
  const dt = lastMs === null ? 0 : Math.min(0.1, Math.max(0, (timeMs - lastMs) / 1000));
  lastMs = timeMs;
  const nowMs = performance.now();
  const nowSec = nowMs / 1000;

  if (frame) {
    hands.update(frame);
    placer.update(frame, nowSec);
    gestures.update(frame, nowMs);
  } else {
    hands.update(undefined);
    placer.updateDesktop(nowSec);
    controls.update();
  }

  sceneManager.update(dt, nowSec);
  rocket.update(dt);
  slingshot.update(nowMs);
  effects.update(dt);

  const st = sm.state;
  windowMeter.visible = UI_VIEW_STATES.has(st);
  sitePicker.visible = st === AppState.EARTH_VIEW || st === AppState.PAD_VIEW || st === AppState.AIMING;
  hints.setState(st);
  for (const p of panels) p.update(nowMs);

  updateHud(nowMs);
  renderer.render(scene, camera);
});

xr.detectSupport();
console.info('[LaunchWindow XR] ready', { base: BASE });
