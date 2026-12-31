import { STRINGS, cents, nearestString, analyse } from './pitch.js';
import { createTracker } from './tracker.js';
import { pluck as playString, RATE } from './pluck.js';
import { TUNINGS, applyTuning } from './tunings.js';

const detectPitch = (x, rate) => { const r = analyse(x, rate); return r.clarity >= 0.86 ? r.hz : null; };

const N = 4096;
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;

// A plucked string: decaying, slightly stretched harmonics. `bass` scales the fundamental,
// because phone microphones pick up the low strings' fundamentals weakly.
export function pluck(hz, rate, seconds, { level = 0.1, noise = 0, bass = 1, stretch = 0.00005 } = {}) {
  const out = new Float32Array(Math.round(rate * seconds));
  const amps = [bass, 0.8, 0.5, 0.35, 0.2, 0.12, 0.08];
  const phases = amps.map(() => rand() * Math.PI);
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    let v = 0;
    amps.forEach((a, k) => {
      const h = k + 1;
      v += a * Math.exp(-t * (0.8 + 0.5 * h)) * Math.sin(2 * Math.PI * hz * h * Math.sqrt(1 + stretch * h * h) * t + phases[k]);
    });
    out[i] = level * v + noise * rand();
  }
  return out;
}

let fails = 0;
const check = (ok, label) => { if (!ok) fails++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`); };

const cases = {
  clean: {},
  quiet: { level: 0.006 },
  'very quiet': { level: 0.002 },
  noisy: { noise: 0.015 },
  'weak bass': { bass: 0.15 },
  'weak bass, noisy': { bass: 0.2, noise: 0.01 },
};
for (const [name, opts] of Object.entries(cases)) {
  let worst = 0, shown = 0, missed = 0, wrong = 0, total = 0;
  for (const rate of [44100, 48000]) for (const [i, s] of STRINGS.entries()) for (const off of [-50, -20, -5, 0, 5, 20, 50]) {
    const hz = s.hz * 2 ** (off / 1200);
    const wave = pluck(hz, rate, 1.2, { ...opts, stretch: 0 });
    const tracker = createTracker();
    tracker.lock(i);
    for (let at = Math.round(rate * 0.1); at + N < wave.length; at += 2205) {
      total++;
      const got = detectPitch(wave.subarray(at, at + N), rate);
      if (!got) { missed++; continue; }
      if (nearestString(got) !== i) wrong++;
      worst = Math.max(worst, Math.abs(cents(got, hz)));
      const v = tracker.push(analyse(wave.subarray(at, at + N), rate), (at / rate) * 1000);
      if (v.phase === 'note') shown = Math.max(shown, Math.abs(v.cents - off));
    }
  }
  // Within 5 cents is "in tune", so a displayed reading must be well inside that.
  check(worst < 5 && shown < 2 && !wrong && missed / total < 0.02, `${name}: ${total} readings, worst single ${worst.toFixed(2)}, worst displayed ${shown.toFixed(2)} cents, ${missed} missed, ${wrong} wrong string`);
}

{ // Real strings have slightly sharp overtones, which may pull the reading a little.
  let worst = 0;
  for (const s of STRINGS) {
    const got = detectPitch(pluck(s.hz, 48000, 0.6).subarray(9600, 9600 + N), 48000);
    worst = Math.max(worst, Math.abs(cents(got, s.hz)));
  }
  check(worst < 3, `stretched overtones: worst error ${worst.toFixed(2)} cents`);
}

check(detectPitch(new Float32Array(N), 48000) === null, 'silence gives no note');
{
  let hits = 0;
  for (let k = 0; k < 100; k++) if (detectPitch(Float32Array.from({ length: N }, () => 0.1 * rand()), 48000)) hits++;
  check(hits === 0, `white noise gives no note (${hits} of 100)`);
}

// Tracker behaviour, fed one reading per screen refresh.
const feed = (tracker, list, from = 0) => list.map((r, k) => {
  const v = tracker.push(typeof r === 'number' ? { hz: r, clarity: 0.98, level: 0.02 } : r, from + k * 16.7);
  return { phase: v.phase, string: v.string, cents: v.cents, tuned: v.tuned, done: v.done.size };
});
const times = (n, f) => Array.from({ length: n }, (_, k) => f(k));
const at = (hz, c) => hz * 2 ** (c / 1200);
{
  const v = feed(createTracker(), times(20, () => 110));
  check(v[1].phase === 'idle' && v[6].phase === 'note', 'a note starts after about a tenth of a second');
  check(feed(createTracker(), [110, 300, 95, 210, 140, 400, 110, 260]).every((x) => x.phase === 'idle'), 'scattered readings never start a note');
}
{
  const v = feed(createTracker(), [...times(30, () => 110), ...times(10, () => 220), ...times(30, () => 110)]);
  check(v.slice(10).every((x) => x.string === 1 && Math.abs(x.cents) < 1), 'a brief octave misreading is ignored');
  const w = feed(createTracker(), [...times(30, () => 110), ...times(20, () => 146.832)]);
  check(w.at(-1).string === 2 && Math.abs(w.at(-1).cents) < 1, 'a real change of string is followed');
}
{
  const count = (v, key) => v.slice(1).filter((x, k) => x[key] !== v[k][key]).length;
  const edge = feed(createTracker(), times(300, (k) => at(110, 5 + 2.5 * Math.sin(k / 3)))).slice(12);
  check(count(edge, 'tuned') <= 1, `green does not flicker at the edge (${count(edge, 'tuned')} changes)`);
  const between = feed(createTracker(), times(300, (k) => at(127.1, 20 * Math.sin(k / 9)))).slice(12);
  check(count(between, 'string') === 0, 'the string does not flip between neighbours');
  const right = feed(createTracker(), times(90, () => 110));
  check(right.at(-1).tuned && right.at(-1).done === 1, 'a steady in-tune note is ticked off');
}
{
  const quiet = () => ({ hz: null, clarity: 0, level: 0.0003 });
  const v = feed(createTracker(), [...times(30, () => 110), ...times(8, quiet), ...times(10, () => 110), ...times(200, quiet)]);
  check(v.slice(10, 48).every((x) => x.phase === 'note'), 'a short dropout does not interrupt the note');
  check(v[70].phase === 'held' && v.at(-1).phase === 'idle', 'a finished note is held, then cleared');
}
{
  const wave = pluck(82.4, 48000, 0.3).subarray(4800, 4800 + N);
  const t = performance.now();
  for (let k = 0; k < 100; k++) detectPitch(wave, 48000);
  console.log(`     ${((performance.now() - t) / 100).toFixed(2)} ms per reading on this Mac`);
}
{ // The sounds the app plays must themselves be in tune, in every tuning.
  let worst = 0, loudest = 0, bad = '';
  for (const tuning of TUNINGS) {
    applyTuning(tuning.id);
    STRINGS.forEach((s, i) => {
      const x = playString(s.hz, i, 2.4);
      for (const v of x) loudest = Math.max(loudest, Math.abs(v));
      for (const sec of [0.15, 0.6, 1.3]) {
        const r = analyse(x.subarray(sec * RATE, sec * RATE + N), RATE);
        const off = r.hz ? Math.abs(cents(r.hz, s.hz)) : 999;
        if (off > 1 || nearestString(s.hz) !== i) bad += ` ${tuning.id}:${s.note}`;
        worst = Math.max(worst, off);
      }
    });
  }
  applyTuning('standard');
  check(!bad && loudest <= 0.86, `played strings are in tune in ${TUNINGS.length} tunings, worst ${worst.toFixed(2)} cents${bad}`);
  check(Math.abs(STRINGS[0].hz - 82.407) < 0.001 && Math.abs(STRINGS[4].hz - 246.942) < 0.001, 'standard tuning frequencies are right');
}
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
