// Turns raw pitch readings into something calm to look at. It decides when a note has really
// started, which string it is, and where the needle should be. No browser APIs, so it can be
// tested in Node. All times are in milliseconds.
import { STRINGS, cents, nearestString } from './pitch.js';

const START = { clarity: 0.93, level: 0.0006, overRoom: 2.5, ms: 60 }; // strict to start a note
const KEEP = { clarity: 0.86, overRoom: 1.25 };                       // easier to keep it going
const SAME = 45;         // cents: readings this close belong to the same note
const JUMP_MS = 110;     // a different note must last this long to take over
const OVERTONE_MS = 350; // longer for octaves and fifths, which are usually misreadings
const SWITCH = 50;       // cents: how much closer another string must be before switching to it
const TUNED_IN = 4, TUNED_OUT = 7; // cents: turns green inside the first, stays green to the second
const TUNED_MS = 120;    // must sit in tune this long before turning green
const DONE_MS = 700;     // and this long to be ticked off
const GAP_MS = 250;      // ignore dropouts shorter than this
const HOLD_MS = 2500;    // keep the last note on screen this long after it fades

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// Steady when the pitch is steady, quick when it moves (the "one euro" filter).
function createFilter({ still = 1.1, follow = 0.16, sense = 2.2 } = {}) {
  let x = null, speed = 0;
  const blend = (hz, dt) => 1 - Math.exp(-2 * Math.PI * hz * dt);
  return {
    set(v) { x = v; speed = 0; },
    push(v, dt) {
      if (x === null || dt <= 0) { x = v; return x; }
      speed += ((v - x) / Math.max(dt, 0.008) * 0.12 - speed) * blend(sense, dt);
      x += (v - x) * blend(still + follow * Math.abs(speed), dt);
      return x;
    },
  };
}

export function createTracker() {
  const filter = createFilter();
  const done = new Set();
  let phase = 'idle', string = null, locked = null, room = 0.0004;
  let recent = [], other = [], otherSince = 0;
  let hz = 0, position = 0, last = 0, heardAt = 0, tuned = false, inSince = null;

  function begin(list, now) {
    recent = list.slice(-3);
    other = [];
    hz = median(recent);
    const fresh = phase !== 'note';
    const next = locked ?? nearestString(hz);
    if (fresh || next !== string) { tuned = false; inSince = null; }
    string = next;
    position = cents(hz, STRINGS[string].hz);
    filter.set(position);
    phase = 'note';
    heardAt = now;
  }

  function settle(dt, now) {
    hz = median(recent);
    if (locked === null) {
      const near = nearestString(hz);
      if (near !== string && Math.abs(cents(hz, STRINGS[string].hz)) - Math.abs(cents(hz, STRINGS[near].hz)) > SWITCH) {
        string = near;
        tuned = false;
        inSince = null;
        filter.set(cents(hz, STRINGS[string].hz));
      }
    }
    position = filter.push(cents(hz, STRINGS[string].hz), dt);
    const off = Math.abs(position);
    if (off > (tuned ? TUNED_OUT : TUNED_IN)) {
      tuned = false;
      inSince = null;
      if (off > TUNED_OUT) done.delete(string);
    } else {
      inSince ??= now;
      if (now - inSince >= TUNED_MS) tuned = true;
      if (now - inSince >= DONE_MS) done.add(string);
    }
  }

  function push(reading, now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const { level } = reading;
    const rule = phase === 'note' ? KEEP : START;
    const clear = reading.hz && reading.clarity >= rule.clarity && level > room * rule.overRoom && level > (rule.level ?? 0);

    // Learn how loud the room is when no note is playing.
    if (level < room) room += (level - room) * Math.min(1, dt * 8);
    else if (!reading.hz || reading.clarity < KEEP.clarity) room += (Math.min(level, 0.01) - room) * Math.min(1, dt * 0.5);
    room = Math.max(room, 0.00005);

    if (clear) {
      if (phase === 'note' && Math.abs(cents(reading.hz, hz)) < SAME) {
        other = [];
        recent.push(reading.hz);
        if (recent.length > 3) recent.shift();
        heardAt = now;
        settle(dt, now);
      } else {
        // A new note: wait until it repeats.
        if (!other.length || Math.abs(cents(reading.hz, median(other))) > SAME) { other = []; otherSince = now; }
        other.push(reading.hz);
        if (other.length > 5) other.shift();
        let wait = START.ms;
        if (phase === 'note') {
          const gap = Math.abs(cents(reading.hz, hz));
          wait = [1200, 1902, 2400].some((o) => Math.abs(gap - o) < 40) ? OVERTONE_MS : JUMP_MS;
        }
        if (other.length >= 3 && now - otherSince >= wait) begin(other, now);
      }
    } else if (phase !== 'note') other = [];

    if (phase === 'note' && now - heardAt > GAP_MS) { phase = 'held'; inSince = null; other = []; }
    if (phase === 'held' && now - heardAt > HOLD_MS) phase = 'idle';
    return view();
  }

  const view = () => ({ phase, string: phase === 'idle' ? locked : string, cents: position, tuned, done, locked });

  return {
    push,
    view,
    lock(i) { locked = i; phase = 'idle'; recent = []; other = []; tuned = false; inSince = null; },
    clearDone() { done.clear(); },
    reset() { phase = 'idle'; recent = []; other = []; tuned = false; inSince = null; last = 0; },
  };
}
