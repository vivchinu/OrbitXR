// Earth rotation and launch sites. Pure: no three, no DOM.

import {
  getGMST,
  geodeticToEcef,
  ecefToEci,
  eciToThree,
  normalize,
  getLocalENUInEci,
} from '../utils/astroMath.js';
import { kmToEarthViewMeters } from '../utils/units.js';

export const LAUNCH_SITES = Object.freeze({
  kennedy: Object.freeze({ id: 'kennedy', name: 'Kennedy Space Center', lat: 28.5729, lon: -80.649, location: 'Florida, USA' }),
  baikonur: Object.freeze({ id: 'baikonur', name: 'Baikonur Cosmodrome', lat: 45.9646, lon: 63.3052, location: 'Kazakhstan' }),
  sriharikota: Object.freeze({ id: 'sriharikota', name: 'Satish Dhawan Space Centre', lat: 13.7199, lon: 80.2304, location: 'Sriharikota, India' }),
  tanegashima: Object.freeze({ id: 'tanegashima', name: 'Tanegashima Space Center', lat: 30.4009, lon: 130.9777, location: 'Japan' }),
  kourou: Object.freeze({ id: 'kourou', name: 'Guiana Space Centre', lat: 5.236, lon: -52.7686, location: 'Kourou, French Guiana' }),
});

export const LAUNCH_SITE_IDS = Object.freeze(Object.keys(LAUNCH_SITES));

export function getSite(siteOrId) {
  const site = typeof siteOrId === 'string' ? LAUNCH_SITES[siteOrId] : siteOrId;
  if (!site || !Number.isFinite(site.lat) || !Number.isFinite(site.lon)) {
    throw new Error(`Unknown launch site: ${typeof siteOrId === 'string' ? siteOrId : JSON.stringify(siteOrId)}`);
  }
  return site;
}

/**
 * Earth mesh Y-axis rotation (rad). With the globe built so that lon 0° sits at Three +X and
 * lon +90°E at Three −Z (ECEF mapped through eciToThree, i.e. three.js SphereGeometry with an
 * equirectangular texture), mesh.rotation.y = GMST reproduces the inertial (ECI) orientation.
 */
export function getEarthRotationRad(date) {
  return getGMST(date);
}

/**
 * @returns {{
 *   site, gmstRad, ecefKm, eciKm, eciHat,
 *   positionThree,            // inertial Earth View position (m) at `date`
 *   positionEarthFixedThree,  // Earth-fixed (child of the rotating globe) position (m)
 *   enuEci: { east, north, up }, enuThree: { east, north, up }
 * }}
 */
export function getSiteState(siteOrId, date) {
  const site = getSite(siteOrId);
  const gmstRad = getGMST(date);
  const ecefKm = geodeticToEcef(site.lat, site.lon, 0);
  const eciKm = ecefToEci(ecefKm, gmstRad);
  const enuEci = getLocalENUInEci(site.lat, site.lon, gmstRad);
  const m = kmToEarthViewMeters(1);
  return {
    site,
    gmstRad,
    ecefKm,
    eciKm,
    eciHat: normalize(eciKm),
    positionThree: eciToThree(eciKm, m),
    positionEarthFixedThree: eciToThree(ecefKm, m),
    enuEci,
    enuThree: { east: eciToThree(enuEci.east), north: eciToThree(enuEci.north), up: eciToThree(enuEci.up) },
  };
}
