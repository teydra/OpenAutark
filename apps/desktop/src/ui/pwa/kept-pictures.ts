// The profile pictures and logos this device has shown (IndexedDB `picture:<file id>`, pwa/idb.ts): a start without a PC
// draws them at once instead of initials (Stanislaus 22.12.2026). A file id is the sha256 of its bytes, so a kept picture is
// never out of date: a changed picture has another id, and the old one is dropped (dropGonePictures) or ages out.
// All rows are read in one step at the first picture (a blob is a handle, its bytes stay on the disk).
// Bounded: PICTURE_MAX each, PICTURES_KEEP bytes together (the longest not drawn go first), PICTURE_AGE_MS without a draw.
// Owns: those rows, their limits, forgetting them when this device was removed (4403, device-copy.ts). Never: loads from a
// PC, keeps a chat's attachments, or fails a caller – storage that is blocked, full or silent keeps nothing.

import { idbDelete, idbEntries, idbSet, idbSweep } from './idb.ts';
import { holdsCopies } from './pairing.ts';

const PREFIX = 'picture:';
/** A bigger one is not kept (the profile's own upload is far smaller). */
export const PICTURE_MAX = 4 * 1024 * 1024;
export const PICTURES_KEEP = 48 * 1024 * 1024;
export const PICTURE_AGE_MS = 90 * 24 * 60 * 60 * 1000;
/** A drawn picture's time is written again at most once a day. */
const DRAWN_EVERY_MS = 24 * 60 * 60 * 1000;
/** Storage that has not answered by then counts as empty: the picture comes from the PC. */
const READ_WAIT_MS = 2_000;

interface KeptPicture { blob: Blob; at: number }
/** The storage underneath (IndexedDB in the page, a map in tests). */
export interface PictureStore {
  all(): Promise<Array<[string, unknown]>>;
  put(id: string, value: KeptPicture): Promise<void>;
  drop(id: string): Promise<void>;
  clear(): Promise<void>;
}

const idbStore: PictureStore = {
  all: async () => (await idbEntries(PREFIX)).map(([key, value]) => [key.slice(PREFIX.length), value]),
  put: (id, value) => idbSet(PREFIX + id, value),
  drop: (id) => idbDelete(PREFIX + id),
  clear: () => idbSweep(PREFIX, holdsCopies),
};

let store = idbStore;
let rows: Promise<Map<string, KeptPicture>> | undefined;

const usable = (value: unknown): value is KeptPicture => {
  const row = value as Partial<KeptPicture> | null;
  return typeof row === 'object' && row !== null && row.blob instanceof Blob && row.blob.size > 0 && typeof row.at === 'number';
};

function read(): Promise<Map<string, KeptPicture>> {
  rows ??= new Promise((resolve) => {
    const timer = setTimeout(() => resolve(new Map()), READ_WAIT_MS);
    const done = (all: Array<[string, unknown]>) => {
      clearTimeout(timer);
      resolve(new Map(all.filter((row): row is [string, KeptPicture] => usable(row[1]))));
    };
    store.all().then(done, () => done([]));
  });
  return rows;
}

const put = (map: Map<string, KeptPicture>, id: string, row: KeptPicture) => { map.set(id, row); void store.put(id, row).catch(() => undefined); };
const drop = (map: Map<string, KeptPicture>, id: string) => { map.delete(id); void store.drop(id).catch(() => undefined); };

/** The picture this device kept, or undefined. A draw keeps it from ageing out. */
export async function keptPicture(id: string, now = Date.now()): Promise<Blob | undefined> {
  const map = await read();
  const row = map.get(id);
  if (row && now - row.at > DRAWN_EVERY_MS) put(map, id, { blob: row.blob, at: now });
  return row?.blob;
}

/** Keeps a picture that was just loaded and makes room for it. */
export async function keepPicture(id: string, blob: Blob, now = Date.now()): Promise<void> {
  if (!blob.size || blob.size > PICTURE_MAX) return;
  const map = await read();
  if (map.has(id)) return;
  put(map, id, { blob, at: now });
  let bytes = 0;
  for (const [other, row] of [...map].sort((a, b) => b[1].at - a[1].at)) {
    bytes += row.blob.size;
    if (other !== id && (bytes > PICTURES_KEEP || now - row.at > PICTURE_AGE_MS)) drop(map, other);
  }
}

/** The pictures `before` named and `now` no longer does (removed or replaced): they leave this device. */
export async function dropGonePictures(before: Iterable<string>, now: ReadonlySet<string>): Promise<void> {
  const map = await read();
  for (const id of before) if (!now.has(id) && map.has(id)) drop(map, id);
}

/** Everything goes (this device was removed from its company). */
export async function forgetPictures(): Promise<void> {
  rows = Promise.resolve(new Map());
  await store.clear();
}

/** Tests only: another storage, read afresh (a new start of the app). */
export function usePictureStore(next: PictureStore = idbStore): void {
  store = next;
  rows = undefined;
}
