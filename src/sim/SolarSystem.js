// Real heliocentric planet positions (astronomy-engine, J2000 equatorial = ECI axes) mapped to the
// Solar View room scale. Pure: no three, no DOM.

import * as Astronomy from 'astronomy-engine';
import { eciToThree, normalize, norm, scale, add } from '../utils/astroMath.js';
import { AU_KM, auToSolarViewMeters } from '../utils/units.js';

export const PLANET_META = Object.freeze({
  Mercury: { name: 'Mercury', radiusKm: 2439.7, orbitalPeriodDays: 87.969, colorHex: 0x9a8f86, description: 'Smallest planet, closest to the Sun.' },
  Venus: { name: 'Venus', radiusKm: 6051.8, orbitalPeriodDays: 224.701, colorHex: 0xe6c27a, description: 'Thick CO₂ atmosphere, hottest surface.' },
  Earth: { name: 'Earth', radiusKm: 6371.0, orbitalPeriodDays: 365.256, colorHex: 0x3a7bd5, description: 'Home. Launch sites live here.' },
  Mars: { name: 'Mars', radiusKm: 3389.5, orbitalPeriodDays: 686.98, colorHex: 0xc1440e, description: 'The red planet.' },
  Jupiter: { name: 'Jupiter', radiusKm: 69911, orbitalPeriodDays: 4332.59, colorHex: 0xd8b48a, description: 'Gas giant, largest planet.' },
  Saturn: { name: 'Saturn', radiusKm: 58232, orbitalPeriodDays: 10759.22, colorHex: 0xe3d3a3, description: 'Ringed gas giant.' },
  Uranus: { name: 'Uranus', radiusKm: 25362, orbitalPeriodDays: 30688.5, colorHex: 0x9fd8e0, description: 'Ice giant tilted on its side.' },
  Neptune: { name: 'Neptune', radiusKm: 24622, orbitalPeriodDays: 60182, colorHex: 0x4166f5, description: 'Outermost planet, supersonic winds.' },
  Moon: { name: 'Moon', radiusKm: 1737.4, orbitalPeriodDays: 27.3217, colorHex: 0xc8c8c8, description: "Earth's natural satellite." },
});

export const PLANET_NAMES = Object.freeze(['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']);

/** Visual offset (m) of the Moon from Earth in the Solar View (real distance would be invisible). */
const MOON_SOLAR_VIEW_OFFSET_M = 0.025;
const DAY_MS = 86400000;

/** Room-scaled Three.js position (m) of a heliocentric AU vector. */
export function helioAuToSolarViewThree(vAu) {
  const dist = norm(vAu);
  if (dist === 0) return { x: 0, y: 0, z: 0 };
  return eciToThree(scale(normalize(vAu), auToSolarViewMeters(dist)));
}

const toVec = (v) => ({ x: v.x, y: v.y, z: v.z });

function samplePath(body, date, periodDays, samples) {
  const points = [];
  const t0 = date.getTime();
  for (let k = 0; k < samples; k++) {
    const v = toVec(Astronomy.HelioVector(body, new Date(t0 + (k / samples) * periodDays * DAY_MS)));
    points.push(helioAuToSolarViewThree(v));
  }
  return points;
}

/**
 * @param {Date} date
 * @param {{ pathSamples?: number }} [opts] pathSamples = 0 skips orbit path sampling
 */
export function getSolarSystemState(date, { pathSamples = 96 } = {}) {
  const bodies = {};
  for (const name of PLANET_NAMES) {
    const helioAu = toVec(Astronomy.HelioVector(Astronomy.Body[name], date));
    const distanceAu = norm(helioAu);
    bodies[name] = {
      ...PLANET_META[name],
      helioAu,
      distanceAu,
      distanceKm: distanceAu * AU_KM,
      positionThree: helioAuToSolarViewThree(helioAu),
      orbitPathThree: pathSamples > 0 ? samplePath(Astronomy.Body[name], date, PLANET_META[name].orbitalPeriodDays, pathSamples) : [],
    };
  }

  // Moon: geocentric (aberration-corrected) vector; shown at a fixed visual offset from Earth.
  const geoAu = toVec(Astronomy.GeoVector(Astronomy.Body.Moon, date, true));
  const geoDistAu = norm(geoAu);
  const earth = bodies.Earth;
  bodies.Moon = {
    ...PLANET_META.Moon,
    geocentricAu: geoAu,
    helioAu: add(earth.helioAu, geoAu),
    distanceAu: geoDistAu,
    distanceKm: geoDistAu * AU_KM,
    positionThree: add(earth.positionThree, eciToThree(scale(normalize(geoAu), MOON_SOLAR_VIEW_OFFSET_M))),
    orbitPathThree: [],
  };
  if (pathSamples > 0) {
    const t0 = date.getTime();
    for (let k = 0; k < pathSamples; k++) {
      const g = toVec(Astronomy.GeoVector(Astronomy.Body.Moon, new Date(t0 + (k / pathSamples) * PLANET_META.Moon.orbitalPeriodDays * DAY_MS), true));
      bodies.Moon.orbitPathThree.push(add(earth.positionThree, eciToThree(scale(normalize(g), MOON_SOLAR_VIEW_OFFSET_M))));
    }
  }

  return { date: new Date(date.getTime()), sunThree: { x: 0, y: 0, z: 0 }, bodies };
}

/** Unit vector Earth → Sun, in ECI (Z-up) and Three.js (Y-up). For the Earth day/night terminator. */
export function getSunDirection(date) {
  const eci = normalize(toVec(Astronomy.GeoVector(Astronomy.Body.Sun, date, true)));
  return { eci, three: eciToThree(eci) };
}
