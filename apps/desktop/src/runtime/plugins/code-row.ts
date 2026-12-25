// What is known of one plugin's code while Autark runs, the wait until nothing about it is on the way, and the count of changes
// that came right after its starts.
// Code that writes a script into its own folder at every start would start itself anew for ever in Trust AI. So changes right
// after a start are counted: from the third in a row the next start waits until the folder is still, which gives an author who
// saves often the last version; after the fifth it is off until its code changes. A timer's later write counts as an author's.
// Owns: the shape of a row, that wait and that count, and the names of the calls it makes. Never: starts or ends a process, or decides who may run (code.ts).

import { WorkforceError } from '../../shared/errors.ts';
import type { RpcConnection } from '../rpc/connection.ts';
import { afterStarts, type CodeFiles } from './fingerprint.ts';
import type { PluginProcess } from './host/process.ts';
import { isRecord, type Offers } from './host/protocol.ts';

const MAX_CALLS = 60;
/** A change this soon after a start may be the code's own writing. */
const SOON_MS = 3000;
/** After 3 and 4 of them in a row: so long without one before the next start. */
export const STILL_MS: Readonly<Record<number, number>> = { 3: 3000, 4: 8000 };
const MAX_SOON = 5;

export interface Row {
  id: string;
  dir: string;
  /** Counted up by everything that happens; `done`: the row was looked at up to there. */
  seen: number;
  done: number;
  timer?: NodeJS.Timeout;
  work?: Promise<void>;
  waiting: Array<() => void>;
  files?: CodeFiles;
  /** The files as the yes was to them, only to name what changed since. */
  allowed?: CodeFiles;
  process?: PluginProcess;
  /** When the process came up or broke, and when the first change since the last look was seen. */
  upAt?: number;
  seenAt: number;
  /** Changes in a row that came right after a start; `loop`: too many, off while `run` stays the same. */
  soon: number;
  loop?: { run: string | undefined; problem: string };
  offers?: Offers;
  /** `mark` when it broke for good: any other one is a new try. */
  brokeAt?: string;
  /** Its files were not as they have to be at a start: that process does not go on, whatever lies there now. */
  again?: true;
  /** The last look failed; it is said once in the log. */
  unread?: true;
  calls: Set<string>;
  removing?: true;
}

export const newRow = (id: string, dir: string): Row => ({ id, dir, seen: 0, done: 0, seenAt: 0, soon: 0, waiting: [], calls: new Set() });

/** Its code is another one than at the last start: was that right after it, and too often? */
export function changedAgain(row: Row, files: CodeFiles): void {
  const soon = row.upAt === undefined || row.seenAt - row.upAt < SOON_MS;
  row.soon = soon ? row.soon + 1 : 0;
  if (row.soon >= MAX_SOON) row.loop = { run: files.run, problem: afterStarts(MAX_SOON, row.files, files) };
}

/** The count begins anew. */
export function fresh(row: Row): void {
  row.soon = 0;
  row.loop = undefined;
}

/** Until nothing about it is on the way any more, or all of it is closed. */
export async function settled(row: Row, closed: () => boolean, signal?: AbortSignal, ms?: number): Promise<void> {
  const end = ms === undefined ? undefined : Date.now() + ms;
  while (!closed() && (row.work || row.done !== row.seen)) {
    const left = end === undefined ? undefined : end - Date.now();
    if (left !== undefined && left <= 0) throw new WorkforceError('timeout', `The plugin "${row.id}" is being changed just now. Try again in a moment.`);
    await new Promise<void>((resolve, reject) => {
      const timer = left === undefined ? undefined : setTimeout(resolve, left);
      const aborted = (): void => { clearTimeout(timer); reject(signal!.reason); };
      if (signal?.aborted) { aborted(); return; }
      signal?.addEventListener('abort', aborted, { once: true });
      row.waiting.push(() => { clearTimeout(timer); signal?.removeEventListener('abort', aborted); resolve(); });
    });
  }
}

/** Those who wait look again. */
export function wake(row: Row): void {
  for (const go of row.waiting.splice(0)) go();
}

/** The names of the calls it makes; information for the person, not a limit. */
export function noted(connection: RpcConnection, calls: Set<string>, changed: () => void): RpcConnection {
  return {
    ...connection,
    onMessage: (listener) => connection.onMessage((frame: unknown) => {
      const method = isRecord(frame) && typeof frame.method === 'string' ? frame.method.slice(0, 80) : '';
      if (method && !calls.has(method) && calls.size < MAX_CALLS) { calls.add(method); changed(); }
      listener(frame as never);
    }),
  };
}
