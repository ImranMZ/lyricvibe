import type { StorageAreaLike } from '../../src/core/storage';

/** In-memory StorageAreaLike for unit tests. Keeps objects by reference like Chrome storage. */
export function memoryArea(initial: Record<string, unknown> = {}): StorageAreaLike & {
  data: Record<string, unknown>;
  setCalls: Array<Record<string, unknown>>;
} {
  const data: Record<string, unknown> = { ...initial };
  const setCalls: Array<Record<string, unknown>> = [];
  return {
    data,
    setCalls,
    async get(keys?: string | string[] | Record<string, unknown> | null) {
      if (keys === null || keys === undefined) return { ...data };
      if (typeof keys === 'string') return keys in data ? { [keys]: data[keys] } : {};
      if (Array.isArray(keys)) {
        const out: Record<string, unknown> = {};
        for (const k of keys) if (k in data) out[k] = data[k];
        return out;
      }
      const out: Record<string, unknown> = {};
      for (const [k, def] of Object.entries(keys)) out[k] = k in data ? data[k] : def;
      return out;
    },
    async set(items: Record<string, unknown>) {
      setCalls.push(items);
      Object.assign(data, items);
    },
    async remove(keys: string | string[]) {
      for (const k of Array.isArray(keys) ? keys : [keys]) delete data[k];
    },
  };
}

/** Fake media element for clock tests. */
export function fakeMedia(initial: Partial<{
  currentTime: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  playbackRate: number;
  readyState: number;
  isConnected: boolean;
}> = {}) {
  const handlers = new Map<string, Set<EventListener>>();
  const el = {
    currentTime: initial.currentTime ?? 0,
    duration: initial.duration ?? 200,
    paused: initial.paused ?? false,
    ended: initial.ended ?? false,
    playbackRate: initial.playbackRate ?? 1,
    readyState: initial.readyState ?? 4,
    isConnected: initial.isConnected ?? true,
    videoWidth: 1,
    addEventListener(type: string, fn: EventListener) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: EventListener) {
      handlers.get(type)?.delete(fn);
    },
    listenerCount(type: string): number {
      return handlers.get(type)?.size ?? 0;
    },
    dispatch(type: string) {
      for (const fn of Array.from(handlers.get(type) ?? [])) fn({ type } as Event);
    },
  };
  return el;
}

/** Controllable clock for tests. */
export function clockNow(start = 1000): { now: () => number; advance: (ms: number) => void; set: (ms: number) => void } {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
    set: (ms: number) => {
      t = ms;
    },
  };
}
