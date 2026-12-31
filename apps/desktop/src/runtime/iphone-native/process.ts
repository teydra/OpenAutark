// Subprocess boundary to the separately installed helper. User text goes over stdin, never argv or a log.
// Owns: time, cancellation and output bounds. Never: a shell, retries of touches, or raw errors with typed text.
import { spawn } from 'node:child_process';
import { WorkforceError } from '../../shared/errors.ts';

export async function run(file: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv; input?: string; signal?: AbortSignal; ms?: number }): Promise<string> {
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd: options.cwd, env: options.env, windowsHide: true, shell: false, stdio: 'pipe' });
    let out = ''; let length = 0; let over = false;
    const fail = (message: string) => { if (over) return; over = true; child.kill(); cleanup(); reject(new WorkforceError('unavailable', message)); };
    const abort = () => fail('iPhone step stopped. No input is retried.');
    const timer = setTimeout(() => fail('The iPhone did not answer in time. Unlock it, reconnect the cable and check again. No input is retried.'), options.ms ?? 30_000);
    const cleanup = () => { clearTimeout(timer); options.signal?.removeEventListener('abort', abort); };
    options.signal?.addEventListener('abort', abort, { once: true });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => { length += Buffer.byteLength(chunk); if (length > 4 * 1024 * 1024) fail('The iPhone helper returned too much data.'); else out += chunk; });
    // A helper error can repeat the entered text. Do not keep, log or return stderr.
    child.stderr.resume();
    child.stdin.on('error', () => undefined);
    child.on('error', () => fail('The iPhone helper could not start. Set it up again in Settings → Devices.'));
    child.on('close', (code) => {
      if (over) return; over = true; cleanup();
      if (code !== 0) reject(new WorkforceError('unavailable', 'The iPhone helper could not complete this step. Check the cable, unlock the phone and check Developer Mode. Camera or microphone use can prevent keyboard input. Nothing is retried.'));
      else resolve(out);
    });
    if (options.signal?.aborted) abort();
    child.stdin.end(options.input ?? '');
  });
}

// This is our stdlib-only launcher, not code copied from the GPL helper. It starts that program's CLI.
export const LAUNCH = 'import json,sys,runpy;sys.argv=["pymobiledevice3",*json.load(sys.stdin)];runpy.run_module("pymobiledevice3",run_name="__main__")';
