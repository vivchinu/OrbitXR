// Single global simulation clock. Drives planets, Earth rotation, ISS, and payload.
// Pure: no three, no DOM. Wall-clock time is only read through the injectable `nowFn`
// (used for the LIVE state); all physics reads `now()`.

export const SPEED_PRESETS = Object.freeze([1, 60, 3600, 86400]);
/** One "orbit step" for the time scrubber: 92 min. */
export const ORBIT_STEP_SEC = 5520;

export class SimClock {
  /**
   * @param {{ nowFn?: () => number, startMs?: number }} [opts]
   */
  constructor({ nowFn = () => Date.now(), startMs } = {}) {
    this.nowFn = nowFn;
    this.timeMs = startMs ?? nowFn();
    this.paused = false;
    this.speed = 1;
    this.isLive = startMs === undefined;
  }

  /** Advance by real elapsed seconds × speed (no-op when paused). */
  tick(realDtSec) {
    if (this.paused || !(realDtSec > 0)) return this.timeMs;
    this.timeMs += realDtSec * 1000 * this.speed;
    return this.timeMs;
  }

  play() {
    this.paused = false;
  }

  pause() {
    this.paused = true;
    this.isLive = false;
  }

  togglePause() {
    if (this.paused) this.play();
    else this.pause();
    return this.paused;
  }

  setSpeed(mult) {
    if (!Number.isFinite(mult) || mult <= 0) throw new RangeError(`Invalid speed: ${mult}`);
    this.speed = mult;
    if (mult !== 1) this.isLive = false;
  }

  /** Jump ±1 orbit step (92 min = 5520 s). */
  stepOrbit(dir = 1) {
    this.timeMs += (dir < 0 ? -1 : 1) * ORBIT_STEP_SEC * 1000;
    this.isLive = false;
  }

  setDate(date) {
    const ms = date instanceof Date ? date.getTime() : Number(date);
    if (!Number.isFinite(ms)) throw new RangeError('Invalid date');
    this.timeMs = ms;
    this.isLive = false;
  }

  /** Add calendar deltas in UTC, e.g. { day: +1, hour: -3 }. Overflow rolls over (Date semantics). */
  adjustCalendar({ year = 0, month = 0, day = 0, hour = 0 } = {}) {
    const d = new Date(this.timeMs);
    d.setUTCFullYear(d.getUTCFullYear() + year, d.getUTCMonth() + month, d.getUTCDate() + day);
    d.setUTCHours(d.getUTCHours() + hour);
    this.timeMs = d.getTime();
    this.isLive = false;
  }

  /** Return to real time at 1× and resume. */
  snapToLive() {
    this.timeMs = this.nowFn();
    this.speed = 1;
    this.paused = false;
    this.isLive = true;
  }

  /** Current simulation time as a Date. */
  now() {
    return new Date(this.timeMs);
  }

  getState() {
    return {
      timeMs: this.timeMs,
      iso: new Date(this.timeMs).toISOString(),
      paused: this.paused,
      speed: this.speed,
      isLive: this.isLive,
    };
  }
}

/** Shared app-wide clock instance. */
export const simClock = new SimClock();
