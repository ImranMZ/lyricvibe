/**
 * Generates demo/neon-skyline.wav: a gentle 60-second synthetic synthwave loop used by the live demo
 * and the E2E-free static site. Pure Node, deterministic, no external samples or dependencies.
 * Run with `npm run demo:audio` after changing the arrangement.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'demo');
const outFile = path.join(outDir, 'neon-skyline.wav');

const sampleRate = 16000;
const seconds = 60;
const totalSamples = sampleRate * seconds;

const CHORDS = [
  { bass: 110.0, notes: [220.0, 261.63, 329.63] }, // Am
  { bass: 87.31, notes: [174.61, 220.0, 261.63] }, // F
  { bass: 130.81, notes: [261.63, 329.63, 392.0] }, // C
  { bass: 98.0, notes: [196.0, 246.94, 293.66] }, // G
];
const CHORD_SECONDS = 2.5; // 4 chords = 10 s, 6 loops = 60 s
const BEAT_SECONDS = 0.625; // 96 BPM
const EIGHTH_SECONDS = BEAT_SECONDS / 2;
const ARP_PATTERN = [0, 1, 2, 1, 0, 2, 1, 2];

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

const out = new Float32Array(totalSamples);

for (let i = 0; i < totalSamples; i++) {
  const t = i / sampleRate;
  const chordIndex = Math.floor(t / CHORD_SECONDS) % CHORDS.length;
  const chordT = t % CHORD_SECONDS;
  const chord = CHORDS[chordIndex];

  // Soft chord envelope: quick attack, gentle release at the edges of each chord.
  const padEnv = Math.min(1, chordT / 0.35) * Math.min(1, (CHORD_SECONDS - chordT) / 0.5 + 0.25);

  let pad = 0;
  for (let n = 0; n < chord.notes.length; n++) {
    const f = chord.notes[n];
    const detune = 1 + (n - 1) * 0.0015;
    const x = 2 * Math.PI * f * detune * t;
    pad += Math.sin(x) + 0.28 * Math.sin(2 * x) + 0.1 * Math.sin(3 * x);
  }
  pad = (pad / chord.notes.length) * 0.16 * padEnv;

  // Warm sub bass following the chord root.
  const bassEnv = Math.min(1, chordT / 0.08) * (0.55 + 0.45 * Math.exp(-3.5 * chordT));
  const bass = Math.sin(2 * Math.PI * chord.bass * t) * 0.18 * bassEnv;

  // Plucked arpeggio on eighth notes.
  const step = Math.floor(t / EIGHTH_SECONDS);
  const stepT = t - step * EIGHTH_SECONDS;
  const arpNote = chord.notes[ARP_PATTERN[step % ARP_PATTERN.length]] * 2;
  const arpEnv = Math.exp(-stepT * 7.5) * Math.min(1, stepT / 0.012);
  const ax = 2 * Math.PI * arpNote * t;
  const arp = (Math.sin(ax) + 0.3 * Math.sin(3 * ax)) * 0.085 * arpEnv;

  // Soft kick on each beat.
  const beatT = t % BEAT_SECONDS;
  const kickEnv = Math.exp(-beatT * 26) * Math.min(1, beatT / 0.004);
  const kickHz = 52 + 70 * Math.exp(-beatT * 32);
  const kick = Math.sin(2 * Math.PI * kickHz * beatT) * 0.3 * kickEnv;

  // Shaker-like air on off-beats (deterministic high sine blip, very quiet).
  const offBeatT = (t + BEAT_SECONDS / 2) % BEAT_SECONDS;
  const hatEnv = Math.exp(-offBeatT * 70) * Math.min(1, offBeatT / 0.003);
  const hat = Math.sin(2 * Math.PI * 5200 * t) * 0.018 * hatEnv;

  // Tiny shimmer an octave above the arp every other bar.
  const shimmer = Math.sin(2 * Math.PI * (chord.notes[2] * 4) * t) * 0.012 * padEnv * (0.5 + 0.5 * Math.sin(2 * Math.PI * 0.2 * t));

  const mix = pad + bass + arp + kick + hat + shimmer;
  const fadeIn = Math.min(1, t / 0.6);
  const fadeOut = Math.min(1, (seconds - t) / 1.8);
  out[i] = mix * fadeIn * fadeOut;
}

let peak = 0;
for (let i = 0; i < totalSamples; i++) peak = Math.max(peak, Math.abs(out[i]));
const gain = peak > 0 ? 0.82 / peak : 1;

const dataBytes = totalSamples * 2;
const buf = Buffer.alloc(44 + dataBytes);
buf.write('RIFF', 0, 'ascii');
buf.writeUInt32LE(36 + dataBytes, 4);
buf.write('WAVE', 8, 'ascii');
buf.write('fmt ', 12, 'ascii');
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(1, 22);
buf.writeUInt32LE(sampleRate, 24);
buf.writeUInt32LE(sampleRate * 2, 28);
buf.writeUInt16LE(2, 32);
buf.writeUInt16LE(16, 34);
buf.write('data', 36, 'ascii');
buf.writeUInt32LE(dataBytes, 40);

for (let i = 0; i < totalSamples; i++) {
  const s = clamp(out[i] * gain, -1, 1);
  buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, buf);
console.log(`[demo:audio] wrote ${path.relative(root, outFile)} (${seconds}s, ${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
