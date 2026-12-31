// Pitch detection (McLeod method) and guitar string logic. No browser APIs, so it can be tested in Node.

export const STRINGS = [
  { note: 'E', name: '6th string', hz: 82.407 },
  { note: 'A', name: '5th string', hz: 110.0 },
  { note: 'D', name: '4th string', hz: 146.832 },
  { note: 'G', name: '3rd string', hz: 195.998 },
  { note: 'B', name: '2nd string', hz: 246.942 },
  { note: 'E', name: '1st string', hz: 329.628 },
];

const MIN_HZ = 60;
const MAX_HZ = 700;
const MIN_LEVEL = 0.0002; // iPhone levels are low with automatic gain off
const QUIET = 0.0008;     // below this, only a very clear note counts
const MIN_CLARITY = 0.88;
const QUIET_CLARITY = 0.95;

export const cents = (hz, target) => 1200 * Math.log2(hz / target);

export function nearestString(hz) {
  let best = 0;
  STRINGS.forEach((s, i) => {
    if (Math.abs(cents(hz, s.hz)) < Math.abs(cents(hz, STRINGS[best].hz))) best = i;
  });
  return best;
}

// Averages each sample with its neighbours, which removes hiss but keeps the pitch.
function soften(x, width) {
  const out = new Float32Array(x.length - width + 1);
  let sum = 0;
  for (let i = 0; i < x.length; i++) {
    sum += x[i];
    if (i >= width) sum -= x[i - width];
    if (i >= width - 1) out[i - width + 1] = sum / width;
  }
  return out;
}

// Returns the frequency in Hz, or null when there is no clear note.
export function detectPitch(raw, fullRate) {
  const width = Math.round(fullRate / 2800);
  const smooth = soften(soften(raw, width), width);
  const input = smooth.filter((_, i) => i % 2 === 0); // half the samples, a quarter of the work
  const sampleRate = fullRate / 2;
  const n = input.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += input[i];
  mean /= n;
  const x = new Float32Array(n);
  let energy = 0;
  for (let i = 0; i < n; i++) {
    x[i] = input[i] - mean;
    energy += x[i] * x[i];
  }
  const level = Math.sqrt(energy / n);
  if (level < MIN_LEVEL) return null;

  // Normalised similarity between the signal and itself shifted by each lag.
  const maxLag = Math.min(Math.ceil(sampleRate / MIN_HZ) + 2, n >> 1);
  const minLag = Math.floor(sampleRate / MAX_HZ);
  const sim = new Float32Array(maxLag + 1);
  let norm = 2 * energy;
  for (let lag = 0; lag <= maxLag; lag++) {
    if (lag) norm -= x[lag - 1] * x[lag - 1] + x[n - lag] * x[n - lag];
    let sum = 0;
    for (let i = 0, m = n - lag; i < m; i++) sum += x[i] * x[i + lag];
    sim[lag] = norm > 0 ? (2 * sum) / norm : 0;
  }

  // Highest point of each positive hump after the first dip below zero.
  let lag = 1;
  while (lag < maxLag && sim[lag] > 0) lag++;
  const peaks = [];
  let top = 0;
  for (; lag < maxLag; lag++) {
    if (sim[lag] > 0) {
      if (lag >= minLag && sim[lag] > sim[lag - 1] && sim[lag] >= sim[lag + 1] && (!top || sim[lag] > sim[top])) top = lag;
    } else if (top) {
      peaks.push(top);
      top = 0;
    }
  }
  if (top) peaks.push(top);
  if (!peaks.length) return null;

  // The first hump nearly as tall as the tallest is one full period.
  const tallest = Math.max(...peaks.map((p) => sim[p]));
  if (tallest < (level < QUIET ? QUIET_CLARITY : MIN_CLARITY)) return null;
  const first = peaks.find((q) => sim[q] >= tallest * 0.93);
  let period = refine(sim, first);

  // Measuring over several periods at once shrinks the error.
  for (let k = 2; (k + 0.2) * period < maxLag; k++) {
    let q = Math.round(k * period);
    const reach = Math.max(2, Math.round(period * 0.08));
    for (let i = q - reach, end = q + reach; i <= end; i++) if (sim[i] > sim[q]) q = i;
    if (sim[q] < tallest * 0.9 || sim[q] < sim[q - 1] || sim[q] < sim[q + 1]) break;
    period = refine(sim, q) / k;
  }
  return sampleRate / period;
}

// Finds the true top of a peak that falls between samples.
function refine(sim, p) {
  const a = sim[p - 1], b = sim[p], c = sim[p + 1];
  const bend = a - 2 * b + c;
  return p + (bend ? (a - c) / (2 * bend) : 0);
}

// Steadies readings: takes the median, and ignores a jump until it repeats.
export function createSmoother(size = 7, confirm = 3) {
  let recent = [];
  let jump = [];
  const median = (list) => [...list].sort((p, q) => p - q)[list.length >> 1];
  return {
    reset() { recent = []; jump = []; },
    push(hz) {
      if (!recent.length || Math.abs(cents(hz, median(recent))) >= 60) {
        if (jump.length && Math.abs(cents(hz, jump[0])) > 60) jump = [];
        jump.push(hz);
        if (jump.length < confirm) return recent.length ? median(recent) : null;
        recent = jump;
        jump = [];
      } else {
        jump = [];
        recent.push(hz);
        if (recent.length > size) recent.shift();
      }
      return median(recent);
    },
  };
}
