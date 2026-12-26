import { describe, expect, it } from 'vitest';
import { isFakeLrc } from '../../src/core/lyrics/fakeLrc';
import { parseLrc } from '../../src/core/lyrics/lrc';

function synth(startMs: number[], text = 'line'): { startMs: number; text: string }[] {
  return startMs.map((s, i) => ({ startMs: s, text: `${text} ${i}` }));
}

describe('isFakeLrc', () => {
  it('returns false for fewer than six lines', () => {
    expect(isFakeLrc(synth([0, 1000, 2000, 3000, 4000]))).toBe(false);
    expect(isFakeLrc(parseLrc('[ar:a]'))).toBe(false);
  });

  it('flags perfectly uniform gaps as fake', () => {
    expect(isFakeLrc(synth([0, 3000, 6000, 9000, 12000, 15000]))).toBe(true);
    expect(isFakeLrc(synth([1000, 4000, 7000, 10000, 13000, 16000, 19000]))).toBe(true);
  });

  it('flags non-zero start with identical gaps within 20 ms', () => {
    // mean 5030, tiny variance -> cv < 0.08 anyway; make variance large relative to mean via a mix
    const lines = synth([1000, 2000, 3000, 4000, 5000, 6000]);
    expect(isFakeLrc(lines)).toBe(true);
    // start at 0 with small jitter and identical-ish gaps
    expect(isFakeLrc(synth([0, 3000, 6010, 9005, 12000, 15015]))).toBe(true);
  });

  it('returns false for natural irregular lyric timing', () => {
    const natural = [1200, 5100, 9300, 12500, 17200, 21000, 27100];
    expect(isFakeLrc(synth(natural))).toBe(false);
  });

  it('returns false when any gap is non-positive', () => {
    expect(isFakeLrc(synth([0, 3000, 6000, 6000, 9000, 12000]))).toBe(false);
    expect(isFakeLrc(synth([0, 3000, 2000, 5000, 8000, 11000]))).toBe(false);
  });

  it('returns false for parsed documents when not synced', () => {
    const plain = parseLrc(
      'one\ntwo\nthree\nfour\nfive\nsix\nseven',
    );
    expect(plain.synced).toBe(false);
    expect(isFakeLrc(plain)).toBe(false);
  });

  it('accepts parsed synced documents directly', () => {
    const raw = Array.from(
      { length: 6 },
      (_, i) => `[00:${String(i * 2).padStart(2, '0')}.00]Line ${i}`,
    ).join('\n');
    const parsed = parseLrc(raw);
    expect(isFakeLrc(parsed)).toBe(true);
  });
});
