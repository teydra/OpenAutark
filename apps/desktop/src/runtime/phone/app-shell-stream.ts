// One ADB byte stream through the Autark app on a phone (2.1.145): what this PC's adb writes into its socket goes to the helper on the
// phone in numbered 'write' calls, one after another, and what the helper says comes back in numbered 'read' calls, a few of which always
// wait there, so a long way does not stall small packets (the contract: shared/api/methods-phone.ts, op 'shell').
// Nothing is sent twice: any failed call ends the stream, adb then sees the device go, and the next step opens a new one.
// Owns: the order of the bytes, the back-pressure both ways, the stream's end. Never: opens the stream or a port, or knows whose phone it
// is (app-shell.ts).

import type { Duplex } from 'node:stream';
import { WorkforceError } from '../../shared/errors.ts';

/** One 'shell' call to the phone; `waitMs` is how long its answer may take. */
export type ShellCall = (args: Record<string, unknown>, waitMs: number) => Promise<unknown>;

/** The most raw bytes in one call: as base64 far below the link's frame limit (shared/link/channel.ts), and the size of adb's own packets. */
export const SHELL_CHUNK = 256 * 1024;
/** Reads waiting on the phone at once. */
export const SHELL_READS = 4;
/** An empty read is answered after this long. */
const READ_MS = 50_000;
/** What a call may take on its way besides. */
const WAY_MS = 20_000;
const WRITE_MS = 60_000;
/** An adb packet's head: its command stands at byte 0 and inverted at 20, the length of what follows it at 12. */
const HEAD = 24;
const headWithMore = (data: Buffer): boolean => data.length === HEAD && data.readInt32LE(0) === ~data.readInt32LE(20) && data.readUInt32LE(12) > 0;

export interface ShellPipe {
  call: ShellCall;
  stream: string;
  socket: Duplex;
  /** The most the phone takes in one write. */
  maxData: number;
  /** Raw bytes that went one way or the other. */
  moved(bytes: number): void;
  /** The stream is over, told once; `error`: what failed (undefined: one side closed it). */
  ended(error?: unknown): void;
}

/** Carries the bytes until one side ends; the returned function ends it from here. */
export function pipeShell({ call, stream, socket, maxData, moved, ended }: ShellPipe): () => void {
  let over = false;
  const end = (error?: unknown): void => {
    if (over) return;
    over = true;
    socket.destroy();
    call({ do: 'close', stream }, WAY_MS).catch(() => undefined); // gone already, or the link is: then the phone ends it itself
    ended(error);
  };

  let queue: Buffer[] = [];
  let queued = 0;
  let writes = 0;
  let writing = false;
  /** adb writes a packet's head by itself; alone it would cost a way of its own. */
  const headOnly = (): boolean => queue.length === 1 && headWithMore(queue[0]);
  async function write(): Promise<void> {
    if (writing) return;
    writing = true;
    try {
      while (queued && !over && !headOnly()) {
        const all = queue.length === 1 ? queue[0] : Buffer.concat(queue);
        const data = all.subarray(0, maxData);
        queue = data.length < all.length ? [all.subarray(data.length)] : [];
        queued = all.length - data.length;
        if (queued < maxData) socket.resume();
        moved(data.length);
        if (over) return;
        await call({ do: 'write', stream, seq: writes++, data: data.toString('base64') }, WRITE_MS);
      }
    } catch (error) { end(error); } finally { writing = false; }
  }
  socket.on('data', (data: Buffer) => {
    if (over) return;
    queue.push(data);
    queued += data.length;
    if (queued >= maxData) socket.pause();
    void write();
  });
  socket.on('error', () => end());
  socket.on('close', () => end());

  let asked = 0;
  let next = 0;
  let full = false;
  const answers = new Map<number, { data?: unknown; end?: unknown }>();
  function read(): void {
    while (!over && !full && asked - next < SHELL_READS) {
      const seq = asked++;
      call({ do: 'read', stream, seq, waitMs: READ_MS }, READ_MS + WAY_MS).then((answer) => { answers.set(seq, (answer ?? {}) as { data?: unknown }); hand(); }, end);
    }
  }
  /** Hands on what has come, in the order it was asked for. */
  function hand(): void {
    for (let answer = answers.get(next); answer && !over; answer = answers.get(next)) {
      answers.delete(next++);
      if (typeof answer.data === 'string' && answer.data) {
        const data = Buffer.from(answer.data, 'base64');
        moved(data.length);
        if (!over && !socket.write(data) && !full) { full = true; socket.once('drain', () => { full = false; read(); }); }
      } else if (answer.end !== true && answer.data !== '') { end(new WorkforceError('conflict', 'The phone gave an answer this PC does not know.')); return; }
      if (answer.end === true) { socket.end(() => end()); return; }
    }
    read();
  }
  read();
  return () => end();
}
