import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import type { Settings } from '../../core/storage';
import { THEME_LIST, type ThemeDef } from '../../overlay/themes/tokens';

export interface SectionProps {
  settings: Settings;
  onSave: (patch: Partial<Settings>) => void;
}

export function tokensToStyle(tokens: Record<string, string>): string {
  return Object.entries(tokens)
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
}

interface ToggleProps {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  id: string;
}

export function Toggle({ label, hint, checked, onChange, id }: ToggleProps) {
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div class="opt-field-row">
      <div>
        <div class="opt-field-label" id={`${id}-label`}>
          {label}
        </div>
        {hint && (
          <div class="opt-field-hint" id={hintId}>
            {hint}
          </div>
        )}
      </div>
      <button
        type="button"
        id={id}
        class="opt-switch"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={hintId}
        onClick={() => onChange(!checked)}
      />
    </div>
  );
}

function rendererBadge(theme: ThemeDef): string {
  if (theme.renderer === 'flow') return 'Flow rail';
  if (theme.renderer === 'kinetic') return 'Kinetic';
  return 'Stage';
}

/** Appearance: theme gallery, font scale with live demo, overlay toggles and reduced motion. */
export function AppearanceSection({ settings, onSave }: SectionProps) {
  const [previewing, setPreviewing] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  const selectTheme = useCallback(
    (id: ThemeDef['id']) => {
      onSave({ theme: id });
      setPreviewing(id);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setPreviewing(null);
      }, 740);
    },
    [onSave],
  );

  const activeTheme = THEME_LIST.find((t) => t.id === settings.theme) ?? THEME_LIST[0];
  const scale = settings.fontSizeScale;
  const demoSize = Math.round(28 * scale);

  return (
    <section class="opt-section" id="appearance" aria-labelledby="appearance-title">
      <div class="opt-section-head">
        <div>
          <h2 id="appearance-title">Appearance</h2>
          <p>
            Pick a theme, tune lyric size and decide which on-screen extras appear. Changes save
            instantly and update any overlay that is already open.
          </p>
        </div>
      </div>

      <div class="opt-card">
        <div class="opt-subhead">
          <h3>Theme gallery</h3>
          <span class="opt-subhead-note">
            {THEME_LIST.length} themes · selected: {activeTheme.label}
          </span>
        </div>
        <div class="theme-grid" role="group" aria-label="Lyric themes">
          {THEME_LIST.map((theme) => {
            const selected = theme.id === settings.theme;
            const previewingThis = previewing === theme.id;
            return (
              <button
                key={theme.id}
                type="button"
                class={`theme-card${previewingThis ? ' is-previewing' : ''}`}
                data-theme={theme.id}
                data-renderer={theme.renderer}
                data-selected={selected ? 'true' : 'false'}
                aria-pressed={selected}
                aria-label={`${theme.label} theme — ${theme.description}`}
                style={tokensToStyle(theme.tokens)}
                onClick={() => selectTheme(theme.id)}
              >
                {selected && (
                  <span class="theme-check" aria-hidden="true">
                    ✓
                  </span>
                )}
                <span class="theme-sample">
                  <span class="theme-sample-text">{theme.sample}</span>
                </span>
                <span class="theme-meta">
                  <span class="theme-meta-top">
                    <span class="theme-name">{theme.label}</span>
                    <span class="theme-badge">{rendererBadge(theme)}</span>
                  </span>
                  <span class="theme-desc">{theme.description}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div class="opt-card opt-stack">
        <div class="opt-subhead" style={{ marginBottom: 0 }}>
          <h3>Lyric size</h3>
          <span class="opt-subhead-note">Also adjustable in the overlay with + and −</span>
        </div>
        <div class="opt-field">
          <div class="opt-range-row">
            <input
              class="opt-range"
              type="range"
              min={0.6}
              max={1.6}
              step={0.05}
              value={scale}
              aria-label="Font size scale"
              aria-valuetext={`${Math.round(scale * 100)} percent`}
              onChange={(e) => {
                const next = Math.round(parseFloat((e.currentTarget as HTMLInputElement).value) * 100) / 100;
                if (next !== settings.fontSizeScale) onSave({ fontSizeScale: next });
              }}
            />
            <span class="opt-range-value">{Math.round(scale * 100)}%</span>
          </div>
          <div
            class="opt-demo"
            style={tokensToStyle(activeTheme.tokens)}
            data-theme={activeTheme.id}
            aria-label="Font size preview"
          >
            <span class="opt-demo-text" style={{ fontSize: `${demoSize}px` }}>
              {activeTheme.sample}
            </span>
          </div>
        </div>

        <div class="opt-divider" />

        <Toggle
          id="opt-see-through"
          label="See-through mode"
          hint="Remove the dimmed backdrop so the underlying player page stays fully visible."
          checked={settings.seeThrough}
          onChange={(v) => onSave({ seeThrough: v })}
        />
        <div class="opt-divider" />
        <Toggle
          id="opt-preview"
          label="Next-line preview"
          hint="Show the upcoming line in a small pill above the progress bar (hidden for Flow themes)."
          checked={settings.showPreview}
          onChange={(v) => onSave({ showPreview: v })}
        />
        <div class="opt-divider" />
        <Toggle
          id="opt-progress"
          label="Song progress bar"
          hint="Thin playback bar along the bottom edge of the overlay."
          checked={settings.showProgressBar}
          onChange={(v) => onSave({ showProgressBar: v })}
        />
        <div class="opt-divider" />
        <div class="opt-field-row">
          <div>
            <div class="opt-field-label" id="opt-reduced-label">
              Reduced motion
            </div>
            <div class="opt-field-hint">
              “System” follows your operating system setting. “On” uses gentle opacity fades for
              every entrance, exit and theme animation.
            </div>
          </div>
          <select
            class="opt-select"
            aria-labelledby="opt-reduced-label"
            value={settings.reducedMotion}
            onChange={(e) => {
              const value = (e.currentTarget as HTMLSelectElement).value;
              if (value === 'system' || value === 'on' || value === 'off') {
                onSave({ reducedMotion: value });
              }
            }}
          >
            <option value="system">Follow system</option>
            <option value="on">On — gentle fades</option>
            <option value="off">Off — full motion</option>
          </select>
        </div>
      </div>
    </section>
  );
}
