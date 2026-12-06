// Mission scoring (5 checks) and the live launch-window meter. Pure.

import { degToRad, radToDeg, normalizeAngle360, shortestAngleDiffDeg, clamp } from '../utils/astroMath.js';
import { circularMeanMotionRadS, nodalRegressionDegPerDay, EARTH_SIDEREAL_DEG_PER_MIN } from '../utils/units.js';
import { getSite } from './EarthSystem.js';
import { getIdealLaunchSolutions, ASCENT_DURATION_SEC } from './LaunchPhysics.js';

export const MESSAGES = Object.freeze({
  reachable: "This site can't reach the ISS orbit directly.",
  inclination: 'Wrong orbital tilt. Adjust your aim.',
  plane: "You missed the launch window. The ISS plane wasn't overhead.",
  altitudeLow: 'Too low for rendezvous.',
  altitudeHigh: 'Too high for rendezvous.',
  phasing: 'The ISS was too far ahead. Try a few minutes later.',
});

export const INCLINATION_TOLERANCE_DEG = 0.5;
export const RAAN_TOLERANCE_DEG = 1.0;
export const ALTITUDE_MIN_KM = 380;
export const ALTITUDE_MAX_KM = 440;
/** Payload catches up from a lower phasing orbit. */
export const PHASING_ORBIT_ALT_KM = 250;
export const MAX_CATCHUP_ORBITS = 16;
export const WINDOW_GREEN_DEG = 1.0;
export const WINDOW_AMBER_DEG = 12.0;

/**
 * Rate (deg/min) at which ΔRAAN = Ω_launch − Ω_iss grows: the launch plane through a fixed site
 * turns with Earth (360.9856°/day) while the ISS node regresses (J2, ≈ −5°/day).
 */
export function deltaRaanRateDegPerMin(issState) {
  const regress = nodalRegressionDegPerDay(issState.semiMajorAxisKm, issState.inclinationDeg);
  return EARTH_SIDEREAL_DEG_PER_MIN - regress / 1440;
}

/** Minutes until ΔRAAN next crosses zero going forward (0 if exactly zero). */
function minutesUntilZero(deltaDeg, rate) {
  if (Math.abs(deltaDeg) < 1e-9) return 0;
  return deltaDeg < 0 ? -deltaDeg / rate : (360 - deltaDeg) / rate;
}

/** Phase geometry for a launch: how far ahead the ISS is at insertion and how long catch-up takes. */
export function computePhasing(launchOrbit, issState) {
  const uIssAtInsertion = normalizeAngle360(
    issState.argumentOfLatitudeDeg + radToDeg(issState.meanMotionRadS * ASCENT_DURATION_SEC),
  );
  const phaseAngleDeg = normalizeAngle360(uIssAtInsertion - launchOrbit.insertionArgLatDeg);
  const dn = circularMeanMotionRadS(PHASING_ORBIT_ALT_KM) - issState.meanMotionRadS;
  const catchUpSec = dn > 0 ? degToRad(phaseAngleDeg) / dn : Infinity;
  const catchUpOrbits = catchUpSec / issState.periodSec;
  return {
    phaseAngleDeg,
    catchUpSec,
    catchUpOrbits,
    timeToDockMin: (ASCENT_DURATION_SEC + catchUpSec) / 60,
  };
}

/**
 * @returns {{ success: boolean, checks: Array, primaryFailure: null | { id, label, message },
 *            report: { date, siteName, inclinationDeg, deltaInclinationDeg, raanDeg, deltaRaanDeg,
 *                      altitudeKm, phaseAngleDeg, timeToDockMin } }}
 */
export function evaluateLaunch({ site: siteOrId, date, launchOrbit, issState }) {
  const site = getSite(siteOrId);
  const deltaInclinationDeg = launchOrbit.inclinationDeg - issState.inclinationDeg;
  const deltaRaanDeg = shortestAngleDiffDeg(launchOrbit.raanDeg, issState.raanDeg);
  const alt = launchOrbit.altitudeKm;
  const phasing = computePhasing(launchOrbit, issState);

  const reachablePass = Math.abs(site.lat) <= issState.inclinationDeg;
  const incPass = Math.abs(deltaInclinationDeg) < INCLINATION_TOLERANCE_DEG;
  const planePass = Math.abs(deltaRaanDeg) < RAAN_TOLERANCE_DEG;
  const altPass = alt >= ALTITUDE_MIN_KM && alt <= ALTITUDE_MAX_KM;
  const phasePass = phasing.catchUpOrbits <= MAX_CATCHUP_ORBITS;

  const checks = [
    { id: 'reachable', label: 'Reachable', pass: reachablePass, value: site.lat, threshold: `|lat| ≤ ${issState.inclinationDeg.toFixed(2)}°`, message: reachablePass ? null : MESSAGES.reachable },
    { id: 'inclination', label: 'Inclination match', pass: incPass, value: deltaInclinationDeg, threshold: `|Δi| < ${INCLINATION_TOLERANCE_DEG}°`, message: incPass ? null : MESSAGES.inclination },
    { id: 'plane', label: 'Plane match (timing)', pass: planePass, value: deltaRaanDeg, threshold: `|ΔΩ| < ${RAAN_TOLERANCE_DEG}°`, message: planePass ? null : MESSAGES.plane },
    { id: 'altitude', label: 'Altitude', pass: altPass, value: alt, threshold: `${ALTITUDE_MIN_KM}–${ALTITUDE_MAX_KM} km`, message: altPass ? null : alt < ALTITUDE_MIN_KM ? MESSAGES.altitudeLow : MESSAGES.altitudeHigh },
    { id: 'phasing', label: 'Phasing', pass: phasePass, value: phasing.catchUpOrbits, threshold: `≤ ${MAX_CATCHUP_ORBITS} orbits`, message: phasePass ? null : MESSAGES.phasing },
  ];
  const failed = checks.find((c) => !c.pass);

  return {
    success: !failed,
    checks,
    primaryFailure: failed ? { id: failed.id, label: failed.label, message: failed.message } : null,
    report: {
      date: new Date(date.getTime()),
      siteName: site.name,
      inclinationDeg: launchOrbit.inclinationDeg,
      deltaInclinationDeg,
      raanDeg: launchOrbit.raanDeg,
      deltaRaanDeg,
      altitudeKm: alt,
      phaseAngleDeg: phasing.phaseAngleDeg,
      timeToDockMin: phasing.timeToDockMin,
    },
  };
}

/** Live Launch Window Meter. */
export function getWindowAlignment(siteOrId, date, issState) {
  const ideal = getIdealLaunchSolutions(siteOrId, issState, date);
  if (!ideal.reachable) {
    return { reachable: false, bestBranch: null, idealAzimuthDeg: null, deltaRaanDeg: null, score: 0, status: 'RED', minutesToNextWindow: null, branches: [] };
  }
  const rate = deltaRaanRateDegPerMin(issState);
  const branches = ideal.solutions.map((s) => ({
    ...s,
    minutesToWindow: Math.abs(s.deltaRaanDeg) < WINDOW_GREEN_DEG ? 0 : minutesUntilZero(s.deltaRaanDeg, rate),
  }));
  const best = branches.reduce((a, b) => (Math.abs(b.deltaRaanDeg) < Math.abs(a.deltaRaanDeg) ? b : a));
  const absD = Math.abs(best.deltaRaanDeg);
  return {
    reachable: true,
    bestBranch: best.branch,
    idealAzimuthDeg: best.azimuthDeg,
    deltaRaanDeg: best.deltaRaanDeg,
    score: clamp(1 - absD / WINDOW_AMBER_DEG, 0, 1),
    status: absD < WINDOW_GREEN_DEG ? 'GREEN' : absD < WINDOW_AMBER_DEG ? 'AMBER' : 'RED',
    minutesToNextWindow: Math.min(...branches.map((b) => b.minutesToWindow)),
    branches,
  };
}

/**
 * Next exact in-plane instant (ΔRAAN → 0) at or after `startDate`, refined against real propagated
 * ISS states. `getIssState(date)` is injected (e.g. d => tracker.getState(d)) to keep this pure.
 * @returns {null | { date, branch, azimuthDeg, deltaRaanDeg, issState, iterations }}
 */
export function findNextLaunchWindow(siteOrId, startDate, getIssState, { branch = 'any', toleranceDeg = 0.005, maxIterations = 12 } = {}) {
  const site = getSite(siteOrId);
  let iss = getIssState(startDate);
  let ideal = getIdealLaunchSolutions(site, iss, startDate);
  if (!ideal.reachable) return null;
  const rate = deltaRaanRateDegPerMin(iss);
  const options = ideal.solutions.filter((s) => branch === 'any' || s.branch === branch);
  if (!options.length) return null;
  const pick = options.reduce((a, b) => (minutesUntilZero(b.deltaRaanDeg, rate) < minutesUntilZero(a.deltaRaanDeg, rate) ? b : a));
  let t = startDate.getTime() + minutesUntilZero(pick.deltaRaanDeg, rate) * 60000;

  let sol = pick;
  let iterations = 0;
  for (; iterations < maxIterations; iterations++) {
    const d = new Date(t);
    iss = getIssState(d);
    ideal = getIdealLaunchSolutions(site, iss, d);
    sol = ideal.solutions.find((s) => s.branch === pick.branch) ?? ideal.solutions[0];
    if (Math.abs(sol.deltaRaanDeg) < toleranceDeg) break;
    t += (-sol.deltaRaanDeg / rate) * 60000; // Newton step with the analytic rate
  }
  return { date: new Date(t), branch: sol.branch, azimuthDeg: sol.azimuthDeg, deltaRaanDeg: sol.deltaRaanDeg, issState: iss, iterations };
}
