// How the files a phone keeps lie in its storage: three rows each and one for all of them, and how a slow or damaged storage is read.
//   'file:<id>'        the bytes (a Blob: a handle, its bytes stay on the disk until they are used),
//   'file-facts:<id>'  a few numbers – size, last use, the chat lines that name it. A start reads only these,
//   'file-ref:<id>'    what files.get said of it (name, kind, size), so it opens without asking a PC,
//   'file-ahead'       how much file-lines.ts fetched ahead today.
// Owns: these names and shapes, the longest wait for an answer, taking stored bytes into the page.
// Never: writes, decides what is kept or goes, or remembers anything (kept-files.ts).

export const BYTES = 'file:';
export const FACTS = 'file-facts:';
export const REF = 'file-ref:';
export const AHEAD = 'file-ahead';
/** The rows of one file. */
export const keysOf = (id: string): string[] => [BYTES + id, FACTS + id, REF + id];

export interface Facts {
  bytes: number;
  picture: boolean;
  /** Last shown, played, opened or sent (epoch ms, to the hour). */
  at: number;
  /** The chat lines that name it: line id → chat id (none: it was not seen in a chat). */
  lines?: Record<string, string>;
  /** A light copy of a video: the id of the video it is played for. The chat lines name that one, and the ref row is its. */
  of?: string;
}

export const usable = (value: unknown): value is Facts => {
  const row = value as Partial<Facts> | null;
  return typeof row === 'object' && row !== null && typeof row.bytes === 'number' && row.bytes > 0 && typeof row.at === 'number' && typeof row.picture === 'boolean';
};

/** How much was fetched ahead from `since` on. */
export interface Ahead { since: number; files: number; bytes: number }

/** Storage that has not answered by then counts as empty for this ask: the file comes from the PC. */
const READ_WAIT_MS = 2_000;
export const SILENT = Symbol('the storage does not answer');
export function within<T>(ask: Promise<T>, ms = READ_WAIT_MS): Promise<T | typeof SILENT> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(SILENT), ms);
    const done = (value: T | typeof SILENT) => { clearTimeout(timer); resolve(value); };
    ask.then(done, () => done(SILENT));
  });
}

/** Up to this size the bytes are taken into the page when they are asked for: nothing half read is handed out, and an iPhone's
 *  page can lose the file behind a stored Blob while it shows it. A bigger one stays a handle, only its first byte is tried. */
const TAKE_WHOLE = 8 * 1024 * 1024;

/** A stored Blob as it can be shown, or undefined: its bytes are lost. */
export async function readable(blob: Blob): Promise<Blob | undefined> {
  try {
    const bytes = await (blob.size <= TAKE_WHOLE ? blob : blob.slice(0, 1)).arrayBuffer();
    if (blob.size > TAKE_WHOLE) return bytes.byteLength === 1 ? blob : undefined;
    return bytes.byteLength === blob.size ? new Blob([bytes], { type: blob.type }) : undefined;
  } catch {
    return undefined;
  }
}
