// ISS tracking via SGP4 (satellite.js). Pure physics; network/storage access only inside `load()`
// through injected (or globalThis-defaulted) `fetchFn` / `storage`, so Node never touches them.

import * as satellite from 'satellite.js';
import {
  cross,
  norm,
  normalize,
  eciToThree,
  geodeticToEcef,
  inclinationFromNormalDeg,
  raanFromNormalDeg,
  argumentOfLatitudeDeg,
  pointInPlane,
  radToDeg,
} from '../utils/astroMath.js';
import { kmToEarthViewMeters, MU_EARTH_KM3_S2 } from '../utils/units.js';

export const CELESTRAK_ISS_URL = 'https://celestrak.org/NORAD/elements/gp.php?CATNR=25544&FORMAT=TLE';
export const FALLBACK_TLE_URL = '/data/iss_fallback.tle';
export const TLE_CACHE_KEY = 'launchwindow.iss.tle';
export const TLE_CACHE_TTL_MS = 6 * 3600 * 1000;
/** Beyond this distance from the TLE epoch the state is labelled "Predicted (approx.)". */
export const TLE_APPROX_AFTER_MS = 7 * 86400 * 1000;
/** Ground track points sit slightly above the globe surface to avoid z-fighting. */
const GROUND_TRACK_LIFT = 1.004;

/** Parse 2- or 3-line TLE text → { name, line1, line2 }. Throws on malformed input. */
export function parseTLE(text) {
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  const i1 = lines.findIndex((l) => l.startsWith('1 '));
  if (i1 < 0 || !lines[i1 + 1]?.startsWith('2 ')) throw new Error('TLE: missing line 1/line 2');
  return { name: i1 > 0 ? lines[i1 - 1].trim() : 'ISS (ZARYA)', line1: lines[i1], line2: lines[i1 + 1] };
}

/** Modulo-10 checksum check for a TLE line. */
export function tleChecksumValid(line) {
  if (line.length < 69) return false;
  let sum = 0;
  for (const c of line.slice(0, 68)) sum += c === '-' ? 1 : c >= '0' && c <= '9' ? Number(c) : 0;
  return sum % 10 === Number(line[68]);
}

export class ISSTracker {
  constructor() {
    this.satrec = null;
    this.tle = null;
    this.source = null; // 'celestrak' | 'cache' | 'fallback' | 'manual'
  }

  /** Initialise from TLE text (Node / offline / tests). */
  initFromTLE(tleText, source = 'manual') {
    const tle = parseTLE(tleText);
    if (!tleChecksumValid(tle.line1) || !tleChecksumValid(tle.line2)) throw new Error('TLE: checksum mismatch');
    const satrec = satellite.twoline2satrec(tle.line1, tle.line2);
    if (satrec.error !== 0) throw new Error(`TLE: satrec error ${satrec.error}`);
    this.satrec = satrec;
    this.tle = tle;
    this.source = source;
    return this;
  }

  /**
   * Browser loader: 6-hour cache → CelesTrak → bundled fallback. Never throws for network errors;
   * logs at console.info only (zero console errors).
   */
  async load({
    fetchFn = globalThis.fetch?.bind(globalThis),
    storage = globalThis.localStorage,
    nowMs = Date.now(),
    fallbackUrl = FALLBACK_TLE_URL,
  } = {}) {
    try {
      const cached = storage ? JSON.parse(storage.getItem(TLE_CACHE_KEY) || 'null') : null;
      if (cached && nowMs - cached.fetchedAt < TLE_CACHE_TTL_MS) return this.initFromTLE(cached.text, 'cache');
    } catch {
      /* corrupt cache → ignore */
    }
    if (fetchFn) {
      try {
        const res = await fetchFn(CELESTRAK_ISS_URL);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        this.initFromTLE(text, 'celestrak');
        try {
          storage?.setItem(TLE_CACHE_KEY, JSON.stringify({ text, fetchedAt: nowMs }));
        } catch {
          /* storage full / disabled */
        }
        return this;
      } catch (err) {
        console.info(`[ISSTracker] live TLE unavailable (${err.message}) → bundled fallback`);
      }
      const res = await fetchFn(fallbackUrl);
      if (!res.ok) throw new Error(`Fallback TLE HTTP ${res.status}`);
      return this.initFromTLE(await res.text(), 'fallback');
    }
    throw new Error('ISSTracker.load: no fetch available; use initFromTLE()');
  }

  get epochDate() {
    this.#requireInit();
    return new Date((this.satrec.jdsatepoch - 2440587.5) * 86400000 + (this.satrec.jdsatepochF ?? 0) * 86400000);
  }

  /** Mean motion (rad/s) from the TLE. */
  get meanMotionRadS() {
    this.#requireInit();
    return this.satrec.no / 60;
  }

  get periodSec() {
    return (2 * Math.PI) / this.meanMotionRadS;
  }

  /** Raw SGP4 state (TEME ≈ ECI, km, km/s). */
  propagateEci(date) {
    this.#requireInit();
    const pv = satellite.propagate(this.satrec, date);
    if (!pv || !pv.position || !pv.velocity || this.satrec.error !== 0) {
      throw new Error(`SGP4 propagation failed at ${date.toISOString()} (error ${this.satrec.error})`);
    }
    return { r: pv.position, v: pv.velocity };
  }

  getState(date) {
    const { r, v } = this.propagateEci(date);
    const gmst = satellite.gstime(date);
    const geo = satellite.eciToGeodetic(r, gmst);
    const hHat = normalize(cross(r, v));
    const n = this.meanMotionRadS;
    const isApprox = Math.abs(date.getTime() - this.epochDate.getTime()) > TLE_APPROX_AFTER_MS;
    return {
      date: new Date(date.getTime()),
      positionEciKm: { x: r.x, y: r.y, z: r.z },
      velocityEciKms: { x: v.x, y: v.y, z: v.z },
      positionThree: eciToThree(r, kmToEarthViewMeters(1)),
      latDeg: satellite.degreesLat(geo.latitude),
      lonDeg: satellite.degreesLong(geo.longitude),
      altitudeKm: geo.height,
      radiusKm: norm(r),
      speedKms: norm(v),
      inclinationDeg: inclinationFromNormalDeg(hHat),
      raanDeg: raanFromNormalDeg(hHat),
      argumentOfLatitudeDeg: argumentOfLatitudeDeg(r, hHat),
      planeNormalEci: hHat,
      planeNormalThree: eciToThree(hHat),
      meanMotionRadS: n,
      periodSec: (2 * Math.PI) / n,
      semiMajorAxisKm: Math.cbrt(MU_EARTH_KM3_S2 / (n * n)),
      isApprox,
      label: isApprox ? 'Predicted (approx.)' : 'Live',
      source: this.source,
    };
  }

  /** Closed ring (segments + 1 points) of the current osculating orbital plane, Earth View meters. */
  getOrbitRingPoints(date, segments = 128) {
    const { r, v } = this.propagateEci(date);
    const hHat = normalize(cross(r, v));
    const radius = norm(r);
    const m = kmToEarthViewMeters(1);
    const pts = [];
    for (let k = 0; k <= segments; k++) pts.push(eciToThree(pointInPlane(hHat, radius, (360 * k) / segments), m));
    return pts;
  }

  /**
   * One full orbit of ground track starting at `date`.
   * pointsEarthFixedThree are in the globe's local (Earth-fixed) frame: parent them to the rotating Earth.
   */
  getGroundTrack(date, samples = 96) {
    const period = this.periodSec;
    const m = kmToEarthViewMeters(1) * GROUND_TRACK_LIFT;
    const latLon = [];
    const pointsEarthFixedThree = [];
    for (let k = 0; k <= samples; k++) {
      const t = new Date(date.getTime() + (k / samples) * period * 1000);
      const { r } = this.propagateEci(t);
      const geo = satellite.eciToGeodetic(r, satellite.gstime(t));
      const latDeg = radToDeg(geo.latitude);
      const lonDeg = radToDeg(geo.longitude);
      latLon.push({ latDeg, lonDeg, date: t });
      pointsEarthFixedThree.push(eciToThree(geodeticToEcef(latDeg, lonDeg, 0), m));
    }
    return { latLon, pointsEarthFixedThree };
  }

  #requireInit() {
    if (!this.satrec) throw new Error('ISSTracker not initialised: call initFromTLE() or load()');
  }
}
