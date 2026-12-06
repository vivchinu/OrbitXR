// Launch geometry: azimuth + site + time → orbital plane, altitude, and ascent path. Pure.
//
// Plane construction (exact, CLAUDE.md §1 frames):
//   v̂ = cos(az)·N + sin(az)·E   (az from north, clockwise)
//   ĥ = normalize(r̂_site × v̂) = −cos(az)·E + sin(az)·N   ⇒  ĥ_z = cos(lat)·sin(az) = cos(i)
//   i = acos(ĥ_z),  Ω = atan2(ĥ_x, −ĥ_y)
// The site lies in the plane by construction (r̂ · ĥ = 0).

import {
  getGMST,
  geodeticToEci,
  getLocalENUInEci,
  normalize,
  cross,
  add,
  scale,
  eciToThree,
  inclinationFromNormalDeg,
  raanFromNormalDeg,
  argumentOfLatitudeDeg,
  pointInPlane,
  degToRad,
  radToDeg,
  clamp,
  normalizeAngle360,
  shortestAngleDiffDeg,
} from '../utils/astroMath.js';
import { EARTH_RADIUS_KM, kmToEarthViewMeters, circularPeriodSec } from '../utils/units.js';
import { getSite } from './EarthSystem.js';

export const MIN_ALTITUDE_KM = 150;
export const MAX_ALTITUDE_KM = 600;
/** Liftoff → orbital insertion. */
export const ASCENT_DURATION_SEC = 540;
/** Downrange angle travelled along the plane during ascent. */
export const ASCENT_DOWNRANGE_DEG = 16;

/** energy01 ∈ [0,1] → altitude linearly in [150, 600] km (clamped). */
export function energyToAltitudeKm(energy01) {
  const e = Number.isFinite(energy01) ? clamp(energy01, 0, 1) : 0;
  return MIN_ALTITUDE_KM + e * (MAX_ALTITUDE_KM - MIN_ALTITUDE_KM);
}

export function altitudeToEnergy01(altitudeKm) {
  return clamp((altitudeKm - MIN_ALTITUDE_KM) / (MAX_ALTITUDE_KM - MIN_ALTITUDE_KM), 0, 1);
}

/** Exact launch plane for a site, time, and azimuth. */
export function computeLaunchPlane(siteOrId, date, azimuthDeg) {
  const site = getSite(siteOrId);
  const gmstRad = getGMST(date);
  const siteEciKm = geodeticToEci(site.lat, site.lon, gmstRad, 0);
  const siteEciHat = normalize(siteEciKm);
  const enu = getLocalENUInEci(site.lat, site.lon, gmstRad);
  const az = degToRad(azimuthDeg);
  const vHorizHat = add(scale(enu.north, Math.cos(az)), scale(enu.east, Math.sin(az)));
  const planeNormalEci = normalize(cross(siteEciHat, vHorizHat));
  return {
    site,
    gmstRad,
    siteEciKm,
    siteEciHat,
    enu,
    vHorizHat,
    planeNormalEci,
    inclinationDeg: inclinationFromNormalDeg(planeNormalEci),
    raanDeg: raanFromNormalDeg(planeNormalEci),
    siteArgLatDeg: argumentOfLatitudeDeg(siteEciKm, planeNormalEci),
  };
}

/**
 * @param {{ site, date: Date, azimuthDeg: number, energy01: number, ascentSamples?: number, ringSegments?: number }} p
 */
export function computeLaunchOrbit({ site, date, azimuthDeg, energy01, ascentSamples = 48, ringSegments = 128 }) {
  const plane = computeLaunchPlane(site, date, azimuthDeg);
  const altitudeKm = energyToAltitudeKm(energy01);
  const m = kmToEarthViewMeters(1);
  const h = plane.planeNormalEci;
  const visualOrbitRadiusKm = EARTH_RADIUS_KM + altitudeKm; // relative to the 6371 km globe

  // Ascent: from the pad along the plane, rising quickly then flattening into orbit.
  const ascentPointsThree = [];
  for (let k = 0; k <= ascentSamples; k++) {
    const f = k / ascentSamples;
    const rise = 1 - (1 - f) * (1 - f);
    const p = pointInPlane(h, EARTH_RADIUS_KM + altitudeKm * rise, plane.siteArgLatDeg + f * ASCENT_DOWNRANGE_DEG);
    ascentPointsThree.push(eciToThree(p, m));
  }

  const orbitRingPointsThree = [];
  for (let k = 0; k <= ringSegments; k++) {
    orbitRingPointsThree.push(eciToThree(pointInPlane(h, visualOrbitRadiusKm, (360 * k) / ringSegments), m));
  }

  const insertionArgLatDeg = normalizeAngle360(plane.siteArgLatDeg + ASCENT_DOWNRANGE_DEG);
  return {
    azimuthDeg,
    energy01: clamp(energy01, 0, 1),
    inclinationDeg: plane.inclinationDeg,
    raanDeg: plane.raanDeg,
    altitudeKm,
    planeNormalEci: h,
    planeNormalThree: eciToThree(h),
    siteEciHat: plane.siteEciHat,
    siteArgLatDeg: plane.siteArgLatDeg,
    insertionArgLatDeg,
    insertionEciKm: pointInPlane(h, visualOrbitRadiusKm, insertionArgLatDeg),
    ascentPointsThree,
    orbitRingPointsThree,
    orbitalPeriodSec: circularPeriodSec(altitudeKm),
  };
}

/**
 * Site can reach inclination i directly iff |cos i| ≤ cos(lat), i.e. |lat| ≤ i ≤ 180° − |lat|.
 */
export function isInclinationReachable(latDeg, inclinationDeg) {
  const a = Math.abs(latDeg);
  return a < 90 && a <= inclinationDeg + 1e-12 && inclinationDeg <= 180 - a + 1e-12;
}

/**
 * The two azimuths matching the ISS inclination: sin(az) = cos(i_iss) / cos(lat).
 *   ascending (NE) az = asin(·), descending (SE) az = 180° − asin(·). Identical at i = |lat|.
 * deltaRaanDeg = shortest(launch RAAN − ISS RAAN) for each branch at `date`.
 */
export function getIdealLaunchSolutions(siteOrId, issState, date) {
  const site = getSite(siteOrId);
  const i = issState.inclinationDeg;
  if (!isInclinationReachable(site.lat, i)) {
    return { reachable: false, siteLatDeg: site.lat, targetInclinationDeg: i, solutions: [] };
  }
  const s = clamp(Math.cos(degToRad(i)) / Math.cos(degToRad(site.lat)), -1, 1);
  const azAsc = normalizeAngle360(radToDeg(Math.asin(s)));
  const azDesc = normalizeAngle360(180 - radToDeg(Math.asin(s)));
  const candidates = [{ branch: 'ascending', azimuthDeg: azAsc }];
  if (Math.abs(shortestAngleDiffDeg(azAsc, azDesc)) > 1e-9) candidates.push({ branch: 'descending', azimuthDeg: azDesc });
  const solutions = candidates.map((c) => {
    const plane = computeLaunchPlane(site, date, c.azimuthDeg);
    return {
      ...c,
      inclinationDeg: plane.inclinationDeg,
      raanDeg: plane.raanDeg,
      deltaRaanDeg: shortestAngleDiffDeg(plane.raanDeg, issState.raanDeg),
    };
  });
  return { reachable: true, siteLatDeg: site.lat, targetInclinationDeg: i, solutions };
}
