// The sound of a plucked steel-string guitar, worked out from how a string behaves rather than
// recorded: a pulse runs up and down the string, losing its high notes first, and the wooden body
// colours what reaches the ear. No browser APIs, so it can be tested in Node.

export const RATE = 44100;
const TAU = 2 * Math.PI;

// Main resonances of an acoustic guitar body: frequency, sharpness, strength.
const BODY = [[101, 9, 0.50], [198, 13, 0.62], [283, 16, 0.30], [392, 18, 0.34], [548, 16, 0.26], [765, 12, 0.22], [1180, 7, 0.24], [2350, 3, 0.20], [3900, 2.5, 0.09]];

function random(seed) {
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

// Delay in samples, at angular frequency w, of y = b*x + a*y[-1] and of a first-order allpass.
const onePoleDelay = (a, w) => Math.atan2(a * Math.sin(w), 1 - a * Math.cos(w)) / w;
function allpassPhaseDelay(c, w) {
  // H = (c + z^-1) / (1 + c z^-1)
  const num = Math.atan2(-Math.sin(w), c + Math.cos(w)), den = Math.atan2(-c * Math.sin(w), 1 + c * Math.cos(w));
  return -(num - den) / w;
}

// How strong the string's own filter must be for overtones near 2.5 kHz to fade in `high` seconds
// while the main note takes `seconds`.
function dampingFor(hz, seconds, high) {
  const w = TAU * hz / RATE, w2 = TAU * 2500 / RATE;
  const want = 10 ** (-3 / (hz * high) + 3 / (hz * seconds));
  const ratio = (a) => Math.sqrt((1 - 2 * a * Math.cos(w) + a * a) / (1 - 2 * a * Math.cos(w2) + a * a));
  let lo = 0, hi = 0.95;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (ratio(mid) > want) lo = mid; else hi = mid; }
  return lo;
}

// One direction of vibration of the string.
function vibrate(out, hz, push, { seconds, high, stiff, gain }) {
  const w = TAU * hz / RATE;
  const damp = dampingFor(hz, seconds, high);
  const loss = Math.pow(10, -3 / (hz * seconds));           // fades by 60 dB in this many seconds
  const level = Math.sqrt(1 - 2 * damp * Math.cos(w) + damp * damp); // makes the filter neutral at the main note
  const b = loss * level;
  const total = RATE / hz - onePoleDelay(damp, w) - 2 * allpassPhaseDelay(stiff, w);
  // Whole samples of delay, plus a smooth four-point fraction.
  const whole = Math.floor(total) - 1, d = total - whole;
  const h = [0, 1, 2, 3].map((k) => [0, 1, 2, 3].reduce((p, m) => (m === k ? p : p * (d - m) / (k - m)), 1));
  const size = whole + 8, line = new Float64Array(size);
  let at = 0, y = 0, x1 = 0, y1 = 0, x2 = 0, y2 = 0;
  for (let n = 0; n < out.length; n++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v += h[k] * line[(at - whole - k + size * 2) % size];
    y = b * v + damp * y;
    const p = stiff * y + x1 - stiff * y1; x1 = y; y1 = p;
    const q = stiff * p + x2 - stiff * y2; x2 = p; y2 = q;
    const s = q + (n < push.length ? push[n] : 0);
    line[at] = s;
    at = (at + 1) % size;
    out[n] += s * gain;
  }
}

// `index` is 0 for the thickest string and 5 for the thinnest.
export function pluck(hz, index, seconds = 5) {
  const noise = random(1000 + index * 77);
  const n = Math.round(RATE * seconds);
  const t = index / 5;

  // The pluck: a soft push from a fingertip with a little nail, a fifth of the way along the string.
  const width = Math.round(RATE * (0.00105 - 0.00055 * t));
  const spot = Math.round(RATE / hz * 0.19);
  const push = new Float64Array(width + spot + 1);
  for (let i = 0; i < width; i++) {
    const v = 0.5 - 0.5 * Math.cos(TAU * (i + 0.5) / width) + 0.10 * noise();
    push[i] += v;
    push[i + spot] -= v;
  }

  const string = new Float64Array(n);
  const base = { stiff: -0.02 - 0.02 * (1 - t) };
  // Strings swing in two directions at once; one dies away sooner, which gives the quick bloom then long tail.
  vibrate(string, hz * 2 ** (-0.12 / 1200), push, { ...base, seconds: 9.5 - 3.5 * t, high: 1.5 - 0.3 * t, gain: 0.70 });
  vibrate(string, hz * 2 ** (0.18 / 1200), push, { ...base, seconds: 3.2 - 1.2 * t, high: 0.55 - 0.1 * t, gain: 0.55 });

  // Body and air.
  const out = new Float64Array(n);
  let slow = 0;
  for (let i = 0; i < n; i++) { slow += (0.24 + 0.14 * t) * (string[i] - slow); out[i] = 0.50 * slow; }
  for (const [f, q, g] of BODY) {
    const w = TAU * f / RATE, al = Math.sin(w) / (2 * q), a0 = 1 + al;
    const b0 = al / a0, a1 = -2 * Math.cos(w) / a0, a2 = (1 - al) / a0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const y = b0 * (string[i] - x2) - a1 * y1 - a2 * y2;
      x2 = x1; x1 = string[i]; y2 = y1; y1 = y;
      out[i] += g * y;
    }
  }
  // The tick of the finger leaving the string.
  let lp = 0, hp = 0;
  for (let i = 0; i < RATE * 0.02; i++) {
    const v = noise(); lp += 0.35 * (v - lp); hp += 0.08 * (lp - hp);
    out[i] += (lp - hp) * 0.05 * Math.exp(-i / (RATE * 0.0035));
  }
  // A small wooden room.
  const wet = new Float64Array(n);
  for (const [ms, g] of [[23.1, 0.60], [29.7, 0.57], [34.3, 0.54], [41.9, 0.50]]) {
    const m = Math.round(RATE * ms / 1000), line = new Float64Array(m);
    let k = 0, soft = 0;
    for (let i = 0; i < n; i++) {
      const v = line[k];
      soft += 0.45 * (v - soft);
      line[k] = out[i] + g * soft;
      wet[i] += v * 0.25;
      k = (k + 1) % m;
    }
  }
  for (const [ms, g] of [[5.3, 0.6], [1.9, 0.6]]) {
    const m = Math.round(RATE * ms / 1000), line = new Float64Array(m);
    let k = 0;
    for (let i = 0; i < n; i++) { const v = line[k], x = wet[i] + g * v; line[k] = x; wet[i] = v - g * x; k = (k + 1) % m; }
  }

  const result = new Float32Array(n);
  let peak = 0, dc = 0, last = 0;
  for (let i = 0; i < n; i++) {
    const v = out[i] + 0.16 * wet[i];
    dc = v - last + 0.9985 * dc; last = v;
    result[i] = dc;
    peak = Math.max(peak, Math.abs(dc));
  }
  const fade = RATE * 0.5;
  for (let i = 0; i < n; i++) result[i] *= (0.85 / peak) * Math.min(1, (n - i) / fade) * Math.min(1, i / 20);
  return result;
}
