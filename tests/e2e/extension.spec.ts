import {
  OFFSET_KEY,
  activateOverlay,
  expect,
  openPopupForTab,
  overlayMounted,
  popupState,
  readActiveLine,
  readFlowSlots,
  readLocal,
  readRootState,
  readSettings,
  seekAudio,
  test,
  waitForActiveLine,
  waitForSynced,
} from './helpers';

test('popup reflects state and drives toggle, theme, offset nudges, reset, and options sync list', async ({
  app,
  ext,
  fixture,
  tabId,
}) => {
  const popup = await openPopupForTab(app.context, app.extensionId, tabId);

  // --- Inactive session -----------------------------------------------------------------
  await expect(popup.locator('.pop-state-pill')).toHaveText('Off');
  await expect(popup.locator('.pop-toggle')).toHaveText('Show lyrics');
  await expect(popup.locator('.pop-toggle')).toBeEnabled();
  await expect(popup.locator('.pop-site')).toContainText('Web page');
  await expect(popup.locator('.pop-controls')).toHaveCount(0);
  expect(await overlayMounted(fixture)).toBe(false);

  // --- Toggle on: overlay injects and the seeded fixture lyrics sync --------------------
  await popup.locator('.pop-toggle').click();
  await expect(popup.locator('.pop-state-pill')).toHaveText('On');
  await expect(popup.locator('.pop-toggle')).toHaveText('Hide lyrics');
  await expect(popup.locator('.pop-controls')).toBeVisible();
  await expect(popup.locator('.pop-status-text')).toHaveText('Synced · NetEase', { timeout: 15_000 });
  await expect(popup.locator('.pop-track-title')).toHaveText('Test Song');
  await expect(popup.locator('.pop-track-artist')).toHaveText('E2E Artist');
  await expect.poll(async () => overlayMounted(fixture)).toBe(true);
  await expect
    .poll(
      async () =>
        fixture.evaluate(() => {
          const host = document.getElementById('lvx-host');
          return host?.shadowRoot?.querySelector('.lvx-status')?.textContent ?? '';
        }),
    )
    .toBe('Synced · NetEase');

  // --- Theme select updates storage and the live overlay --------------------------------
  const select = popup.locator('.pop-select');
  await expect(select).toHaveValue('kinetic');
  await select.selectOption('hype');
  await expect.poll(async () => (await readSettings(ext)).theme).toBe('hype');
  await expect(select).toHaveValue('hype');
  await expect.poll(async () => (await readRootState(fixture)).theme).toBe('hype');
  expect((await readRootState(fixture)).renderer).toBe('stage');

  // --- Offset nudges: +80, 0, +160 -------------------------------------------------------
  const later = popup.locator('.pop-nudge-btn[aria-label="Lyrics 80 milliseconds later"]');
  const earlier = popup.locator('.pop-nudge-btn[aria-label="Lyrics 80 milliseconds earlier"]');
  const nudgeValue = popup.locator('.pop-nudge-value');
  const resetBtn = popup.locator('.pop-reset-btn');

  await expect(nudgeValue).toHaveText('0 ms');
  await expect(resetBtn).toBeDisabled();

  await later.click();
  await expect(nudgeValue).toHaveText('+80 ms');
  await expect(resetBtn).toBeEnabled();
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBe(80);
  await expect.poll(async () => (await popupState(ext, tabId))?.offsetMs).toBe(80);

  await earlier.click();
  await expect(nudgeValue).toHaveText('0 ms');
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBe(0);

  await later.click();
  await later.click();
  await expect(nudgeValue).toHaveText('+160 ms');
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBe(160);
  await expect.poll(async () => (await popupState(ext, tabId))?.offsetMs).toBe(160);

  // --- Reset sync removes the stored offset ---------------------------------------------
  await resetBtn.click();
  await expect(nudgeValue).toHaveText('0 ms');
  await expect(resetBtn).toBeDisabled();
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBeUndefined();
  await expect.poll(async () => (await popupState(ext, tabId))?.offsetMs).toBe(0);

  // --- A saved offset shows up in the options Sync offsets section ----------------------
  await later.click();
  await expect(nudgeValue).toHaveText('+80 ms');
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBe(80);

  await ext.reload();
  await ext.bringToFront();
  const sync = ext.locator('#sync');
  await expect(sync.locator('.opt-row-title')).toHaveText('test song');
  await expect(sync.locator('.opt-row-sub')).toContainText('e2e artist');
  await expect(sync.locator('tbody tr')).toHaveCount(1);
  await expect(sync.locator('tbody')).toContainText('+80 ms');

  await sync.getByRole('button', { name: 'Clear all offsets' }).click();
  await expect.poll(async () => readLocal(ext, OFFSET_KEY)).toBeUndefined();
  await expect(sync.locator('.opt-empty')).toContainText('No per-song offsets yet');

  // --- Toggle off: overlay unmounts and popup returns to the Off state ------------------
  await popup.bringToFront();
  await expect(popup.locator('.pop-toggle')).toHaveText('Hide lyrics');
  await expect(nudgeValue).toHaveText('0 ms');
  await popup.locator('.pop-toggle').click();
  await expect(popup.locator('.pop-state-pill')).toHaveText('Off');
  await expect(popup.locator('.pop-toggle')).toHaveText('Show lyrics');
  await expect(popup.locator('.pop-controls')).toHaveCount(0);
  await expect.poll(async () => overlayMounted(fixture)).toBe(false);
  await expect.poll(async () => (await popupState(ext, tabId))?.active).toBe(false);
});

test('hiding the overlay and turning it back on works on the same page without a refresh', async ({
  app,
  ext,
  fixture,
  tabId,
}) => {
  const popup = await openPopupForTab(app.context, app.extensionId, tabId);
  await expect(popup.locator('.pop-toggle')).toHaveText('Show lyrics');
  const hostCount = (): Promise<number> => fixture.evaluate(() => document.querySelectorAll('#lvx-host').length);

  // --- Hide with the HUD close button, then re-enable from the popup --------------------
  await activateOverlay(ext, tabId, fixture);
  expect(await hostCount()).toBe(1);

  await fixture.bringToFront();
  await fixture.evaluate(() => {
    document.getElementById('lvx-host')?.shadowRoot?.querySelector<HTMLElement>('.lvx-btn-close')?.click();
  });
  await expect.poll(async () => overlayMounted(fixture)).toBe(false);
  await expect.poll(async () => (await popupState(ext, tabId))?.active).toBe(false);
  await expect(popup.locator('.pop-state-pill')).toHaveText('Off');

  await popup.bringToFront();
  await popup.locator('.pop-toggle').click();
  await expect(popup.locator('.pop-state-pill')).toHaveText('On');
  await expect(popup.locator('.pop-status-text')).toHaveText('Synced · NetEase', { timeout: 15_000 });
  expect(await overlayMounted(fixture)).toBe(true);
  await waitForSynced(fixture);
  expect(await hostCount()).toBe(1);

  // --- Popup toggle off, then on again on the same page ---------------------------------
  await popup.locator('.pop-toggle').click();
  await expect(popup.locator('.pop-state-pill')).toHaveText('Off');
  await expect.poll(async () => overlayMounted(fixture)).toBe(false);

  await popup.locator('.pop-toggle').click();
  await expect(popup.locator('.pop-state-pill')).toHaveText('On');
  await expect(popup.locator('.pop-status-text')).toHaveText('Synced · NetEase', { timeout: 15_000 });
  expect(await overlayMounted(fixture)).toBe(true);
  await waitForSynced(fixture);
  expect(await hostCount()).toBe(1);

  // --- Esc hides the overlay; reactivating works immediately ----------------------------
  await fixture.bringToFront();
  await fixture.keyboard.press('Escape');
  await expect.poll(async () => overlayMounted(fixture)).toBe(false);
  await expect.poll(async () => (await popupState(ext, tabId))?.active).toBe(false);
  expect(await hostCount()).toBe(0);

  await popup.bringToFront();
  await popup.locator('.pop-toggle').click();
  await expect(popup.locator('.pop-state-pill')).toHaveText('On');
  await expect(popup.locator('.pop-status-text')).toHaveText('Synced · NetEase', { timeout: 15_000 });
  await waitForSynced(fixture);
  expect(await hostCount()).toBe(1);
});

test('options changes propagate live to the overlay and persist across an options reload', async ({
  ext,
  fixture,
  tabId,
}) => {
  await activateOverlay(ext, tabId, fixture);
  await fixture.bringToFront();
  await seekAudio(fixture, 7.2);
  const initialLine = await waitForActiveLine(fixture, 5);
  expect(initialLine.text).toBe('Sixth note in air');
  const initialSize = parseFloat(initialLine.layerFontSizes[0]);
  expect(initialSize).toBeGreaterThan(0);

  const initialRoot = await readRootState(fixture);
  expect(initialRoot).toMatchObject({
    theme: 'kinetic',
    renderer: 'kinetic',
    seeThrough: 'false',
    reducedMotion: 'false',
    hasFlow: false,
    hasKinetic: true,
    kineticBlobs: 3,
    progressHidden: false,
    previewHidden: false,
    previewText: 'Seventh wave is rising',
    previewDir: 'ltr',
  });
  expect(initialRoot.activeMomentCount).toBe(1);

  // From here on the options tab is in front; the overlay must still react live while hidden.
  await ext.bringToFront();
  const optRoot = ext.locator('.opt-root');
  await expect(optRoot).toHaveAttribute('data-reduced-motion', 'false');

  // --- Font size range: 100% -> 120% (4 ArrowRight steps of 5%) -------------------------
  const range = ext.locator('.opt-range');
  const rangeValue = ext.locator('.opt-range-value');
  await expect(rangeValue).toHaveText('100%');
  await range.focus();
  for (let i = 0; i < 4; i += 1) await ext.keyboard.press('ArrowRight');
  await expect(rangeValue).toHaveText('120%');
  await expect.poll(async () => (await readSettings(ext)).fontSizeScale).toBe(1.2);

  const enlarged = await readActiveLine(fixture);
  expect(enlarged?.line).toBe(5);
  const enlargedSize = parseFloat(enlarged!.layerFontSizes[0]);
  expect(enlargedSize, `lyric size at 120% (${enlargedSize}px) vs 100% (${initialSize}px)`).toBeGreaterThan(
    initialSize,
  );

  // --- Progress bar toggle --------------------------------------------------------------
  const progressSwitch = ext.locator('#opt-progress');
  await expect(progressSwitch).toHaveAttribute('aria-checked', 'true');
  await progressSwitch.click();
  await expect(progressSwitch).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await readSettings(ext)).showProgressBar).toBe(false);
  await expect.poll(async () => (await readRootState(fixture)).progressHidden).toBe(true);

  // --- Next-line preview toggle ---------------------------------------------------------
  const previewSwitch = ext.locator('#opt-preview');
  await expect(previewSwitch).toHaveAttribute('aria-checked', 'true');
  await previewSwitch.click();
  await expect(previewSwitch).toHaveAttribute('aria-checked', 'false');
  await expect.poll(async () => (await readSettings(ext)).showPreview).toBe(false);
  await expect.poll(async () => (await readRootState(fixture)).previewHidden).toBe(true);

  // --- Reduced motion select ------------------------------------------------------------
  const reducedSelect = ext.locator('select[aria-labelledby="opt-reduced-label"]');
  await expect(reducedSelect).toHaveValue('system');
  await reducedSelect.selectOption('on');
  await expect(optRoot).toHaveAttribute('data-reduced-motion', 'true');
  await expect(reducedSelect).toHaveValue('on');
  await expect.poll(async () => (await readSettings(ext)).reducedMotion).toBe('on');
  await expect.poll(async () => (await readRootState(fixture)).reducedMotion).toBe('true');

  await reducedSelect.selectOption('off');
  await expect(optRoot).toHaveAttribute('data-reduced-motion', 'false');
  await expect(reducedSelect).toHaveValue('off');
  await expect.poll(async () => (await readSettings(ext)).reducedMotion).toBe('off');
  await expect.poll(async () => (await readRootState(fixture)).reducedMotion).toBe('false');

  // --- See-through toggle ---------------------------------------------------------------
  const seeSwitch = ext.locator('#opt-see-through');
  await expect(seeSwitch).toHaveAttribute('aria-checked', 'false');
  await seeSwitch.click();
  await expect(seeSwitch).toHaveAttribute('aria-checked', 'true');
  await expect.poll(async () => (await readSettings(ext)).seeThrough).toBe(true);
  await expect.poll(async () => (await readRootState(fixture)).seeThrough).toBe('true');

  // --- Lyrics sources: NetEase is the only provider, always on --------------------------
  const sources = ext.locator('#sources');
  await expect(sources).toContainText('Lyrics sources');
  await expect(sources).toContainText('NetEase Cloud Music');
  await expect(sources).toContainText('Always on');
  await expect(ext.locator('#opt-netease')).toHaveCount(0);
  await expect(sources.locator('.opt-switch')).toHaveCount(0);

  // --- Global default offset: type + Enter, live overlay, nudges, clamp/round -----------
  const offsetInput = ext.locator('#opt-default-offset');
  const offsetEarlier = ext.locator('button[aria-label="Default offset 80 milliseconds earlier"]');
  const offsetLater = ext.locator('button[aria-label="Default offset 80 milliseconds later"]');
  await expect(offsetInput).toHaveValue('0');

  await offsetInput.fill('300');
  await offsetInput.press('Enter');
  await expect(offsetInput).toHaveValue('300');
  await expect.poll(async () => (await readSettings(ext)).defaultOffsetMs).toBe(300);

  // At 7.2 s with +300 ms the lyric time is 6.9 s -> line 4.
  await fixture.bringToFront();
  const offsetLine = await waitForActiveLine(fixture, 4);
  expect(offsetLine.text).toBe('Fifth hour is breaking');

  await ext.bringToFront();
  await offsetEarlier.click();
  await expect(offsetInput).toHaveValue('220');
  await expect.poll(async () => (await readSettings(ext)).defaultOffsetMs).toBe(220);
  await offsetLater.click();
  await expect(offsetInput).toHaveValue('300');
  await expect.poll(async () => (await readSettings(ext)).defaultOffsetMs).toBe(300);

  await offsetInput.fill('9999');
  await offsetInput.press('Enter');
  await expect(offsetInput).toHaveValue('3000');
  await expect.poll(async () => (await readSettings(ext)).defaultOffsetMs).toBe(3000);

  await offsetInput.fill('-9999');
  await offsetInput.press('Enter');
  await expect(offsetInput).toHaveValue('-3000');
  await expect.poll(async () => (await readSettings(ext)).defaultOffsetMs).toBe(-3000);

  await offsetInput.fill('80.6');
  await offsetInput.press('Enter');
  await expect(offsetInput).toHaveValue('81');
  await expect.poll(async () => (await readSettings(ext)).defaultOffsetMs).toBe(81);

  await offsetInput.fill('160');
  await offsetInput.press('Enter');
  await expect(offsetInput).toHaveValue('160');
  await expect.poll(async () => (await readSettings(ext)).defaultOffsetMs).toBe(160);

  // With +160 ms the 7.2 s position is lyricTime 7.04 s -> line 5 is still active.
  await fixture.bringToFront();
  const offsetLine2 = await waitForActiveLine(fixture, 5);
  expect(offsetLine2.text).toBe('Sixth note in air');

  // --- Theme gallery: flow swaps the renderer live --------------------------------------
  await ext.bringToFront();
  const kineticCard = ext.locator('button.theme-card[data-theme="kinetic"]');
  const flowCard = ext.locator('button.theme-card[data-theme="flow"]');
  await expect(kineticCard).toHaveAttribute('aria-pressed', 'true');
  await expect(kineticCard).toHaveAttribute('data-selected', 'true');
  await expect(flowCard).toHaveAttribute('aria-pressed', 'false');
  await flowCard.click();
  await expect(flowCard).toHaveAttribute('aria-pressed', 'true');
  await expect(flowCard).toHaveAttribute('data-selected', 'true');
  await expect(kineticCard).toHaveAttribute('data-selected', 'false');
  await expect.poll(async () => (await readSettings(ext)).theme).toBe('flow');
  await expect
    .poll(async () => {
      const state = await readRootState(fixture);
      return {
        theme: state.theme,
        renderer: state.renderer,
        hasFlow: state.hasFlow,
        hasKinetic: state.hasKinetic,
      };
    })
    .toEqual({ theme: 'flow', renderer: 'flow', hasFlow: true, hasKinetic: false });

  // --- The persisted Flow overlay renders the current line once the tab is visible ------
  await fixture.bringToFront();
  await expect
    .poll(async () => {
      const slots = await readFlowSlots(fixture);
      return slots.find((slot) => slot.pos === 0)?.text ?? '';
    })
    .toBe('Sixth note in air');
  const visibleFlow = await readRootState(fixture);
  expect(visibleFlow.theme).toBe('flow');
  expect(visibleFlow.seeThrough).toBe('true');

  // --- Options reload restores every control + empty sync/cache states -----------------
  await ext.bringToFront();
  await ext.reload();

  await expect(ext.locator('.opt-root')).toHaveAttribute('data-reduced-motion', 'false');
  await expect(ext.locator('.opt-range-value')).toHaveText('120%');
  await expect(ext.locator('.opt-range')).toHaveValue('1.2');
  await expect(ext.locator('#opt-see-through')).toHaveAttribute('aria-checked', 'true');
  await expect(ext.locator('#opt-preview')).toHaveAttribute('aria-checked', 'false');
  await expect(ext.locator('#opt-progress')).toHaveAttribute('aria-checked', 'false');
  await expect(ext.locator('select[aria-labelledby="opt-reduced-label"]')).toHaveValue('off');
  await expect(ext.locator('#opt-default-offset')).toHaveValue('160');
  await expect(ext.locator('#opt-netease')).toHaveCount(0);
  await expect(ext.locator('button.theme-card[data-theme="flow"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(ext.locator('button.theme-card[data-theme="flow"]')).toHaveAttribute('data-selected', 'true');
  await expect(ext.locator('button.theme-card[data-theme="kinetic"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(ext.locator('button.theme-card[data-theme="kinetic"]')).toHaveAttribute('data-selected', 'false');

  await expect(ext.locator('#sync .opt-empty')).toContainText('No per-song offsets yet');
  await expect(ext.locator('#cache .opt-empty')).toContainText('Nothing cached yet');

  const saved = await readSettings(ext);
  expect(saved).toMatchObject({
    theme: 'flow',
    fontSizeScale: 1.2,
    seeThrough: true,
    reducedMotion: 'off',
    showProgressBar: false,
    showPreview: false,
    defaultOffsetMs: 160,
  });
});

test('MediaSession metadata set before activation reaches the overlay through the bridge heartbeat', async ({
  ext,
  fixture,
  tabId,
}) => {
  await fixture.bringToFront();
  // The engine only exists after the bridge is injected (bridge first, overlay second), so this
  // metadata is published before the overlay subscribes. The bridge must repeat its snapshot.
  await fixture.evaluate(() => {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: 'Heartbeat Song',
      artist: 'Heartbeat Artist',
      album: 'Heartbeat Album',
    });
  });
  await activateOverlay(ext, tabId, fixture);

  await expect
    .poll(
      async () => {
        const sessions = await ext.evaluate(async () => {
          const all = await chrome.storage.session.get('lvx.v2.sessions');
          return all['lvx.v2.sessions'] as Record<string, { hints?: Record<string, unknown> }> | undefined;
        });
        const hints = sessions?.[String(tabId)]?.hints;
        return hints ? { source: hints.source, title: hints.title, artist: hints.artist } : null;
      },
      { timeout: 8_000 },
    )
    .toEqual({ source: 'mediasession', title: 'Heartbeat Song', artist: 'Heartbeat Artist' });
});
