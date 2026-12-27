import type { PopupRequest, PopupResponse } from '../core/messaging';

/** Typed request/response helper for the background RPC used by the options page. */
export async function rpc(req: PopupRequest): Promise<PopupResponse> {
  try {
    const res = (await chrome.runtime.sendMessage(req)) as unknown;
    if (res && typeof res === 'object' && typeof (res as PopupResponse).ok === 'boolean') {
      return res as PopupResponse;
    }
    return { ok: false, error: 'No response from the Kinetic Lyrics background worker.' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Could not reach the Kinetic Lyrics background worker.' };
  }
}

export function formatOffset(ms: number): string {
  const rounded = Math.round(ms);
  if (rounded === 0) return '0 ms';
  return `${rounded > 0 ? '+' : ''}${rounded} ms`;
}

export function splitTrackKey(trackKey: string): { primary: string; secondary: string } {
  const sep = trackKey.indexOf('|');
  if (sep < 0) return { primary: trackKey.replace(/[-_]+/g, ' ').trim() || trackKey, secondary: '' };
  const artist = trackKey.slice(0, sep).replace(/[-_]+/g, ' ').trim();
  const title = trackKey.slice(sep + 1).replace(/[-_]+/g, ' ').trim();
  return { primary: title || trackKey, secondary: artist };
}
