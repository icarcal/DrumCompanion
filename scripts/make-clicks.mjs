// Makes the built-in metronome sounds in assets/clicks: 48 kHz mono 16-bit WAVs, each 0.2 s or shorter.
// Every sound has a normal version and an accent for beat 1 (higher and louder).
// Run: node scripts/make-clicks.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 48000;
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'clicks');
const NORMAL_PEAK = 10 ** (-4 / 20);
const ACCENT_PEAK = 0.99;
const ACCENT_PITCH = 1.5;

const sine = (f, t) => Math.sin(2 * Math.PI * f * t);
const square = (f, t) => (sine(f, t) >= 0 ? 1 : -1);
const decay = (t, tau) => Math.exp(-t / tau);
const attack = (t, ms) => Math.min(1, t / (ms / 1000));

function noise(seed) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 31 - 1;
  };
}

// Each voice: (time in s, pitch factor, random source) → sample, and a length in seconds.
const VOICES = {
  click: {
    seconds: 0.05,
    at: (t, p, rnd) => (0.6 * rnd() + sine(3000 * p, t)) * decay(t, 0.004) * attack(t, 0.1),
  },
  woodblock: {
    seconds: 0.15,
    at: (t, p) => (sine(900 * p, t) + 0.5 * sine(2100 * p, t)) * decay(t, 0.04) * attack(t, 0.5),
  },
  cowbell: {
    seconds: 0.2,
    at: (t, p) => (square(540 * p, t) + square(800 * p, t)) * decay(t, 0.12) * attack(t, 1),
  },
  beep: {
    seconds: 0.06,
    at: (t, p, _rnd, len) => sine(1000 * p, t) * attack(t, 2) * Math.min(1, (len - t) / 0.002),
  },
};

function render({ seconds, at }, pitch, peak) {
  const frames = Math.round(seconds * RATE);
  const rnd = noise(7);
  const raw = Array.from({ length: frames }, (_, i) => at(i / RATE, pitch, rnd, seconds));
  const fadeOut = Math.round(0.003 * RATE);
  for (let i = 0; i < fadeOut; i++) raw[frames - 1 - i] *= i / fadeOut;
  const max = Math.max(...raw.map(Math.abs));
  return raw.map((v) => (v / max) * peak);
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

mkdirSync(OUT, { recursive: true });
for (const [name, voice] of Object.entries(VOICES)) {
  writeFileSync(join(OUT, `${name}.wav`), wav(render(voice, 1, NORMAL_PEAK)));
  writeFileSync(join(OUT, `${name}-accent.wav`), wav(render(voice, ACCENT_PITCH, ACCENT_PEAK)));
}
console.log(`wrote ${Object.keys(VOICES).length * 2} click sounds to ${OUT}`);
