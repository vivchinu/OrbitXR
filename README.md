# 🚀 LaunchWindow XR

**Throw a payload to the International Space Station from your living room.**

LaunchWindow XR is a WebXR mixed-reality simulation for **Meta Quest 3**. A live, real-time solar system and Earth–ISS system float in your room in passthrough AR. You aim and launch a rocket payload with a **hand pinch-and-pull**, watch its trajectory unfold, then **scrub time and change the calendar date** to find the launch window in which the payload actually reaches the ISS.

> Built for the hackathon · Created by **vivchinu**

---

## ✨ The core idea

Launching to the ISS is not just about *power*, it's about *timing*. The ISS orbit is a fixed plane in space while the Earth rotates underneath it. A launch only works when your launch site rotates **under that plane** and the station is in the right place to catch up with.

LaunchWindow XR makes that invisible problem tangible: you can *see* the ISS orbital plane sweeping over the globe, *feel* the launch through a slingshot pinch, and *discover* the launch window yourself by fast-forwarding time.

---

## 🥽 Platform & Requirements

| Item | Detail |
|---|---|
| Device | Meta Quest 3 (Quest 3S / Pro also work) |
| Browser | Meta Quest Browser (WebXR) |
| Session | `immersive-ar` (passthrough) |
| Input | Hand tracking (controllers optional fallback) |
| Features used | `hand-tracking`, `hit-test`, `anchors`, `plane-detection` (optional), `dom-overlay` not required |
| Hosting | **HTTPS required** for WebXR |
| Stack | Three.js · Vite · astronomy-engine · satellite.js |

---

## 🖐️ Interaction Map

| Gesture | Hand | Action |
|---|---|---|
| **Index pinch + pull** (thumb + index) | Either | Grab the rocket on the launch pad and pull back like a slingshot. Pull **direction** = launch azimuth, pull **distance** = launch energy (target altitude). Release to launch. |
| **Index pinch + drag** on empty space | Either | Move/rotate the whole scene (Earth system or solar system). |
| **Middle-finger pinch** (thumb + middle) + move hands apart/together | One or both | **Zoom in / out**. Two-hand middle pinch = scale. One-hand middle pinch + vertical move = smooth zoom between scales. |
| **Poke** (index fingertip touch) | Either | Press UI buttons: time controls, calendar, launch-site picker, reset, info cards. |
| **Poke a planet / the ISS** | Either | Show an info card (name, distance, orbital period, live position). |
| **Palm up** (optional) | Left | Summon the wrist menu. |

> WebXR only emits a generic `select` event for pinch. The **middle-finger pinch** is detected manually from the `XRHand` joint poses (`thumb-tip` ↔ `middle-finger-tip` distance) with hysteresis so it doesn't flicker.

---

## 🌍 Scales / Views

The experience has three nested scales, with a seamless zoom between them (middle pinch):

1. **Launch Pad view**: a close-up of Earth's surface around the chosen launch site, with the rocket on its pad and the slingshot aim arc.
2. **Earth Orbit view**: Earth (~40 cm globe on your table), the live ISS, its orbital plane ring, the ground track, and your payload's trajectory.
3. **Solar System view**: the Sun and planets at real-time positions for the selected date (log-scaled distances so it fits your room). Earth is highlighted; zoom into it to return to the Earth Orbit view.

---

## 🔁 User Flow

```mermaid
flowchart TD
    A[Open URL in Quest Browser] --> B[Enter AR button]
    B --> C[Passthrough starts<br/>Hit-test finds a surface]
    C --> D[Pinch to place the system<br/>Anchor created]
    D --> E[Solar System view<br/>Live date and time]
    E -->|Middle pinch zoom in on Earth| F[Earth Orbit view<br/>Live ISS + orbital plane]
    F -->|Poke: choose launch site| G[Launch Pad view]
    G --> H[Index pinch + pull back on rocket<br/>Aim arc + predicted orbit preview]
    H --> I[Release = LAUNCH]
    I --> J[Ascent animation<br/>Trajectory traced in space]
    J --> K{Mission Evaluator}
    K -->|Success| L[Docking animation<br/>Mission report card]
    K -->|Fail| M[Failure reason card<br/>Wrong plane, too low, missed phase...]
    M --> N[Poke time controls:<br/>fast-forward / change calendar date]
    N --> O[Watch ISS plane sweep over launch site<br/>Window indicator glows green]
    O --> H
    L --> P[Try another site / date or Replay]
    P --> F
```

### Step-by-step

1. **Enter AR**: the user taps *Enter AR*; the passthrough room appears.
2. **Place the system**: a reticle follows the hit-test on tables/floor. Pinch to anchor the scene.
3. **Explore**: the solar system runs live at real time. Poke planets for info cards. Middle-pinch to zoom.
4. **Zoom into Earth**: the live ISS orbits on its real track (from TLE data); its orbital plane is shown as a glowing ring.
5. **Pick a launch site**: poke one of the pins on the globe (Kennedy, Baikonur, Sriharikota, Tanegashima, Kourou).
6. **Aim & launch**: pinch the rocket, pull back. A dotted arc shows the predicted orbit and its inclination live as you aim. Release to launch.
7. **Evaluate**: the Mission Evaluator compares the resulting orbit with the ISS orbit and shows the outcome.
8. **Find the window**: on failure, use the time controls (fast-forward / calendar) to find when the site lines up with the ISS plane. A **Launch Window meter** turns green as alignment improves.
9. **Succeed**: launch inside the window → rendezvous and docking animation → mission report (date, site, inclination, time to dock).

---

## ⏱️ Time & Calendar System

A single global **SimClock** drives everything: planets, Earth rotation, the ISS, and the payload.

| Control (poke) | Effect |
|---|---|
| ⏸ / ▶ | Pause / play |
| `1×` | Real time (default, "live") |
| `60×` | 1 sec = 1 min |
| `3600×` | 1 sec = 1 hour |
| `86400×` | 1 sec = 1 day |
| ⏮ / ⏭ | Step −/+ 1 orbit (≈ 92 min) |
| 📅 Calendar | Poke-able date panel: day / month / year steppers + hour slider |
| 🔴 LIVE | Snap back to the current real date and time |

> **Accuracy note:** ISS positions come from TLE data propagated with SGP4. They're accurate for a few days around the TLE epoch and slowly drift beyond that. For far-off dates the app labels the ISS as **"Predicted (approx.)"**. Planet positions (astronomy-engine) stay accurate for centuries.

---

## 🧮 Launch Model (simplified but real)

The physics is simplified so it runs smoothly in the browser, while still being built on real orbital relationships.

**Inputs from the pinch-pull:**
- `azimuth` (direction of pull, projected on the local horizon)
- `energy` (pull distance → target orbit altitude, clamped 150–600 km)
- `site latitude / longitude`, `launch time` (from SimClock)

**Resulting orbit:**
- **Inclination**: `cos(i) = cos(latitude) × sin(azimuth)`
- **RAAN** (orbit plane orientation): computed from the site's longitude, sidereal time at launch, and azimuth
- **Altitude**: from energy

**Mission Evaluator: success if all pass:**

| Check | Rule | Failure message |
|---|---|---|
| Reachable | site latitude ≤ ISS inclination (51.6°) | "This site can't reach the ISS orbit directly." |
| Inclination match | \|Δi\| < 0.5° | "Wrong orbital tilt. Adjust your aim." |
| Plane match (timing) | \|ΔRAAN\| < 1° | "You missed the launch window. The ISS plane wasn't overhead." |
| Altitude | 380–440 km | "Too low / too high for rendezvous." |
| Phasing | ISS catch-up achievable within N orbits | "The ISS was too far ahead. Try a few minutes later." |

The **Launch Window meter** shows ΔRAAN live while time is scrubbed, so users *see* the window approaching.

---

## 🗂️ Project Structure

```
launchwindow-xr/
├── index.html
├── package.json
├── vite.config.js              # HTTPS dev server (basic-ssl plugin)
├── public/
│   ├── textures/               # earth_day, earth_night, clouds, planets, sun
│   ├── models/                 # rocket.glb, iss.glb, launchpad.glb
│   ├── audio/                  # launch rumble, UI clicks, docking chime
│   └── data/
│       └── iss_fallback.tle    # bundled TLE if network fetch fails
└── src/
    ├── main.js                 # boot, renderer, XR button, main loop
    ├── xr/
    │   ├── XRSession.js        # immersive-ar session + required features
    │   ├── HitTestPlacer.js    # reticle + anchor placement
    │   └── HandTracking.js     # joint access, pinch detection (index & middle)
    ├── input/
    │   ├── GestureManager.js   # routes gestures → actions, hysteresis, states
    │   ├── SlingshotAim.js     # index pinch-pull → azimuth + energy
    │   ├── ZoomController.js   # middle pinch → scale transitions
    │   └── PokeInteractor.js   # fingertip collision with UI buttons
    ├── sim/
    │   ├── SimClock.js         # global time, speed multiplier, calendar set
    │   ├── SolarSystem.js      # planet positions (astronomy-engine)
    │   ├── EarthSystem.js      # Earth rotation (sidereal time), sites
    │   ├── ISSTracker.js       # TLE fetch + SGP4 propagation (satellite.js)
    │   ├── LaunchPhysics.js    # azimuth/energy → orbit elements, ascent path
    │   └── MissionEvaluator.js # success checks + failure reasons
    ├── scene/
    │   ├── SceneManager.js     # view states: SOLAR / EARTH / PAD
    │   ├── PlanetMeshes.js
    │   ├── OrbitRings.js       # ISS plane, planet orbits, payload trail
    │   ├── Rocket.js
    │   └── Effects.js          # exhaust particles, glow, docking FX
    ├── ui/
    │   ├── TimePanel.js        # play/pause/speed buttons
    │   ├── CalendarPanel.js    # date/time steppers
    │   ├── SitePicker.js       # launch site pins
    │   ├── InfoCard.js         # planet / ISS cards
    │   ├── WindowMeter.js      # launch window alignment gauge
    │   └── MissionReport.js
    └── utils/
        ├── units.js            # km ↔ scene scale, log-distance mapping
        └── astroMath.js        # sidereal time, frame conversions
```

---

## 🧩 Architecture

```mermaid
flowchart LR
    subgraph Input
        HT[HandTracking] --> GM[GestureManager]
        GM --> SA[SlingshotAim]
        GM --> ZC[ZoomController]
        GM --> PI[PokeInteractor]
    end
    subgraph Simulation
        CLK[SimClock] --> SS[SolarSystem]
        CLK --> ES[EarthSystem]
        CLK --> ISS[ISSTracker]
        SA --> LP[LaunchPhysics]
        CLK --> LP
        LP --> ME[MissionEvaluator]
        ISS --> ME
        ES --> ME
    end
    subgraph Presentation
        SM[SceneManager]
        UI[UI Panels]
    end
    PI --> UI
    UI --> CLK
    ZC --> SM
    SS --> SM
    ES --> SM
    ISS --> SM
    LP --> SM
    ME --> UI
```

**App state machine:**

```
PLACING → SOLAR_VIEW ⇄ EARTH_VIEW ⇄ PAD_VIEW → AIMING → LAUNCHING → EVALUATING → (SUCCESS | FAIL) → EARTH_VIEW
```

---

## 🌐 Data Sources

| Data | Source |
|---|---|
| ISS orbit (TLE) | CelesTrak GP endpoint: `https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE` (cached; bundled fallback) |
| Planet positions | `astronomy-engine` (offline, no API) |
| Earth rotation | Greenwich sidereal time from `astronomy-engine` |
| Textures | NASA Visible Earth / Solar System Scope (check each license) |

---

## 🛠️ Setup

```bash
git clone <repo-url> launchwindow-xr
cd launchwindow-xr
npm install
npm run dev -- --host      # HTTPS dev server on your LAN
```

1. Put the Quest 3 on the same Wi-Fi network.
2. In the Quest Browser, open `https://<your-pc-ip>:5173` and accept the self-signed certificate.
3. Tap **Enter AR**.

**Alternative (USB):** `adb reverse tcp:5173 tcp:5173`, then open `https://localhost:5173` on the Quest.

**Desktop testing:** use Meta's **Immersive Web Emulator** browser extension to simulate the Quest 3 and hands.

**Dependencies:**
```bash
npm i three astronomy-engine satellite.js
npm i -D vite @vitejs/plugin-basic-ssl
```

---

## 🗓️ Build Plan (hackathon)

| Phase | Goal | Done when |
|---|---|---|
| 1. XR shell | AR session, hit-test placement, hand joints visible | Scene anchored on table |
| 2. Live sky | SimClock + solar system + Earth rotation + live ISS | ISS moves on correct track |
| 3. Gestures | Index pinch, middle pinch, poke all detected reliably | Debug HUD shows each gesture |
| 4. Time UI | Time speed buttons + calendar panel | Scrubbing moves all bodies in sync |
| 5. Launch | Slingshot aim, orbit preview, ascent animation | Payload flies a visible path |
| 6. Evaluate | Mission Evaluator + window meter + result cards | Success/failure is explained |
| 7. Polish | Docking animation, audio, particles, onboarding hints | Demo-ready 2-minute run |

---

## 🎬 Demo Script (≈2 min)

1. Enter AR → the solar system blooms on the coffee table, live for today's date.
2. Middle-pinch zoom into Earth → the real ISS is passing over its true location right now.
3. Pick Kennedy → pinch and pull the rocket → launch → **fail**: "You missed the launch window."
4. Poke `3600×` → watch the ISS plane sweep toward Florida → the window meter turns green.
5. Launch again → payload rises, catches up → **docks**. Mission report pops up.
6. Zoom all the way out → "and that's how timing works in space."

---

## 🔮 Stretch Goals

- Voice commands ("fast-forward to tomorrow morning") with Claude as a mission-control narrator
- Multiplayer: two Quests compete for the same window
- Other targets: Tiangong, the Moon (Artemis-style trans-lunar injection)
- Real historical launches as replayable missions
- Teaching mode for classrooms

---

## 📄 License & Credits

- Code: MIT (or your choice)
- Concept, design & development: **vivchinu**
- Orbital data: CelesTrak · Ephemerides: astronomy-engine · SGP4: satellite.js
