import { providerLabel, type LyricsPayload, type LyricLine } from '../core/lyrics/model';
import { parseLrc } from '../core/lyrics/lrc';
import { prepareLyrics } from '../core/lyrics/prepare';
import { buildSnapshot, type SyncSnapshot } from '../core/sync/engine';
import { ClockManager } from '../core/sync/clockManager';
import { effectiveOffsetMs } from '../core/sync/lead';
import { detectPlatform, platformDebounceMs, type Platform } from '../core/platform';
import { nextThemeId } from '../core/themes';
import {
  clearOffset,
  getOffset,
  offsetKey,
  sanitizeSettings,
  setOffset,
  type Settings,
} from '../core/storage';
import {
  isBgToOverlay,
  type ErrorKind,
  type OverlayToBg,
  type TrackChangeReason,
} from '../core/messaging';
import { buildTrackFields } from '../core/track/normalize';
import type { TrackHints } from '../core/track/hints';
import {
  buildOverlayCss,
  getTheme,
  preloadThemeFonts,
  type ThemeDef,
} from './themes';
import { prefersReducedMotion } from './themes/motion';
import { createOverlayShell, type OverlayShell } from './dom/host';
import { attachFullscreenKeeper } from './dom/fullscreen';
import { subscribeBridgeSamples, toPositionSample, type BridgeMessage } from './bridgeBus';
import { createDetector, type BridgeMetadata, type TrackDetector } from './detect';
import { StageRenderer } from './render/StageRenderer';
import { FlowRenderer } from './render/FlowRenderer';
import { KineticRenderer } from './render/KineticRenderer';
import { invalidateFitCache } from './render/fit';
import { Hud } from './ui/hud';
import { ShortcutsPanel } from './ui/shortcutsPanel';
import { ErrorCard, type ErrorCardKind } from './ui/errorCard';
import { ProgressBar } from './ui/progress';
import { PreviewLine } from './ui/preview';
import { KeyboardController } from './keyboard';
import { loadOverlaySettings, patchOverlaySettings, subscribeOverlaySettings } from './settings';

const MAX_OFFSET_MS = 3000;
const NO_TRACK_DELAY_MS = 1800;
const FONT_SCALE_MIN = 0.6;
const FONT_SCALE_MAX = 1.6;
const LAYOUT_STORAGE = 'lvxTest=1';

type AnyRenderer = StageRenderer | FlowRenderer | KineticRenderer;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Overlay application controller. Owns lifecycle, settings, track detection wiring, clock bridge,
 * lyrics preparation, snapshot rendering and all keyboard/HUD actions. Symmetric destroy().
 */
export class OverlayApp {
  private readonly shell: OverlayShell;
  private readonly platform: Platform;
  private readonly clock: ClockManager;
  private readonly unsubs: Array<() => void> = [];

  private settings: Settings = sanitizeSettings(undefined);
  private theme: ThemeDef = getTheme('kinetic');
  private reducedMotion = false;
  private renderer: AnyRenderer | null = null;

  private hud!: Hud;
  private shortcuts!: ShortcutsPanel;
  private errorCard!: ErrorCard;
  private progress!: ProgressBar;
  private preview!: PreviewLine;
  private keyboard!: KeyboardController;
  private detector: TrackDetector | null = null;

  private bridgeMeta: BridgeMetadata | null = null;
  private hints: TrackHints | null = null;
  private trackKey = '';
  private sentReady = false;

  private payload: LyricsPayload | null = null;
  private rawLyricText = '';
  private lines: LyricLine[] = [];
  private offsetMs = 0;
  private preparedDurationMs = 0;
  private plainMode = false;

  private lyricsReady = false;
  private errorVisible = false;
  private forceSnapNext = false;
  private lastSnapshot: SyncSnapshot | null = null;
  private rafId: number | null = null;

  private noTrackTimer: ReturnType<typeof setTimeout> | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private started = false;

  constructor(shell: OverlayShell, platform?: Platform) {
    this.shell = shell;
    this.platform = platform ?? detectPlatform(typeof location !== 'undefined' ? location.href : '');
    this.clock = new ClockManager({ platform: this.platform });
  }

  /** False once destroy() has run (overlay hidden by the user or stopped by the background). */
  isAlive(): boolean {
    return !this.disposed;
  }

  async start(): Promise<void> {
    if (this.started || this.disposed) return;
    this.started = true;

    try {
      this.settings = await loadOverlaySettings();
    } catch {
      this.settings = sanitizeSettings(undefined);
    }
    if (this.disposed) return;

    this.theme = getTheme(this.settings.theme);
    this.reducedMotion = prefersReducedMotion(this.settings.reducedMotion);
    this.applyRootState();
    this.hud = new Hud({
      autoHideMs: this.settings.hudAutoHideMs,
      callbacks: {
        onNudge: (delta) => this.nudgeOffset(delta),
        onResetSync: () => this.resetSync(),
        onCycleTheme: () => this.cycleTheme(1),
        onToggleHelp: () => this.toggleShortcuts(),
        onClose: () => this.hideOverlay(),
      },
    });
    this.shell.root.appendChild(this.hud.el);
    this.shortcuts = new ShortcutsPanel();
    this.shell.root.appendChild(this.shortcuts.layer);
    this.errorCard = new ErrorCard(this.shell.errors);
    this.progress = new ProgressBar(this.shell.progress, this.shell.progressFill);
    this.preview = new PreviewLine(this.shell.preview);
    this.preview.setEnabled(this.settings.showPreview);
    this.preview.setFlowRenderer(this.theme.renderer === 'flow');
    this.hud.setThemeLabel(this.theme.label);
    this.ensureRenderer();
    this.setupKeyboard();
    this.setupClockAndBridge();
    this.setupMessages();
    this.setupStorage();
    this.setupViewport();
    this.setupMediaQuery();

    this.detector = createDetector({
      platform: this.platform,
      debounceMs: platformDebounceMs(this.platform),
      getBridgeMetadata: () => this.bridgeMeta,
      onChange: (hints, reason) => this.handleTrackChange(hints, reason),
    });
    this.detector.start();

    this.hud.setStatus('Starting…', 'info');
    this.noTrackTimer = setTimeout(() => {
      this.noTrackTimer = null;
      if (this.disposed || this.hints) return;
      this.hud.setStatus('Waiting for a song', 'info');
      this.showErrorCard(
        'detect',
        'No playable song detected yet. Start a track on YouTube Music, Spotify, SoundCloud, YouTube or any HTML5 player and lyrics will appear automatically.',
        false,
      );
    }, NO_TRACK_DELAY_MS);

    void preloadThemeFonts(this.theme).then(() => {
      if (this.disposed || this.theme.id !== getTheme(this.settings.theme).id) return;
      invalidateFitCache();
      this.renderer?.resize();
      this.requestRender();
    });
  }

  // ---------------------------------------------------------------------------
  // Shell / theme state
  // ---------------------------------------------------------------------------

  private applyRootState(): void {
    const root = this.shell.root;
    root.removeAttribute('style');
    for (const [key, value] of Object.entries(this.theme.tokens)) root.style.setProperty(key, value);
    root.setAttribute('data-theme', this.theme.id);
    root.setAttribute('data-renderer', this.theme.renderer);
    root.setAttribute('data-see-through', String(this.settings.seeThrough));
    root.setAttribute('data-reduced-motion', String(this.reducedMotion));
  }

  private ensureRenderer(): void {
    const kind = this.theme.renderer;
    if (this.renderer && this.renderer.kind === kind) return;
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    const opts = {
      mount: this.shell.stage,
      theme: this.theme,
      reducedMotion: this.reducedMotion,
      fontScale: this.settings.fontSizeScale,
    };
    this.renderer =
      kind === 'flow' ? new FlowRenderer(opts) : kind === 'kinetic' ? new KineticRenderer(opts) : new StageRenderer(opts);
  }

  private setupKeyboard(): void {
    this.keyboard = new KeyboardController({
      lyricsActive: () => this.lyricsReady && !this.errorVisible && this.lines.length > 0,
      onToggleShortcuts: () => this.toggleShortcuts(),
      closeShortcutsIfOpen: () => {
        if (this.shortcuts.isOpen) {
          this.shortcuts.hide();
          return true;
        }
        return false;
      },
      onHideOverlay: () => this.hideOverlay(),
      onCycleTheme: (direction) => this.cycleTheme(direction),
      onNudge: (delta) => this.nudgeOffset(delta),
      onFontScale: (delta) => this.adjustFontScale(delta),
      onToggleSeeThrough: () => this.toggleSeeThrough(),
    });
  }

  private toggleShortcuts(): void {
    if (this.disposed) return;
    this.shortcuts.toggle();
    this.hud.reveal();
  }

  private cycleTheme(direction: number): void {
    if (this.disposed) return;
    const next = nextThemeId(this.theme.id, direction);
    this.updateSettings({ theme: next });
  }

  private adjustFontScale(delta: number): void {
    if (this.disposed) return;
    const scaled = Math.round((this.settings.fontSizeScale + delta) * 100) / 100;
    const next = Math.round(clamp(scaled, FONT_SCALE_MIN, FONT_SCALE_MAX) * 100) / 100;
    if (next === this.settings.fontSizeScale) return;
    this.updateSettings({ fontSizeScale: next });
  }

  private toggleSeeThrough(): void {
    if (this.disposed) return;
    this.updateSettings({ seeThrough: !this.settings.seeThrough });
  }

  private updateSettings(patch: Partial<Settings>): void {
    const next = sanitizeSettings({ ...this.settings, ...patch, version: 2 });
    this.applySettings(next, true);
    void patchOverlaySettings(patch).catch(() => undefined);
  }

  /** Apply settings (from storage or optimistic local edits). Idempotent. */
  private applySettings(next: Settings, fromLocal = false): void {
    if (this.disposed) return;
    const prev = this.settings;
    const nextReduced = prefersReducedMotion(next.reducedMotion);
    const themeChanged = prev.theme !== next.theme;
    const fontChanged = prev.fontSizeScale !== next.fontSizeScale;
    const reducedChanged = this.reducedMotion !== nextReduced;
    const seeChanged = prev.seeThrough !== next.seeThrough;
    const hudChanged = prev.hudAutoHideMs !== next.hudAutoHideMs;
    const previewChanged = prev.showPreview !== next.showPreview;
    const progressChanged = prev.showProgressBar !== next.showProgressBar;
    const offsetChanged = prev.defaultOffsetMs !== next.defaultOffsetMs;
    this.settings = next;
    if (fromLocal) {
      // local optimistic apply; the storage change event will arrive later and be a no-op
    }
    if (
      !themeChanged &&
      !fontChanged &&
      !reducedChanged &&
      !seeChanged &&
      !hudChanged &&
      !previewChanged &&
      !progressChanged &&
      !offsetChanged
    ) {
      return;
    }

    const prevTheme = this.theme;
    this.reducedMotion = nextReduced;
    if (themeChanged) this.theme = getTheme(next.theme);

    this.shell.root.setAttribute('data-see-through', String(next.seeThrough));
    this.shell.root.setAttribute('data-reduced-motion', String(nextReduced));
    if (hudChanged) this.hud.setAutoHideMs(next.hudAutoHideMs);
    if (previewChanged) this.preview.setEnabled(next.showPreview);

    if (themeChanged) {
      this.applyThemeChange(prevTheme);
    } else {
      if (reducedChanged) this.renderer?.setReducedMotion(nextReduced);
      if (fontChanged) {
        invalidateFitCache();
        this.renderer?.setFontScale(next.fontSizeScale);
      }
    }

    if (this.lines.length > 0) {
      if (progressChanged && this.lastSnapshot) this.updateProgress();
      if (themeChanged) {
        // applyThemeChange already synchronously re-rendered a new renderer; still update surfaces.
        if (this.lastSnapshot) this.updatePreview(this.lastSnapshot);
        if (progressChanged) this.updateProgress();
      } else if (offsetChanged || previewChanged || progressChanged) {
        this.requestRender();
      }
    }
  }

  private applyThemeChange(prevTheme: ThemeDef): void {
    const theme = this.theme;
    const kindChanged = prevTheme.renderer !== theme.renderer;
    const cyclesChanged =
      JSON.stringify(prevTheme.layoutCycle ?? null) !== JSON.stringify(theme.layoutCycle ?? null);
    this.shell.root.removeAttribute('style');
    for (const [key, value] of Object.entries(theme.tokens)) this.shell.root.style.setProperty(key, value);
    this.shell.root.setAttribute('data-theme', theme.id);
    this.shell.root.setAttribute('data-renderer', theme.renderer);
    this.hud.setThemeLabel(theme.label);
    this.preview.setFlowRenderer(theme.renderer === 'flow');

    if (this.rawLyricText && (kindChanged || cyclesChanged)) this.prepareCurrent();

    if (kindChanged) {
      this.ensureRenderer();
      this.forceSnapNext = false;
      if (this.rawLyricText && this.lyricsReady && this.lines.length > 0 && this.renderer) {
        const snap = this.computeSnapshot();
        if (snap) {
          this.lastSnapshot = snap;
          this.renderer.render(snap, this.lines, { snap: true });
          this.updateProgress();
          this.updatePreview(snap);
        }
      }
    } else if (this.renderer) {
      this.renderer.setReducedMotion(this.reducedMotion);
      this.renderer.setFontScale(this.settings.fontSizeScale);
      this.renderer.setTheme(theme);
      if (cyclesChanged && this.rawLyricText) {
        this.renderer.clear();
        this.lastSnapshot = null;
        this.forceSnapNext = false;
        this.requestRender();
      }
    }

    void preloadThemeFonts(theme).then(() => {
      if (this.disposed || this.theme.id !== theme.id) return;
      invalidateFitCache();
      this.renderer?.resize();
      this.requestRender();
    });
  }

  // ---------------------------------------------------------------------------
  // Viewport / media query / storage
  // ---------------------------------------------------------------------------

  private setupViewport(): void {
    this.unsubs.push(attachFullscreenKeeper(this.shell.host, () => this.scheduleResize()));
    const onResize = (): void => this.scheduleResize();
    window.addEventListener('resize', onResize, { passive: true });
    this.unsubs.push(() => window.removeEventListener('resize', onResize));
    const onVisibility = (): void => {
      if (document.hidden) {
        this.stopLoop();
      } else if (!this.disposed && this.clock.isPlaying()) {
        this.startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    this.unsubs.push(() => document.removeEventListener('visibilitychange', onVisibility));
  }

  private scheduleResize(): void {
    if (this.disposed) return;
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      if (this.disposed) return;
      invalidateFitCache();
      this.renderer?.resize();
      this.requestRender();
    }, 120);
  }

  private setupMediaQuery(): void {
    try {
      const mql = window.matchMedia('(prefers-reduced-motion: reduce)');
      const listener = (): void => {
        if (this.disposed || this.settings.reducedMotion !== 'system') return;
        const nextReduced = prefersReducedMotion(this.settings.reducedMotion);
        if (nextReduced === this.reducedMotion) return;
        this.reducedMotion = nextReduced;
        this.shell.root.setAttribute('data-reduced-motion', String(nextReduced));
        this.renderer?.setReducedMotion(nextReduced);
        this.requestRender();
      };
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', listener);
        this.unsubs.push(() => mql.removeEventListener('change', listener));
      }
    } catch {
      // matchMedia unavailable
    }
  }

  private setupStorage(): void {
    this.unsubs.push(
      subscribeOverlaySettings((next) => {
        this.applySettings(next);
      }),
    );
    const onChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string,
    ): void => {
      if (this.disposed || areaName !== 'local') return;
      const key = this.trackKey ? offsetKey(this.trackKey) : '';
      if (!key || !changes[key]) return;
      const raw = changes[key].newValue;
      const next = typeof raw === 'number' && Number.isFinite(raw) ? clamp(raw, -MAX_OFFSET_MS, MAX_OFFSET_MS) : 0;
      if (next !== this.offsetMs) {
        this.offsetMs = next;
        this.requestRender();
      }
    };
    chrome.storage.onChanged.addListener(onChanged);
    this.unsubs.push(() => chrome.storage.onChanged.removeListener(onChanged));
  }

  // ---------------------------------------------------------------------------
  // Clock + bridge + runtime messaging
  // ---------------------------------------------------------------------------

  private setupClockAndBridge(): void {
    this.unsubs.push(this.clock.subscribe((ev) => this.onClockEvent(ev)));
    this.unsubs.push(
      subscribeBridgeSamples((msg) => {
        this.onBridgeMessage(msg);
      }),
    );
  }

  private onBridgeMessage(msg: BridgeMessage): void {
    if (this.disposed) return;
    this.bridgeMeta = msg.metadata;
    const sample = toPositionSample(msg);
    if (sample) this.clock.pushBridgeSample(sample, Date.now());
    this.detector?.notifyBridgeMetadata();
  }

  private onClockEvent(ev: { type: string }): void {
    if (this.disposed) return;
    switch (ev.type) {
      case 'seek':
        this.forceSnapNext = true;
        this.requestRender();
        break;
      case 'play':
        this.startLoop();
        break;
      case 'pause':
        this.stopLoop();
        this.requestRender();
        break;
      case 'rate':
        this.requestRender();
        break;
      case 'discontinuity':
      case 'durationchange':
        this.maybeReprepareForDuration();
        this.requestRender();
        break;
      default:
        break;
    }
  }

  private setupMessages(): void {
    chrome.runtime.onMessage.addListener(this.onRuntimeMessage);
    this.unsubs.push(() => {
      try {
        chrome.runtime.onMessage.removeListener(this.onRuntimeMessage);
      } catch {
        // extension context already gone
      }
    });
  }

  private readonly onRuntimeMessage = (msg: unknown): void => {
    if (this.disposed) return;
    if (!isBgToOverlay(msg)) return;
    switch (msg.type) {
      case 'lvx:status': {
        const text = msg.text;
        const kind = /^Synced\b/i.test(text) ? 'synced' : msg.kind === 'warning' ? 'warning' : 'info';
        this.hud.setStatus(text, kind);
        break;
      }
      case 'lvx:lyrics':
        this.handleLyrics(msg.payload);
        break;
      case 'lvx:error':
        this.handleError(msg.kind, msg.text, msg.canRetry, msg.retryAfterMs);
        break;
      case 'lvx:stop':
        this.shutdown(false);
        break;
      default:
        break;
    }
  };

  private send(msg: OverlayToBg): void {
    try {
      const result = chrome.runtime.sendMessage(msg) as unknown;
      if (result && typeof (result as Promise<unknown>).catch === 'function') {
        void (result as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      // no receiver / invalidated context
    }
  }

  // ---------------------------------------------------------------------------
  // Track detection + lyrics lifecycle
  // ---------------------------------------------------------------------------

  private currentHintsTrackKey(): string {
    const h = this.hints;
    if (!h) return '';
    if (h.trackKey) return h.trackKey;
    return buildTrackFields({
      title: h.title,
      artist: h.artist,
      album: h.album,
      pageTitle: h.pageTitle,
      url: h.url,
    }).trackKey;
  }

  private handleTrackChange(hints: TrackHints, reason: TrackChangeReason): void {
    if (this.disposed) return;
    if (this.noTrackTimer !== null) {
      clearTimeout(this.noTrackTimer);
      this.noTrackTimer = null;
    }
    this.hints = hints;
    this.trackKey = hints.trackKey;
    this.offsetMs = 0;
    this.resetTrackView();
    const msg: OverlayToBg = this.sentReady
      ? { type: 'lvx:track-changed', hints, reason }
      : { type: 'lvx:overlay:ready', hints };
    this.sentReady = true;
    this.send(msg);
    const key = hints.trackKey;
    if (key) {
      void getOffset(key)
        .then((ms) => {
          if (this.disposed || this.trackKey !== key) return;
          const next = clamp(Number.isFinite(ms) ? ms : 0, -MAX_OFFSET_MS, MAX_OFFSET_MS);
          if (next !== this.offsetMs) {
            this.offsetMs = next;
            this.requestRender();
          }
        })
        .catch(() => undefined);
    }
  }

  private resetTrackView(): void {
    this.stopLoop();
    this.lyricsReady = false;
    this.errorVisible = false;
    this.payload = null;
    this.rawLyricText = '';
    this.lines = [];
    this.preparedDurationMs = 0;
    this.plainMode = false;
    this.lastSnapshot = null;
    this.forceSnapNext = false;
    this.errorCard.hide();
    this.progress.setVisible(false);
    this.preview.setText(null);
    this.renderer?.clear();
    this.hud.setStatus('Detecting song…', 'info');
  }

  private handleLyrics(payload: LyricsPayload): void {
    if (this.disposed) return;
    if (!payload || !payload.track) return;
    const currentKey = this.currentHintsTrackKey();
    if (currentKey && payload.track.trackKey && payload.track.trackKey !== currentKey) {
      // Stale response for a previous track.
      return;
    }
    const rawSynced = payload.rawSynced ?? '';
    const rawPlain = payload.rawPlain ?? '';
    let raw = '';
    const parsedSynced = rawSynced.trim() ? parseLrc(rawSynced) : null;
    if (parsedSynced && parsedSynced.synced && parsedSynced.lines.length > 0) raw = rawSynced;
    else if (rawPlain.trim().length > 0) raw = rawPlain;
    else if (rawSynced.trim().length > 0) raw = rawSynced;
    if (!raw.trim()) {
      this.showErrorCard('not-found', 'No lyrics found for this track.', false);
      return;
    }

    this.payload = payload;
    this.rawLyricText = raw;
    this.errorVisible = false;
    this.errorCard.hide();
    if (payload.track.trackKey) this.trackKey = payload.track.trackKey;
    this.stopLoop();
    this.forceSnapNext = false;
    this.lastSnapshot = null;
    this.renderer?.clear();
    this.prepareCurrent();
    if (this.lines.length === 0) {
      this.showErrorCard('not-found', 'No lyrics found for this track.', false);
      return;
    }
    this.lyricsReady = true;
    const provider = providerLabel(payload.track.provider);
    const synced = payload.track.synced === true;
    this.hud.setStatus(
      synced ? `Synced · ${provider}` : `Plain fallback · ${provider}`,
      synced ? 'synced' : 'info',
    );
    // Start the continuous loop before scheduling the initial frame: when playback is paused,
    // startLoop() stops any running loop, so requesting the render afterwards keeps the one-shot
    // frame that paints lyrics which arrived while the track is not playing.
    this.startLoop();
    this.requestRender();
  }

  private prepareCurrent(): void {
    const parsed = parseLrc(this.rawLyricText);
    const duration = this.clock.durationMs() || this.payload?.track.durationMs || 0;
    this.plainMode = !parsed.synced;
    this.preparedDurationMs = duration;
    this.lines = prepareLyrics(parsed, {
      layoutCycles: this.theme.layoutCycle,
      durationMs: duration,
    });
  }

  private maybeReprepareForDuration(): void {
    if (!this.plainMode || !this.rawLyricText) return;
    const d = this.clock.durationMs();
    if (d > 0 && Math.abs(d - this.preparedDurationMs) > 500) {
      this.prepareCurrent();
      this.renderer?.clear();
      this.lastSnapshot = null;
      this.forceSnapNext = false;
    }
  }

  private handleError(kind: ErrorKind, text: string, canRetry: boolean, retryAfterMs?: number): void {
    if (this.disposed) return;
    if (this.lyricsReady) return; // never replace displayed lyrics with a transient error
    const cardKind: ErrorCardKind =
      kind === 'not-found' || kind === 'api' || kind === 'detect' ? kind : 'generic';
    this.showErrorCard(cardKind, text, canRetry, retryAfterMs);
  }

  private showErrorCard(
    kind: ErrorCardKind,
    text: string,
    canRetry: boolean,
    retryAfterMs?: number,
  ): void {
    this.stopLoop();
    this.errorVisible = true;
    this.progress.setVisible(false);
    this.preview.setText(null);
    this.errorCard.show({
      kind,
      text,
      canRetry,
      retryAfterMs,
      onRetry: canRetry ? () => this.retryLyrics() : undefined,
    });
  }

  private retryLyrics(): void {
    if (this.disposed) return;
    this.errorCard.hide();
    this.errorVisible = false;
    this.hud.setStatus('Retrying…', 'info');
    this.send({ type: 'lvx:retry', hints: this.hints ?? undefined });
  }

  // ---------------------------------------------------------------------------
  // Rendering loop
  // ---------------------------------------------------------------------------

  private computeSnapshot(): SyncSnapshot | null {
    if (!this.payload || this.lines.length === 0) return null;
    const positionMs = this.clock.positionMs();
    const durationMs = this.clock.durationMs() || this.payload.track.durationMs || 0;
    const offsetMs = effectiveOffsetMs(this.settings.defaultOffsetMs, this.offsetMs);
    return buildSnapshot(this.lines, positionMs, {
      offsetMs,
      durationMs,
      playing: this.clock.isPlaying(),
    });
  }

  private startLoop(): void {
    if (this.disposed) return;
    if (!this.lyricsReady || this.lines.length === 0) return;
    if (!this.clock.isPlaying()) {
      this.stopLoop();
      return;
    }
    if (this.rafId !== null) return;
    this.rafId = requestAnimationFrame(this.frame);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private requestRender(snap = false): void {
    if (this.disposed) return;
    if (snap) this.forceSnapNext = true;
    if (this.rafId !== null) return;
    if (this.lines.length === 0 || !this.renderer) return;
    this.rafId = requestAnimationFrame(this.frame);
  }

  private readonly frame = (): void => {
    this.rafId = null;
    if (this.disposed) return;
    if (this.lines.length === 0 || !this.renderer) return;
    this.renderFrame();
    if (!this.disposed && this.clock.isPlaying() && this.lines.length > 0) {
      this.rafId = requestAnimationFrame(this.frame);
    }
  };

  private renderFrame(): void {
    const snapshot = this.computeSnapshot();
    if (!snapshot || !this.renderer) return;
    const snap = this.forceSnapNext;
    this.forceSnapNext = false;
    this.lastSnapshot = snapshot;
    this.renderer.render(snapshot, this.lines, { snap });
    this.updateProgress();
    this.updatePreview(snapshot);
  }

  private updateProgress(): void {
    const durationMs = this.clock.durationMs() || this.payload?.track.durationMs || 0;
    const show = this.settings.showProgressBar && this.lyricsReady && !this.errorVisible && durationMs > 1000;
    this.progress.setVisible(show);
    if (show) this.progress.setProgress(this.clock.positionMs() / durationMs);
  }

  private updatePreview(snapshot: SyncSnapshot): void {
    if (!this.settings.showPreview || this.theme.renderer === 'flow') {
      this.preview.setText(null);
      return;
    }
    const nextIndex = snapshot.lineIndex < 0 ? 0 : snapshot.lineIndex + 1;
    const next = this.lines[nextIndex]?.text ?? null;
    this.preview.setText(next);
  }

  // ---------------------------------------------------------------------------
  // Nudge / sync / overlay hide
  // ---------------------------------------------------------------------------

  private nudgeOffset(deltaMs: number): void {
    if (this.disposed || !this.trackKey || !this.lyricsReady) return;
    const next = clamp(this.offsetMs + deltaMs, -MAX_OFFSET_MS, MAX_OFFSET_MS);
    if (next === this.offsetMs) {
      this.hud.reveal();
      return;
    }
    this.offsetMs = next;
    this.hud.reveal();
    this.requestRender();
    void setOffset(this.trackKey, next).catch(() => undefined);
  }

  private resetSync(): void {
    if (this.disposed || !this.trackKey) return;
    if (this.offsetMs !== 0) {
      this.offsetMs = 0;
      this.requestRender();
      void clearOffset(this.trackKey).catch(() => undefined);
    }
    this.hud.reveal();
  }

  private hideOverlay(): void {
    if (this.disposed) return;
    this.send({ type: 'lvx:stopped', manual: true });
    this.destroy();
  }

  private shutdown(notifyBg: boolean): void {
    if (this.disposed) return;
    if (notifyBg) {
      this.send({ type: 'lvx:stopped', manual: true });
    }
    this.destroy();
  }

  /** Symmetric teardown: cancel loop/timers, detach all listeners, dispose UI and DOM. */
  destroy(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    if (this.noTrackTimer !== null) clearTimeout(this.noTrackTimer);
    this.noTrackTimer = null;
    if (this.resizeTimer !== null) clearTimeout(this.resizeTimer);
    this.resizeTimer = null;

    try {
      this.detector?.stop();
    } catch {
      // ignore
    }
    this.detector = null;

    for (const unsub of this.unsubs.splice(0).reverse()) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    try {
      this.clock.dispose();
    } catch {
      // ignore
    }
    try {
      this.keyboard?.dispose();
    } catch {
      // ignore
    }
    try {
      this.shortcuts?.dispose();
    } catch {
      // ignore
    }
    try {
      this.hud?.dispose();
    } catch {
      // ignore
    }
    try {
      this.errorCard?.dispose();
    } catch {
      // ignore
    }
    try {
      this.progress?.dispose();
    } catch {
      // ignore
    }
    try {
      this.preview?.dispose();
    } catch {
      // ignore
    }
    try {
      this.renderer?.dispose();
    } catch {
      // ignore
    }
    this.renderer = null;
    this.lines = [];
    this.payload = null;
    this.rawLyricText = '';
    this.lastSnapshot = null;
    try {
      this.shell.dispose();
    } catch {
      // ignore
    }
  }
}

export function createOverlayApp(): OverlayApp {
  const shell = createOverlayShell(buildOverlayCss());
  return new OverlayApp(shell);
}

export { LAYOUT_STORAGE as OVERLAY_TEST_HINT };
