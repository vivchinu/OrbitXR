---
name: verify-orbital-physics
description: Runs headless orbital physics verification and Vite production build, then updates verification.md with a pass/fail table.
---

# Verify Orbital Physics

Runs the production physics headlessly and the production build, then records the results in
`verification.md` at the project root. Delegate the running to the `physics-verifier` subagent when
available. Otherwise run the commands yourself, but never edit source to make a check pass.

## Steps

1. Run `node verify.js` and capture stdout, stderr, and the exit code.
2. Run `npm run build` and capture the exit code and any error or warning lines.
3. Map each `verify.js` check line to the table below. `verify.js` should print one line per check in the form
   `PASS|FAIL <Module> <check> measured=<value> expected=<range>`; parse those lines.
4. Overwrite `verification.md` with the table format below.
5. Overall status is **PASS only if both commands exited 0 and every row is PASS**. A check that is
   missing from the output is **FAIL (not run)**, never PASS.

## Required checks

| Module | Check | Expected |
|---|---|---|
| `SimClock` | `now()` advances by `dt × rate`; pause freezes time; `setRate` / `setTime` are deterministic | exact (±1 ms) |
| `SolarSystem` | Sun–Earth distance at the test epoch | 0.983–1.017 AU |
| `SolarSystem` | Planet positions converted through `astroMath` keep their norm (frame mapping preserves length) | ±1e-9 relative |
| `EarthSystem` | Sidereal angle from `Astronomy.SiderealTime` vs `satellite.gstime` at 3 epochs | ≤ 0.01° |
| `EarthSystem` | Earth rotation angle at `SimClock.now()` matches the sidereal angle (no wall-clock leak) | ≤ 0.01° |
| `EarthSystem` | 5 launch sites: lat/lon → ECEF → lat/lon round-trip; ECEF radius ≈ 6378.137 km (or WGS-84 ellipsoid) | ≤ 1e-6° / ≤ 22 km |
| `ISSTracker` | SGP4 altitude from the bundled TLE near its epoch | 380–440 km |
| `ISSTracker` | Inclination from the angular momentum vector `h = r × v` | 51.6° ± 0.3° |
| `LaunchPhysics` | `cos i = cos φ · sin Az` for each site (forward and inverse) | ≤ 0.05° |
| `LaunchPhysics` | Unreachable inclination (`i < |φ|`) is rejected | rejected |
| `LaunchPhysics` | RAAN at launch time vs target RAAN (in-plane window) | ≤ README tolerance |
| `MissionEvaluator` | All 5 outcome branches reached by a crafted input each (SUCCESS + 4 distinct FAIL reasons, as defined in README.md) | each branch hit once |
| `Build` | `npm run build` | exit 0 |
| `Verify` | `node verify.js` | exit 0 |

If `README.md` specifies a tighter tolerance than this table, README wins. Use README's value and note it.

## `verification.md` format

```markdown
# Verification Report

- **Date:** <ISO timestamp>
- **Overall:** PASS | FAIL
- **node verify.js:** exit <code>
- **npm run build:** exit <code>

| # | Module | Check | Measured | Expected | Result |
|---|--------|-------|----------|----------|--------|
| 1 | SimClock | rate scaling | 3600.000 s | 3600 ± 0.001 s | ✅ PASS |
| 2 | ISSTracker | altitude | 418.2 km | 380–440 km | ✅ PASS |
| … | … | … | … | … | ❌ FAIL |

## Failures
<For each FAIL: the exact output line, the numeric drift (measured − expected), and the likely source file.>
```

## Rules

- Report real measured numbers, never "looks right".
- Do not edit `verify.js` tolerances to pass. Failing physics gets fixed in `src/sim/*` or `src/utils/*`.
- Do not delete `.verify-active`; the Stop hook (`scripts/verify-gate.js`) does that.
