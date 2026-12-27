import { describe, expect, it } from 'vitest';
import { detectDir, isRtlText } from '../../src/core/lyrics/script';

describe('detectDir', () => {
  it('defaults to ltr for empty, numeric and punctuation-only text', () => {
    expect(detectDir('')).toBe('ltr');
    expect(detectDir('123 456')).toBe('ltr');
    expect(detectDir('... !?')).toBe('ltr');
    expect(detectDir(' \u200b ')).toBe('ltr');
  });

  it('detects Latin and other left-to-right scripts as ltr', () => {
    expect(detectDir('Hello world')).toBe('ltr');
    expect(detectDir('Every heartbeat lights up the night')).toBe('ltr');
    expect(detectDir('\u041f\u0440\u0438\u0432\u0435\u0442 \u043c\u0438\u0440')).toBe('ltr');
    expect(detectDir('\uc548\ub155\ud558\uc138\uc694')).toBe('ltr');
    expect(detectDir('\u4f60\u597d\u4e16\u754c')).toBe('ltr');
  });

  it('detects Urdu, Arabic, Persian and Hebrew as rtl', () => {
    expect(detectDir('\u062f\u0644 \u06a9\u06cc \u0628\u0627\u062a')).toBe('rtl'); // Urdu: dil ki baat
    expect(detectDir('\u0645\u062d\u0628\u062a')).toBe('rtl'); // Urdu: mohabbat
    expect(detectDir('\u0645\u0631\u062d\u0628\u0627')).toBe('rtl'); // Arabic: marhaba
    expect(detectDir('\u0633\u0644\u0627\u0645')).toBe('rtl'); // Persian/Arabic: salam
    expect(detectDir('\u05e9\u05dc\u05d5\u05dd')).toBe('rtl'); // Hebrew: shalom
    expect(isRtlText('\u067e\u0627\u06a9\u0633\u062a\u0627\u0646')).toBe(true); // Urdu: Pakistan
  });

  it('ignores digits, punctuation and diacritics when counting strong letters', () => {
    expect(detectDir('123 \u062f\u0644 456')).toBe('rtl');
    // Harakat are combining marks, not letters: the three base letters still win.
    expect(detectDir('\u0645\u064e\u062d\u064e\u0628\u0651\u064e\u062a')).toBe('rtl');
    expect(isRtlText('Hello \u062f\u0644')).toBe(false);
  });

  it('lets the majority script win and breaks ties by the first strong letter', () => {
    expect(detectDir('Hi \u062f\u0646\u06cc\u0627')).toBe('rtl'); // 2 Latin letters vs 4 Urdu letters
    expect(detectDir('\u062f\u0644 hello world')).toBe('ltr'); // 2 Urdu letters vs 10 Latin letters
    expect(detectDir('a\u0634')).toBe('ltr'); // tie -> first strong letter is Latin
    expect(detectDir('\u0634a')).toBe('rtl'); // tie -> first strong letter is Arabic
  });

  it('recognizes Arabic presentation forms as rtl', () => {
    expect(detectDir('\ufea9\ufecb')).toBe('rtl');
  });
});
