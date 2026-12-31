import { STRINGS, cents, nearestString, detectPitch, createSmoother } from './pitch.js';
import { createMic } from './mic.js';

const $ = (id) => document.getElementById(id);
const IN_TUNE = 5;      // cents either side that count as in tune
const DONE_MS = 600;    // in tune for this long ticks the string off
const HOLD_MS = 2500;   // keep the last note on screen this long after it fades
const SPREAD = 58;      // degrees the needle swings each way, for 50 cents
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// Peg and post positions on the headstock, in the order of STRINGS.
const PEGS = [[34, 250, 112], [34, 160, 118], [34, 70, 124], [326, 70, 236], [326, 160, 242], [326, 250, 248]];
const slot = (i) => 145 + i * 14;

const smoother = createSmoother();
const done = new Set();
let locked = null, current = null, lastNote = 0, lastRun = 0, tunedSince = 0, level = 0, wake = null, startedAt = 0;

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
function paintPegs() {
  pegs.forEach((p, i) => {
    p.classList.toggle('on', i === current);
    p.classList.toggle('done', done.has(i));
    p.setAttribute('aria-pressed', i === locked);
    wires[i].classList.toggle('on', i === current);
  });
  $('auto').setAttribute('aria-pressed', locked === null);
}

// ---------- states ----------
function listening() {
  if (document.body.dataset.state !== 'listening') smoother.reset();
  tunedSince = 0;
  current = locked;
  paintPegs();
  setState('listening');
  if (!mic.heard && performance.now() - startedAt > 1000) say('Connecting', 'Waiting for the microphone');
  else if (done.size === 6 && locked === null) say('All six in tune', 'Play any string to check it');
  else if (locked === null) say('Play a string', 'One at a time, near the phone');
  else say(`Play ${STRINGS[locked].note}`, STRINGS[locked].name);
}

function showNote(hz, now) {
  const i = locked ?? nearestString(hz);
  const off = cents(hz, STRINGS[i].hz);
  const tuned = Math.abs(off) <= IN_TUNE;
  if (i !== current) tunedSince = 0;
  current = i;
  if (!tuned) { tunedSince = 0; done.delete(i); }
  else if (!tunedSince) tunedSince = now;
  else if (now - tunedSince > DONE_MS) done.add(i);
  paintPegs();
  setState(tuned ? 'tuned' : 'note');
  if ($('note').textContent !== STRINGS[i].note) $('note').textContent = STRINGS[i].note;
  $('needle').style.transform = `rotate(${Math.max(-50, Math.min(50, off)) / 50 * SPREAD}deg)`;
  const n = Math.round(Math.abs(off));
  const amount = n > 100 ? 'more than a semitone' : `${n} cents`;
  if (tuned) say('In tune', STRINGS[i].name);
  else say(off < 0 ? 'Tighten' : 'Loosen', `${STRINGS[i].name}, ${amount} ${off < 0 ? 'low' : 'high'}`);
}

function off(message = 'Tap to start', detail = 'Standard tuning') {
  mic.stop();
  wake?.release().catch(() => {});
  wake = null;
  current = locked;
  paintPegs();
  wires.forEach((_, i) => drawWire(i));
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
    listening();
    requestAnimationFrame(loop);
    navigator.wakeLock?.request('screen').then((w) => { if (mic.running) wake = w; else w.release(); }).catch(() => {});
  },
  onProblem(reason, detail) {
    const [main, help] = PROBLEMS[reason] ?? ['The mic didn’t start', 'Tap to try again'];
    off(main, reason === 'unsupported' ? help : `${help} (${detail})`);
  },
});

let looping = 0;
function loop() {
  const id = ++looping;
  const step = (now) => {
    if (id !== looping || !mic.running && document.body.dataset.state === 'off') return;
    requestAnimationFrame(step);
    animate(now);
    if (now - lastRun < 45) return;
    lastRun = now;
    const sound = mic.read();
    if (document.body.dataset.state === 'off') return; // reading can find that the microphone has failed
    level = sound ? loudness(sound) : 0;
    const raw = sound && detectPitch(sound, mic.sampleRate);
    const hz = raw && smoother.push(raw);
    if (hz) { lastNote = now; showNote(hz, now); }
    else if (now - lastNote > HOLD_MS || !['note', 'tuned', 'held'].includes(document.body.dataset.state)) listening();
    else if (now - lastNote > 350) { setState('held'); tunedSince = 0; }
  };
  requestAnimationFrame(step);
}

// Loudness from 0 to 1, spread so that a quiet room still moves the meter a little.
function loudness(x) {
  let sum = 0;
  for (const v of x) sum += v * v;
  return Math.max(0, Math.min(1, (10 * Math.log10(sum / x.length + 1e-12) + 78) / 55));
}

let eased = 0;
function animate(now) {
  eased += (level - eased) * 0.25;
  const still = calm.matches;
  bars.forEach((b, k) => {
    const shape = 1 - Math.abs(k - 3) * 0.2;
    const wobble = still ? 1 : 0.75 + 0.25 * Math.sin(now / 90 + k * 1.9);
    b.style.height = `${Math.max(8, 80 * eased * shape * wobble).toFixed(1)}px`;
  });
  const sounding = current !== null && ['note', 'tuned'].includes(document.body.dataset.state);
  wires.forEach((_, i) => drawWire(i, sounding && i === current && !still ? Math.sin(now / 14) * (2 + eased * 7) : 0));
}

// ---------- controls ----------
$('start').onclick = () => {
  say('Allow the microphone', 'Sound stays on your phone');
  mic.start();
};
const lock = (i) => {
  locked = i;
  lastNote = 0;
  if (mic.running) listening();
  else { current = i; paintPegs(); }
};
pegs.forEach((p, i) => p.onclick = () => lock(locked === i ? null : i));
$('auto').onclick = () => lock(null);
document.addEventListener('pointerdown', () => mic.nudge());

// Free the microphone when the app is hidden.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && mic.running) off('Paused', 'Tap to carry on');
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
