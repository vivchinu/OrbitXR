---
name: add-mission
description: Adds a new launch site or orbital target (e.g., Tiangong, Moon, polar orbit) with full physics verification.
argument-hint: "[launch-site-or-target]"
---

# Add Mission: $ARGUMENTS

Adds one launch site **or** one orbital target to LaunchWindow XR, end to end, with a verification
assertion. Follow `CLAUDE.md` throughout.

## 0. Arm the gate (first action)

```
node -e "require('fs').writeFileSync('.verify-active','')"
```

The Stop hook will not let the task finish until `node verify.js` and `npm run build` both pass.

## 1. Classify and plan (invoke `orbital-planner`)

Decide which kind `$ARGUMENTS` is:

- **Launch site:** needs name, id, geodetic lat/lon (degrees, ≥ 4 decimals), altitude, allowed azimuth
  corridor (range-safety limits), and a source citation.
  - Minimum reachable inclination = `|lat|`.
  - For each existing target, check reachability: `sin Az = cos i / cos φ` must have a solution inside
    the azimuth corridor.
- **Orbital target:** needs a propagation method:
  - TLE satellite (e.g. Tiangong): TLE in `public/data/*.json` **plus** an embedded fallback copy in
    `src/sim/` so verification runs offline. State the expected altitude band and inclination.
  - Ephemeris body (e.g. Moon): an `astronomy-engine` body with an expected distance range
    (Moon: 356,000–407,000 km).
  - Synthetic orbit (e.g. polar or sun-synchronous): Keplerian elements (a, e, i, Ω, ω, ν) and an epoch.

Ask the planner for the exact parameters, the equations used, and **at least one `verify.js` assertion with
numeric tolerances**. If a parameter can't be sourced, stop and ask the user. Do not invent values.

## 2. Add it to the simulation (`src/sim/`)

- Add the entry to the existing registry (for example `src/sim/sites.js` or `src/sim/targets.js`). Never
  add a parallel list. Match the existing schema exactly.
- Stay pure: no `three`, no DOM. Output is ECI km through the existing APIs.
- A new propagator type goes behind the existing target interface (`positionAt(date) → {x,y,z}` km ECI,
  `elementsAt(date)`), not as a special case in the callers.

## 3. Wire scene and UI

- Scene marker in `src/scene/*`: position it through `astroMath.js` only. Use a procedural fallback per the
  Asset Auto-Upgrade Rule, so a missing asset logs no errors.
- UI: add it to the site or target picker in `src/ui/*`, in the 3D poke UI **and** the desktop
  HUD/keyboard path.
- Dispose any new geometry or material on view exit.

## 4. Add verification (`verify.js`)

At minimum:
- Sites: the lat/lon → ECEF → lat/lon round-trip, and `cos i = cos φ sin Az` against one existing target.
- TLE targets: SGP4 altitude band and inclination from `h = r × v`.
- Ephemeris targets: distance range at two epochs.
- Evaluator: one launch to this target that yields SUCCESS and one that yields a specific FAIL branch.

Print each check as `PASS|FAIL <Module> <check> measured=<v> expected=<range>`.

## 5. Pass the gate

Run `physics-verifier` (or `/verify-orbital-physics`). Fix the physics, never the tolerances, for up to
3 rounds. Finish only when the Stop hook passes and `scripts/verify-gate.js` has removed `.verify-active`.

## Report

Parameters and their sources, files touched, and the new verify.js checks with their measured values.
