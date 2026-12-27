/** Global overlay, stage renderer, error cards, preview, progress and shortcuts panel styles. */
export const STAGE_CSS = `
.lvx-root {
  position: fixed;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  font-family: var(--lvx-font);
  color: var(--lvx-fg);
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  contain: layout style;
  user-select: none;
  -webkit-user-select: none;
}
.lvx-root *, .lvx-root *::before, .lvx-root *::after { box-sizing: border-box; }
.lvx-root [hidden] { display: none !important; }

.lvx-scrim {
  position: absolute;
  inset: 0;
  background: var(--lvx-backdrop);
  pointer-events: none;
  transition: opacity 320ms ease;
  overflow: hidden;
}
.lvx-root[data-see-through="true"] .lvx-scrim { opacity: 0; }
.lvx-root[data-theme="retro"] .lvx-scrim::after {
  content: "";
  position: absolute;
  left: -20%;
  right: -20%;
  bottom: -12%;
  height: 46%;
  background:
    linear-gradient(rgba(255,176,0,.22) 1px, transparent 1px) 0 0 / 100% 26px,
    linear-gradient(90deg, rgba(255,176,0,.22) 1px, transparent 1px) 0 0 / 46px 100%;
  transform: perspective(420px) rotateX(62deg);
  transform-origin: center bottom;
  mask-image: linear-gradient(180deg, transparent, #000 55%);
  -webkit-mask-image: linear-gradient(180deg, transparent, #000 55%);
  opacity: .8;
}
.lvx-root[data-theme="cosmic"] .lvx-scrim::after {
  content: "";
  position: absolute;
  inset: 0;
  background-image:
    radial-gradient(1.5px 1.5px at 12% 22%, rgba(255,255,255,.75) 50%, transparent 51%),
    radial-gradient(1px 1px at 28% 68%, rgba(255,255,255,.6) 50%, transparent 51%),
    radial-gradient(2px 2px at 72% 18%, rgba(190,160,255,.8) 50%, transparent 51%),
    radial-gradient(1px 1px at 84% 62%, rgba(255,255,255,.65) 50%, transparent 51%),
    radial-gradient(1.5px 1.5px at 48% 84%, rgba(110,231,255,.65) 50%, transparent 51%),
    radial-gradient(1px 1px at 60% 38%, rgba(255,255,255,.5) 50%, transparent 51%);
  opacity: .85;
}
.lvx-root[data-theme="vinyl"] .lvx-scrim::after {
  content: "";
  position: absolute;
  right: -12vmin;
  bottom: -16vmin;
  width: 52vmin;
  height: 52vmin;
  border-radius: 50%;
  background: repeating-radial-gradient(circle at center, rgba(227,168,87,.16) 0 2px, transparent 2px 7px);
  border: 2px solid rgba(227,168,87,.18);
  opacity: .75;
}
.lvx-root[data-theme="neon"] .lvx-scrim::after {
  content: "";
  position: absolute;
  left: 0; right: 0; bottom: 0;
  height: 2px;
  background: linear-gradient(90deg, transparent, var(--lvx-accent), var(--lvx-accent2), transparent);
  opacity: .65;
}

.lvx-stage {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}
.lvx-stage.is-hidden { opacity: 0; }

/* ----- Stage renderer ----- */
.lvx-moment {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: var(--lvx-align, center);
  text-align: var(--lvx-align, center);
  pointer-events: none;
  will-change: transform, opacity;
  --lvx-wipe: 0;
}
.lvx-moment-inner {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: inherit;
  text-align: inherit;
  gap: var(--lvx-layer-gap);
  max-width: 100%;
  will-change: transform, opacity;
}
.lvx-layer {
  display: flex;
  flex-direction: column;
  align-items: inherit;
  text-align: inherit;
  max-width: 100%;
}
.lvx-word-row {
  display: flex;
  flex-wrap: wrap;
  justify-content: var(--lvx-align, center);
  align-items: baseline;
  column-gap: 0.24em;
  row-gap: 0.02em;
  max-width: 100%;
}
.lvx-layer-main {
  font-family: var(--lvx-font);
  font-weight: var(--lvx-font-weight);
  text-transform: var(--lvx-text-transform);
  letter-spacing: var(--lvx-letter-spacing);
  line-height: var(--lvx-line-height);
  color: var(--lvx-fg);
  text-shadow: var(--lvx-shadow), var(--lvx-glow);
  -webkit-text-stroke: var(--lvx-stroke);
}
.lvx-layer-support {
  font-family: var(--lvx-font);
  font-weight: 600;
  text-transform: none;
  letter-spacing: -0.005em;
  line-height: 1.16;
  color: var(--lvx-support);
  opacity: .78;
  text-shadow: 0 2px 12px rgba(0,0,0,.55);
}
.lvx-layer-tag {
  font-family: var(--lvx-font);
  font-weight: var(--lvx-font-weight);
  text-transform: uppercase;
  letter-spacing: .08em;
  line-height: 1.15;
  color: var(--lvx-accent2);
  opacity: .92;
  text-shadow: 0 2px 14px rgba(0,0,0,.6);
}

/* RTL scripts (Urdu, Arabic, Persian, Hebrew …): Nastaliq-style tall line boxes without artificial
   tracking or uppercasing. Every layer carries its own detected direction. */
.lvx-layer[dir="rtl"],
.lvx-layer[dir="rtl"] .lvx-word {
  font-family: var(--lvx-font-rtl);
  font-weight: 700;
  text-transform: none;
  letter-spacing: 0;
  line-height: var(--lvx-line-height-rtl);
  font-style: normal;
  word-break: keep-all;
  overflow-wrap: break-word;
}
.lvx-layer[dir="rtl"] .lvx-word-row {
  column-gap: 0.16em;
  row-gap: 0.04em;
}
.lvx-layer[dir="rtl"] .lvx-word {
  will-change: transform, opacity;
}

.lvx-word {
  display: inline-block;
  will-change: transform, opacity;
  transition:
    opacity 130ms linear,
    transform 170ms cubic-bezier(.16, 1, .3, 1),
    color 130ms linear;
  white-space: pre-wrap;
}
.lvx-word.is-upcoming {
  opacity: .3;
  color: var(--lvx-fg);
  transform: translateY(0) scale(1);
}
.lvx-word.is-active {
  opacity: 1;
  color: var(--lvx-accent);
  transform: translateY(var(--lvx-word-active-y)) scale(var(--lvx-word-active-scale));
}
.lvx-word.is-done {
  opacity: 1;
  color: var(--lvx-fg);
  transform: translateY(0) scale(1);
}
.lvx-layer-support .lvx-word.is-done,
.lvx-layer-support .lvx-word.is-active { color: var(--lvx-support); }
.lvx-layer-tag .lvx-word.is-done,
.lvx-layer-tag .lvx-word.is-active { color: var(--lvx-accent2); }
.lvx-layer-support .lvx-word.is-active { transform: scale(1.02); }

.lvx-wipe-bar {
  position: absolute;
  inset-inline: 0;
  bottom: calc(-1 * var(--lvx-layer-gap) * 0.55);
  height: 3px;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--lvx-accent2), var(--lvx-accent));
  transform-origin: left center;
  transform: scaleX(var(--lvx-wipe, 0));
  opacity: .9;
  pointer-events: none;
}
.lvx-moment[dir="rtl"] .lvx-wipe-bar,
.lvx-flow-slot[dir="rtl"] .lvx-wipe-bar {
  transform-origin: right center;
  background: linear-gradient(270deg, var(--lvx-accent2), var(--lvx-accent));
}
.lvx-moment[data-karaoke="underline"] .lvx-wipe-bar { opacity: .95; height: 3px; }
.lvx-moment[data-karaoke="glow"] .lvx-wipe-bar {
  height: 2px;
  opacity: .55;
  box-shadow: 0 0 14px var(--lvx-accent);
}
.lvx-moment[data-karaoke="wipe"] .lvx-wipe-bar {
  height: 5px;
  border-radius: 2px;
  box-shadow: 0 0 16px var(--lvx-accent);
}
.lvx-moment:not(.is-active) .lvx-wipe-bar { opacity: 0; }

/* Layout classes (logical properties so every layout mirrors automatically for RTL lyrics) */
.lvx-layout-center {
  --lvx-align: center;
  inset-inline-start: 50%;
  top: 48%;
  transform: translate(-50%, -50%);
  max-width: 86vw;
}
.lvx-layout-lower {
  --lvx-align: center;
  inset-inline-start: 50%;
  bottom: 11vh;
  transform: translateX(-50%);
  max-width: 86vw;
}
.lvx-layout-upper-left {
  --lvx-align: start;
  inset-inline-start: 5.5vw;
  top: 11vh;
  max-width: 70vw;
}
.lvx-layout-lower-right {
  --lvx-align: end;
  inset-inline-end: 5.5vw;
  bottom: 15vh;
  max-width: 72vw;
}
.lvx-layout-stack {
  --lvx-align: start;
  inset-inline-start: 6vw;
  top: 50%;
  transform: translateY(-50%);
  max-width: 66vw;
  border-inline-start: 3px solid var(--lvx-accent);
  padding-inline-start: 1.2vw;
}
.lvx-layout-corner {
  --lvx-align: end;
  inset-inline-end: 6vw;
  top: 12vh;
  max-width: 60vw;
}
.lvx-layout-right {
  --lvx-align: end;
  inset-inline-end: 5.5vw;
  top: 50%;
  transform: translateY(-50%);
  max-width: 68vw;
}


/* Theme-specific finishing touches (all static / compositor friendly) */
.lvx-root[data-theme="neon"] .lvx-word.is-active {
  text-shadow: 0 0 12px var(--lvx-accent), 0 0 30px var(--lvx-accent2), 0 2px 12px rgba(0,0,0,.7);
}
.lvx-root[data-theme="matrix"] .lvx-layer-main { font-variant-numeric: tabular-nums; }
.lvx-root[data-theme="hype"] .lvx-layer-main { letter-spacing: .025em; }
.lvx-root[data-theme="clean"] .lvx-word.is-active { text-decoration: underline; text-decoration-thickness: .06em; text-underline-offset: .12em; }
.lvx-root[data-theme="elegant"] .lvx-word.is-active { font-style: italic; }
.lvx-root[data-theme="vinyl"] .lvx-word.is-active { font-style: italic; }
.lvx-root[data-theme="aurora"] .lvx-layer-main {
  background: linear-gradient(100deg, var(--lvx-fg) 10%, var(--lvx-accent) 42%, var(--lvx-accent2) 72%, var(--lvx-fg) 96%);
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  text-shadow: none;
  filter: none;
}
.lvx-root[data-theme="aurora"] .lvx-word.is-upcoming { color: inherit; }
.lvx-root[data-theme="aurora"] .lvx-word.is-active,
.lvx-root[data-theme="aurora"] .lvx-word.is-done { color: inherit; }
.lvx-root[data-theme="aurora"] .lvx-moment-inner { text-shadow: var(--lvx-glow); }
/* RTL scripts always win over the theme tracking / uppercase / italic touches above. */
.lvx-root .lvx-layer[dir="rtl"],
.lvx-root .lvx-layer[dir="rtl"] .lvx-word {
  font-family: var(--lvx-font-rtl);
  font-weight: 700;
  text-transform: none;
  letter-spacing: 0;
  line-height: var(--lvx-line-height-rtl);
  font-style: normal;
}

/* ----- Error cards ----- */
.lvx-errors {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 20;
}
.lvx-error-card {
  pointer-events: auto;
  width: min(500px, 88vw);
  padding: 22px 26px 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  text-align: center;
  color: var(--lvx-panel-fg);
  background: var(--lvx-card-bg);
  border: 1px solid var(--lvx-panel-border);
  border-radius: 24px;
  box-shadow: var(--lvx-panel-shadow);
  font-family: 'lvx-dm-sans', 'Segoe UI', system-ui, sans-serif;
  animation: lvx-pop-in 220ms cubic-bezier(.16, 1, .3, 1) both;
}
@keyframes lvx-pop-in {
  from { opacity: 0; transform: translateY(12px) scale(.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.lvx-error-badge {
  width: 40px;
  height: 40px;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-weight: 800;
  font-size: 20px;
  color: #1a1208;
  background: linear-gradient(135deg, var(--lvx-accent2), var(--lvx-accent));
  box-shadow: 0 0 22px rgba(255, 160, 60, .35);
}
.lvx-error-card[data-kind="not-found"] .lvx-error-badge { color: #fff; background: linear-gradient(135deg, #8b5cf6, #ec4899); box-shadow: 0 0 22px rgba(236, 72, 153, .3); }
.lvx-error-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.lvx-error-text {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: rgba(255,255,255,.78);
  overflow-wrap: anywhere;
}
.lvx-error-hint {
  margin: 0;
  font-size: 12px;
  color: rgba(255,255,255,.5);
}
.lvx-error-btn {
  margin-top: 2px;
  appearance: none;
  border: 0;
  cursor: pointer;
  padding: 9px 22px;
  border-radius: 999px;
  font: inherit;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: .09em;
  text-transform: uppercase;
  color: #1b1206;
  background: linear-gradient(135deg, var(--lvx-accent2), var(--lvx-accent));
  box-shadow: 0 6px 20px rgba(0,0,0,.35);
  transition: transform 150ms cubic-bezier(.16,1,.3,1), opacity 150ms;
}
.lvx-error-btn:hover { transform: translateY(-1px); }
.lvx-error-btn:active { transform: translateY(0) scale(.97); }
.lvx-root button:focus-visible {
  outline: 2px solid var(--lvx-accent2);
  outline-offset: 2px;
}

/* ----- Preview line ----- */
.lvx-preview {
  position: absolute;
  left: 50%;
  bottom: 4.4vh;
  transform: translateX(-50%);
  max-width: 82vw;
  padding: 7px 18px;
  border-radius: var(--lvx-panel-radius);
  background: var(--lvx-panel-bg);
  border: 1px solid var(--lvx-panel-border);
  color: var(--lvx-panel-fg);
  font-family: var(--lvx-font);
  font-size: clamp(12px, 1.35vw, 19px);
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0;
  text-transform: none;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: .82;
  box-shadow: 0 8px 24px rgba(0,0,0,.3);
  z-index: 10;
}
.lvx-preview[dir="rtl"] {
  font-family: var(--lvx-font-rtl);
  font-weight: 700;
  letter-spacing: 0;
  text-transform: none;
  line-height: 1.7;
  padding-block: 3px;
}
.lvx-root[data-renderer="flow"] .lvx-preview { display: none; }

/* ----- Progress bar ----- */
.lvx-progress {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 4px;
  background: rgba(255,255,255,.1);
  pointer-events: none;
  z-index: 25;
  overflow: hidden;
}
.lvx-progress-fill {
  position: absolute;
  inset: 0;
  transform-origin: left center;
  transform: scaleX(0);
  background: linear-gradient(90deg, var(--lvx-accent2), var(--lvx-accent));
  box-shadow: 0 0 14px var(--lvx-accent);
}

/* ----- Shortcuts panel ----- */
.lvx-shortcuts-layer {
  position: absolute;
  inset: 0;
  z-index: 40;
  display: none;
  align-items: center;
  justify-content: center;
  pointer-events: auto;
}
.lvx-shortcuts-layer.is-open { display: flex; }
.lvx-shortcuts-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(2, 4, 10, .52);
}
.lvx-shortcuts {
  position: relative;
  width: min(540px, 90vw);
  max-height: 84vh;
  overflow: auto;
  padding: 22px 26px 20px;
  color: var(--lvx-panel-fg);
  background: var(--lvx-card-bg);
  border: 1px solid var(--lvx-panel-border);
  border-radius: 24px;
  box-shadow: var(--lvx-panel-shadow);
  font-family: 'lvx-dm-sans', 'Segoe UI', system-ui, sans-serif;
  animation: lvx-pop-in 200ms cubic-bezier(.16, 1, .3, 1) both;
}
.lvx-shortcuts-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}
.lvx-shortcuts-head h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 750;
  letter-spacing: -0.01em;
}
.lvx-shortcuts-close {
  appearance: none;
  border: 1px solid rgba(255,255,255,.18);
  background: rgba(255,255,255,.06);
  color: inherit;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  cursor: pointer;
  font: inherit;
  font-size: 18px;
  line-height: 1;
}
.lvx-shortcuts-close:hover { background: rgba(255,255,255,.14); }
.lvx-shortcut-list {
  margin: 0;
  display: grid;
  gap: 2px;
}
.lvx-shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 0;
  border-bottom: 1px solid rgba(255,255,255,.08);
  font-size: 13px;
}
.lvx-shortcut-row dt {
  margin: 0;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  color: rgba(255,255,255,.92);
  flex-shrink: 0;
}
.lvx-shortcut-row dd {
  margin: 0;
  text-align: right;
  color: rgba(255,255,255,.68);
}
.lvx-shortcuts kbd {
  display: inline-block;
  min-width: 22px;
  padding: 2px 6px;
  border-radius: 6px;
  border: 1px solid rgba(255,255,255,.22);
  background: rgba(255,255,255,.09);
  font-family: 'lvx-dm-sans', system-ui, sans-serif;
  font-size: 11px;
  font-weight: 700;
  text-align: center;
  color: #fff;
}
.lvx-shortcuts-foot {
  margin: 14px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: rgba(255,255,255,.55);
}

/* ----- Responsive tweaks ----- */
@media (max-width: 760px) {
  .lvx-layout-center, .lvx-layout-lower { max-width: 90vw; }
  .lvx-layout-upper-left, .lvx-layout-lower-right, .lvx-layout-stack, .lvx-layout-corner, .lvx-layout-right {
    max-width: 86vw;
    inset-inline: 4vw;
  }
  .lvx-layout-lower { bottom: 9vh; }
  .lvx-preview { max-width: 88vw; bottom: 3.2vh; padding: 6px 14px; }
  .lvx-shortcuts { padding: 18px 18px 16px; }
}
@media (max-height: 520px) {
  .lvx-layout-center { top: 46%; }
  .lvx-preview { display: none; }
  .lvx-layout-lower { bottom: 8vh; }
  .lvx-layout-lower-right { bottom: 10vh; }
  .lvx-shortcuts { max-height: 92vh; padding: 14px 20px; }
}
@media (prefers-reduced-motion: reduce) {
  .lvx-error-card, .lvx-shortcuts { animation: none; }
}

.lvx-root[data-reduced-motion="true"] .lvx-error-card,
.lvx-root[data-reduced-motion="true"] .lvx-shortcuts { animation: none; }
.lvx-root[data-reduced-motion="true"] .lvx-word {
  transition: opacity 80ms linear !important;
}
.lvx-root[data-reduced-motion="true"] .lvx-word.is-upcoming,
.lvx-root[data-reduced-motion="true"] .lvx-word.is-active,
.lvx-root[data-reduced-motion="true"] .lvx-word.is-done { transform: none !important; }
`;
