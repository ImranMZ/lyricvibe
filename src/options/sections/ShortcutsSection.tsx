interface ShortcutDef {
  keys: string[];
  label: string;
  note: string;
}

const SHORTCUTS: ShortcutDef[] = [
  { keys: ['T'], label: 'Next theme', note: 'Cycles forward through all themes' },
  { keys: ['Shift', 'T'], label: 'Previous theme', note: 'Cycles backward through all themes' },
  { keys: ['['], label: 'Lyrics 80 ms earlier', note: 'Saved per song' },
  { keys: [']'], label: 'Lyrics 80 ms later', note: 'Saved per song' },
  { keys: ['+'], label: 'Larger lyrics', note: 'Increases the lyric font scale' },
  { keys: ['-'], label: 'Smaller lyrics', note: 'Decreases the lyric font scale' },
  { keys: ['B'], label: 'Toggle see-through backdrop', note: 'Removes the dimmed scrim' },
  { keys: ['?'], label: 'Shortcuts panel', note: 'Also opens with H; auto-closes after 8 s' },
  { keys: ['Esc'], label: 'Close panel, then hide overlay', note: 'First Esc closes the panel, second hides lyrics' },
  { keys: ['SYNC'], label: 'Reset sync offset', note: 'HUD button returns the current song to automatic timing' },
  { keys: ['Ctrl', 'Shift', 'L'], label: 'Toggle Kinetic Lyrics overlay', note: 'Works on any page, from anywhere' },
];

/** Shortcuts: read-only reference table matching the in-overlay shortcuts panel. */
export function ShortcutsSection() {
  return (
    <section class="opt-section" id="shortcuts" aria-labelledby="shortcuts-title">
      <div class="opt-section-head">
        <div>
          <h2 id="shortcuts-title">Shortcuts</h2>
          <p>
            Keyboard controls available while the overlay is open. Shortcuts are ignored while you
            are typing in a text field or when a modifier key is held.
          </p>
        </div>
      </div>

      <div class="opt-card">
        <div class="opt-subhead">
          <h3>Overlay keys</h3>
          <span class="opt-subhead-note">US / UK keyboard layout</span>
        </div>
        <div class="opt-kbd-grid">
          {SHORTCUTS.map((s) => (
            <div class="opt-kbd-row" key={s.label + s.keys.join('+')}>
              <div>
                <div class="opt-row-title">{s.label}</div>
                <div class="opt-row-sub">{s.note}</div>
              </div>
              <span class="opt-kbd-keys">
                {s.keys.map((key, i) => (
                  <span key={key + i} class="opt-kbd-keys">
                    {i > 0 && <span class="opt-kbd-plus">+</span>}
                    <kbd>{key}</kbd>
                  </span>
                ))}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div class="opt-note">
        <span class="opt-note-icon" aria-hidden="true">
          i
        </span>
        <div>
          <strong>Global toggle shortcut:</strong> <span class="opt-code">Ctrl+Shift+L</span> shows
          or hides Kinetic Lyrics on the current tab. To rebind it (or the macOS{' '}
          <span class="opt-code">Command+Shift+L</span> equivalent), open{' '}
          <span class="opt-code">chrome://extensions/shortcuts</span> in Chrome and edit the
          “Toggle Kinetic Lyrics overlay” command.
        </div>
      </div>
    </section>
  );
}
