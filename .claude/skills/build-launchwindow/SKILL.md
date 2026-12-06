---
name: build-launchwindow
description: Orchestrates phased development of LaunchWindow XR using orbital-planner, xr-scene-builder, and physics-verifier subagents.
---

# Build LaunchWindow XR (phased orchestration)

Use this to build any phase or feature of LaunchWindow XR. You are the **orchestrator**: you route work
between three subagents and you own the final report. Read `CLAUDE.md` and the relevant `README.md`
section before you start.

## Inputs

- The phase or feature to build (for example "Part 2: SimClock + SolarSystem + EarthSystem").
- If none is given, ask which part. Do not guess scope.

## Workflow checklist (do every step in order)

1. **Scope lock.** Restate the phase in one paragraph: files to create or modify and files that must
   NOT be touched. Respect the user's stated part boundary exactly.
2. **Arm the gate.** Create the marker before any physics work:
   `node -e "require('fs').writeFileSync('.verify-active','')"`
   This is required whenever the phase touches `src/sim/*`, `src/utils/astroMath.js`, `verify.js`, or any
   mission/site/target. Pure scene/UI work with no physics change may skip it.
3. **Plan: invoke `orbital-planner`.** Ask it for:
   - Module interfaces (exports, signatures, units, frames) for every sim/util file in scope.
   - The equations involved (GMST/sidereal rotation, SGP4 usage, `cos i = cos φ · sin Az`, RAAN timing).
   - The exact `verify.js` assertions with numeric tolerances from `README.md`.
   - The state-machine transitions affected.
   Keep its output. Do not write code yet.
4. **Implement: invoke `xr-scene-builder`.** Pass it the planner's spec verbatim, plus the scope lock and
   the `CLAUDE.md` contracts that apply (frame mapping, pure sim boundary, asset fallback, Quest 3
   performance, desktop parity). It writes the code and the `verify.js` assertions.
5. **Verify: invoke `physics-verifier`.** It runs `node verify.js` and `npm run build` and returns a strict
   PASS/FAIL report with numeric drift.
6. **Fix loop (max 3 rounds).** On FAIL, send the verifier's exact diagnostics back to `xr-scene-builder`.
   If the failure is a math or spec error rather than a coding error, send it to `orbital-planner` first.
   Re-run `physics-verifier`. Count rounds.
   - After **3 failed rounds**, stop. Report the remaining failures, what you tried, and a hypothesis,
     and ask the user. Never loosen tolerances to force a pass.
7. **Boundary audit.** Confirm this prints nothing:
   `grep -rnE "from ['\"]three|\b(window|document|navigator)\.[A-Za-z_]" src/sim src/utils`
8. **Finish.** Let the Stop hook run `scripts/verify-gate.js`. It deletes `.verify-active` only when both
   checks pass. Then report:
   - Files created or modified
   - The verification table (from `physics-verifier`)
   - Known gaps or deferred items for the next part

## Rules

- Never skip the planner for physics work. Never let the builder self-certify; only `physics-verifier`
  output counts as evidence.
- Never delete `.verify-active` yourself.
- Stay inside the requested part. Do not write files that belong to later parts.
