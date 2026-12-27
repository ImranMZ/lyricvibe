/** Teleprompter rail styles for the FLOW renderer. */
export const FLOW_CSS = `
.lvx-flow {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  --lvx-flow-step: 9.6vh;
  --lvx-flow-width: 84vw;
}
.lvx-flow::before {
  content: "";
  position: absolute;
  inset: 0;
  background:
    linear-gradient(180deg, rgba(5, 8, 16, .55) 0%, transparent 22%, transparent 78%, rgba(5, 8, 16, .6) 100%);
  pointer-events: none;
  z-index: 6;
}
.lvx-flow-slot {
  position: absolute;
  left: 50%;
  top: 50%;
  width: min(var(--lvx-flow-width), 1180px);
  transform:
    translate(-50%, -50%)
    translateY(calc(var(--pos, 0) * var(--lvx-flow-step)))
    scale(var(--lvx-flow-scale, 1));
  opacity: var(--lvx-flow-opacity, 0);
  transition:
    transform 620ms cubic-bezier(.22, 1, .36, 1),
    opacity 480ms ease;
  will-change: transform, opacity;
  pointer-events: none;
}
.lvx-flow-slot[data-pos="0"] { --lvx-flow-scale: 1; --lvx-flow-opacity: 1; z-index: 4; }
.lvx-flow-slot[data-pos="-1"],
.lvx-flow-slot[data-pos="1"] { --lvx-flow-scale: .86; --lvx-flow-opacity: .46; z-index: 3; }
.lvx-flow-slot[data-pos="-2"],
.lvx-flow-slot[data-pos="2"] { --lvx-flow-scale: .74; --lvx-flow-opacity: .17; z-index: 2; }
.lvx-flow-slot[data-pos="-3"],
.lvx-flow-slot[data-pos="3"] { --lvx-flow-scale: .68; --lvx-flow-opacity: 0; z-index: 1; }
.lvx-flow.is-snap .lvx-flow-slot { transition: none !important; }

.lvx-flow-line {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: var(--lvx-layer-gap);
  width: 100%;
  opacity: .9;
}
.lvx-flow .lvx-wipe-bar {
  position: absolute;
  inset-inline: 20%;
  bottom: -8px;
  top: auto;
  width: auto;
  height: 2px;
  opacity: .8;
  transform-origin: left center;
  transform: scaleX(var(--lvx-wipe, 0));
}
.lvx-flow-slot[dir="rtl"] .lvx-wipe-bar {
  transform-origin: right center;
  background: linear-gradient(270deg, var(--lvx-accent2), var(--lvx-accent));
}

/* RTL lyrics inside the rail: tall Nastaliq line boxes, no tracking or uppercasing. */
.lvx-flow-slot .lvx-layer[dir="rtl"],
.lvx-flow-slot .lvx-layer[dir="rtl"] .lvx-word {
  font-family: var(--lvx-font-rtl);
  font-weight: 700;
  text-transform: none;
  letter-spacing: 0;
  line-height: var(--lvx-line-height-rtl);
  font-style: normal;
}
.lvx-flow-slot .lvx-layer[dir="rtl"] .lvx-word-row {
  column-gap: 0.16em;
}
.lvx-flow-slot:not([data-pos="0"]) .lvx-wipe-bar { opacity: 0; }
.lvx-flow-slot[data-pos="0"] .lvx-flow-line { opacity: 1; }
.lvx-flow-slot .lvx-word-row {
  justify-content: center;
  column-gap: 0.22em;
}
.lvx-flow-slot .lvx-layer {
  align-items: center;
  text-align: center;
  font-family: var(--lvx-font);
}
.lvx-flow-slot .lvx-layer-main {
  color: var(--lvx-fg);
  text-shadow: var(--lvx-shadow);
  font-weight: var(--lvx-font-weight);
  letter-spacing: var(--lvx-letter-spacing);
  line-height: 1.14;
}
.lvx-flow-slot .lvx-layer-support {
  color: var(--lvx-support);
  opacity: .72;
  font-weight: 500;
  letter-spacing: -0.005em;
  line-height: 1.2;
  text-shadow: 0 2px 12px rgba(0,0,0,.55);
}
.lvx-flow-slot[data-pos="0"] .lvx-word.is-active {
  color: var(--lvx-accent);
  text-shadow: 0 0 22px rgba(253, 230, 138, .35), 0 2px 14px rgba(0,0,0,.6);
}
.lvx-flow-slot[data-pos="0"] .lvx-word.is-done { color: var(--lvx-fg); }
.lvx-flow-slot[data-pos="0"] .lvx-word.is-upcoming { color: var(--lvx-fg); opacity: .42; }
.lvx-flow-slot:not([data-pos="0"]) .lvx-word {
  opacity: .78;
  color: var(--lvx-fg);
  transform: none !important;
}

@media (max-width: 760px) {
  .lvx-flow { --lvx-flow-step: 8.4vh; --lvx-flow-width: 90vw; }
}
@media (max-height: 540px) {
  .lvx-flow { --lvx-flow-step: 9vh; --lvx-flow-width: 88vw; }
  .lvx-flow-slot[data-pos="-2"],
  .lvx-flow-slot[data-pos="2"] { --lvx-flow-opacity: .08; }
}

.lvx-root[data-reduced-motion="true"] .lvx-flow-slot {
  transition: none !important;
}
`;
