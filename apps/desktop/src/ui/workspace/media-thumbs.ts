// R41: the page side of the Media list's thumbnails. A row asks for its file's thumbnail only once it comes near the
// screen (MediaThumb.tsx); this module asks the runtime (media.thumb – made there, by the host's hidden analyzer window,
// and kept on disk) at most THUMB_CALLS at a time, shares one call per file, and keeps the answers as data: URLs in a
// small LRU so scrolling back and reopening the list costs nothing. "None yet" (a busy analyzer, a file being stored) is
// kept only NONE_KEEP_MS, then asked again; a failed call counts as none.
// Owns: that cache and the call queue. Never: decodes, scales or draws an image (the runtime makes it, the <img> shows it).

import type { MediaThumb } from '../../shared/model/media.ts';

/** How many thumbnails the page keeps (each ≤ 48 KB): a long list scrolled through once. */
export const THUMB_KEEP = 300;
/** Calls on their way at once; the runtime makes them one by one anyway. */
export const THUMB_CALLS = 3;
/** How long "no thumbnail" holds before a row asks again. */
export const NONE_KEEP_MS = 60_000;

export type ThumbFetch = (fileId: string) => Promise<MediaThumb | null>;

export interface ThumbStore {
  /** The kept answer: a data: URL, null (none for now) or undefined (not asked yet). */
  peek(fileId: string): string | null | undefined;
  /** The thumbnail as a data: URL, or null. */
  get(fileId: string): Promise<string | null>;
  /** Forgets a file (it was deleted or changed). */
  drop(fileId: string): void;
}

export function thumbUrl(thumb: MediaThumb | null): string | null {
  return thumb && (thumb.mime === 'image/jpeg' || thumb.mime === 'image/png') && thumb.dataBase64
    ? `data:${thumb.mime};base64,${thumb.dataBase64}` : null;
}

export function thumbStore(fetch: ThumbFetch, now: () => number = Date.now): ThumbStore {
  const kept = new Map<string, string>(); // insertion order = least recently used first
  const none = new Map<string, number>(); // file id → when to ask again
  const flights = new Map<string, Promise<string | null>>();
  const waiting: Array<() => void> = [];
  let running = 0;

  const slot = (): Promise<void> => {
    if (running < THUMB_CALLS) { running++; return Promise.resolve(); }
    return new Promise((resolve) => waiting.push(resolve)); // the slot passes on in release()
  };
  const release = () => {
    const next = waiting.shift();
    if (next) next(); else running--;
  };
  const keep = (fileId: string, url: string) => {
    kept.delete(fileId);
    kept.set(fileId, url);
    while (kept.size > THUMB_KEEP) kept.delete(kept.keys().next().value!);
  };

  const peek = (fileId: string): string | null | undefined => {
    const url = kept.get(fileId);
    if (url) { keep(fileId, url); return url; }
    const until = none.get(fileId);
    if (until === undefined) return undefined;
    if (until > now()) return null;
    none.delete(fileId);
    return undefined;
  };

  const get = (fileId: string): Promise<string | null> => {
    const known = peek(fileId);
    if (known !== undefined) return Promise.resolve(known);
    let flight = flights.get(fileId);
    if (!flight) {
      flight = (async () => {
        await slot();
        try {
          const url = thumbUrl(await fetch(fileId).catch(() => null));
          if (url) keep(fileId, url); else none.set(fileId, now() + NONE_KEEP_MS);
          return url;
        } finally {
          release();
          flights.delete(fileId);
        }
      })();
      flights.set(fileId, flight);
    }
    return flight;
  };

  return { peek, get, drop: (fileId) => { kept.delete(fileId); none.delete(fileId); } };
}
