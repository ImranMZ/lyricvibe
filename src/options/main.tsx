import { render } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import {
  getSettings,
  onSettingsChanged,
  sanitizeSettings,
  saveSettings,
  type Settings,
} from '../core/storage';
import { AppearanceSection } from './sections/Appearance';
import { SourcesSection } from './sections/SourcesSection';
import { SyncSection } from './sections/SyncSection';
import { CacheSection } from './sections/CacheSection';
import { ShortcutsSection } from './sections/ShortcutsSection';
import { AboutSection } from './sections/AboutSection';

const NAV = [
  { id: 'appearance', label: 'Appearance', icon: '✦' },
  { id: 'sources', label: 'Lyrics sources', icon: '♪' },
  { id: 'sync', label: 'Sync offsets', icon: '⇄' },
  { id: 'cache', label: 'Cache & data', icon: '◫' },
  { id: 'shortcuts', label: 'Shortcuts', icon: '⌘' },
  { id: 'about', label: 'About & privacy', icon: 'ⓘ' },
] as const;

function prefersSystemReduced(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function effectiveReduced(settings: Settings): boolean {
  if (settings.reducedMotion === 'on') return true;
  if (settings.reducedMotion === 'off') return false;
  return prefersSystemReduced();
}

function App() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState<string>('appearance');
  const settingsRef = useRef<Settings | null>(null);

  useEffect(() => {
    let alive = true;
    const apply = (next: Settings): void => {
      settingsRef.current = next;
      setSettings(next);
    };
    void getSettings().then(
      (s) => {
        if (alive) apply(s);
      },
      (err: unknown) => {
        if (alive) {
          const fallback = sanitizeSettings(undefined);
          apply(fallback);
          setError(err instanceof Error ? err.message : 'Could not load settings.');
        }
      },
    );
    const unsub = onSettingsChanged((s) => {
      if (alive) apply(s);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  const onSave = useCallback((patch: Partial<Settings>) => {
    const prev = settingsRef.current;
    if (!prev) return;
    const next = sanitizeSettings({ ...prev, ...patch, version: 2 });
    settingsRef.current = next;
    setSettings(next);
    void saveSettings(patch).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not save settings.');
    });
  }, []);

  // Reflect the section in view in the sidebar nav.
  useEffect(() => {
    if (!settings || typeof IntersectionObserver === 'undefined') return;
    const sections = NAV.map((n) => document.getElementById(n.id)).filter(
      (el): el is HTMLElement => !!el,
    );
    if (sections.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target?.id) setActive(visible[0].target.id);
      },
      { rootMargin: '-15% 0px -65% 0px', threshold: 0 },
    );
    for (const el of sections) observer.observe(el);
    return () => observer.disconnect();
  }, [settings !== null]);

  if (!settings) {
    return (
      <div class="opt-root">
        <div class="opt-loading">Loading Kinetic Lyrics settings…</div>
      </div>
    );
  }

  const reduced = effectiveReduced(settings);

  return (
    <div class="opt-root" data-reduced-motion={reduced ? 'true' : 'false'}>
      <div class="opt-layout">
        <aside class="opt-side">
          <div class="opt-brand">
            <span class="opt-logo" aria-hidden="true">
              K
            </span>
            <div>
              <div class="opt-brand-name">Kinetic Lyrics</div>
              <div class="opt-brand-sub">Settings · v2</div>
            </div>
          </div>

          <nav class="opt-nav" aria-label="Settings sections">
            {NAV.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                class={active === item.id ? 'is-active' : ''}
                aria-current={active === item.id ? 'true' : undefined}
                onClick={() => setActive(item.id)}
              >
                <span class="opt-nav-icon" aria-hidden="true">
                  {item.icon}
                </span>
                {item.label}
              </a>
            ))}
          </nav>

          <div class="opt-side-foot">
            Premium synced lyrics for YouTube Music, Spotify, SoundCloud, YouTube and HTML5 media.
            <br />
            Settings stay on this device.
          </div>
        </aside>

        <main class="opt-main">
          <header class="opt-hero">
            <h1>Make lyrics feel like yours</h1>
            <p>
              Every change is saved immediately to this browser and applied live to any Kinetic Lyrics
              overlay already on screen.
            </p>
            <span class="opt-save-note">
              <span class="opt-save-dot" aria-hidden="true" />
              Autosaved · live updates on
            </span>
          </header>

          {error && (
            <div class="opt-alert" role="alert">
              {error}
            </div>
          )}

          <AppearanceSection settings={settings} onSave={onSave} />
          <SourcesSection />
          <SyncSection settings={settings} onSave={onSave} />
          <CacheSection />
          <ShortcutsSection />
          <AboutSection />
        </main>
      </div>
    </div>
  );
}

const root = document.getElementById('app');
if (root) render(<App />, root);
