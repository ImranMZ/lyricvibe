import {
  EXPECTED_LEAD_MS,
  LINES,
  OFFSET_KEY,
  activateOverlay,
  audioTime,
  countMoments,
  expect,
  pauseAudio,
  playAudio,
  popupState,
  pressKey,
  readActivationLog,
  readActiveLine,
  readFlowSlots,
  readLocal,
  readRootState,
  readSettings,
  reloadFixtureAndReactivate,
  seekAudio,
  startActivationLog,
  test,
  waitForActiveLine,
} from './helpers';

test('activates the overlay, syncs playback within 150 ms, pauses frozen, and snaps on seek', async ({
  ext,
  fixture,
  tabId,
}) => {
  await activateOverlay(ext, tabId, fixture);

  const initial = await readRootState(fixture);
  expect(initial).toMatchObject({
    theme: 'kinetic',
    renderer: 'kinetic',
    seeThrough: 'false',
    hasFlow: false,
    hasKinetic: true,
    kineticBlobs: 3,
    activeMomentCount: 0,
  });

  // --- Playback timing: each line becomes active near its timestamp (no hidden lead). -----
  await startActivationLog(fixture);
  await playAudio(fixture);
  await expect
    .poll(async () => (await readActivationLog(fixture)).length, {
      timeout: 20_000,
      intervals: [30, 50, 80],
    })
    .toBeGreaterThanOrEqual(6);

  const log = await readActivationLog(fixture);
  expect(log.slice(0, 6).map((entry) => entry.line)).toEqual([0, 1, 2, 3, 4, 5]);
  for (const entry of log) {
    const line = LINES[entry.line];
    expect(line, `unexpected line index ${entry.line}`).toBeDefined();
    const expected = (line.timeMs + EXPECTED_LEAD_MS) / 1000;
    const deltaMs = Math.abs(entry.time - expected) * 1000;
    expect(
      deltaMs,
      `line ${entry.line} activated at ${entry.time.toFixed(3)}s, expected ${expected.toFixed(3)}s (delta ${deltaMs.toFixed(1)} ms)`,
    ).toBeLessThanOrEqual(150);
  }

  // --- Pause freezes the rendered line, word states and media time ---------------------
  await pauseAudio(fixture);
  await fixture.waitForTimeout(250);
  const before = await readActiveLine(fixture);
  const timeBefore = await audioTime(fixture);
  expect(before).not.toBeNull();
  expect(before?.line).toBe(5);
  expect(before?.text).toBe('Sixth note in air');

  await fixture.waitForTimeout(600);
  const after = await readActiveLine(fixture);
  const timeAfter = await audioTime(fixture);
  expect(timeAfter - timeBefore).toBeLessThan(0.02);
  expect(after).toMatchObject({
    line: before?.line,
    text: before?.text,
    wipe: before?.wipe,
    innerOpacity: before?.innerOpacity,
    innerTransform: before?.innerTransform,
    activeWords: before?.activeWords,
    doneWords: before?.doneWords,
    upcomingWords: before?.upcomingWords,
    wordProgress: before?.wordProgress,
  });

  // --- Paused seek snaps to the target line with no entrance animation ---------------
  await seekAudio(fixture, 14.5);
  const snapped = await waitForActiveLine(fixture, 11);
  expect(snapped.text).toBe('Twelfth night ends day');
  expect(snapped.innerOpacity).toBe('1');
  expect(snapped.innerTransform).toBe('none');
  expect(snapped.wipe).not.toBe('');
  const moments = await countMoments(fixture);
  expect(moments.active).toBe(1);
  expect(moments.total).toBe(1);

  // --- Resuming playback continues sequentially from the seeked line -----------------
  await playAudio(fixture);
  const next = await waitForActiveLine(fixture, 12, 8_000);
  expect(next.text).toBe('Thirteenth hour, final chorus');
  await pauseAudio(fixture);
});

test('nudges and persists the per-song sync offset, restores it after reload, and resets via SYNC', async ({
  ext,
  fixture,
  tabId,
}) => {
  await activateOverlay(ext, tabId, fixture);
  await fixture.bringToFront();

  // Baseline (no offset, no hidden lead): 6.90 s -> line 4, 7.05 s -> line 5.
  await seekAudio(fixture, 6.9);
  const baseline = await waitForActiveLine(fixture, 4);
  expect(baseline.text).toBe('Fifth hour is breaking');
  await seekAudio(fixture, 7.05);
  const onTime = await waitForActiveLine(fixture, 5);
  expect(onTime.text).toBe('Sixth note in air');

  // ] ] [ -> +160 - 80 = +80 ms.
  await pressKey(fixture, ']', 2);
  await pressKey(fixture, '[', 1);
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBe(80);
  await expect.poll(async () => (await popupState(ext, tabId))?.offsetMs).toBe(80);

  // With +80 ms the same 7.05 s position now shows line 4 (lyricTime 6.97 s).
  await waitForActiveLine(fixture, 4);
  await seekAudio(fixture, 7.1);
  await waitForActiveLine(fixture, 5); // lyricTime 7.02 s >= 7.0 s

  // --- Reload + reactivate: offset is restored from storage --------------------------
  await reloadFixtureAndReactivate(ext, tabId, fixture);
  expect(await readLocal(ext, OFFSET_KEY)).toBe(80);
  expect((await popupState(ext, tabId))?.offsetMs).toBe(80);

  await fixture.bringToFront();
  await seekAudio(fixture, 6.9);
  await waitForActiveLine(fixture, 4); // lyricTime 6.82 s < 7.0 s
  await seekAudio(fixture, 7.1);
  await waitForActiveLine(fixture, 5); // lyricTime 7.02 s >= 7.0 s

  // --- HUD SYNC resets the song offset back to automatic timing -----------------------
  await fixture.bringToFront();
  await fixture.locator('[data-action="sync"]').click();
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBeUndefined();
  await expect.poll(async () => (await popupState(ext, tabId))?.offsetMs).toBe(0);

  // At 7.05 s without the per-song offset the line is 5 again (7.05 s >= 7.0 s); a failed
  // reset would keep +80 ms and leave lyricTime at 6.97 s (line 4).
  await seekAudio(fixture, 7.05);
  await waitForActiveLine(fixture, 5);
});

test('starts on Kinetic, cycles Samay and Flow, renders five readable FLOW slots, and persists font scale + see-through across reload', async ({
  ext,
  fixture,
  tabId,
}) => {
  await activateOverlay(ext, tabId, fixture);
  await fixture.bringToFront();

  await seekAudio(fixture, 7.2);
  const kineticLine = await waitForActiveLine(fixture, 5);
  expect(kineticLine.text).toBe('Sixth note in air');
  const kineticRoot = await readRootState(fixture);
  expect(kineticRoot).toMatchObject({
    theme: 'kinetic',
    renderer: 'kinetic',
    hasKinetic: true,
    hasFlow: false,
    activeMomentCount: 1,
  });

  // --- T: Kinetic -> Samay (stage renderer, snapped) ---------------------------------
  await pressKey(fixture, 't');
  await expect.poll(async () => (await readRootState(fixture)).theme).toBe('samay');
  const samayRoot = await readRootState(fixture);
  expect(samayRoot.renderer).toBe('stage');
  expect(samayRoot.hasKinetic).toBe(false);
  expect(samayRoot.hasFlow).toBe(false);
  expect(samayRoot.activeMomentCount).toBe(1);
  const samayLine = await waitForActiveLine(fixture, 5);
  expect(samayLine.text).toBe('Sixth note in air');
  expect(samayLine.innerOpacity).toBe('1');
  expect(samayLine.innerTransform).toBe('none');

  // --- T: Samay -> Flow (teleprompter renderer) --------------------------------------
  await pressKey(fixture, 't');
  await expect.poll(async () => (await readRootState(fixture)).theme).toBe('flow');
  const flowRoot = await readRootState(fixture);
  expect(flowRoot.renderer).toBe('flow');
  expect(flowRoot.hasFlow).toBe(true);
  expect(flowRoot.hasKinetic).toBe(false);
  expect(flowRoot.activeMomentCount).toBe(0);

  // Let any slot transitions settle before reading computed opacities.
  await fixture.waitForTimeout(750);

  const slots = await readFlowSlots(fixture);
  expect(slots).toHaveLength(7);
  expect(slots.map((slot) => slot.pos)).toEqual([-3, -2, -1, 0, 1, 2, 3]);
  const byPos = (pos: number) => {
    const slot = slots.find((s) => s.pos === pos);
    if (!slot) throw new Error(`missing FLOW slot at pos ${pos}`);
    return slot;
  };

  // Center slot = line 5 at trackTime 7.2 s: word 0 ("Sixth", 7000-7300 ms) is active.
  const center = byPos(0);
  expect(center.text).toBe('Sixth note in air');
  expect(center.current).toBe(true);
  expect(center.opacity).toBeCloseTo(1, 2);
  expect(center.doneWords).toBe(0);
  expect(center.activeWords).toBe(1);
  expect(center.upcomingWords).toBe(3);

  // Neighbors show the surrounding lines with descending opacity, three slots on each side.
  expect(byPos(-1).text).toBe(LINES[4].text);
  expect(byPos(1).text).toBe(LINES[6].text);
  expect(byPos(-2).text).toBe(LINES[3].text);
  expect(byPos(2).text).toBe(LINES[7].text);
  expect(byPos(-3).text).toBe(LINES[2].text);
  expect(byPos(3).text).toBe(LINES[8].text);

  expect(byPos(-1).opacity).toBeCloseTo(0.46, 2);
  expect(byPos(1).opacity).toBeCloseTo(0.46, 2);
  expect(byPos(-2).opacity).toBeCloseTo(0.17, 2);
  expect(byPos(2).opacity).toBeCloseTo(0.17, 2);
  expect(byPos(-3).opacity).toBeCloseTo(0, 2);
  expect(byPos(3).opacity).toBeCloseTo(0, 2);
  expect(slots.filter((slot) => slot.opacity > 0.05)).toHaveLength(5);

  for (const pos of [-2, -1, 0, 1, 2]) {
    const slot = byPos(pos);
    expect(slot.current).toBe(pos === 0);
    expect(slot.layerFontSizes.length).toBeGreaterThan(0);
    for (const size of slot.layerFontSizes) {
      expect(parseFloat(size), `FLOW slot ${pos} font size ${size}`).toBeGreaterThan(12);
    }
  }

  // --- Shift+T: back to Samay (stage renderer, snapped) ------------------------------
  await pressKey(fixture, 'Shift+T');
  await expect.poll(async () => (await readRootState(fixture)).theme).toBe('samay');
  const stageRoot = await readRootState(fixture);
  expect(stageRoot.renderer).toBe('stage');
  expect(stageRoot.hasFlow).toBe(false);
  expect(stageRoot.activeMomentCount).toBe(1);
  const stageLine = await waitForActiveLine(fixture, 5);
  expect(stageLine.text).toBe('Sixth note in air');
  expect(stageLine.innerOpacity).toBe('1');
  expect(stageLine.innerTransform).toBe('none');

  // --- Font scale via = = - (1.0 -> 1.1 -> 1.2 -> 1.1) --------------------------------
  const baseSize = parseFloat(stageLine.layerFontSizes[0]);
  expect(baseSize).toBeGreaterThan(0);

  await pressKey(fixture, '=');
  await pressKey(fixture, '=');
  await pressKey(fixture, '-');
  await expect.poll(async () => (await readSettings(ext)).fontSizeScale).toBe(1.1);

  const scaled = await readActiveLine(fixture);
  expect(scaled?.line).toBe(5);
  const scaledSize = parseFloat(scaled!.layerFontSizes[0]);
  expect(scaledSize, `large lyric size at 110% (${scaledSize}px) vs 100% (${baseSize}px)`).toBeGreaterThan(
    baseSize,
  );

  // --- B: see-through backdrop toggle ------------------------------------------------
  await pressKey(fixture, 'b');
  await expect.poll(async () => (await readRootState(fixture)).seeThrough).toBe('true');
  await expect.poll(async () => (await readSettings(ext)).seeThrough).toBe(true);
  expect((await readSettings(ext)).theme).toBe('samay');

  // --- Reload: theme, font scale and see-through are restored ------------------------
  await reloadFixtureAndReactivate(ext, tabId, fixture);
  await fixture.bringToFront();
  const restoredRoot = await readRootState(fixture);
  expect(restoredRoot).toMatchObject({
    theme: 'samay',
    renderer: 'stage',
    seeThrough: 'true',
    hasFlow: false,
  });
  const restoredSettings = await readSettings(ext);
  expect(restoredSettings).toMatchObject({ theme: 'samay', fontSizeScale: 1.1, seeThrough: true });

  await seekAudio(fixture, 7.2);
  const restoredLine = await waitForActiveLine(fixture, 5);
  expect(restoredLine.text).toBe('Sixth note in air');
  expect(parseFloat(restoredLine.layerFontSizes[0])).toBe(scaledSize);
});
