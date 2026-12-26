export type Platform = 'spotify' | 'ytmusic' | 'youtube' | 'soundcloud' | 'generic';

export function detectPlatform(url: string): Platform {
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return 'generic';
  }
  if (host === 'open.spotify.com' || host.endsWith('.spotify.com')) return 'spotify';
  if (host === 'music.youtube.com') return 'ytmusic';
  if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com') return 'youtube';
  if (host === 'soundcloud.com' || host.endsWith('.soundcloud.com')) return 'soundcloud';
  return 'generic';
}

/** Per-platform track-change debounce (ms). */
export function platformDebounceMs(platform: Platform): number {
  switch (platform) {
    case 'spotify':
      return 150;
    case 'ytmusic':
      return 250;
    case 'youtube':
      return 200;
    case 'soundcloud':
      return 100;
    default:
      return 100;
  }
}
