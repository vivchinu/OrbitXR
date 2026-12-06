# LaunchWindow XR — Engineering Contract

WebXR (Meta Quest 3, `immersive-ar`) launch-window simulator: pick a launch site, aim, and launch into
the plane of a real orbital target (ISS first) at the right moment. Real ephemerides via
`astronomy-engine`, real TLE propagation via `satellite.js` (SGP4), rendering via `three`.

`README.md` is the product spec and source of numeric tolerances. This file is the **engineering
contract**. Every rule below is a MUST. If a rule and a request conflict, stop and say so.

---

## 1. Coordinate Frame Standard

| Source | Frame | Up axis | Units |
|---|---|---|---|
| `astronomy-engine` | J2000 equatorial / ECI (EQJ) | +Z (north celestial pole) | AU |
| `satellite.js` | TEME ≈ ECI (propagate), ECEF (`eciToEcf`) | +Z | km |
| Three.js scene | World | +Y | meters (scene-scaled) |

- ALL frame conversions go through **`src/utils/astroMath.js`**. No inline axis swaps anywhere else.
- The single mapping: **`(x, y, z)_ECI → (x, z, -y)_Three`**. It is right-handed
  (`X × (−Z) = +Y`) and maps the north pole to +Y.
- Units and scales live in `src/utils/units.js`:
  - `EARTH_RADIUS_KM = 6371.0` is the surface radius for sites and the globe.
  - `EARTH_EQUATORIAL_RADIUS_KM = 6378.137` is used for orbit radii (a = Re + alt) to match SGP4 altitudes.
  - `kmToEarthViewMeters` maps 6371 km to 0.20 m.
  - `auToSolarViewMeters` is the log room scale.
- Earth rotation uses sidereal time **only** from `astronomy-engine` (`getGMST` → `Astronomy.SiderealTime`),
  evaluated at **`SimClock.now()`**. Never `Date.now()` or `performance.now()` for anything physical.
  `satellite.gstime()` is allowed only for SGP4 lat/lon in `ISSTracker` (satellite.js's own convention)
  and as a cross-check in `verify.js`. The two must agree within 0.01°.
- Latitude/longitude are degrees at API boundaries and radians internally. Names say which
  (`latDeg`, `lonRad`).

## 2. Pure Simulation Boundary

- `src/sim/*` and `src/utils/*` MUST NOT import `three`, `three/*`, or touch `window`, `document`,
  `navigator`, `requestAnimationFrame`, `performance`, `AudioContext`, `fetch`, or any DOM/WebXR API.
- Sole exception: `ISSTracker.load()` takes `fetchFn` and `storage` as injected parameters. They default to
  `globalThis.fetch` and `globalThis.localStorage` only when called in the browser. Node and the tests use
  `initFromTLE()` or inject mocks.
- They are plain ESM that runs in Node. `node verify.js` imports **the same files production uses**:
  no mocks, no copies, no "test build" of the physics.
- Sim modules return plain numbers/objects (`{x, y, z}` in ECI km). `src/scene/*` converts them via
  `astroMath.js` into `THREE.Vector3`.
- Data flows one way: `SimClock → sim/* → astroMath → scene/*`. Scene and UI never write sim state
  except through explicit command methods (`sim.launch(params)`, `clock.setRate(x)`).
- Boundary check (must print nothing):
  `grep -rnE "from ['\"]three|\b(window|document|navigator)\.[A-Za-z_]" src/sim src/utils`

## 3. Asset Auto-Upgrade Rule

Every asset is optional. The app ships fully playable with **zero** files in `public/textures`,
`public/models`, `public/audio`.

- Textures (`public/textures/*`): try to load. If it fails, use a high-detail procedural `ShaderMaterial`
  (e.g. noise-based continents/oceans/clouds/night lights for Earth, granulation for the Sun).
- Models (`public/models/*`, GLB): try to load. If it fails, build a procedural mesh (lathe/cylinder
  rocket, truss pad, ISS from boxes and panels).
- Audio (`public/audio/*`): try to load. If it fails, synthesize with Web Audio (noise + filters for the
  engine roar, oscillators for UI blips).
- **Zero console errors** when assets are missing. Probe with `fetch(url, { method: 'HEAD' })` or catch the
  loader's `onError`, then log once at `console.info` level (`[assets] earth_day.jpg missing → procedural`).
  No uncaught promise rejections, no repeated 404 retries.
- All loading goes through one module (e.g. `src/scene/assetLoader.js`) so fallback logic isn't duplicated.

## 4. Quest 3 Performance & Input Rules

- Target **72–90 fps** on Quest 3 (13.9 ms → 11.1 ms frame budget). Treat a drop below 72 as a bug.
- No allocations in the render loop: reuse `Vector3`/`Quaternion`/`Matrix4` scratch objects.
- **Pool** all particle systems (exhaust, smoke, sparks): allocate once, recycle; never create
  geometries per launch.
- **Dispose** geometries, materials, textures, and render targets when a view is torn down. Each view
  module exposes `dispose()`.
- Keep draw calls low: instancing for star fields and markers, merged static geometry, no real-time
  shadows unless profiled. Use foveation; no post-processing in XR by default.
- **Hand input** is manual `XRHand` joint distance with hysteresis (not `select` events alone):
  - Index pinch: `thumb-tip` ↔ `index-finger-tip`
  - Middle pinch: `thumb-tip` ↔ `middle-finger-tip`
  - **Engage when distance `< 0.022 m`, release when `> 0.038 m`**. Between the two, keep the previous state.
  - Track state per hand and per pinch. Emit `pinchstart` / `pinchend` from `src/input/*`.
- **Desktop parity is mandatory:** every XR action has a mouse/keyboard equivalent (orbit/zoom camera,
  click equals poke or pinch, keys for view switching, launch, and time rate). `#desktop-hud` shows controls
  when not in XR. A feature without a desktop path is incomplete.

## 5. State Machine Contract

```
PLACING → SOLAR_VIEW ⇄ EARTH_VIEW ⇄ PAD_VIEW → AIMING → LAUNCHING → EVALUATING → (SUCCESS | FAIL) → EARTH_VIEW
```

- `PLACING`: user places the diorama in AR (hit-test, or a fixed placement on desktop).
- Only these transitions are legal. Implement as an explicit transition table. An illegal transition
  throws in dev and is ignored with `console.warn` in prod.
- Each state has `enter()`, `update(dt)`, `exit()`. `exit()` disposes what `enter()` created.
- The transition table is pure logic (no `three` import) so `verify.js` can walk it.

## 6. Verification Gate Rule

- **Before** editing orbital physics (`src/sim/*`, `src/utils/astroMath.js`, `verify.js`) or adding a
  mission/site/target, create the marker file:
  `node -e "require('fs').writeFileSync('.verify-active','')"`
- The Stop hook (`.claude/settings.json` → `node scripts/verify-gate.js`) then blocks the turn from
  ending until **`node verify.js` and `npm run build` both exit 0**.
- **Only `scripts/verify-gate.js` deletes `.verify-active`.** Never delete it by hand, and never weaken
  `verify.js` assertions to make the gate pass. Fix the physics.
- Without `.verify-active` the gate is a no-op, so ordinary tasks are never blocked.

## Commands

```
npm install
npm run dev        # https://<lan-ip>:5173 (self-signed; accept the cert on Quest once)
npm run build
npm run verify     # node verify.js (headless physics)
node scripts/verify-gate.js
```

## Agentic Layer

- Skills: `/build-launchwindow`, `/verify-orbital-physics`, `/add-mission <site-or-target>`
- Subagents: `orbital-planner` (read-only math/spec), `xr-scene-builder` (implements),
  `physics-verifier` (runs checks, never edits)
