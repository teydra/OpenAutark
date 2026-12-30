// One command on a phone whose stdin and stdout carry any bytes, such as a call's sound (calls/app/line.ts). It speaks to adb's
// server itself: adb.exe reads and writes text on Windows. There the first byte 0x1A in the sound ended the helper's stdin, so
// the AI's first sentence closed the call, and every line break in it came through as other bytes.
// It ends with its connection: closed here, the phone closes the command's stdin.
// Owns: that connection and its parts (adb's shell protocol, version 2). Never: starting the server, or choosing the phone (adb.ts).

import net from 'node:net';
import { Readable, Writable } from 'node:stream';
import { WorkforceError } from '../../shared/errors.ts';
import type { ChildLike, Lease } from '../system/supervisor.ts';
import { adbServerAt, type AdbServerAt } from './adb-exec.ts';

/** A running command and its end; a process of this PC (Lease) is one too. Its exit code is null where the connection went first. */
export type CommandPipe = Pick<Lease, 'exited' | 'releaseAfter'> & { child: Pick<ChildLike, 'stdin' | 'stdout' | 'stderr'> };

const START_MS = 10_000;
/** Each part: one byte that says which, four for the length, the bytes. */
const STDIN = 0, STDOUT = 1, STDERR = 2, EXIT = 3, CLOSE_STDIN = 4;

function part(id: number, body: Uint8Array = new Uint8Array()): Buffer {
  const head = Buffer.alloc(5);
  head[0] = id;
  head.writeUInt32LE(body.length, 1);
  return Buffer.concat([head, body]);
}

/** Resolves once the phone runs it; what adb's server refuses rejects with its words. */
export function adbPipe(serial: string, command: string, at: AdbServerAt = adbServerAt()): Promise<CommandPipe> {
  return new Promise((resolve, reject) => {
    const asks = [`host:transport:${serial}`, `shell,v2,raw:${command}`];
    const socket = net.connect(at);
    let rest: Buffer = Buffer.alloc(0);
    let code: number | null = null;

    const ask = () => { const text = Buffer.from(asks.shift()!); socket.write(Buffer.concat([Buffer.from(text.length.toString(16).padStart(4, '0')), text])); };
    const refuse = (why: string) => { reject(new WorkforceError('unavailable', `The phone could not be reached over adb: ${why}`)); socket.destroy(); };

    const read = () => { socket.resume(); };
    const stdout = new Readable({ read });
    const stderr = new Readable({ read });
    // Both wait for the socket, so `writableLength` is what has not left yet. After the end nothing fails here: `exited` says it.
    const stdin = new Writable({
      write: (bytes: Buffer, _encoding, done) => { socket.write(part(STDIN, bytes), () => done()); },
      final: (done) => { socket.write(part(CLOSE_STDIN), () => done()); },
    });
    const exited = new Promise<number | null>((gone) => {
      socket.once('close', () => {
        stdin.destroy();
        stdout.push(null);
        stderr.push(null);
        gone(code);
      });
    });
    const pipe: CommandPipe = {
      child: { stdin, stdout, stderr },
      exited,
      releaseAfter: async (graceMs) => {
        const late = setTimeout(() => socket.destroy(), graceMs);
        await exited;
        clearTimeout(late);
      },
    };

    /** The server's answer to what it was asked; true once the command runs. */
    let runs = false;
    const answered = (): boolean => {
      if (rest.length < 4) return false;
      if (rest.toString('latin1', 0, 4) !== 'OKAY') {
        if (rest.length >= 8 && rest.length >= 8 + parseInt(rest.toString('latin1', 4, 8), 16)) refuse(rest.toString('utf8', 8));
        return false;
      }
      rest = rest.subarray(4);
      if (asks.length) { ask(); return false; }
      runs = true;
      socket.setTimeout(0);
      resolve(pipe);
      return true;
    };
    socket.setNoDelay(true);
    socket.setTimeout(START_MS, () => refuse('it did not answer'));
    socket.once('connect', ask);
    socket.on('error', (error) => refuse(error.message));
    socket.once('close', () => refuse('the connection closed'));
    socket.on('data', (data: Buffer) => {
      rest = rest.length ? Buffer.concat([rest, data]) : data;
      if (!runs && !answered()) return;
      while (rest.length >= 5 && rest.length >= 5 + rest.readUInt32LE(1)) {
        const id = rest[0];
        const body = rest.subarray(5, 5 + rest.readUInt32LE(1));
        rest = rest.subarray(5 + body.length);
        if (id === EXIT) { code = body[0] ?? null; socket.destroy(); return; }
        if (id === STDOUT && !stdout.push(body)) socket.pause();
        if (id === STDERR && !stderr.push(body)) socket.pause();
      }
    });
  });
}
