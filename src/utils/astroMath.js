// The ONLY place frame conversions live (CLAUDE.md §1). Pure: no three, no DOM.
//
// Frames
//   ECI   : Z-up inertial (TEME for satellite.js, EQJ for astronomy-engine), km.
//   ECEF  : Z-up Earth-fixed, km. ECI = Rz(+gmst) · ECEF.
//   Three : Y-up. (x, y, z)_ECI → (x, z, −y)_Three  (right-handed, north pole → +Y).
// Earth model for sites/launch geometry: sphere of radius EARTH_RADIUS_KM (geocentric lat = geodetic lat).

import * as Astronomy from 'astronomy-engine';
import { EARTH_RADIUS_KM } from './units.js';

const DEG = Math.PI / 180;

// ── Scalars ────────────────────────────────────────────────────────────────
export const degToRad = (deg) => deg * DEG;
export const radToDeg = (rad) => rad / DEG;
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Wrap to [0, 360). */
export function normalizeAngle360(deg) {
  const r = deg % 360;
  return r < 0 ? r + 360 : r;
}

/** Signed shortest difference a − b, in [−180, 180). */
export function shortestAngleDiffDeg(a, b) {
  return normalizeAngle360(a - b + 180) - 180;
}

// ── Vectors ({x, y, z} plain objects) ──────────────────────────────────────
export const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const norm = (a) => Math.hypot(a.x, a.y, a.z);
export function normalize(a) {
  const n = norm(a);
  return n > 0 ? { x: a.x / n, y: a.y / n, z: a.z / n } : { x: 0, y: 0, z: 0 };
}

// ── Time / rotation ────────────────────────────────────────────────────────
/**
 * Greenwich sidereal angle (rad) from astronomy-engine at `date`.
 * Astronomy.SiderealTime returns apparent sidereal time in sidereal hours (|GAST−GMST| ≤ ~1.2 s).
 */
export function getGMST(date) {
  return (Astronomy.SiderealTime(date) * Math.PI) / 12;
}

/** Rotate about +Z by angle (rad). */
function rotateZ(v, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c, z: v.z };
}

export const ecefToEci = (vKm, gmstRad) => rotateZ(vKm, gmstRad);
export const eciToEcef = (vKm, gmstRad) => rotateZ(vKm, -gmstRad);

/** ECI (Z-up) → Three.js (Y-up): (x, y, z) → (x, z, −y), optionally scaled. */
export function eciToThree(vKm, scaleFactor = 1) {
  return { x: vKm.x * scaleFactor, y: vKm.z * scaleFactor, z: -vKm.y * scaleFactor };
}

/** Inverse of eciToThree. */
export function threeToEci(v, scaleFactor = 1) {
  return { x: v.x / scaleFactor, y: -v.z / scaleFactor, z: v.y / scaleFactor };
}

// ── Sites ──────────────────────────────────────────────────────────────────
/** Spherical-Earth geodetic → ECEF (km). */
export function geodeticToEcef(latDeg, lonDeg, altKm = 0) {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const r = EARTH_RADIUS_KM + altKm;
  return {
    x: r * Math.cos(lat) * Math.cos(lon),
    y: r * Math.cos(lat) * Math.sin(lon),
    z: r * Math.sin(lat),
  };
}

/** Spherical-Earth ECEF (km) → { latDeg, lonDeg, altKm }. */
export function ecefToGeodetic(vKm) {
  const r = norm(vKm);
  return {
    latDeg: radToDeg(Math.asin(clamp(vKm.z / r, -1, 1))),
    lonDeg: radToDeg(Math.atan2(vKm.y, vKm.x)),
    altKm: r - EARTH_RADIUS_KM,
  };
}

export function geodeticToEci(latDeg, lonDeg, gmstRad, altKm = 0) {
  return ecefToEci(geodeticToEcef(latDeg, lonDeg, altKm), gmstRad);
}

/**
 * Local East/North/Up orthonormal basis expressed in ECI at the given sidereal angle.
 * θ = lon + gmst: east = (−sinθ, cosθ, 0), north = (−sinφ cosθ, −sinφ sinθ, cosφ), up = r̂.
 */
export function getLocalENUInEci(latDeg, lonDeg, gmstRad) {
  const lat = latDeg * DEG;
  const th = lonDeg * DEG + gmstRad;
  const sl = Math.sin(lat);
  const cl = Math.cos(lat);
  const st = Math.sin(th);
  const ct = Math.cos(th);
  return {
    east: { x: -st, y: ct, z: 0 },
    north: { x: -sl * ct, y: -sl * st, z: cl },
    up: { x: cl * ct, y: cl * st, z: sl },
  };
}

// ── Orbital planes ─────────────────────────────────────────────────────────
/** Inclination (deg, [0,180]) of the plane with unit normal ĥ. */
export function inclinationFromNormalDeg(hHat) {
  return radToDeg(Math.acos(clamp(hHat.z, -1, 1)));
}

/**
 * RAAN (deg, [0,360)) from normal ĥ: node n = k̂ × ĥ = (−h_y, h_x, 0) → Ω = atan2(h_x, −h_y).
 * Undefined for equatorial planes (|n| ≈ 0); returns 0 there.
 */
export function raanFromNormalDeg(hHat) {
  if (Math.hypot(hHat.x, hHat.y) < 1e-12) return 0;
  return normalizeAngle360(radToDeg(Math.atan2(hHat.x, -hHat.y)));
}

/**
 * Orthonormal in-plane basis for normal ĥ: p̂ = ascending node direction, q̂ = ĥ × p̂
 * (direction of motion at the node). Equatorial planes fall back to p̂ = +X.
 */
export function planeBasis(hHat) {
  const n = { x: -hHat.y, y: hHat.x, z: 0 };
  const p = norm(n) < 1e-12 ? { x: 1, y: 0, z: 0 } : normalize(n);
  return { p, q: cross(hHat, p) };
}

/** Argument of latitude (deg, [0,360)) of position r in the plane with normal ĥ. */
export function argumentOfLatitudeDeg(r, hHat) {
  const { p, q } = planeBasis(hHat);
  return normalizeAngle360(radToDeg(Math.atan2(dot(r, q), dot(r, p))));
}

/** Point on a circle of radius rKm in the plane ĥ at argument of latitude uDeg (ECI km). */
export function pointInPlane(hHat, rKm, uDeg) {
  const { p, q } = planeBasis(hHat);
  const u = uDeg * DEG;
  return add(scale(p, rKm * Math.cos(u)), scale(q, rKm * Math.sin(u)));
}
