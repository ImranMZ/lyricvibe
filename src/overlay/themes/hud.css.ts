/** HUD pill styles. */
export const HUD_CSS = `
.lvx-hud {
  position: absolute;
  top: 18px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  pointer-events: auto;
  max-width: calc(100vw - 24px);
  transition: opacity 320ms ease;
  opacity: 1;
  font-family: 'lvx-dm-sans', 'Segoe UI', system-ui, sans-serif;
}
.lvx-hud.is-dim { opacity: .25; }
.lvx-hud.is-dim:hover,
.lvx-hud.is-dim:focus-within { opacity: 1; }
.lvx-hud-inner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px 6px 15px;
  border-radius: var(--lvx-panel-radius);
  background: var(--lvx-panel-bg);
  border: 1px solid var(--lvx-panel-border);
  color: var(--lvx-panel-fg);
  box-shadow: var(--lvx-panel-shadow);
  -webkit-backdrop-filter: blur(16px) saturate(1.25);
  backdrop-filter: blur(16px) saturate(1.25);
  white-space: nowrap;
}
.lvx-brand {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .13em;
  text-transform: uppercase;
  color: var(--lvx-panel-fg);
  flex-shrink: 0;
}
.lvx-brand-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: linear-gradient(135deg, var(--lvx-accent2), var(--lvx-accent));
  box-shadow: 0 0 10px var(--lvx-accent);
}
.lvx-status {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: .005em;
  color: rgba(255,255,255,.72);
  max-width: 30vw;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 4px;
}
.lvx-status[data-kind="synced"] { color: #9ff2c0; }
.lvx-status[data-kind="warning"] { color: #ffd58a; }
.lvx-status[data-kind="error"] { color: #ffada3; }
.lvx-hud-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
}
.lvx-btn {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  font-weight: 700;
  line-height: 1;
  padding: 7px 9px;
  min-height: 28px;
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
}
.lvx-btn:hover { background: rgba(255,255,255,.12); }
.lvx-btn:active { background: rgba(255,255,255,.2); }
.lvx-btn-nudge { font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; font-size: 11px; padding: 7px 7px; letter-spacing: -.03em; }
.lvx-btn-theme {
  max-width: 112px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-color: rgba(255,255,255,.16);
  background: rgba(255,255,255,.06);
  font-weight: 650;
}
.lvx-btn-close { font-size: 14px; padding: 6px 9px; color: rgba(255,255,255,.72); }
.lvx-btn-close:hover { background: rgba(255,80,70,.28); color: #fff; }

@media (max-width: 860px) {
  .lvx-brand { display: none; }
}

@media (max-width: 640px) {
  .lvx-hud { top: 10px; }
  .lvx-hud-inner { padding: 5px 6px; gap: 4px; }
  .lvx-brand { display: none; }
  .lvx-status { max-width: 28vw; font-size: 11px; padding-left: 6px; }
  .lvx-btn { padding: 6px 7px; min-height: 26px; font-size: 11px; }
  .lvx-btn-theme { max-width: 76px; }
}
`;
