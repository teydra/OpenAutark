// Subprocess boundary to the separate iPhone program. User text goes over stdin, never argv or a log.
// Owns: time, cancellation and output bounds. Never: a shell, retries of touches, or raw errors with typed text.
import { spawn } from '../../host/child-process.ts';
import { WorkforceError } from '../../shared/errors.ts';

export interface Ran { out: string; code: number | null }

/** Windows names a start it refuses (Smart App Control, a virus scanner) only as an unknown error. */
const startError = (code: string | undefined): string => code === 'ENOENT'
  ? 'The iPhone program is not in this Autark build.'
  : 'Windows did not let the iPhone program start. Smart App Control or a virus scanner blocks programs without a known signature. Nothing was sent to the iPhone.';

/** Resolves with whatever the program printed, also when it ended with an error code: its answer says why. */
export async function run(file: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv; input?: string; signal?: AbortSignal; ms?: number; late?: string }): Promise<Ran> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: options.cwd, env: options.env, shell: false, stdio: 'pipe' });
    let out = ''; let length = 0; let over = false;
    const fail = (message: string, code: 'unavailable' | 'cancelled' | 'timeout' = 'unavailable') => {
      if (over) return; over = true; child.kill(); cleanup(); reject(new WorkforceError(code, message));
    };
    const abort = () => fail('iPhone step stopped. Nothing is sent again.', 'cancelled');
    const timer = setTimeout(() => fail(options.late ?? 'The iPhone did not answer in time. Unlock it and check the cable. Look at the screen before you repeat a step: it may have arrived.', 'timeout'), options.ms ?? 45_000);
    const cleanup = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); };
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      length += Buffer.byteLength(chunk);
      if (length > 8 * 1024 * 1024) fail('The iPhone program returned too much data.'); else out += chunk;
    });
    child.stderr.resume(); // it can repeat entered text: not kept, logged or returned
    child.stdin.on('error', () => undefined);
    child.on('error', (error: NodeJS.ErrnoException) => fail(startError(error.code)));
    child.on('close', (code) => { if (over) return; over = true; cleanup(); resolve({ out, code }); });
    child.stdin.end(options.input ?? '');
  });
}
