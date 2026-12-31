import { STRINGS, cents, nearestString, detectPitch, createSmoother } from './pitch.js';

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
    const smoother = createSmoother();
    for (let at = Math.round(rate * 0.1); at + N < wave.length; at += 2205) {
      total++;
      const got = detectPitch(wave.subarray(at, at + N), rate);
      if (!got) { missed++; continue; }
      if (nearestString(got) !== i) wrong++;
      worst = Math.max(worst, Math.abs(cents(got, hz)));
      const display = smoother.push(got);
      if (display) shown = Math.max(shown, Math.abs(cents(display, hz)));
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
{
  const s = createSmoother();
  check(s.push(110) === null && s.push(110) === null && s.push(110) === 110, 'needs three matching readings to start');
  check(s.push(220) === 110 && s.push(110) === 110, 'one-off octave jump is ignored');
  s.push(147); s.push(147);
  check(s.push(147) === 147, 'a real change of string is followed');
}
{
  const wave = pluck(82.4, 48000, 0.3).subarray(4800, 4800 + N);
  const t = performance.now();
  for (let k = 0; k < 100; k++) detectPitch(wave, 48000);
  console.log(`     ${((performance.now() - t) / 100).toFixed(2)} ms per reading on this Mac`);
}
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
