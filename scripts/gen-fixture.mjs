/**
 * Generates tests/fixtures/tone-60s.wav: 60 seconds of a quiet 440 Hz sine wave,
 * 8 kHz / 16-bit / mono, with short fades so playback starts and ends without clicks.
 * Pure Node (no dependencies); the output is committed so CI and tests never need to regenerate it.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'tests', 'fixtures');
const outFile = path.join(outDir, 'tone-60s.wav');

const sampleRate = 8000;
const seconds = 60;
const channels = 1;
const bitsPerSample = 16;
const bytesPerSample = bitsPerSample / 8;
const sampleCount = sampleRate * seconds;
const dataBytes = sampleCount * channels * bytesPerSample;
const buf = Buffer.alloc(44 + dataBytes);

buf.write('RIFF', 0, 'ascii');
buf.writeUInt32LE(36 + dataBytes, 4);
buf.write('WAVE', 8, 'ascii');
buf.write('fmt ', 12, 'ascii');
buf.writeUInt32LE(16, 16); // PCM fmt chunk size
buf.writeUInt16LE(1, 20); // format: PCM
buf.writeUInt16LE(channels, 22);
buf.writeUInt32LE(sampleRate, 24);
buf.writeUInt32LE(sampleRate * channels * bytesPerSample, 28); // byte rate
buf.writeUInt16LE(channels * bytesPerSample, 32); // block align
buf.writeUInt16LE(bitsPerSample, 34);
buf.write('data', 36, 'ascii');
buf.writeUInt32LE(dataBytes, 40);

const freq = 440;
const amp = 0.12 * 32767;
const fadeSamples = Math.round(sampleRate * 0.02);
for (let i = 0; i < sampleCount; i++) {
  const t = i / sampleRate;
  const fadeIn = Math.min(1, i / fadeSamples);
  const fadeOut = Math.min(1, (sampleCount - 1 - i) / fadeSamples);
  const v = Math.round(Math.sin(2 * Math.PI * freq * t) * amp * Math.min(fadeIn, fadeOut));
  buf.writeInt16LE(v, 44 + i * 2);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(outFile, buf);
console.log(`[fixture] wrote ${outFile} (${buf.length} bytes)`);
