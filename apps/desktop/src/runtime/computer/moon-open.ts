// Starts a program of this Windows PC by the name people know it by, for a Moonwalk job (moon-side.ts), and lists those names.
// Owns: the one short process of resources/computer/windows-open.ps1 and its answer. Never: looks for the window that comes up
// (moon-side.ts does), runs a command line, a path or a file, or hands a program anything.

import { WorkforceError } from '../../shared/errors.ts';
import type { Supervisor } from '../system/supervisor.ts';

/** The Start menu is read in one or two seconds, on a PC under load in more. */
const LIMIT_MS = 15_000;
const NAME_MAX = 100;
/** The names of a thousand programs. */
const ANSWER_MOST = 100_000;

export interface OpenDeps {
  supervisor: Pick<Supervisor, 'spawn'>;
  /** resources/computer/windows-open.ps1 (unpacked in a packaged app). */
  script: string;
  platform: NodeJS.Platform;
}

/** True: Windows was told to start it. False: this PC has no program of that name. Throws when Windows gave no answer: that says nothing about the program. */
export async function startProgram(deps: OpenDeps, name: string, signal?: AbortSignal): Promise<boolean> {
  const wanted = name.trim().slice(0, NAME_MAX);
  return !!wanted && (await asked(deps, { name: wanted }, signal)).opened === true;
}

/** The names of the programs this PC could start. None: it is no Windows PC. Throws as above. */
export async function programNames(deps: OpenDeps, signal?: AbortSignal): Promise<string[]> {
  const { names } = await asked(deps, { list: true }, signal);
  try {
    const list = JSON.parse(Buffer.from(String(names ?? ''), 'base64').toString('utf8')) as unknown;
    return Array.isArray(list) ? list.filter((one): one is string => typeof one === 'string') : [];
  } catch { return []; }
}

async function asked({ supervisor, script, platform }: OpenDeps, request: object, signal?: AbortSignal): Promise<{ opened?: unknown; names?: unknown }> {
  signal?.throwIfAborted();
  if (platform !== 'win32') return {};
  const lease = supervisor.spawn({
    command: 'powershell.exe',
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
      '-Request', Buffer.from(JSON.stringify(request), 'utf8').toString('base64')],
    owner: 'computer:open', kind: 'light', stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  lease.child.stdout?.on('data', (chunk: Buffer) => { stdout = `${stdout}${chunk.toString('utf8')}`.slice(-ANSWER_MOST); });
  const stop = (): void => { void lease.release(); };
  signal?.addEventListener('abort', stop, { once: true });
  const limit = setTimeout(stop, LIMIT_MS);
  (limit as { unref?: () => void }).unref?.();
  try {
    await lease.exited;
  } finally {
    clearTimeout(limit);
    signal?.removeEventListener('abort', stop);
  }
  signal?.throwIfAborted();
  let answer: { opened?: unknown; names?: unknown; message?: unknown };
  // In 1 of 26 runs on a build machine nothing came in 15 seconds, where two to five are usual (1.1.2027).
  try { answer = (JSON.parse(stdout.trim()) ?? {}) as typeof answer; } catch { throw new WorkforceError('timeout', 'Windows did not answer when asked for the program. It may still be there: try once more.'); }
  if (answer.message) throw new WorkforceError('unavailable', `Windows could not do it: ${String(answer.message)}`);
  return answer;
}
