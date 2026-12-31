import { STRINGS, analyse } from './pitch.js';
import { createTracker } from './tracker.js';
import { createMic } from './mic.js';

const $ = (id) => document.getElementById(id);
const SPREAD = 58;      // degrees the needle swings each way, for 50 cents
const IN_TUNE = 5;      // width of the center mark, in cents each side
const LISTEN_MS = 28;   // analyse sound on every other screen refresh; the needle glides in between
const TEXT_MS = 220;    // change the number at most this often, so it can be read
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Where things are in the headstock picture, in units of 1/360 of its width. These match
// art/headstock.py: tuning buttons, then each string's path from its post, over the nut, down the neck.
const PEGS = [[34.9, 262.3], [34.9, 172.8], [34.9, 83.5], [325.1, 83.5], [325.1, 172.8], [325.1, 262.3]];
const WIRES = [
  { from: [128, 268], nut: [146.6, 340.3], end: [142, 676], width: 3.7 },
  { from: [131.6, 178], nut: [159.9, 340.3], end: [157, 676], width: 3.0 },
  { from: [135.8, 86], nut: [173.2, 340.3], end: [172, 676], width: 2.5 },
  { from: [224.2, 86], nut: [186.8, 340.3], end: [188, 676], width: 2.1 },
  { from: [228.4, 178], nut: [200.1, 340.3], end: [203, 676], width: 1.7 },
  { from: [232, 268], nut: [213.4, 340.3], end: [218, 676], width: 1.5 },
];
const IVORY = [244, 235, 220], COPPER = [240, 146, 76], GREEN = [98, 230, 164];

const tracker = createTracker();
let view = tracker.view();
let wake = null, startedAt = 0, lastFrame = 0, lastRead = 0, level = 0;

// ---------- drawing ----------
$('pegs').innerHTML = STRINGS.map((s, i) =>
  `<button aria-pressed="false" aria-label="${s.note}, ${s.name}" style="left:${PEGS[i][0] / 3.6}%;top:${PEGS[i][1] / 6.4}%">${s.note}</button>`).join('');
const pegs = [...$('pegs').children];

const rgba = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const mix = (a, b, t) => a.map((v, k) => v + (b[k] - v) * t);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// A canvas that draws in units of 1/360 of its width, whatever its size on screen.
function surface(canvas, sharpness) {
  const g = canvas.getContext('2d');
  const self = { g, height: 0, fit(width, height) {
    const dpr = Math.min(devicePixelRatio || 1, sharpness);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.height = `${height}px`;
    self.height = height * 360 / width;
    g.setTransform(canvas.width / 360, 0, 0, canvas.width / 360, 0, 0);
    g.lineCap = 'round';
    g.lineJoin = 'round';
  } };
  return self;
}
const scale = surface($('scale'), 3);
const wires = surface($('strings'), 2);
new ResizeObserver(() => {
  const d = $('dial').getBoundingClientRect(), a = $('art').getBoundingClientRect(), h = $('head').getBoundingClientRect();
  if (!d.width || !a.width) return;
  scale.fit(d.width, d.height);
  wires.fit(a.width, Math.min(a.height, h.height));
  drawDial(performance.now());
}).observe(document.body);

// What the dial shows, eased towards the current reading.
const look = { needle: 0, strength: 0, tuned: 0, wave: 0, sound: 0 };

function drawDial(now) {
  const { g } = scale, cx = 180, cy = 178, R = 160;
  g.clearRect(0, 0, 360, scale.height);
  const off = Math.abs(look.needle);
  const hue = mix(mix(IVORY, COPPER, clamp((off - 3) / 6, 0, 1)), GREEN, look.tuned);
  const ray = (cents, r0, r1) => {
    const a = cents / 50 * SPREAD * Math.PI / 180, s = Math.sin(a), c = Math.cos(a);
    g.beginPath(); g.moveTo(cx + r0 * s, cy - r0 * c); g.lineTo(cx + r1 * s, cy - r1 * c); g.stroke();
  };
  for (let c = -50; c <= 50; c += 2) {
    const major = c % 10 === 0;
    const near = Math.exp(-(((c - look.needle) / 5) ** 2)) * look.strength;
    const target = Math.abs(c) <= 4 ? 1 : 0;
    g.lineWidth = major ? 1.5 : 1.1;
    g.strokeStyle = rgba(mix(IVORY, hue, Math.max(near, target * look.tuned)), clamp((major ? 0.6 : 0.26) + target * 0.3 + near * 0.7, 0, 1));
    ray(c, R - (major ? 12 : 7) - near * 7 - (c === 0 ? 5 : 0), R);
  }
  if (look.strength > 0.01) {
    // A line from the center shows how far there is to go.
    const at = -Math.PI / 2, to = at + look.needle / 50 * SPREAD * Math.PI / 180;
    g.lineWidth = 2;
    g.strokeStyle = rgba(hue, 0.75 * look.strength);
    g.beginPath(); g.arc(cx, cy, R + 7, Math.min(at, to), Math.max(at, to)); g.stroke();
    for (const [w, a] of [[15, 0.07], [9, 0.13], [3.2, 1]]) {
      g.lineWidth = w;
      g.strokeStyle = rgba(hue, a * look.strength);
      ray(look.needle, R - 28, R + 7);
    }
  }
  // While waiting for a note, a wave follows the sound of the room.
  if (look.wave > 0.01) {
    const t = calm.matches ? 0 : now / 1000;
    [[1, 1.6, 0.95], [0.62, 1.2, 0.45], [-0.55, 1.2, 0.3]].forEach(([size, width, alpha], k) => {
      g.lineWidth = width;
      g.strokeStyle = rgba(mix(IVORY, COPPER, k * 0.45), alpha * look.wave);
      g.beginPath();
      for (let x = 0; x <= 100; x++) {
        const u = x / 50 - 1, taper = (1 - u * u) ** 2;
        const y = 122 + Math.sin(u * (7 + k * 1.7) - t * (4.2 + k)) * taper * size * (1.6 + 34 * look.sound);
        if (x) g.lineTo(cx + u * 78, y); else g.moveTo(cx + u * 78, y);
      }
      g.stroke();
    });
  }
}

function clearWire() { wires.g.clearRect(0, 0, 360, wires.height); }

// The string being played glows, and blurs sideways as a real one does.
function drawWire(i, swing, strength) {
  const { g } = wires, w = WIRES[i], hue = mix(COPPER, GREEN, look.tuned);
  clearWire();
  g.globalCompositeOperation = 'lighter';
  const path = (bend) => {
    g.beginPath();
    g.moveTo(...w.from);
    g.quadraticCurveTo((w.from[0] + w.nut[0]) / 2 + bend * 0.35, (w.from[1] + w.nut[1]) / 2, ...w.nut);
    g.quadraticCurveTo((w.nut[0] + w.end[0]) / 2 + bend, 470, ...w.end);
    g.stroke();
  };
  for (const [extra, alpha] of [[13, 0.07], [7, 0.13], [2.5, 0.28]]) {
    g.lineWidth = w.width + extra;
    g.strokeStyle = rgba(hue, alpha * strength);
    path(0);
  }
  g.lineWidth = w.width * 0.8;
  const ghosts = swing > 0.2 ? [-1, -0.7, 0, 0.7, 1] : [0];
  for (const k of ghosts) {
    g.strokeStyle = rgba(mix(hue, [255, 255, 255], 0.35), (ghosts.length > 1 ? 0.3 : 0.85) * strength);
    path(k * swing);
  }
  g.globalCompositeOperation = 'source-over';
}

function setState(s) { if (document.body.dataset.state !== s) document.body.dataset.state = s; }
function say(main, detail = '') {
  const [a, b] = $('status').children;
  if (a.textContent !== main) a.textContent = main;
  if (b.textContent !== detail) b.textContent = detail;
}
let painted = '';
function paintPegs() {
  const key = [view.string, view.locked, ...view.done].join();
  if (key === painted) return;
  painted = key;
  pegs.forEach((p, i) => {
    p.classList.toggle('on', i === view.string);
    p.classList.toggle('done', view.done.has(i));
    p.setAttribute('aria-pressed', i === view.locked);
  });
  $('auto').setAttribute('aria-pressed', view.locked === null);
}

// ---------- states ----------
function sayListening() {
  if (!mic.heard && performance.now() - startedAt > 1000) say('Connecting', 'Waiting for the microphone');
  else if (view.locked !== null) say(`Play ${STRINGS[view.locked].note}`, STRINGS[view.locked].name);
  else if (view.done.size === 6) say('All six in tune', 'Play any string to check it');
  else say('Play a string', 'One at a time, near the phone');
}

let textAt = 0, textFor = '', shown = 0;
function sayNote(now) {
  const { string, tuned, cents } = view;
  const name = STRINGS[string].name;
  const kind = tuned ? `tuned${string}` : `${string}${cents < 0}`;
  if (kind === textFor && (tuned || now - textAt < TEXT_MS || Math.abs(cents - shown) < 0.8)) return;
  textFor = kind;
  textAt = now;
  shown = cents;
  const n = Math.max(1, Math.round(Math.abs(cents)));
  const amount = n > 100 ? 'more than a semitone' : n === 1 ? '1 cent' : `${n} cents`;
  if (tuned) say('In tune', name);
  else say(cents < 0 ? 'Tighten' : 'Loosen', `${name}, ${amount} ${cents < 0 ? 'low' : 'high'}`);
}

function render(now) {
  paintPegs();
  if (view.phase === 'idle') {
    setState('listening');
    textFor = '';
    sayListening();
  } else if (view.phase === 'held') setState('held');
  else {
    if ($('note').textContent !== STRINGS[view.string].note) $('note').textContent = STRINGS[view.string].note;
    setState(view.tuned ? 'tuned' : 'note');
    sayNote(now);
  }
}

function off(message = 'Tap to start', detail = 'Standard tuning') {
  mic.stop();
  wake?.release().catch(() => {});
  wake = null;
  tracker.reset();
  view = tracker.view();
  paintPegs();
  setState('off');
  playing = null;
  Object.assign(look, { strength: 0, wave: 0, tuned: 0, sound: 0 });
  clearWire();
  drawDial(performance.now());
  say(message, detail);
}

const PROBLEMS = {
  unsupported: ['Open this in Safari', 'This app’s built-in browser can’t use the microphone'],
  NotAllowedError: ['Microphone blocked', 'Tap to try again and choose Allow. If it doesn’t ask, reload the page.'],
  NotFoundError: ['No microphone found', 'Connect one, then tap to try again'],
  silent: ['No sound from the mic', 'Close other apps using it, then tap to try again'],
};

const mic = createMic({
  onReady() {
    startedAt = performance.now();
    tracker.reset();
    view = tracker.view();
    render(startedAt);
    requestAnimationFrame(loop);
    navigator.wakeLock?.request('screen').then((w) => { if (mic.running) wake = w; else w.release(); }).catch(() => {});
  },
  onProblem(reason, detail) {
    const [main, help] = PROBLEMS[reason] ?? ['The mic didn’t start', 'Tap to try again'];
    off(main, reason === 'unsupported' ? help : `${help} (${detail})`);
  },
});

// Everything moves once per screen refresh, by an amount that depends on the time passed, so
// it looks the same at any frame rate.
let looping = 0;
function loop() {
  const id = ++looping;
  lastFrame = performance.now();
  const step = (now) => {
    if (id !== looping || document.body.dataset.state === 'off') return;
    requestAnimationFrame(step);
    if (now - lastRead >= LISTEN_MS) {
      lastRead = now;
      const wave = mic.read();
      if (document.body.dataset.state === 'off') return; // reading can find that the microphone has failed
      const reading = wave ? analyse(wave, mic.sampleRate) : { hz: null, clarity: 0, level: 0 };
      level = reading.level;
      view = tracker.push(reading, now);
      render(now);
    }
    animate(now, Math.min(100, Math.max(0, now - lastFrame)));
    lastFrame = now;
  };
  requestAnimationFrame(step);
}

let playing = null, swing = 0, glow = 0;

function animate(now, dt) {
  const near = (ms) => 1 - Math.exp(-dt / ms);
  const ease = (key, to, ms) => { look[key] += (to - look[key]) * near(ms); };
  const live = view.phase === 'note';

  // The needle glides to its target, but appears in place when a note starts.
  if (live) {
    const target = clamp(view.cents, -50, 50);
    if (look.strength < 0.05) look.needle = target;
    else ease('needle', target, 30);
  }
  ease('strength', live ? 1 : view.phase === 'held' ? 0.35 : 0, live ? 50 : 160);
  ease('tuned', live && view.tuned ? 1 : 0, 110);
  ease('wave', view.phase === 'idle' ? 1 : 0, view.phase === 'idle' ? 220 : 70);

  // The wave rises quickly and falls slowly. Room hiss barely moves it.
  const loud = clamp((20 * Math.log10(level + 1e-6) + 64) / 42, 0, 1);
  ease('sound', loud, loud > look.sound ? 60 : 260);
  drawDial(now);

  if (live && view.string !== playing) { playing = view.string; swing = 0; glow = 0; }
  if (playing === null) return;
  glow += ((live ? 1 : 0) - glow) * near(live ? 70 : 220);
  swing += ((live && !calm.matches ? 1.2 + look.sound * 3.6 : 0) - swing) * near(130);
  if (!live && glow < 0.02) { playing = null; clearWire(); }
  else drawWire(playing, swing * (0.86 + 0.14 * Math.sin(now / 45)), glow);
}

// ---------- controls ----------
$('start').onclick = () => {
  say('Allow the microphone', 'Sound stays on your phone');
  mic.start();
};
const lock = (i) => {
  tracker.lock(i);
  view = tracker.view();
  if (mic.running) render(performance.now());
  else paintPegs();
};
pegs.forEach((p, i) => p.onclick = () => lock(view.locked === i ? null : i));
$('auto').onclick = () => lock(null);
document.addEventListener('pointerdown', () => mic.nudge());

// Free the microphone when the app is hidden.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && mic.running) off('Paused', 'Tap to carry on');
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
