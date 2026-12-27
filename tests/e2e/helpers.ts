import { chromium, expect, test as base, type BrowserContext, type Page, type Worker } from '@playwright/test';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LyricsPayload } from '../../src/core/lyrics/model';
import type { PopupRequest, PopupResponse, PopupState } from '../../src/core/messaging';
import type { Settings } from '../../src/core/storage';

// ---------------------------------------------------------------------------
// Fixture lyrics + expected timing
// ---------------------------------------------------------------------------

export interface FixtureLine {
  timeMs: number;
  text: string;
}

/**
 * 14-line fixture LRC. Every line has 4 words; 13 gaps with median 1.2 s.
 * Lines activate exactly at their timestamps (no hidden pacing lead): a line becomes active when
 * trackTime = line.timeMs, plus any saved default or per-song offset.
 */
export const LINES: FixtureLine[] = [
  { timeMs: 1000, text: 'First light on water' },
  { timeMs: 2200, text: 'Second step comes near' },
  { timeMs: 3300, text: 'Third time calls over' },
  { timeMs: 4500, text: 'Fourth line crystal clear' },
  { timeMs: 5800, text: 'Fifth hour is breaking' },
  { timeMs: 7000, text: 'Sixth note in air' },
  { timeMs: 8200, text: 'Seventh wave is rising' },
  { timeMs: 9400, text: 'Eighth word everywhere' },
  { timeMs: 10500, text: 'Ninth star softly glowing' },
  { timeMs: 11800, text: 'Tenth line on way' },
  { timeMs: 13000, text: 'Eleventh page is turning' },
  { timeMs: 14200, text: 'Twelfth night ends day' },
  { timeMs: 16000, text: 'Thirteenth hour, final chorus' },
  { timeMs: 19000, text: 'Fourteenth line fades away' },
];

export const EXPECTED_LEAD_MS = 0;
export const FIXTURE_PATH = '/player.html?lvxTest=1';
export const TEST_TRACK_KEY = 'e2e artist|test song';
export const OFFSET_KEY = `lvx.v2.offset.${TEST_TRACK_KEY}`;
export const SETTINGS_KEY = 'lvx.v2.settings';
export const TEST_LYRICS_KEY = 'lvx.v2.testLyrics';

function lrcStamp(ms: number): string {
  const totalCentis = Math.round(ms / 10);
  const centis = totalCentis % 100;
  const totalSeconds = Math.floor(totalCentis / 100);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  const pad = (n: number, width = 2) => String(n).padStart(width, '0');
  return `[${pad(minutes)}:${pad(seconds)}.${pad(centis)}]`;
}

export const TEST_LRC = LINES.map((line) => `${lrcStamp(line.timeMs)}${line.text}`).join('\n');

export function buildTestPayload(): LyricsPayload {
  return {
    track: {
      title: 'Test Song',
      artist: 'E2E Artist',
      album: 'E2E Album',
      durationMs: 60_000,
      trackKey: TEST_TRACK_KEY,
      provider: 'NetEase',
      hasWordTiming: false,
      synced: true,
    },
    rawSynced: TEST_LRC,
    rawPlain: '',
    fetchedAt: 1_700_000_000_000,
  };
}

// ---------------------------------------------------------------------------
// Browser + unpacked extension
// ---------------------------------------------------------------------------

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const distDir = path.join(repoRoot, 'dist');

export interface E2EApp {
  context: BrowserContext;
  extensionId: string;
  worker: Worker;
  close: () => Promise<void>;
}

/**
 * Copy `dist/` into a throwaway directory and grant the local fixture origin host access.
 * Production keeps its minimal host permissions (music.163.com only); the test-only manifest adds
 * `http://127.0.0.1/*` so `chrome.scripting.executeScript` can inject into the fixture page without
 * a real user gesture granting `activeTab`.
 */
function prepareTestExtension(): string {
  if (!existsSync(path.join(distDir, 'manifest.json'))) {
    throw new Error('dist/manifest.json is missing - run "npm run build" before the E2E suite.');
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lvx-e2e-ext-'));
  cpSync(distDir, dir, { recursive: true });
  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { host_permissions?: string[] };
  const hosts = new Set(manifest.host_permissions ?? []);
  hosts.add('http://127.0.0.1/*');
  manifest.host_permissions = [...hosts];
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  return dir;
}

export async function launchApp(): Promise<E2EApp> {
  const extensionDir = prepareTestExtension();
  const profileDir = mkdtempSync(path.join(os.tmpdir(), 'lvx-e2e-profile-'));
  const context = await chromium.launchPersistentContext(profileDir, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 720 },
    reducedMotion: 'no-preference',
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
      '--autoplay-policy=no-user-gesture-required',
      '--mute-audio',
    ],
  });
  let worker: Worker;
  try {
    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker', { timeout: 20_000 }));
  } catch (err) {
    await context.close();
    rmSync(extensionDir, { recursive: true, force: true });
    rmSync(profileDir, { recursive: true, force: true });
    throw err;
  }
  const extensionId = new URL(worker.url()).host;
  await seedTestLyrics(worker, buildTestPayload());
  return {
    context,
    extensionId,
    worker,
    close: async () => {
      await context.close();
      rmSync(extensionDir, { recursive: true, force: true });
      rmSync(profileDir, { recursive: true, force: true });
    },
  };
}

/** Clear extension storage and seed the `?lvxTest=1` lyrics payload (bypasses all network access). */
export async function seedTestLyrics(worker: Worker, payload: LyricsPayload): Promise<void> {
  await worker.evaluate(
    async (data) => {
      await chrome.storage.local.clear();
      await chrome.storage.session.clear();
      await chrome.storage.local.set({ 'lvx.v2.testLyrics': data });
    },
    payload,
  );
}

// ---------------------------------------------------------------------------
// Pages + RPC
// ---------------------------------------------------------------------------

export async function openExtensionPage(
  context: BrowserContext,
  extensionId: string,
  file: 'options.html' | 'popup.html',
): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/${file}`);
  return page;
}

export async function waitForAudioReady(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const audio = document.querySelector<HTMLAudioElement>('audio#player');
    return !!audio && audio.readyState >= 1 && Number.isFinite(audio.duration) && audio.duration > 50;
  });
}

export async function openFixture(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(FIXTURE_PATH);
  await waitForAudioReady(page);
  return page;
}

export async function sendRpc(page: Page, request: PopupRequest): Promise<PopupResponse> {
  const raw = await page.evaluate(async (req) => (await chrome.runtime.sendMessage(req)) as unknown, request);
  return raw as PopupResponse;
}

export async function popupState(extPage: Page, tabId: number): Promise<PopupState | undefined> {
  const res = await sendRpc(extPage, { type: 'lvx:popup:state', tabId });
  if (!res.ok) throw new Error(res.error ?? 'popup state RPC failed');
  return res.state;
}

export async function findFixtureTabId(extPage: Page, needle = 'player.html'): Promise<number> {
  const tabId = await extPage.evaluate(async (match) => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find((t) => typeof t.url === 'string' && t.url.includes(match as string));
    return typeof tab?.id === 'number' ? tab.id : null;
  }, needle);
  if (tabId === null) throw new Error(`No browser tab found for "${needle}"`);
  return tabId;
}

export async function readLocal<T = unknown>(extPage: Page, key: string): Promise<T | undefined> {
  const value = await extPage.evaluate(async (k) => {
    const all = await chrome.storage.local.get(k);
    return all[k] as unknown;
  }, key);
  return value as T | undefined;
}

export async function readSettings(extPage: Page): Promise<Settings> {
  const value = await readLocal<Settings>(extPage, SETTINGS_KEY);
  if (!value) throw new Error('Settings were not saved to storage');
  return value;
}

// ---------------------------------------------------------------------------
// Overlay lifecycle helpers
// ---------------------------------------------------------------------------

/** Wait until the overlay HUD reports the fixture lyrics as synced. */
export async function waitForSynced(page: Page, label = 'Synced · NetEase', timeout = 20_000): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const host = document.getElementById('lvx-host');
          return host?.shadowRoot?.querySelector('.lvx-status')?.textContent ?? '';
        }),
      { timeout },
    )
    .toBe(label);
}

/** Toggle the overlay on via the background RPC and wait for the seeded lyrics to load. */
export async function activateOverlay(extPage: Page, tabId: number, fixture: Page): Promise<PopupResponse> {
  const res = await sendRpc(extPage, { type: 'lvx:popup:toggle', tabId });
  expect(res.ok, res.error).toBe(true);
  expect(res.state?.active).toBe(true);
  await waitForSynced(fixture);
  return res;
}

/** Reload the fixture page, then make sure the overlay is active and synced again. */
export async function reloadFixtureAndReactivate(extPage: Page, tabId: number, fixture: Page): Promise<void> {
  await fixture.reload();
  await waitForAudioReady(fixture);
  // Let the background's tabs.onUpdated("loading") deactivation settle.
  await fixture.waitForTimeout(300);
  const state = await popupState(extPage, tabId);
  if (state?.active) {
    const off = await sendRpc(extPage, { type: 'lvx:popup:toggle', tabId });
    expect(off.state?.active).toBe(false);
  }
  const on = await sendRpc(extPage, { type: 'lvx:popup:toggle', tabId });
  expect(on.ok, on.error).toBe(true);
  expect(on.state?.active).toBe(true);
  await waitForSynced(fixture);
}

// ---------------------------------------------------------------------------
// Audio element helpers
// ---------------------------------------------------------------------------

export async function audioTime(page: Page): Promise<number> {
  return page.evaluate(() => (document.getElementById('player') as HTMLAudioElement | null)?.currentTime ?? -1);
}

export async function playAudio(page: Page): Promise<void> {
  await page.bringToFront();
  await page.evaluate(async () => {
    const audio = document.getElementById('player') as HTMLAudioElement;
    await audio.play();
  });
}

export async function pauseAudio(page: Page): Promise<void> {
  await page.evaluate(() => {
    const audio = document.getElementById('player') as HTMLAudioElement;
    audio.pause();
  });
}

export async function seekAudio(page: Page, seconds: number): Promise<void> {
  await page.evaluate((t) => {
    const audio = document.getElementById('player') as HTMLAudioElement;
    audio.currentTime = t;
  }, seconds);
}

export async function pressKey(page: Page, key: string, count = 1): Promise<void> {
  await page.bringToFront();
  for (let i = 0; i < count; i += 1) await page.keyboard.press(key);
}

// ---------------------------------------------------------------------------
// Overlay DOM readers (all content lives in the open shadow root of #lvx-host)
// ---------------------------------------------------------------------------

export interface RootState {
  theme: string | null;
  renderer: string | null;
  seeThrough: string | null;
  reducedMotion: string | null;
  hasFlow: boolean;
  hasKinetic: boolean;
  kineticBlobs: number;
  activeMomentCount: number;
  progressHidden: boolean | null;
  progressFillTransform: string;
  previewHidden: boolean | null;
  previewText: string;
  previewDir: string;
  previewFontFamily: string;
}

export async function readRootState(page: Page): Promise<RootState> {
  return page.evaluate(() => {
    const root = document.getElementById('lvx-host')?.shadowRoot?.querySelector<HTMLElement>('.lvx-root') ?? null;
    const progress = root?.querySelector<HTMLElement>('.lvx-progress') ?? null;
    const progressFill = root?.querySelector<HTMLElement>('.lvx-progress-fill') ?? null;
    const preview = root?.querySelector<HTMLElement>('.lvx-preview') ?? null;
    return {
      theme: root?.dataset.theme ?? null,
      renderer: root?.dataset.renderer ?? null,
      seeThrough: root?.dataset.seeThrough ?? null,
      reducedMotion: root?.dataset.reducedMotion ?? null,
      hasFlow: !!root?.querySelector('.lvx-flow'),
      hasKinetic: !!root?.querySelector('.lvx-kinetic'),
      kineticBlobs: root ? root.querySelectorAll('.lvx-blob').length : 0,
      activeMomentCount: root ? root.querySelectorAll('.lvx-moment.is-active').length : 0,
      progressHidden: progress ? progress.hidden : null,
      progressFillTransform: progressFill?.style.transform ?? '',
      previewHidden: preview ? preview.hidden : null,
      previewText: preview?.textContent ?? '',
      previewDir: preview?.dir ?? '',
      previewFontFamily: preview ? getComputedStyle(preview).fontFamily : '',
    };
  });
}

export async function overlayMounted(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.getElementById('lvx-host')?.shadowRoot?.querySelector('.lvx-root'));
}

export interface ActiveLineState {
  line: number;
  text: string;
  wipe: string;
  wipeWidth: number;
  wipeOriginX: number;
  innerOpacity: string;
  innerTransform: string;
  activeWords: number;
  doneWords: number;
  upcomingWords: number;
  wordProgress: string;
  dir: string;
  layerDirs: string[];
  rowDirections: string[];
  layerFontSizes: string[];
  layerFontFamilies: string[];
  layerLetterSpacings: string[];
  layerTextTransforms: string[];
  layerLineHeights: string[];
  wordLefts: number[];
}

export async function readActiveLine(page: Page): Promise<ActiveLineState | null> {
  return page.evaluate(() => {
    const root = document.getElementById('lvx-host')?.shadowRoot;
    if (!root) return null;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('.lvx-moment.is-active'));
    const el = nodes[0];
    if (!el) return null;
    const inner = el.querySelector<HTMLElement>('.lvx-moment-inner');
    const tokens = Array.from(el.querySelectorAll('.lvx-word')).map((w) => w.textContent ?? '');
    const layerEls = Array.from(el.querySelectorAll<HTMLElement>('.lvx-layer'));
    const layerStyles = layerEls.map((l) => getComputedStyle(l));
    const rowDirections = Array.from(el.querySelectorAll<HTMLElement>('.lvx-word-row')).map(
      (r) => getComputedStyle(r).direction,
    );
    const wipeBar = el.querySelector<HTMLElement>('.lvx-wipe-bar');
    const wipeWidth = wipeBar?.offsetWidth ?? 0;
    let wipeOriginX = Number.NaN;
    if (wipeBar) {
      const raw = getComputedStyle(wipeBar).transformOrigin.split(' ')[0] ?? '';
      wipeOriginX = raw.endsWith('%') ? (parseFloat(raw) / 100) * wipeWidth : parseFloat(raw);
    }
    const wordLefts = Array.from(el.querySelectorAll<HTMLElement>('.lvx-word')).map(
      (w) => w.getBoundingClientRect().left,
    );
    return {
      line: Number(el.dataset.line),
      text: tokens.join(' '),
      wipe: el.style.getPropertyValue('--lvx-wipe'),
      wipeWidth,
      wipeOriginX,
      innerOpacity: inner?.style.opacity ?? '',
      innerTransform: inner?.style.transform ?? '',
      activeWords: el.querySelectorAll('.lvx-word.is-active').length,
      doneWords: el.querySelectorAll('.lvx-word.is-done').length,
      upcomingWords: el.querySelectorAll('.lvx-word.is-upcoming').length,
      wordProgress: el.style.getPropertyValue('--lvx-word-progress'),
      dir: el.dir,
      layerDirs: layerEls.map((l) => l.dir),
      rowDirections,
      layerFontSizes: layerStyles.map((s) => s.fontSize),
      layerFontFamilies: layerStyles.map((s) => s.fontFamily),
      layerLetterSpacings: layerStyles.map((s) => s.letterSpacing),
      layerTextTransforms: layerStyles.map((s) => s.textTransform),
      layerLineHeights: layerStyles.map((s) => s.lineHeight),
      wordLefts,
    };
  });
}

export async function waitForActiveLine(page: Page, line: number, timeout = 10_000): Promise<ActiveLineState> {
  await expect.poll(async () => (await readActiveLine(page))?.line ?? -1, { timeout }).toBe(line);
  const state = await readActiveLine(page);
  if (!state) throw new Error('No active lyric line is rendered');
  return state;
}

export async function countMoments(page: Page): Promise<{ active: number; total: number }> {
  return page.evaluate(() => {
    const root = document.getElementById('lvx-host')?.shadowRoot;
    return {
      active: root ? root.querySelectorAll('.lvx-moment.is-active').length : 0,
      total: root ? root.querySelectorAll('.lvx-moment').length : 0,
    };
  });
}

export interface FlowSlotState {
  pos: number;
  opacity: number;
  text: string;
  current: boolean;
  wipe: string;
  wipeWidth: number;
  wipeOriginX: number;
  activeWords: number;
  doneWords: number;
  upcomingWords: number;
  dir: string;
  layerDirs: string[];
  rowDirections: string[];
  layerFontSizes: string[];
  layerFontFamilies: string[];
  layerLetterSpacings: string[];
  layerTextTransforms: string[];
  layerLineHeights: string[];
  wordLefts: number[];
}

export async function readFlowSlots(page: Page): Promise<FlowSlotState[]> {
  return page.evaluate(() => {
    const root = document.getElementById('lvx-host')?.shadowRoot;
    const flow = root?.querySelector('.lvx-flow');
    if (!flow) return [];
    const rows = Array.from(flow.querySelectorAll<HTMLElement>('.lvx-flow-slot')).map((slot) => {
      const tokens = Array.from(slot.querySelectorAll('.lvx-word')).map((w) => w.textContent ?? '');
      const layerEls = Array.from(slot.querySelectorAll<HTMLElement>('.lvx-layer'));
      const layerStyles = layerEls.map((l) => getComputedStyle(l));
      const rowDirections = Array.from(slot.querySelectorAll<HTMLElement>('.lvx-word-row')).map(
        (r) => getComputedStyle(r).direction,
      );
      const wipeBar = slot.querySelector<HTMLElement>('.lvx-wipe-bar');
      const wipeWidth = wipeBar?.offsetWidth ?? 0;
      let wipeOriginX = Number.NaN;
      if (wipeBar) {
        const raw = getComputedStyle(wipeBar).transformOrigin.split(' ')[0] ?? '';
        wipeOriginX = raw.endsWith('%') ? (parseFloat(raw) / 100) * wipeWidth : parseFloat(raw);
      }
      const wordLefts = Array.from(slot.querySelectorAll<HTMLElement>('.lvx-word')).map(
        (w) => w.getBoundingClientRect().left,
      );
      return {
        pos: Number(slot.dataset.pos),
        opacity: parseFloat(getComputedStyle(slot).opacity),
        text: tokens.join(' '),
        current: slot.classList.contains('is-current'),
        wipe: slot.style.getPropertyValue('--lvx-wipe'),
        wipeWidth,
        wipeOriginX,
        activeWords: slot.querySelectorAll('.lvx-word.is-active').length,
        doneWords: slot.querySelectorAll('.lvx-word.is-done').length,
        upcomingWords: slot.querySelectorAll('.lvx-word.is-upcoming').length,
        dir: slot.dir,
        layerDirs: layerEls.map((l) => l.dir),
        rowDirections,
        layerFontSizes: layerStyles.map((s) => s.fontSize),
        layerFontFamilies: layerStyles.map((s) => s.fontFamily),
        layerLetterSpacings: layerStyles.map((s) => s.letterSpacing),
        layerTextTransforms: layerStyles.map((s) => s.textTransform),
        layerLineHeights: layerStyles.map((s) => s.lineHeight),
        wordLefts,
      };
    });
    rows.sort((a, b) => a.pos - b.pos);
    return rows;
  });
}

export interface KineticVisuals {
  blobAnimations: string[];
  blobOpacities: number[];
  activeWordTransform: string;
  activeWordBackground: string;
  activeWordFillColor: string;
  activeWordTextShadow: string;
}

/** Computed styles of the kinetic ambient blobs and the currently active word. */
export async function readKineticVisuals(page: Page): Promise<KineticVisuals> {
  return page.evaluate(() => {
    const root = document.getElementById('lvx-host')?.shadowRoot;
    const blobs = Array.from(root?.querySelectorAll<HTMLElement>('.lvx-blob') ?? []);
    const blobStyles = blobs.map((b) => getComputedStyle(b));
    const word = root?.querySelector<HTMLElement>('.lvx-moment.is-active .lvx-word.is-active') ?? null;
    const ws = word ? getComputedStyle(word) : null;
    return {
      blobAnimations: blobStyles.map((s) => s.animationName),
      blobOpacities: blobStyles.map((s) => parseFloat(s.opacity)),
      activeWordTransform: ws?.transform ?? '',
      activeWordBackground: ws?.backgroundImage ?? '',
      activeWordFillColor: ws ? ws.getPropertyValue('-webkit-text-fill-color') : '',
      activeWordTextShadow: ws?.textShadow ?? '',
    };
  });
}

export interface WordActivationEntry {
  line: number;
  word: number;
  time: number;
}

/** Record the audio.currentTime at which each word first becomes active (word-by-word probe). */
export async function startWordActivationLog(page: Page): Promise<void> {
  await page.evaluate(() => {
    interface Entry {
      line: number;
      word: number;
      time: number;
    }
    const w = window as unknown as {
      __lvxWordLog?: Entry[];
      __lvxWordObs?: MutationObserver;
    };
    const audio = document.getElementById('player') as HTMLAudioElement;
    const stage = document.getElementById('lvx-host')?.shadowRoot?.querySelector('.lvx-stage');
    if (!stage) throw new Error('Overlay stage not found');
    w.__lvxWordObs?.disconnect();
    const log: Entry[] = [];
    w.__lvxWordLog = log;
    const scan = (): void => {
      const moments = Array.from(stage.querySelectorAll<HTMLElement>('.lvx-moment.is-active'));
      for (const moment of moments) {
        const line = Number(moment.dataset.line);
        if (!Number.isFinite(line)) continue;
        const words = Array.from(moment.querySelectorAll<HTMLElement>('.lvx-word'));
        for (let i = 0; i < words.length; i += 1) {
          if (!words[i].classList.contains('is-active')) continue;
          if (log.some((e) => e.line === line && e.word === i)) continue;
          log.push({ line, word: i, time: audio.currentTime });
        }
      }
    };
    const mo = new MutationObserver(scan);
    mo.observe(stage, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    w.__lvxWordObs = mo;
  });
}

export async function readWordActivationLog(page: Page): Promise<WordActivationEntry[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __lvxWordLog?: Array<{ line: number; word: number; time: number }> };
    return w.__lvxWordLog ? [...w.__lvxWordLog] : [];
  });
}

export interface ActivationEntry {
  line: number;
  time: number;
}

/** Record the audio.currentTime at which each lyric line first becomes active (playback timing probe). */
export async function startActivationLog(page: Page): Promise<void> {
  await page.evaluate(() => {
    interface Entry {
      line: number;
      time: number;
    }
    const w = window as unknown as {
      __lvxActivationLog?: Entry[];
      __lvxActivationObs?: MutationObserver;
    };
    const audio = document.getElementById('player') as HTMLAudioElement;
    const stage = document.getElementById('lvx-host')?.shadowRoot?.querySelector('.lvx-stage');
    if (!stage) throw new Error('Overlay stage not found');
    const log: Entry[] = [];
    w.__lvxActivationLog = log;
    const record = (node: Node): void => {
      if (!(node instanceof HTMLElement)) return;
      if (!node.classList.contains('lvx-moment') || !node.classList.contains('is-active')) return;
      const line = Number(node.dataset.line);
      if (!Number.isFinite(line) || log.some((e) => e.line === line)) return;
      log.push({ line, time: audio.currentTime });
    };
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        for (const node of Array.from(m.addedNodes)) record(node);
      }
    });
    mo.observe(stage, { childList: true });
    w.__lvxActivationObs = mo;
  });
}

export async function readActivationLog(page: Page): Promise<ActivationEntry[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __lvxActivationLog?: Array<{ line: number; time: number }> };
    return w.__lvxActivationLog ? [...w.__lvxActivationLog] : [];
  });
}

// ---------------------------------------------------------------------------
// Popup helper (opened as a regular tab with its active-tab lookup pinned)
// ---------------------------------------------------------------------------

export async function openPopupForTab(
  context: BrowserContext,
  extensionId: string,
  targetTabId: number,
): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript((tabId: number) => {
    try {
      const tabs = (chrome as unknown as { tabs: Record<string, unknown> }).tabs;
      const originalQuery = tabs.query as (...args: unknown[]) => unknown;
      tabs.query = (...args: unknown[]) => {
        const info = args[0] as { active?: boolean } | undefined;
        if (info && info.active) {
          return Promise.resolve([{ id: tabId, windowId: 1, active: true, url: 'http://127.0.0.1:4173/player.html?lvxTest=1' }]);
        }
        return originalQuery.apply(tabs, args);
      };
    } catch {
      // The popup would fall back to its own tab id; tests would fail loudly on the state checks.
    }
  }, targetTabId);
  await page.goto(`chrome-extension://${extensionId}/popup.html`);
  return page;
}

// ---------------------------------------------------------------------------
// Playwright fixtures: one fresh profile + unpacked extension per test
// ---------------------------------------------------------------------------

export const test = base.extend<{
  app: E2EApp;
  ext: Page;
  fixture: Page;
  tabId: number;
}>({
  app: async ({}, use) => {
    const app = await launchApp();
    try {
      await use(app);
    } finally {
      await app.close();
    }
  },
  ext: async ({ app }, use) => {
    const page = await openExtensionPage(app.context, app.extensionId, 'options.html');
    await use(page);
  },
  fixture: async ({ app }, use) => {
    const page = await openFixture(app.context);
    await use(page);
  },
  tabId: async ({ ext, fixture: _fixture }, use) => {
    await use(await findFixtureTabId(ext));
  },
});

export { expect };
