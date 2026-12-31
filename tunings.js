import { STRINGS } from './pitch.js';

// Thickest string first.
export const TUNINGS = [
  { id: 'standard', name: 'Standard', notes: 'E2 A2 D3 G3 B3 E4' },
  { id: 'half-down', name: 'Half step down', notes: 'E♭2 A♭2 D♭3 G♭3 B♭3 E♭4' },
  { id: 'full-down', name: 'Full step down', notes: 'D2 G2 C3 F3 A3 D4' },
  { id: 'drop-d', name: 'Drop D', notes: 'D2 A2 D3 G3 B3 E4' },
  { id: 'dadgad', name: 'DADGAD', notes: 'D2 A2 D3 G3 A3 D4' },
  { id: 'open-g', name: 'Open G', notes: 'D2 G2 D3 G3 B3 D4' },
  { id: 'open-d', name: 'Open D', notes: 'D2 A2 D3 F♯3 A3 D4' },
  { id: 'open-e', name: 'Open E', notes: 'E2 B2 E3 G♯3 B3 E4' },
];

const STEPS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function parseNote(text) {
  const [, letter, sign, octave] = /^([A-G])([♭♯]?)(\d)$/.exec(text);
  const midi = 12 * (Number(octave) + 1) + STEPS[letter] + (sign === '♯' ? 1 : sign === '♭' ? -1 : 0);
  return { note: letter + sign, hz: 440 * 2 ** ((midi - 69) / 12) };
}

export function applyTuning(id) {
  const tuning = TUNINGS.find((t) => t.id === id) ?? TUNINGS[0];
  tuning.notes.split(' ').forEach((n, i) => Object.assign(STRINGS[i], parseNote(n)));
  return tuning;
}
