// Runs one adb command as a supervised, short-lived lease and collects its output (bounded).
// Owns: the exec shape AdbPhone uses (tests inject a fake AdbExec instead), the output cap, waiting for the pipe to drain
// after the exit event, where adb's server listens and whether there is one (whether it is well: adb-server.ts).
// Never: runs through a shell, or keeps adb's server process as a lease (it forks itself).

import net from 'node:net';
import type { Supervisor } from '../system/supervisor.ts';
import { WorkforceError } from '../../shared/errors.ts';

export interface ExecResult { code: number | null; stdout: Uint8Array; stderr: string }
/** `stdin`: what the command reads; none: it reads nothing. `signal` ends it early (adb-repair.ts, when the server hangs). */
export interface ExecOptions { timeoutMs: number; maxBytes: number; stdin?: string; signal?: AbortSignal }
export type AdbExec = (command: string, args: string[], options: ExecOptions) => Promise<ExecResult>;

/** adb's word for a socket that is a file. On a phone every app reaches 127.0.0.1, so adb gets files there (adb-here.ts). */
export const SOCKET_FILE = 'localfilesystem:';

export type AdbServerAt = { path: string } | { host: string; port: number };

/** Where adb's own commands look for the server: its port, on a phone its file. */
export function adbServerAt(env: NodeJS.ProcessEnv = process.env): AdbServerAt {
  const socket = env.ADB_SERVER_SOCKET;
  if (socket?.startsWith(SOCKET_FILE)) return { path: socket.slice(SOCKET_FILE.length) };
  return { host: '127.0.0.1', port: Number(env.ANDROID_ADB_SERVER_PORT) || 5037 };
}

/** Whether there is a server here already; the first adb command would start one. It may hang all the same: the command that
 *  meets that repairs it (adb-repair.ts). */
export function adbServerRuns(port?: number, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port === undefined ? adbServerAt(env) : { host: '127.0.0.1', port });
    const end = (runs: boolean) => { socket.destroy(); resolve(runs); };
    socket.setTimeout(1000, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}

/** The default AdbExec: `command args…` without a shell, killed after `timeoutMs` idle. */
export function spawnAdb(supervisor: Pick<Supervisor, 'spawn'> | undefined, command: string, args: string[], options: ExecOptions): Promise<ExecResult> {
  if (!supervisor) throw new WorkforceError('unavailable', 'Phone control is not set up in this runtime.');
  return new Promise<ExecResult>((resolve, reject) => {
    // Ended from here: on Windows it leaves with code 1 then, as after a failure of its own.
    let ended = false;
    const lease = supervisor.spawn({ command, args, owner: 'adb', kind: 'light', stdio: [options.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], idleMs: options.timeoutMs, onIdle: () => { ended = true; }, leavesServer: true });
    const stop = () => { ended = true; void lease.release(); };
    if (options.signal?.aborted) stop();
    options.signal?.addEventListener('abort', stop, { once: true });
    lease.child.stdin?.on('error', () => undefined); // adb went before it read everything: its exit code says why
    if (options.stdin !== undefined) lease.child.stdin?.end(options.stdin);
    const chunks: Buffer[] = [];
    let size = 0;
    let stderr = '';
    let overflow = false;
    lease.child.stdout?.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > options.maxBytes) { overflow = true; void lease.release(); return; }
      chunks.push(chunk);
    });
    lease.child.stderr?.on('data', (chunk: Buffer) => { stderr = `${stderr}${chunk.toString('utf8')}`.slice(-4000); });
    lease.child.once('error', (error) => reject(new WorkforceError('unavailable', 'adb could not be started.', { cause: error })));
    // 'exit' can come before the last stdout chunks were read (multi-MB screencaps): wait for
    // the pipe to end – bounded, because a forked adb server may keep the pipe open.
    const stdout = lease.child.stdout;
    const drained = stdout
      ? new Promise<void>((done) => { stdout.once('end', done); stdout.once('close', done); stdout.once('error', () => done()); })
      : Promise.resolve();
    void lease.exited.then(async (left) => {
      options.signal?.removeEventListener('abort', stop);
      const code = ended ? null : left;
      let grace: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([drained, new Promise<void>((done) => { grace = setTimeout(done, 2000); (grace as { unref?: () => void }).unref?.(); })]);
      clearTimeout(grace);
      if (overflow) { reject(new WorkforceError('conflict', 'The phone returned too much data.')); return; }
      if (code === null && !chunks.length) { reject(new WorkforceError('timeout', 'The phone did not answer in time.')); return; }
      resolve({ code, stdout: new Uint8Array(Buffer.concat(chunks)), stderr });
    });
  });
}
