// Physical constants and room-scale mappings. Pure: no three, no DOM.

/** Mean Earth radius: spherical model for site placement and the Earth View globe scale. */
export const EARTH_RADIUS_KM = 6371.0;
/** Earth gravitational parameter μ (km³/s²). */
export const MU_EARTH_KM3_S2 = 398600.4418;
/** Astronomical unit (km). */
export const AU_KM = 149597870.7;
/** Nominal ISS orbital period (s), ~92.67 min. */
export const ISS_ORBIT_PERIOD_SEC = 5560;
/** Earth globe radius in Earth View (m): 40 cm diameter globe on a table. */
export const EARTH_GLOBE_RADIUS_M = 0.2;

/**
 * Equatorial radius (WGS-72/84). Orbital radii (a = Re + altitude) use this so altitudes match
 * satellite.js / SGP4 conventions; EARTH_RADIUS_KM stays the surface/visual radius.
 */
export const EARTH_EQUATORIAL_RADIUS_KM = 6378.137;
/** J2 zonal harmonic (nodal regression rates). */
export const J2_EARTH = 1.08263e-3;
/** Earth sidereal rotation rate: 360.98564736629°/day expressed per minute. */
export const EARTH_SIDEREAL_DEG_PER_MIN = 360.98564736629 / 1440;

/** Earth View: 6371 km → 0.20 m (linear). */
export const EARTH_VIEW_M_PER_KM = EARTH_GLOBE_RADIUS_M / EARTH_RADIUS_KM;

export function kmToEarthViewMeters(km) {
  return km * EARTH_VIEW_M_PER_KM;
}

export function earthViewMetersToKm(m) {
  return m / EARTH_VIEW_M_PER_KM;
}

// Solar View log scale: r_m = A · ln(1 + au / B)
//   Mercury 0.39 AU → ~0.15 m, Earth 1 AU → ~0.24 m, Neptune 30.07 AU → ~0.62 m.
//   r(0) = 0, strictly increasing, exactly invertible.
export const SOLAR_LOG_A_M = 0.116;
export const SOLAR_LOG_B_AU = 0.145;
/** Comfortable table radius for the Solar View (m). */
export const SOLAR_VIEW_MAX_RADIUS_M = 0.65;

export function auToSolarViewMeters(au) {
  if (!(au > 0)) return 0;
  return SOLAR_LOG_A_M * Math.log1p(au / SOLAR_LOG_B_AU);
}

export function solarViewMetersToAu(m) {
  if (!(m > 0)) return 0;
  return SOLAR_LOG_B_AU * Math.expm1(m / SOLAR_LOG_A_M);
}

/** Circular-orbit semi-major axis (km) for an altitude above the equatorial radius. */
export function orbitRadiusKm(altitudeKm) {
  return EARTH_EQUATORIAL_RADIUS_KM + altitudeKm;
}

/** Circular orbit period (s) at a given altitude. */
export function circularPeriodSec(altitudeKm) {
  const a = orbitRadiusKm(altitudeKm);
  return 2 * Math.PI * Math.sqrt((a * a * a) / MU_EARTH_KM3_S2);
}

/** Circular orbit mean motion (rad/s) at a given altitude. */
export function circularMeanMotionRadS(altitudeKm) {
  const a = orbitRadiusKm(altitudeKm);
  return Math.sqrt(MU_EARTH_KM3_S2 / (a * a * a));
}

/** J2 nodal regression rate (deg/day) for a circular orbit of radius aKm and inclination incDeg. */
export function nodalRegressionDegPerDay(aKm, incDeg) {
  const n = Math.sqrt(MU_EARTH_KM3_S2 / (aKm * aKm * aKm));
  const ratio = EARTH_EQUATORIAL_RADIUS_KM / aKm;
  const rateRadS = -1.5 * n * J2_EARTH * ratio * ratio * Math.cos((incDeg * Math.PI) / 180);
  return (rateRadS * 86400 * 180) / Math.PI;
}
