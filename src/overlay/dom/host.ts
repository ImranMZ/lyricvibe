import { DEFAULT_THEME } from '../../core/themes';
import { installStyles } from './sheet';

export interface OverlayShell {
  host: HTMLDivElement;
  shadow: ShadowRoot;
  root: HTMLDivElement;
  scrim: HTMLDivElement;
  stage: HTMLDivElement;
  errors: HTMLDivElement;
  preview: HTMLDivElement;
  progress: HTMLDivElement;
  progressFill: HTMLDivElement;
  dispose: () => void;
}

/**
 * Create the overlay host + open shadow root and mount the persistent shell elements.
 * Everything interactive lives inside the shadow root; the host itself is click-through.
 */
export function createOverlayShell(css: string): OverlayShell {
  // Drop any orphaned host left by a previous script instance so a document never has two.
  for (const stale of Array.from(document.querySelectorAll('#lvx-host'))) stale.remove();

  const host = document.createElement('div');
  host.id = 'lvx-host';
  host.style.cssText = [
    'all: initial',
    'position: fixed !important',
    'inset: 0 !important',
    'width: 100vw',
    'height: 100vh',
    'display: block !important',
    'pointer-events: none !important',
    'z-index: 2147483647 !important',
    'contain: layout style',
  ].join('; ');

  const shadow = host.attachShadow({ mode: 'open' });
  const removeStyles = installStyles(shadow, css);

  const root = document.createElement('div');
  root.className = 'lvx-root';
  root.setAttribute('data-theme', DEFAULT_THEME);
  root.setAttribute('data-renderer', 'kinetic');
  root.setAttribute('data-see-through', 'false');
  root.setAttribute('data-reduced-motion', 'false');

  const scrim = document.createElement('div');
  scrim.className = 'lvx-scrim';
  scrim.setAttribute('aria-hidden', 'true');

  const stage = document.createElement('div');
  stage.className = 'lvx-stage';
  stage.setAttribute('aria-live', 'off');

  const errors = document.createElement('div');
  errors.className = 'lvx-errors';

  const preview = document.createElement('div');
  preview.className = 'lvx-preview';
  preview.setAttribute('aria-hidden', 'true');
  preview.hidden = true;

  const progress = document.createElement('div');
  progress.className = 'lvx-progress';
  progress.setAttribute('aria-hidden', 'true');
  progress.hidden = true;
  const progressFill = document.createElement('div');
  progressFill.className = 'lvx-progress-fill';
  progress.appendChild(progressFill);

  root.append(scrim, stage, errors, preview, progress);
  shadow.appendChild(root);
  (document.documentElement ?? document.body).appendChild(host);

  return {
    host,
    shadow,
    root,
    scrim,
    stage,
    errors,
    preview,
    progress,
    progressFill,
    dispose: () => {
      removeStyles();
      host.remove();
    },
  };
}
