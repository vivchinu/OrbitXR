// App state machine (CLAUDE.md §5). Pure logic: no three, no DOM — verify.js can import and walk it.
//   PLACING → SOLAR_VIEW ⇄ EARTH_VIEW ⇄ PAD_VIEW → AIMING → LAUNCHING → EVALUATING → (SUCCESS | FAIL) → EARTH_VIEW

export const AppState = Object.freeze({
  PLACING: 'PLACING',
  SOLAR_VIEW: 'SOLAR_VIEW',
  EARTH_VIEW: 'EARTH_VIEW',
  PAD_VIEW: 'PAD_VIEW',
  AIMING: 'AIMING',
  LAUNCHING: 'LAUNCHING',
  EVALUATING: 'EVALUATING',
  SUCCESS: 'SUCCESS',
  FAIL: 'FAIL',
});

export const TRANSITIONS = Object.freeze({
  PLACING: Object.freeze(['SOLAR_VIEW']),
  SOLAR_VIEW: Object.freeze(['EARTH_VIEW']),
  EARTH_VIEW: Object.freeze(['SOLAR_VIEW', 'PAD_VIEW']),
  PAD_VIEW: Object.freeze(['EARTH_VIEW', 'AIMING']),
  AIMING: Object.freeze(['LAUNCHING']),
  LAUNCHING: Object.freeze(['EVALUATING']),
  EVALUATING: Object.freeze(['SUCCESS', 'FAIL']),
  SUCCESS: Object.freeze(['EARTH_VIEW']),
  FAIL: Object.freeze(['EARTH_VIEW']),
});

/** Shortest legal path from → to (excluding `from`), or null. */
export function findPath(from, to) {
  if (from === to) return [];
  const prev = new Map([[from, null]]);
  const queue = [from];
  while (queue.length) {
    const s = queue.shift();
    for (const n of TRANSITIONS[s] ?? []) {
      if (prev.has(n)) continue;
      prev.set(n, s);
      if (n === to) {
        const path = [];
        for (let c = to; c !== from; c = prev.get(c)) path.unshift(c);
        return path;
      }
      queue.push(n);
    }
  }
  return null;
}

const IS_DEV = (() => {
  try {
    return !!import.meta.env?.DEV;
  } catch {
    return false;
  }
})();

export class StateMachine {
  constructor(initial = AppState.PLACING, { strict = IS_DEV } = {}) {
    this.state = initial;
    this.strict = strict;
    this.listeners = new Set();
  }

  can(to) {
    return (TRANSITIONS[this.state] ?? []).includes(to);
  }

  /** Legal transition or: throw (dev/strict) / warn and ignore (prod). */
  transition(to, payload) {
    if (!this.can(to)) {
      const msg = `[StateMachine] illegal transition ${this.state} → ${to}`;
      if (this.strict) throw new Error(msg);
      console.warn(msg);
      return false;
    }
    const from = this.state;
    this.state = to;
    for (const cb of this.listeners) cb(to, from, payload);
    return true;
  }

  /** Walk the shortest legal path to `to`. Returns false if unreachable. */
  goTo(to, payload) {
    const path = findPath(this.state, to);
    if (!path) return false;
    for (const s of path) this.transition(s, payload);
    return true;
  }

  /** Hard reset (e.g. a new XR session requires re-placing the scene). Not a transition. */
  reset(state = AppState.PLACING) {
    const from = this.state;
    this.state = state;
    for (const cb of this.listeners) cb(state, from, { reset: true });
  }

  onChange(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
}
