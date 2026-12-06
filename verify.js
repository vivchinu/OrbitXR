// Headless physics verification for LaunchWindow XR.
// Imports the exact production modules from src/sim/index.js (no mocks of physics), checks every
// Part 2 requirement, writes verification.md, and exits 0 only if 100% of checks pass.

import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as satellite from 'satellite.js';
import {
  SimClock, SPEED_PRESETS, ORBIT_STEP_SEC,
  getSolarSystemState, getSunDirection, PLANET_NAMES,
  LAUNCH_SITES, LAUNCH_SITE_IDS, getSiteState, getEarthRotationRad,
  ISSTracker,
  computeLaunchOrbit, getIdealLaunchSolutions, altitudeToEnergy01,
  evaluateLaunch, getWindowAlignment, findNextLaunchWindow, MESSAGES,
  ISS_ORBIT_PERIOD_SEC, EARTH_RADIUS_KM, auToSolarViewMeters, solarViewMetersToAu,
  getGMST, radToDeg, degToRad, normalizeAngle360, shortestAngleDiffDeg,
  dot, norm, eciToThree, threeToEci, eciToEcef, ecefToEci, geodeticToEcef,
} from './src/sim/index.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const results = [];

const fmt = (v, d = 4) => (typeof v === 'number' ? (Number.isFinite(v) ? +v.toFixed(d) : String(v)) : String(v));

function check(module, name, pass, measured, expected) {
  const r = { module, name, pass: !!pass, measured: fmt(measured), expected: String(expected) };
  results.push(r);
  console.log(`${r.pass ? 'PASS' : 'FAIL'} ${module} ${name} measured=${r.measured} expected=${r.expected}`);
  return r.pass;
}

function guard(module, name, fn) {
  try {
    fn();
  } catch (err) {
    check(module, name, false, `threw: ${err.message}`, 'no exception');
  }
}

const near = (a, b, tol) => Math.abs(a - b) <= tol;

// ── Fixtures ────────────────────────────────────────────────────────────────
const TLE_TEXT = readFileSync(join(ROOT, 'public/data/iss_fallback.tle'), 'utf8');
const EPOCH = new Date(Date.UTC(2026, 11, 6, 12, 0, 0)); // TLE epoch 26340.50000000
const tracker = new ISSTracker();

// ── 1. SimClock ─────────────────────────────────────────────────────────────
guard('SimClock', 'suite', () => {
  const LIVE_MS = Date.UTC(2026, 11, 6, 15, 30, 0);
  const clock = new SimClock({ startMs: EPOCH.getTime(), nowFn: () => LIVE_MS });
  check('SimClock', 'defaults (paused=false, speed=1)', !clock.paused && clock.speed === 1, `${clock.paused}/${clock.speed}`, 'false/1');

  for (const s of SPEED_PRESETS) {
    clock.setSpeed(s);
    const t0 = clock.timeMs;
    for (let k = 0; k < 600; k++) clock.tick(1 / 60); // 10 s of 60 Hz frames
    const dt = (clock.timeMs - t0) / 1000;
    check('SimClock', `${s}x tick accuracy (10 s real)`, near(dt, 10 * s, 0.001), `${fmt(dt, 6)} s`, `${10 * s} ± 0.001 s`);
  }

  clock.setSpeed(1);
  clock.pause();
  const tp = clock.timeMs;
  clock.tick(5);
  check('SimClock', 'pause freezes time', clock.timeMs === tp && clock.paused, clock.timeMs - tp, '0 ms');
  clock.togglePause();
  check('SimClock', 'togglePause resumes', !clock.paused, clock.paused, 'false');

  const ts = clock.timeMs;
  clock.stepOrbit(+1);
  check('SimClock', 'stepOrbit(+1) = +5520 s', clock.timeMs - ts === ORBIT_STEP_SEC * 1000 && ORBIT_STEP_SEC === 5520, (clock.timeMs - ts) / 1000, '5520 s');
  clock.stepOrbit(-1);
  check('SimClock', 'stepOrbit(-1) returns', clock.timeMs === ts, (clock.timeMs - ts) / 1000, '0 s');

  tracker.initFromTLE(TLE_TEXT, 'fallback');
  const relErr = Math.abs(ISS_ORBIT_PERIOD_SEC - tracker.periodSec) / tracker.periodSec;
  check('SimClock', 'ISS_ORBIT_PERIOD_SEC (5560 s) vs TLE period', ISS_ORBIT_PERIOD_SEC === 5560 && relErr < 0.01, `${fmt(tracker.periodSec, 1)} s (${fmt(relErr * 100, 2)}%)`, '5560 s within 1%');

  clock.setDate(new Date(Date.UTC(2026, 11, 31, 22, 0, 0)));
  clock.adjustCalendar({ day: 1, hour: 3 });
  check('SimClock', 'adjustCalendar day+1 hour+3 (year rollover)', clock.now().toISOString() === '2027-01-02T01:00:00.000Z', clock.now().toISOString(), '2027-01-02T01:00:00.000Z');
  clock.adjustCalendar({ year: 1, month: -1 });
  check('SimClock', 'adjustCalendar year+1 month-1', clock.now().toISOString() === '2027-12-02T01:00:00.000Z', clock.now().toISOString(), '2027-12-02T01:00:00.000Z');

  clock.setSpeed(3600);
  check('SimClock', 'isLive cleared by setDate/setSpeed', clock.isLive === false, clock.isLive, 'false');
  clock.snapToLive();
  const st = clock.getState();
  check('SimClock', 'snapToLive', st.timeMs === LIVE_MS && st.speed === 1 && !st.paused && st.isLive, `${st.iso} ${st.speed}x live=${st.isLive}`, `${new Date(LIVE_MS).toISOString()} 1x live=true`);
  check('SimClock', 'now() returns Date', clock.now() instanceof Date, typeof clock.now(), 'Date');
});

// ── 2. SolarSystem ──────────────────────────────────────────────────────────
guard('SolarSystem', 'suite', () => {
  const ss = getSolarSystemState(EPOCH, { pathSamples: 32 });
  const names = [...PLANET_NAMES, 'Moon'];
  const missing = names.filter((n) => !ss.bodies[n]);
  check('SolarSystem', '8 planets + Moon present', missing.length === 0, missing.length ? `missing ${missing}` : 9, '9 bodies');

  const e = ss.bodies.Earth.distanceAu;
  check('SolarSystem', 'Earth heliocentric distance', e >= 0.98 && e <= 1.02, `${fmt(e, 5)} AU`, '0.98–1.02 AU');
  const m = ss.bodies.Mars.distanceAu;
  check('SolarSystem', 'Mars heliocentric distance', m >= 1.38 && m <= 1.67, `${fmt(m, 5)} AU`, '1.38–1.67 AU');
  const moonKm = ss.bodies.Moon.distanceKm;
  check('SolarSystem', 'Moon geocentric distance', moonKm >= 356000 && moonKm <= 407000, `${fmt(moonKm, 0)} km`, '356000–407000 km');

  let mono = true;
  let prev = -1;
  for (let au = 0; au <= 40; au += 0.01) {
    const r = auToSolarViewMeters(au);
    if (!(r > prev) && au > 0) mono = false;
    prev = r;
  }
  check('SolarSystem', 'log room scale strictly monotonic (0–40 AU)', mono && auToSolarViewMeters(0) === 0, mono, 'strictly increasing, r(0)=0');
  const inv = Math.abs(solarViewMetersToAu(auToSolarViewMeters(17.3)) - 17.3);
  check('SolarSystem', 'log room scale invertible', inv < 1e-9, inv, '< 1e-9 AU');

  const radii = PLANET_NAMES.map((n) => norm(ss.bodies[n].positionThree));
  const ordered = radii.every((r, i) => i === 0 || r > radii[i - 1]);
  const maxR = Math.max(...radii);
  check('SolarSystem', 'planet room radii ordered Mercury→Neptune', ordered, radii.map((r) => r.toFixed(3)).join(','), 'strictly increasing');
  check('SolarSystem', 'all planets within 0.70 m room radius', maxR < 0.7, `${fmt(maxR, 4)} m`, '< 0.70 m');
  check('SolarSystem', 'Earth room radius ≈ 0.24 m', near(norm(ss.bodies.Earth.positionThree), 0.24, 0.01), `${fmt(norm(ss.bodies.Earth.positionThree), 4)} m`, '0.24 ± 0.01 m');
  const pathOk = PLANET_NAMES.every((n) => ss.bodies[n].orbitPathThree.length === 32);
  check('SolarSystem', 'orbit path samples', pathOk, 32, '32 per planet');

  const sun = getSunDirection(EPOCH);
  const earthHelio = ss.bodies.Earth.helioAu;
  const cosAng = -dot(sun.eci, earthHelio) / norm(earthHelio);
  const angDeg = radToDeg(Math.acos(Math.min(1, cosAng)));
  check('SolarSystem', 'Sun direction = −Earth heliocentric', angDeg < 0.05 && near(norm(sun.eci), 1, 1e-12), `${fmt(angDeg, 5)}°`, '< 0.05° (aberration)');
  const three = sun.three;
  check('SolarSystem', 'Sun direction ECI→Three mapping', near(three.x, sun.eci.x, 1e-15) && near(three.y, sun.eci.z, 1e-15) && near(three.z, -sun.eci.y, 1e-15), 'x,z,-y', '(x, z, −y)');
});

// ── 3. EarthSystem ──────────────────────────────────────────────────────────
guard('EarthSystem', 'suite', () => {
  const expected = {
    kennedy: [28.5729, -80.649], baikonur: [45.9646, 63.3052], sriharikota: [13.7199, 80.2304],
    tanegashima: [30.4009, 130.9777], kourou: [5.236, -52.7686],
  };
  const okSites = Object.entries(expected).every(([id, [lat, lon]]) => LAUNCH_SITES[id]?.lat === lat && LAUNCH_SITES[id]?.lon === lon);
  check('EarthSystem', '5 README launch sites (exact coords)', okSites && LAUNCH_SITE_IDS.length === 5, LAUNCH_SITE_IDS.join(','), Object.keys(expected).join(','));

  const g0 = radToDeg(getGMST(EPOCH));
  const g1 = radToDeg(getGMST(new Date(EPOCH.getTime() + 86400000)));
  const adv = 360 + normalizeAngle360(g1 - g0);
  check('EarthSystem', 'GMST advance over 24 solar hours', near(adv, 360.9856, 0.05), `${fmt(adv, 5)}°`, '360.9856 ± 0.05°');

  let maxDiff = 0;
  for (const d of [EPOCH, new Date(Date.UTC(2026, 0, 1)), new Date(Date.UTC(2027, 6, 15, 7, 13))]) {
    maxDiff = Math.max(maxDiff, Math.abs(shortestAngleDiffDeg(radToDeg(getGMST(d)), radToDeg(satellite.gstime(d)))));
  }
  check('EarthSystem', 'astronomy-engine sidereal vs satellite.gstime', maxDiff <= 0.01, `${fmt(maxDiff, 6)}°`, '≤ 0.01°');

  let maxOrtho = 0;
  let maxRot = 0;
  let maxRound = 0;
  for (const id of LAUNCH_SITE_IDS) {
    const s = getSiteState(id, EPOCH);
    const { east, north, up } = s.enuEci;
    maxOrtho = Math.max(maxOrtho, Math.abs(dot(east, north)), Math.abs(dot(north, up)), Math.abs(dot(up, east)),
      Math.abs(norm(east) - 1), Math.abs(norm(north) - 1), Math.abs(norm(up) - 1), Math.abs(dot(up, s.eciHat) - 1));
    // Earth-fixed globe point rotated about Three +Y by getEarthRotationRad == inertial position
    const th = getEarthRotationRad(EPOCH);
    const p = s.positionEarthFixedThree;
    const rot = { x: p.x * Math.cos(th) + p.z * Math.sin(th), y: p.y, z: -p.x * Math.sin(th) + p.z * Math.cos(th) };
    maxRot = Math.max(maxRot, norm({ x: rot.x - s.positionThree.x, y: rot.y - s.positionThree.y, z: rot.z - s.positionThree.z }));
    const back = eciToEcef(ecefToEci(geodeticToEcef(s.site.lat, s.site.lon), 1.234), 1.234);
    const ecef = geodeticToEcef(s.site.lat, s.site.lon);
    maxRound = Math.max(maxRound, norm({ x: back.x - ecef.x, y: back.y - ecef.y, z: back.z - ecef.z }));
    const t3 = threeToEci(eciToThree(s.eciKm, 2), 2);
    maxRound = Math.max(maxRound, norm({ x: t3.x - s.eciKm.x, y: t3.y - s.eciKm.y, z: t3.z - s.eciKm.z }));
  }
  check('EarthSystem', 'ENU orthonormal, up = r̂ (5 sites)', maxOrtho < 1e-12, maxOrtho, '< 1e-12');
  check('EarthSystem', 'globe rotation.y = GMST reproduces ECI', maxRot < 1e-12, `${maxRot} m`, '< 1e-12 m');
  check('EarthSystem', 'ECEF↔ECI and ECI↔Three round-trips', maxRound < 1e-9, `${maxRound} km`, '< 1e-9 km');
});

// ── 4. ISSTracker ───────────────────────────────────────────────────────────
await (async () => {
  try {
    const t = new ISSTracker().initFromTLE(TLE_TEXT);
    check('ISSTracker', 'parse iss_fallback.tle (satrec.error)', t.satrec.error === 0, t.satrec.error, '0');
    check('ISSTracker', 'TLE epoch = 2026-12-06T12:00Z', Math.abs(t.epochDate - EPOCH) < 1000, t.epochDate.toISOString(), EPOCH.toISOString());

    const s = t.getState(EPOCH);
    check('ISSTracker', 'altitude at epoch', s.altitudeKm >= 380 && s.altitudeKm <= 440, `${fmt(s.altitudeKm, 2)} km`, '380–440 km');
    let minA = Infinity;
    let maxA = -Infinity;
    for (let k = 0; k <= 96; k++) {
      const a = t.getState(new Date(EPOCH.getTime() + k * 60000)).altitudeKm;
      minA = Math.min(minA, a);
      maxA = Math.max(maxA, a);
    }
    check('ISSTracker', 'altitude over one orbit', minA >= 380 && maxA <= 440, `${fmt(minA, 1)}–${fmt(maxA, 1)} km`, '380–440 km');
    check('ISSTracker', 'inclination from h = r × v', s.inclinationDeg >= 51.4 && s.inclinationDeg <= 51.8, `${fmt(s.inclinationDeg, 4)}°`, '51.4–51.8°');
    check('ISSTracker', 'RAAN in [0, 360)', s.raanDeg >= 0 && s.raanDeg < 360, `${fmt(s.raanDeg, 4)}°`, '[0, 360)');
    const inPlane = Math.abs(dot(s.positionEciKm, s.planeNormalEci)) / norm(s.positionEciKm);
    check('ISSTracker', 'position lies in plane (r̂·n̂)', inPlane < 1e-12 && near(norm(s.planeNormalEci), 1, 1e-12), inPlane, '< 1e-12');
    check('ISSTracker', 'speed ~7.66 km/s', s.speedKms > 7.5 && s.speedKms < 7.8, `${fmt(s.speedKms, 4)} km/s`, '7.5–7.8 km/s');
    check('ISSTracker', 'isApprox false near epoch (+1 h)', t.getState(new Date(EPOCH.getTime() + 3600000)).isApprox === false, 'false', 'false');
    const later = t.getState(new Date(EPOCH.getTime() + 30 * 86400000));
    check('ISSTracker', 'isApprox true at +30 days', later.isApprox === true && later.label === 'Predicted (approx.)', `${later.isApprox} "${later.label}"`, 'true "Predicted (approx.)"');

    const ring = t.getOrbitRingPoints(EPOCH, 128);
    const ringPlane = Math.max(...ring.map((p) => Math.abs(dot(threeToEci(p), s.planeNormalEci)) / norm(p)));
    check('ISSTracker', 'orbit ring 129 pts in plane', ring.length === 129 && ringPlane < 1e-9, `${ring.length} pts, ${ringPlane}`, '129, < 1e-9');
    const gt = t.getGroundTrack(EPOCH, 96);
    const maxLat = Math.max(...gt.latLon.map((p) => Math.abs(p.latDeg)));
    const gtR = norm(gt.pointsEarthFixedThree[0]);
    check('ISSTracker', 'ground track: 97 pts, |lat| ≤ inclination', gt.latLon.length === 97 && maxLat <= s.inclinationDeg + 0.3 && maxLat > 50, `${gt.latLon.length} pts, max|lat| ${fmt(maxLat, 3)}°`, '97, 50° < max ≤ i + 0.3°');
    check('ISSTracker', 'ground track on globe surface', near(gtR, 0.2 * 1.004, 1e-9), `${fmt(gtR, 6)} m`, '0.2008 m');

    // Browser loader fallbacks (injected fetch/storage; no network in Node)
    const mem = new Map();
    const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
    const okRes = (txt) => ({ ok: true, status: 200, text: async () => txt });
    const origInfo = console.info;
    console.info = () => {};
    const viaFallback = await new ISSTracker().load({
      storage,
      fetchFn: async (url) => (url.includes('celestrak') ? Promise.reject(new Error('offline')) : okRes(TLE_TEXT)),
    });
    console.info = origInfo;
    check('ISSTracker', 'load(): CelesTrak offline → bundled fallback', viaFallback.source === 'fallback', viaFallback.source, 'fallback');
    const viaLive = await new ISSTracker().load({ storage, nowMs: 1000, fetchFn: async () => okRes(TLE_TEXT) });
    const viaCache = await new ISSTracker().load({ storage, nowMs: 1000 + 3600000, fetchFn: async () => { throw new Error('should use cache'); } });
    const stale = await new ISSTracker().load({ storage, nowMs: 1000 + 7 * 3600000, fetchFn: async () => okRes(TLE_TEXT) });
    check('ISSTracker', 'load(): live → 6 h cache → refresh', viaLive.source === 'celestrak' && viaCache.source === 'cache' && stale.source === 'celestrak', `${viaLive.source}/${viaCache.source}/${stale.source}`, 'celestrak/cache/celestrak');
  } catch (err) {
    check('ISSTracker', 'suite', false, `threw: ${err.message}`, 'no exception');
  }
})();

// ── 5. LaunchPhysics ────────────────────────────────────────────────────────
guard('LaunchPhysics', 'suite', () => {
  let maxPlane = 0;
  let maxCos = 0;
  let n = 0;
  const dates = [EPOCH, new Date(EPOCH.getTime() + 7.3 * 3600000)];
  for (const id of LAUNCH_SITE_IDS) {
    const site = LAUNCH_SITES[id];
    for (const date of dates) {
      for (let az = 0; az < 360; az += 15) {
        const o = computeLaunchOrbit({ site, date, azimuthDeg: az, energy01: 0.5 });
        maxPlane = Math.max(maxPlane, Math.abs(dot(o.siteEciHat, o.planeNormalEci)));
        maxCos = Math.max(maxCos, Math.abs(Math.cos(degToRad(o.inclinationDeg)) - Math.cos(degToRad(site.lat)) * Math.sin(degToRad(az))));
        n++;
      }
    }
  }
  check('LaunchPhysics', `site on plane |r̂·ĥ| (${n} launches, 5 sites)`, maxPlane < 1e-6, maxPlane, '< 1e-6');
  check('LaunchPhysics', 'cos i = cos lat · sin az', maxCos < 1e-5, maxCos, '< 1e-5');

  const alt = (e) => computeLaunchOrbit({ site: 'kennedy', date: EPOCH, azimuthDeg: 45, energy01: e }).altitudeKm;
  check('LaunchPhysics', 'energy01 → altitude 150–600 km (clamped)', alt(0) === 150 && alt(1) === 600 && alt(0.5) === 375 && alt(-1) === 150 && alt(2) === 600, `${alt(0)}/${alt(0.5)}/${alt(1)}/${alt(-1)}/${alt(2)}`, '150/375/600/150/600');

  const iss = tracker.getState(EPOCH);
  let maxIncErr = 0;
  let reachableCount = 0;
  for (const id of LAUNCH_SITE_IDS) {
    const sol = getIdealLaunchSolutions(id, iss, EPOCH);
    if (sol.reachable) reachableCount++;
    for (const s of sol.solutions) {
      maxIncErr = Math.max(maxIncErr, Math.abs(s.inclinationDeg - iss.inclinationDeg));
      if (s.branch === 'ascending' && !(s.azimuthDeg > 0 && s.azimuthDeg <= 90)) maxIncErr = Infinity;
      if (s.branch === 'descending' && !(s.azimuthDeg >= 90 && s.azimuthDeg < 180)) maxIncErr = Infinity;
    }
  }
  check('LaunchPhysics', 'ideal NE/SE azimuths match ISS inclination', maxIncErr < 1e-9, maxIncErr, '< 1e-9°');
  check('LaunchPhysics', 'all 5 README sites can reach ISS', reachableCount === 5, reachableCount, '5');
  const ksc = getIdealLaunchSolutions('kennedy', iss, EPOCH).solutions[0];
  check('LaunchPhysics', 'Kennedy ascending azimuth', near(ksc.azimuthDeg, 44.9, 0.5), `${fmt(ksc.azimuthDeg, 3)}°`, '≈ 44.9°');
  const o = computeLaunchOrbit({ site: 'kennedy', date: EPOCH, azimuthDeg: 45, energy01: 0.5 });
  check('LaunchPhysics', 'ascent/ring point sets', o.ascentPointsThree.length === 49 && o.orbitRingPointsThree.length === 129 && o.orbitalPeriodSec > 5000, `${o.ascentPointsThree.length}/${o.orbitRingPointsThree.length}/${fmt(o.orbitalPeriodSec, 1)} s`, '49/129/>5000 s');
});

// ── 6. MissionEvaluator ─────────────────────────────────────────────────────
guard('MissionEvaluator', 'suite', () => {
  const getIss = (d) => tracker.getState(d);
  const ALT_OK = 415;
  const launchAt = (site, date, az, altKm) => computeLaunchOrbit({ site, date, azimuthDeg: az, energy01: altitudeToEnergy01(altKm) });

  // Scan real windows around the TLE epoch for (a) a full success and (b) a phasing-only failure.
  let success = null;
  let phasingFail = null;
  let windows = 0;
  let maxWindowResidual = 0;
  let t = new Date(EPOCH.getTime() - 3 * 86400000);
  while ((!success || !phasingFail) && windows < 40) {
    const w = findNextLaunchWindow('kennedy', t, getIss);
    windows++;
    maxWindowResidual = Math.max(maxWindowResidual, Math.abs(w.deltaRaanDeg));
    const orbit = launchAt('kennedy', w.date, w.azimuthDeg, ALT_OK);
    const ev = evaluateLaunch({ site: 'kennedy', date: w.date, launchOrbit: orbit, issState: w.issState });
    if (ev.success && !success) success = { w, ev };
    if (!ev.success && ev.primaryFailure.id === 'phasing' && ev.checks.slice(0, 4).every((c) => c.pass) && !phasingFail) phasingFail = { w, ev };
    t = new Date(w.date.getTime() + 30 * 60000);
  }
  check('MissionEvaluator', `window solver converges (${windows} windows)`, maxWindowResidual < 0.01, `${maxWindowResidual}°`, '|ΔΩ| < 0.01°');

  if (!success) {
    check('MissionEvaluator', 'SUCCESS: green Kennedy window passes all 5 checks', false, 'no passing window found', 'found');
  } else {
    const { w, ev } = success;
    const r = ev.report;
    check('MissionEvaluator', 'SUCCESS: green Kennedy window passes all 5 checks', ev.success && ev.checks.length === 5 && ev.checks.every((c) => c.pass) && ev.primaryFailure === null,
      `${w.date.toISOString()} ${w.branch} az=${fmt(w.azimuthDeg, 2)}° Δi=${fmt(r.deltaInclinationDeg, 5)}° ΔΩ=${fmt(r.deltaRaanDeg, 4)}° phase=${fmt(r.phaseAngleDeg, 1)}° dock=${fmt(r.timeToDockMin, 0)} min`, '5/5 pass');
    const al = getWindowAlignment('kennedy', w.date, w.issState);
    check('MissionEvaluator', 'getWindowAlignment GREEN at window', al.status === 'GREEN' && al.minutesToNextWindow === 0 && al.bestBranch === w.branch, `${al.status} ${al.bestBranch} next=${al.minutesToNextWindow}`, `GREEN ${w.branch} next=0`);
    const before = new Date(w.date.getTime() - 60 * 60000);
    const alB = getWindowAlignment('kennedy', before, getIss(before));
    check('MissionEvaluator', 'minutesToNextWindow predicts window (T−60 min)', near(alB.minutesToNextWindow, 60, 1.5) && alB.status !== 'GREEN', `${fmt(alB.minutesToNextWindow, 2)} min (${alB.status})`, '60 ± 1.5 min');

    // Wrong inclination: azimuth off by 15°
    const badInc = evaluateLaunch({ site: 'kennedy', date: w.date, launchOrbit: launchAt('kennedy', w.date, w.azimuthDeg + 15, ALT_OK), issState: w.issState });
    check('MissionEvaluator', 'Wrong inclination (az +15°) → Inclination match', badInc.primaryFailure?.id === 'inclination' && badInc.primaryFailure.message === MESSAGES.inclination && badInc.primaryFailure.message === 'Wrong orbital tilt. Adjust your aim.',
      `${badInc.primaryFailure?.id}: "${badInc.primaryFailure?.message}" Δi=${fmt(badInc.report.deltaInclinationDeg, 3)}°`, '"Wrong orbital tilt. Adjust your aim."');

    // Missed window: +3 h at the ideal azimuth
    const late = new Date(w.date.getTime() + 3 * 3600000);
    const lateIss = getIss(late);
    const missed = evaluateLaunch({ site: 'kennedy', date: late, launchOrbit: launchAt('kennedy', late, w.azimuthDeg, ALT_OK), issState: lateIss });
    check('MissionEvaluator', 'Missed window (+3 h) → Plane match (timing)', missed.primaryFailure?.id === 'plane' && missed.primaryFailure.message === "You missed the launch window. The ISS plane wasn't overhead.",
      `${missed.primaryFailure?.id}: "${missed.primaryFailure?.message}" ΔΩ=${fmt(missed.report.deltaRaanDeg, 2)}°`, '"You missed the launch window. The ISS plane wasn\'t overhead."');
    const alL = getWindowAlignment('kennedy', late, lateIss);
    check('MissionEvaluator', 'getWindowAlignment not GREEN at +3 h', alL.status !== 'GREEN' && alL.minutesToNextWindow > 0, `${alL.status} next=${fmt(alL.minutesToNextWindow, 1)} min`, 'AMBER|RED, next > 0');

    // Altitude
    const low = evaluateLaunch({ site: 'kennedy', date: w.date, launchOrbit: launchAt('kennedy', w.date, w.azimuthDeg, 220), issState: w.issState });
    check('MissionEvaluator', 'Too low (220 km) → Altitude', low.primaryFailure?.id === 'altitude' && low.primaryFailure.message === 'Too low for rendezvous.', `${low.primaryFailure?.id}: "${low.primaryFailure?.message}"`, '"Too low for rendezvous."');
    const high = evaluateLaunch({ site: 'kennedy', date: w.date, launchOrbit: launchAt('kennedy', w.date, w.azimuthDeg, 550), issState: w.issState });
    check('MissionEvaluator', 'Too high (550 km) → Altitude', high.primaryFailure?.id === 'altitude' && high.primaryFailure.message === 'Too high for rendezvous.', `${high.primaryFailure?.id}: "${high.primaryFailure?.message}"`, '"Too high for rendezvous."');
  }

  // Reachable: synthetic 65°N site
  const north = { id: 'synthetic65', name: 'Synthetic 65°N', lat: 65, lon: -150, location: 'test' };
  const iss0 = getIss(EPOCH);
  const unreachable = evaluateLaunch({ site: north, date: EPOCH, launchOrbit: launchAt(north, EPOCH, 90, ALT_OK), issState: iss0 });
  check('MissionEvaluator', '65°N site → Reachable', unreachable.primaryFailure?.id === 'reachable' && unreachable.primaryFailure.message === "This site can't reach the ISS orbit directly.",
    `${unreachable.primaryFailure?.id}: "${unreachable.primaryFailure?.message}"`, '"This site can\'t reach the ISS orbit directly."');
  const alN = getWindowAlignment(north, EPOCH, iss0);
  check('MissionEvaluator', 'getWindowAlignment unreachable at 65°N', alN.reachable === false && alN.status === 'RED', `${alN.reachable} ${alN.status}`, 'false RED');

  // Phasing
  if (!phasingFail) {
    check('MissionEvaluator', 'Unfavorable phasing → Phasing', false, 'no phasing-only failure window found', 'found');
  } else {
    const { w, ev } = phasingFail;
    check('MissionEvaluator', 'Unfavorable phasing → Phasing', ev.primaryFailure.id === 'phasing' && ev.primaryFailure.message === 'The ISS was too far ahead. Try a few minutes later.',
      `${w.date.toISOString()} phase=${fmt(ev.report.phaseAngleDeg, 1)}° (${fmt(ev.checks[4].value, 1)} orbits): "${ev.primaryFailure.message}"`, '"The ISS was too far ahead. Try a few minutes later."');
  }
});

// ── 7. Pure-simulation boundary ─────────────────────────────────────────────
guard('Boundary', 'suite', () => {
  const offenders = [];
  for (const dir of ['src/sim', 'src/utils']) {
    for (const f of readdirSync(join(ROOT, dir)).filter((x) => x.endsWith('.js'))) {
      const src = readFileSync(join(ROOT, dir, f), 'utf8');
      // Code access like `window.foo`, not prose like "launch window. The ISS…" in message strings.
      if (/from\s+['"]three|\b(window|document|navigator)\.[A-Za-z_$]/.test(src)) offenders.push(`${dir}/${f}`);
    }
  }
  check('Boundary', 'no three/DOM in src/sim + src/utils', offenders.length === 0, offenders.join(',') || 'clean', 'clean');
});

// ── Report ──────────────────────────────────────────────────────────────────
const passed = results.filter((r) => r.pass).length;
const allPass = passed === results.length && results.length > 0;
const esc = (s) => String(s).replace(/\|/g, '\\|');
const md = [
  '# Verification Report — LaunchWindow XR (Part 2: simulation engine)',
  '',
  `- **Date:** ${new Date().toISOString()}`,
  `- **Overall:** ${allPass ? 'PASS' : 'FAIL'} (${passed}/${results.length})`,
  '- **Command:** `node verify.js` (production modules from `src/sim/index.js`, TLE `public/data/iss_fallback.tle`)',
  '',
  '| # | Module | Check | Measured | Expected | Result |',
  '|---|--------|-------|----------|----------|--------|',
  ...results.map((r, i) => `| ${i + 1} | ${r.module} | ${esc(r.name)} | ${esc(r.measured)} | ${esc(r.expected)} | ${r.pass ? '✅ PASS' : '❌ FAIL'} |`),
  '',
];
const failures = results.filter((r) => !r.pass);
if (failures.length) {
  md.push('## Failures', '', ...failures.map((r) => `- **${r.module} / ${esc(r.name)}**: measured \`${r.measured}\`, expected \`${r.expected}\``), '');
}
writeFileSync(join(ROOT, 'verification.md'), md.join('\n'));
console.log(`\n${allPass ? 'PASS' : 'FAIL'} ${passed}/${results.length} checks → verification.md`);
process.exit(allPass ? 0 : 1);
