import type { LyricsPayload } from '../../src/core/lyrics/model';
import {
  TEST_TRACK_KEY,
  activateOverlay,
  expect,
  pauseAudio,
  playAudio,
  pressKey,
  readActiveLine,
  readFlowSlots,
  readKineticVisuals,
  readRootState,
  readWordActivationLog,
  seekAudio,
  seedTestLyrics,
  startWordActivationLog,
  test,
  waitForActiveLine,
} from './helpers';

const RTL_YRC = [
  '[1000,1500](1000,400,0)دل (1500,400,0)کی (2000,500,0)بات',
  '[4000,1500](4000,400,0)محبت (4500,400,0)کی (5000,500,0)دھن',
  '[8000,1500](8000,400,0)نیند (8500,400,0)میں (9000,500,0)خواب',
].join('\n');

function buildRtlPayload(): LyricsPayload {
  return {
    track: {
      title: 'Test Song',
      artist: 'E2E Artist',
      album: 'E2E Album',
      durationMs: 60_000,
      trackKey: TEST_TRACK_KEY,
      provider: 'NetEase',
      hasWordTiming: true,
      synced: true,
    },
    rawSynced: RTL_YRC,
    rawPlain: '',
    fetchedAt: 1_700_000_000_000,
  };
}

test('kinetic theme: ambient blobs, snapped gradient word, word-by-word pops, and reduced motion', async ({
  ext,
  fixture,
  tabId,
}) => {
  await activateOverlay(ext, tabId, fixture);
  await fixture.bringToFront();

  const initialRoot = await readRootState(fixture);
  expect(initialRoot).toMatchObject({
    theme: 'kinetic',
    renderer: 'kinetic',
    hasKinetic: true,
    kineticBlobs: 3,
  });
  const initialVisuals = await readKineticVisuals(fixture);
  expect(initialVisuals.blobAnimations).toEqual(['lvx-blob-a', 'lvx-blob-b', 'lvx-blob-c']);
  expect(initialVisuals.blobOpacities).toHaveLength(3);

  // --- Paused seek at 7.2 s: line 5 snaps in, word 0 ("Sixth", 7000-7300 ms) is active ----
  await seekAudio(fixture, 7.2);
  const line = await waitForActiveLine(fixture, 5);
  expect(line.text).toBe('Sixth note in air');
  expect(line.innerOpacity).toBe('1');
  expect(line.innerTransform).toBe('none');
  expect(line.activeWords).toBe(1);
  expect(line.doneWords).toBe(0);
  expect(line.upcomingWords).toBe(3);
  expect(line.wordProgress).toBe('0.667');
  expect(line.wipe).toBe('0.1667');

  const visuals = await readKineticVisuals(fixture);
  expect(visuals.blobAnimations).toEqual(['lvx-blob-a', 'lvx-blob-b', 'lvx-blob-c']);
  expect(visuals.activeWordTransform).not.toBe('none');
  expect(visuals.activeWordTransform).toMatch(/^matrix/);
  expect(visuals.activeWordBackground).toContain('linear-gradient');
  expect(visuals.activeWordFillColor).toMatch(/^(transparent|rgba\(0,\s*0,\s*0,\s*0\))$/);
  expect(visuals.activeWordTextShadow).not.toBe('none');
  expect(visuals.activeWordTextShadow).toContain('18px');

  // --- 7.35 s: word 0 settled, word 1 ("note", 7300-7600 ms) active ------------------------
  await seekAudio(fixture, 7.35);
  await expect.poll(async () => (await readActiveLine(fixture))?.doneWords ?? -1).toBe(1);
  const settled = await readActiveLine(fixture);
  expect(settled?.line).toBe(5);
  expect(settled?.doneWords).toBe(1);
  expect(settled?.activeWords).toBe(1);
  expect(settled?.upcomingWords).toBe(2);
  expect(settled?.wordProgress).toBe('0.167');

  // --- Word-by-word playback: each word pops at its own timestamp (7.0 / 7.3 / 7.6 / 7.9) --
  await seekAudio(fixture, 6.9);
  await waitForActiveLine(fixture, 4);
  await startWordActivationLog(fixture);
  await playAudio(fixture);
  await expect
    .poll(async () => (await readWordActivationLog(fixture)).filter((e) => e.line === 5).length, {
      timeout: 8_000,
      intervals: [30, 50, 80],
    })
    .toBeGreaterThanOrEqual(4);
  await pauseAudio(fixture);

  const words = (await readWordActivationLog(fixture)).filter((e) => e.line === 5);
  expect(words.map((e) => e.word)).toEqual([0, 1, 2, 3]);
  const expectedTimes = [7.0, 7.3, 7.6, 7.9];
  words.forEach((entry, i) => {
    const deltaMs = Math.abs(entry.time - expectedTimes[i]) * 1000;
    expect(
      deltaMs,
      `word ${entry.word} activated at ${entry.time.toFixed(3)}s, expected ${expectedTimes[i].toFixed(3)}s (delta ${deltaMs.toFixed(1)} ms)`,
    ).toBeLessThanOrEqual(150);
  });

  // --- Reduced motion: blobs freeze, active word loses its transform, gradient stays -----
  await seekAudio(fixture, 7.2);
  await expect.poll(async () => (await readActiveLine(fixture))?.wordProgress).toBe('0.667');

  await ext.bringToFront();
  const reducedSelect = ext.locator('select[aria-labelledby="opt-reduced-label"]');
  await reducedSelect.selectOption('on');
  await expect.poll(async () => (await readRootState(fixture)).reducedMotion).toBe('true');

  await fixture.bringToFront();
  const reduced = await readKineticVisuals(fixture);
  expect(reduced.blobAnimations).toEqual(['none', 'none', 'none']);
  for (const opacity of reduced.blobOpacities) expect(opacity).toBeCloseTo(0.45, 2);
  expect(reduced.activeWordTransform).toBe('none');
  expect(reduced.activeWordBackground).toContain('linear-gradient');
});

test('Urdu lyrics render right-to-left with Nastaliq, no tracking/uppercase, and a right-origin wipe across kinetic, stage and flow', async ({
  app,
  ext,
  fixture,
  tabId,
}) => {
  await seedTestLyrics(app.worker, buildRtlPayload());
  await activateOverlay(ext, tabId, fixture);
  await fixture.bringToFront();

  // --- Kinetic (default): seek to 1.7 s -> line 0, word 1 ("کی") active -------------------
  await seekAudio(fixture, 1.7);
  const line = await waitForActiveLine(fixture, 0);
  expect(line.text).toBe('دل کی بات');
  expect(line.dir).toBe('rtl');
  expect(line.layerDirs.length).toBeGreaterThan(0);
  for (const dir of line.layerDirs) expect(dir).toBe('rtl');
  expect(line.rowDirections.length).toBeGreaterThan(0);
  for (const dir of line.rowDirections) expect(dir).toBe('rtl');
  expect(line.wordLefts).toHaveLength(3);
  expect(line.wordLefts[0]).toBeGreaterThan(line.wordLefts[1]);
  expect(line.wordLefts[1]).toBeGreaterThan(line.wordLefts[2]);
  expect(line.doneWords).toBe(1);
  expect(line.activeWords).toBe(1);
  expect(line.upcomingWords).toBe(1);
  expect(line.wordProgress).toBe('0.500');
  expect(line.wipe).toBe('0.5000');

  for (const family of line.layerFontFamilies) expect(family).toContain('lvx-nastaliq');
  for (const spacing of line.layerLetterSpacings) expect(parseFloat(spacing) || 0).toBe(0);
  for (const transform of line.layerTextTransforms) expect(transform).toBe('none');
  expect(line.layerLineHeights.length).toBe(line.layerFontSizes.length);
  line.layerLineHeights.forEach((height, i) => {
    const ratio = parseFloat(height) / parseFloat(line.layerFontSizes[i]);
    expect(ratio, `RTL line-height ratio for layer ${i} (${height} / ${line.layerFontSizes[i]})`).toBeCloseTo(1.9, 1);
  });
  expect(line.wipeWidth).toBeGreaterThan(0);
  expect(line.wipeOriginX).toBeGreaterThanOrEqual(line.wipeWidth - 1);

  // Next-line preview carries the Urdu direction, font and text too.
  const kineticRoot = await readRootState(fixture);
  expect(kineticRoot.previewHidden).toBe(false);
  expect(kineticRoot.previewText).toBe('محبت کی دھن');
  expect(kineticRoot.previewDir).toBe('rtl');
  expect(kineticRoot.previewFontFamily).toContain('lvx-nastaliq');

  // --- T: Samay (stage renderer) keeps RTL overrides despite uppercase + tracking tokens ----
  await pressKey(fixture, 't');
  await expect.poll(async () => (await readRootState(fixture)).theme).toBe('samay');
  const stage = await waitForActiveLine(fixture, 0);
  expect(stage.text).toBe('دل کی بات');
  expect(stage.dir).toBe('rtl');
  for (const dir of stage.layerDirs) expect(dir).toBe('rtl');
  for (const dir of stage.rowDirections) expect(dir).toBe('rtl');
  expect(stage.wordLefts[0]).toBeGreaterThan(stage.wordLefts[1]);
  expect(stage.wordLefts[1]).toBeGreaterThan(stage.wordLefts[2]);
  for (const family of stage.layerFontFamilies) expect(family).toContain('lvx-nastaliq');
  for (const spacing of stage.layerLetterSpacings) expect(parseFloat(spacing) || 0).toBe(0);
  for (const transform of stage.layerTextTransforms) expect(transform).toBe('none');
  expect(stage.wipeWidth).toBeGreaterThan(0);
  expect(stage.wipeOriginX).toBeGreaterThanOrEqual(stage.wipeWidth - 1);

  // --- T: Flow (teleprompter) center slot mirrors right-to-left as well ----------------------
  await pressKey(fixture, 't');
  await expect.poll(async () => (await readRootState(fixture)).theme).toBe('flow');
  const flowRoot = await readRootState(fixture);
  expect(flowRoot.renderer).toBe('flow');
  expect(flowRoot.hasFlow).toBe(true);

  const center = (await readFlowSlots(fixture)).find((slot) => slot.pos === 0);
  expect(center).toBeDefined();
  expect(center!.current).toBe(true);
  expect(center!.text).toBe('دل کی بات');
  expect(center!.dir).toBe('rtl');
  expect(center!.layerDirs.length).toBeGreaterThan(0);
  for (const dir of center!.layerDirs) expect(dir).toBe('rtl');
  for (const dir of center!.rowDirections) expect(dir).toBe('rtl');
  expect(center!.wordLefts).toHaveLength(3);
  expect(center!.wordLefts[0]).toBeGreaterThan(center!.wordLefts[1]);
  expect(center!.wordLefts[1]).toBeGreaterThan(center!.wordLefts[2]);
  expect(center!.doneWords).toBe(1);
  expect(center!.activeWords).toBe(1);
  expect(center!.upcomingWords).toBe(1);
  for (const family of center!.layerFontFamilies) expect(family).toContain('lvx-nastaliq');
  for (const spacing of center!.layerLetterSpacings) expect(parseFloat(spacing) || 0).toBe(0);
  for (const transform of center!.layerTextTransforms) expect(transform).toBe('none');
  expect(center!.wipeWidth).toBeGreaterThan(0);
  expect(center!.wipeOriginX).toBeGreaterThanOrEqual(center!.wipeWidth - 1);
});
