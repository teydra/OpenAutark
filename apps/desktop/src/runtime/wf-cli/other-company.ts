// A company's wf and another company folder of this PC: an agent's `wf --data <folder>` that names one is first checked
// against the companies the agent's own runtime lists for it (companies.list: the ones of this company's user,
// root/local-users.ts). One that is not listed gets the answer there is for no such company, and nothing in it is read.
// The paths alone say which folders are company folders, so any other folder (a test runtime's) is left as it is. It
// rests on what the shell says about itself (AUTARK_AGENT, AUTARK_DATA): it keeps a wf out of the wrong company by
// mistake and is no lock.
// Owns: telling a company folder of this PC by its path, and that one question. Never: decides whose a company is, or
// reads or changes anything in the other folder.

import path from 'node:path';
import { AGENT_ENV } from '../../shared/api/protocol.ts';
import { FIRST_FOLDER, NO_COMPANY, isCompanyId } from '../../shared/model/companies.ts';
import { connect, type Rpc, type SocketFactory } from './client.ts';
import { discover, type DiscoverEnv, type Endpoint } from './discover.ts';
import { CliError, asCliError } from './errors.ts';

/** How long the agent's own runtime has to answer (a shorter --timeout counts). */
const ASK_MS = 10_000;

/** `dir` as a company folder beside `own`, by companies.list's name for it ('first', else its id); undefined: it is none. */
function among(flavor: typeof path.posix, fold: (value: string) => string, own: string, dir: string): string | undefined {
  const mine = fold(own);
  const target = fold(dir);
  if (mine === target) return undefined;
  const beside = fold(' Companies'); // "<first> Companies/<id>" holds the others (main/companies.ts companiesDir)
  const parent = flavor.dirname(mine);
  const first = parent.endsWith(beside) && isCompanyId(flavor.basename(mine)) ? parent.slice(0, -beside.length) : mine;
  if (target === first) return FIRST_FOLDER;
  const id = flavor.basename(target);
  return flavor.dirname(target) === first + beside && isCompanyId(id) ? id : undefined;
}

/** The other company of this PC that `dir` is, seen from the company in `own`: first where the links lead, then as written. */
export function companyBeside(env: Pick<DiscoverEnv, 'platform' | 'cwd' | 'realpath'>, own: string, dir: string): string | undefined {
  const flavor = env.platform === 'win32' ? path.win32 : path.posix;
  const fold = (value: string) => (env.platform === 'win32' || env.platform === 'darwin' ? value.toLowerCase() : value);
  const written = (value: string) => flavor.resolve(env.cwd, value);
  const led = (value: string) => {
    try { return env.realpath?.(written(value)) ?? written(value); } catch { return written(value); }
  };
  return among(flavor, fold, led(own), led(dir)) ?? among(flavor, fold, written(own), written(dir));
}

/** The folder names in companies.list of the runtime behind `endpoint`. */
async function listed(endpoint: Endpoint, io: { socket?: SocketFactory; interrupt: AbortSignal }, limitMs: number): Promise<string[]> {
  const stop = AbortSignal.any([io.interrupt, AbortSignal.timeout(limitMs)]);
  const stopped = new Promise<never>((_resolve, reject) => {
    const end = () => reject(io.interrupt.aborted ? new CliError('interrupted', 'Interrupted.') : new CliError('timeout', 'No answer before the timeout.'));
    if (stop.aborted) end();
    else stop.addEventListener('abort', end, { once: true });
  });
  stopped.catch(() => undefined);
  const connecting = connect(endpoint, { socket: io.socket });
  connecting.then((late) => { if (stop.aborted) late.close(); }, () => undefined);
  let rpc: Rpc | undefined;
  try {
    rpc = await Promise.race([connecting, stopped]);
    const answer = (await Promise.race([rpc.call('companies.list', {}), stopped])) as { companies?: unknown } | null;
    if (!Array.isArray(answer?.companies)) throw new CliError('failed', 'companies.list gave no list.');
    return answer.companies.map((entry) => String((entry as { folder?: unknown } | null)?.folder));
  } finally {
    rpc?.close();
  }
}

/** Throws when an agent's `--data` names a company of this PC that its own runtime does not list for it. */
export async function refuseOtherCompany(
  data: string | undefined, io: { env: DiscoverEnv; socket?: SocketFactory; interrupt: AbortSignal }, limitMs?: number,
): Promise<void> {
  const own = io.env.env.AUTARK_DATA?.trim();
  const wanted = data?.trim();
  if (!wanted || !own || !io.env.env[AGENT_ENV]?.trim()) return; // a person's own terminal, or no other folder named
  const folder = companyBeside(io.env, own, wanted);
  if (folder === undefined) return;
  let folders: string[];
  try {
    const found = discover({ data: own }, io.env);
    if (!found.ok) throw new CliError('unreachable', found.message);
    folders = await listed(found.endpoint, io, Math.min(limitMs ?? ASK_MS, ASK_MS));
  } catch (error) {
    const { kind, message } = asCliError(error);
    throw new CliError(kind, `wf asks your own company first about another company's folder, and that failed: ${message}`);
  }
  if (!folders.includes(folder)) throw new CliError('not_found', NO_COMPANY);
}
