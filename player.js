// Plays the plucked strings. The microphone must be off meanwhile: the tuner would hear itself,
// and iPhones send sound to the quiet earpiece while the microphone is open.
import { pluck, RATE } from './pluck.js';

export function createPlayer() {
  const sounds = new Map();
  let audio = null, master = null, voices = [], waiting = [], warming = 0;

  const session = (type) => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch { /* older iOS */ } };
  const key = (hz, i) => `${i}:${hz.toFixed(2)}`;
  function sound(hz, i) {
    const k = key(hz, i);
    if (!sounds.has(k)) {
      const wave = pluck(hz, i);
      const buffer = new AudioBuffer({ length: wave.length, sampleRate: RATE, numberOfChannels: 1 });
      buffer.copyToChannel(wave, 0);
      sounds.set(k, buffer);
    }
    return sounds.get(k);
  }

  function open() {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    const press = audio.createDynamicsCompressor(); // keeps a full strum from distorting
    press.threshold.value = -14; press.ratio.value = 5; press.attack.value = 0.004; press.release.value = 0.2;
    master = audio.createGain();
    master.connect(press).connect(audio.destination);
    voices = [];
    const mine = audio;
    audio.onstatechange = () => { if (mine === audio) flush(); };
  }

  function flush() {
    if (audio?.state !== 'running') return;
    const now = performance.now();
    waiting.splice(0).filter((w) => now - w.at < 900).forEach((w) => sing(w.hz, w.i, w.alone));
  }

  function hush(i, t) {
    if (!voices[i]) return;
    voices[i].gain.gain.setTargetAtTime(0, t, 0.012);
    voices[i].source.stop(t + 0.1);
    voices[i] = null;
  }

  function sing(hz, i, alone) {
    const t = audio.currentTime + 0.004;
    voices.forEach((_, k) => { if (alone || k === i) hush(k, t); }); // a string sounds one note at a time
    const source = audio.createBufferSource(), gain = audio.createGain();
    source.buffer = sound(hz, i);
    gain.gain.value = 0.8;
    source.connect(gain).connect(master);
    source.start(t);
    voices[i] = { source, gain };
  }

  return {
    // Work the sounds out ahead of time, one at a time so nothing stutters.
    warm(strings) {
      const mine = ++warming;
      const list = strings.map((s, i) => [s.hz, i]);
      const next = () => {
        if (mine !== warming || !list.length) return;
        sound(...list.shift());
        setTimeout(next, 30);
      };
      setTimeout(next, 250);
    },
    // `alone` stops the other strings, so there is one clear note to tune to.
    play(hz, i, alone) {
      session('playback'); // also plays when the phone is set to silent
      if (!audio || audio.state === 'closed') open();
      master.gain.cancelScheduledValues(audio.currentTime);
      master.gain.setValueAtTime(1, audio.currentTime);
      if (audio.state === 'running') return sing(hz, i, alone);
      waiting.push({ hz, i, alone, at: performance.now() });
      const mine = audio;
      audio.resume().then(flush, () => {});
      // Replace an engine that an interruption has left stuck.
      setTimeout(() => {
        if (mine !== audio || audio.state === 'running' || !waiting.length) return;
        audio.close().catch(() => {});
        open();
        audio.resume().then(flush, () => {});
      }, 350);
    },
    // iPhones allow sound only once a finger lifts from the screen.
    unlock() { if (audio && audio.state !== 'running' && waiting.length) audio.resume().then(flush, () => {}); },
    fade(seconds) { if (audio) master.gain.setTargetAtTime(0, audio.currentTime, seconds / 4); },
    // Hand the audio hardware back to the microphone.
    rest() {
      waiting = [];
      voices.forEach((v) => { try { v?.source.stop(); } catch { /* already stopped */ } });
      voices = [];
      if (audio?.state === 'running') audio.suspend().catch(() => {});
      session('auto');
    },
    get state() { return audio?.state ?? 'none'; },
  };
}
