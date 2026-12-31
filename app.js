import { STRINGS, analyse } from './pitch.js';
import { createTracker } from './tracker.js';
import { createMic } from './mic.js';

const $ = (id) => document.getElementById(id);
const SPREAD = 58;      // degrees the needle swings each way, for 50 cents
const IN_TUNE = 5;      // width of the center mark, in cents each side
const LISTEN_MS = 28;   // analyse sound on every other screen refresh; the needle glides in between
const TEXT_MS = 220;    // change the number at most this often, so it can be read
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Peg and post positions on the headstock, in the order of STRINGS.
const PEGS = [[34, 250, 112], [34, 160, 118], [34, 70, 124], [326, 70, 236], [326, 160, 242], [326, 250, 248]];
const slot = (i) => 145 + i * 14;

const tracker = createTracker();
let view = tracker.view();
let wake = null, startedAt = 0, lastFrame = 0, lastRead = 0, level = 0, sound = 0;

// ---------- drawing ----------
$('ticks').innerHTML = Array.from({ length: 21 }, (_, k) => {
  const big = k % 5 === 0;
  return `<line class="${big ? 'big' : ''}" x1="180" x2="180" y1="20" y2="${big ? 44 : 34}" transform="rotate(${(k - 10) * SPREAD / 10} 180 200)"/>`;
}).join('');
{
  const a = (IN_TUNE / 50) * SPREAD * Math.PI / 180, r = 172;
  $('target').setAttribute('d', `M${180 - r * Math.sin(a)} ${200 - r * Math.cos(a)}A${r} ${r} 0 0 1 ${180 + r * Math.sin(a)} ${200 - r * Math.cos(a)}`);
}
$('shafts').innerHTML = PEGS.map(([x, y]) => `<line x1="${x}" x2="${x < 180 ? 100 : 260}" y1="${y}" y2="${y}"/>`).join('');
$('posts').innerHTML = PEGS.map(([, y, px]) => `<circle cx="${px}" cy="${y}" r="8"/>`).join('');
$('wires').innerHTML = STRINGS.map((_, i) => `<path stroke-width="${4.4 - i * 0.6}"/>`).join('');
$('pegs').innerHTML = STRINGS.map((s, i) =>
  `<button aria-pressed="false" aria-label="${s.note}, ${s.name}" style="left:${PEGS[i][0] / 3.6}%;top:${PEGS[i][1] / 3.7}%">${s.note}</button>`).join('');
const pegs = [...$('pegs').children];
const wires = [...$('wires').children];
const bars = [...$('meter').children];

function drawWire(i, bend = 0) {
  const [, y, px] = PEGS[i], x = slot(i);
  wires[i].setAttribute('d', `M${px} ${y}Q${(px + x) / 2 + bend * 0.5} ${(y + 329) / 2} ${x} 329Q${x + bend} 520 ${x} 826`);
}
wires.forEach((_, i) => drawWire(i));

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
    wires[i].classList.toggle('on', i === view.string);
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
  stillWires();
  setState('off');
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

let needle = null, bend = 0, moving = null;
function stillWires() {
  if (moving !== null) drawWire(moving);
  moving = null;
  bend = 0;
  needle = null;
}

function animate(now, dt) {
  const near = (ms) => 1 - Math.exp(-dt / ms);

  // The needle glides to its target, but appears in place when a note starts.
  if (view.phase === 'note') {
    const target = Math.max(-50, Math.min(50, view.cents));
    needle = needle === null ? target : needle + (target - needle) * near(30);
    $('needle').style.transform = `rotate(${(needle / 50 * SPREAD).toFixed(2)}deg)`;
  } else needle = null;

  // The meter rises quickly and falls slowly. Room hiss barely moves it.
  const loud = Math.max(0, Math.min(1, (20 * Math.log10(level + 1e-6) + 64) / 42));
  sound += (loud - sound) * near(loud > sound ? 60 : 260);
  if (view.phase === 'idle') bars.forEach((b, k) => {
    const wobble = calm.matches ? 1 : 0.85 + 0.15 * Math.sin(now / 170 + k * 1.9);
    const height = Math.max(8, 80 * sound * (1 - Math.abs(k - 3) * 0.2) * wobble);
    b.style.clipPath = `inset(${((80 - height) / 2).toFixed(1)}px 0 round 4px)`;
  });

  // Only the string being played moves.
  const playing = view.phase === 'note' && !calm.matches ? view.string : null;
  if (playing !== null && playing !== moving) {
    if (moving !== null) drawWire(moving);
    moving = playing;
    bend = 0;
  }
  if (moving !== null) {
    bend += ((playing === null ? 0 : 1.5 + sound * 6) - bend) * near(120);
    if (playing === null && bend < 0.15) stillWires();
    else drawWire(moving, Math.sin(now / 15) * bend);
  }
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
