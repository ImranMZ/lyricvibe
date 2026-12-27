/**
 * Kinetic renderer: Wallpaper-Engine-style word-by-word lyric animation. All motion is compositor
 * friendly (transform/opacity keyframes; static gradients; no layout thrash). The ambient glow blobs
 * live in a `pointer-events: none` wrapper behind the lyric moments.
 */
export const KINETIC_CSS = `
.lvx-kinetic {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  z-index: 0;
}
.lvx-kinetic-ambient {
  position: absolute;
  inset: -12%;
  pointer-events: none;
  z-index: 0;
}
.lvx-blob {
  position: absolute;
  display: block;
  border-radius: 50%;
  opacity: .62;
  will-change: transform, opacity;
  mix-blend-mode: screen;
  background: radial-gradient(circle at 50% 50%, var(--lvx-blob-color, rgba(255,95,210,.5)) 0%, rgba(0,0,0,0) 68%);
}
.lvx-blob-1 {
  width: 62vmax;
  height: 62vmax;
  left: -14vmax;
  top: -18vmax;
  --lvx-blob-color: rgba(255,95,210,.5);
  animation: lvx-blob-a 19s ease-in-out infinite alternate;
}
.lvx-blob-2 {
  width: 52vmax;
  height: 52vmax;
  right: -12vmax;
  top: 16vh;
  --lvx-blob-color: rgba(77,232,255,.46);
  animation: lvx-blob-b 23s ease-in-out infinite alternate;
}
.lvx-blob-3 {
  width: 46vmax;
  height: 46vmax;
  left: 24vw;
  bottom: -22vmax;
  --lvx-blob-color: rgba(124,92,255,.44);
  animation: lvx-blob-c 27s ease-in-out infinite alternate;
}
@keyframes lvx-blob-a {
  0% { transform: translate3d(0, 0, 0) scale(1); opacity: .55; }
  50% { transform: translate3d(9vw, 6vh, 0) scale(1.14); opacity: .68; }
  100% { transform: translate3d(3vw, 12vh, 0) scale(.94); opacity: .5; }
}
@keyframes lvx-blob-b {
  0% { transform: translate3d(0, 0, 0) scale(1); opacity: .5; }
  50% { transform: translate3d(-8vw, -7vh, 0) scale(1.16); opacity: .64; }
  100% { transform: translate3d(-3vw, 8vh, 0) scale(.92); opacity: .48; }
}
@keyframes lvx-blob-c {
  0% { transform: translate3d(0, 0, 0) scale(1); opacity: .45; }
  50% { transform: translate3d(6vw, -9vh, 0) scale(1.12); opacity: .6; }
  100% { transform: translate3d(-7vw, -3vh, 0) scale(.96); opacity: .44; }
}

/* Lyric moments (same layout classes as the stage renderer, layered above the ambient glow). */
.lvx-kinetic-moment {
  z-index: 2;
  --lvx-word-progress: 0;
}
.lvx-kinetic-moment .lvx-word {
  display: inline-block;
  will-change: transform, opacity;
  transition:
    opacity 180ms linear,
    transform 280ms cubic-bezier(.2, 1.35, .35, 1),
    color 180ms linear;
}
.lvx-kinetic-moment .lvx-word.is-upcoming {
  opacity: .34;
  color: var(--lvx-fg);
  transform: translateY(0.08em) scale(.97);
  -webkit-text-fill-color: currentColor;
}
.lvx-kinetic-moment .lvx-word.is-active {
  opacity: 1;
  transform: translateY(-0.03em) scale(1.08);
  color: var(--lvx-accent);
  background-image: linear-gradient(100deg, var(--lvx-accent) 0%, var(--lvx-accent2) 58%, #ffffff 100%);
  background-size: 220% 100%;
  background-position: calc((1 - var(--lvx-word-progress, 0)) * 100%) 0;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  text-shadow: 0 0 18px rgba(255,95,210,.55), 0 0 34px rgba(77,232,255,.32);
  font-style: normal;
}
.lvx-kinetic-moment .lvx-word.is-done {
  opacity: .96;
  color: var(--lvx-fg);
  transform: translateY(0) scale(1);
  -webkit-text-fill-color: currentColor;
  text-shadow: var(--lvx-shadow);
}
.lvx-kinetic-moment .lvx-layer-support .lvx-word.is-done { color: var(--lvx-support); }
.lvx-kinetic-moment .lvx-layer-tag .lvx-word.is-done { color: var(--lvx-accent2); }
.lvx-kinetic-moment .lvx-word-row { row-gap: 0.08em; }
.lvx-kinetic-moment .lvx-moment-inner {
  will-change: transform, opacity;
}
.lvx-kinetic-moment .lvx-layer-main {
  text-shadow: var(--lvx-shadow), var(--lvx-glow);
}
.lvx-kinetic-moment .lvx-layer-support {
  text-shadow: var(--lvx-shadow);
}
.lvx-kinetic-moment .lvx-wipe-bar {
  background: linear-gradient(90deg, var(--lvx-accent), var(--lvx-accent2));
  box-shadow: 0 0 16px var(--lvx-accent);
}
.lvx-kinetic-moment[dir="rtl"] .lvx-wipe-bar {
  background: linear-gradient(270deg, var(--lvx-accent), var(--lvx-accent2));
}

/* Reduced motion: keep the static composition (gradient active word, glow) and drop all motion. */
.lvx-root[data-reduced-motion="true"] .lvx-blob {
  animation: none !important;
  opacity: .45;
}
.lvx-root[data-reduced-motion="true"] .lvx-kinetic-moment .lvx-word {
  transition: opacity 80ms linear !important;
}
.lvx-root[data-reduced-motion="true"] .lvx-kinetic-moment .lvx-word.is-upcoming,
.lvx-root[data-reduced-motion="true"] .lvx-kinetic-moment .lvx-word.is-active,
.lvx-root[data-reduced-motion="true"] .lvx-kinetic-moment .lvx-word.is-done {
  transform: none !important;
}
@media (prefers-reduced-motion: reduce) {
  .lvx-blob { animation: none !important; }
}
`;
