import { getSettings, onSettingsChanged, saveSettings, type Settings } from '../core/storage';

export function loadOverlaySettings(): Promise<Settings> {
  return getSettings();
}

export function subscribeOverlaySettings(cb: (settings: Settings) => void): () => void {
  return onSettingsChanged(cb);
}

export function patchOverlaySettings(patch: Partial<Settings>): Promise<Settings> {
  return saveSettings(patch);
}
