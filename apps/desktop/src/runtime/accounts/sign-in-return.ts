// A plan CLI's sign-in the person only confirms in their phone's browser (task 2.1.110, Stanislaus 22.12.2026:
// "ich will aber keinen Code eingeben, ich will, dass es einfach, wenn ich im Browser bestätige, dass der Token da ist"). The
// CLI is asked for the sign-in page that returns to its own listener on this PC (shared/model/sign-in-return.ts), the way
// its own apps ask: Claude Code over its control protocol (`claude_authenticate`, seen with 2.1.354; its printed page is
// another one, which ends in a code to copy), Codex over its app server (`account/login/start`, seen with 0.177.4); neither
// opens a browser itself. Copilot CLI (`login --web-flow`, since 1.0.77) and Antigravity (`login`, seen with 1.6.2) print the page
// they open. The phone app takes the page's answer on the phone's loopback and it is replayed here to that listener.
// Owns: asking each CLI for that page and hearing how it ended, and the replay (GET on this PC's loopback only, redirects followed only
// at the same listener – Codex ends its sign-in with its own /success page). Never: reads a token; logs, stores or
// throws a page, a query or a CLI's answer. A CLI that does not know the way makes the caller take the old one (sign-in.ts).

import * as http from 'node:http';
import * as path from 'node:path';
import type { ProviderId } from '../../shared/model/providers.ts';
import type { ReturnPoint } from '../../shared/model/sign-in-return.ts';
import type { ChildLike } from '../system/supervisor.ts';
import { NO_CLI_CRON, PROBE_ARGS } from '../engines/claude/status.ts';
import { RpcClient } from '../engines/codex/rpc.ts';
import { isRecord, readJsonLines, str } from '../engines/shared.ts';
import { isSignInHost, watchSignInUrl } from './sign-in-url.ts';

/** The page to open, `done`: whether the CLI says the sign-in is in its home (false also when it ended without one), and its `refusal` in the person's words. */
export interface ReturnSignIn { url: string; done: Promise<boolean>; refusal?(): string | undefined }
/**
 * A sign-in finished on another device (sign-in-flows.ts): `paste` – the page's code comes back into the CLI's stdin; `env`: added to
 * the account's; `open` asks the started CLI for its page, rejecting when it does not know the way or does not answer – without it
 * the page is read off what the CLI prints.
 */
export interface AwayFlow { args: string[]; paste?: true; env?(base: NodeJS.ProcessEnv): Readonly<Record<string, string>>; open?(child: ChildLike, version: string): Promise<ReturnSignIn> }
export type ReturnFlow = AwayFlow & Required<Pick<AwayFlow, 'open'>>;

/** A cold CLI start on a loaded PC takes up to 30 s (engines/claude/status.ts CHECK_TIMEOUT_MS). */
export const RETURN_ASK_MS = 45_000;
/** Once the CLI says anything it is up, and its page comes at once: one that knows no such way and does not say so costs this long, not a cold start. */
export const RETURN_PAGE_MS = 10_000;

/** `asked`, or a rejection RETURN_PAGE_MS after `up` settled. */
function soonAfter<T>(up: Promise<unknown>, asked: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let over = false;
    const began = () => { if (!over) timer = setTimeout(() => reject(new Error('no sign-in page')), RETURN_PAGE_MS); };
    const end = () => { over = true; clearTimeout(timer); };
    void up.then(began, began);
    asked.then((value) => { end(); resolve(value); }, (error: unknown) => { end(); reject(error); });
  });
}

/** A page of the CLI's own provider, never another address it might name. */
const page = (value: unknown): string => {
  const url = str(value);
  if (!url || !URL.canParse(url) || new URL(url).protocol !== 'https:' || !isSignInHost(new URL(url).hostname)) throw new Error('no sign-in page');
  return url;
};

async function openClaude(child: ChildLike): Promise<ReturnSignIn> {
  const { stdin, stdout } = child;
  if (!stdin || !stdout) throw new Error('no piped stdio');
  const waiting = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
  let gone = false;
  const close = () => { gone = true; for (const call of waiting.values()) call.reject(new Error('the program ended')); waiting.clear(); };
  readJsonLines(stdout, (message) => {
    if (!isRecord(message) || message.type !== 'control_response' || !isRecord(message.response)) return;
    const { request_id: id, subtype, response } = message.response;
    const call = waiting.get(str(id) ?? '');
    waiting.delete(str(id) ?? '');
    if (subtype === 'success') call?.resolve(response); else call?.reject(new Error('refused'));
  }, close);
  child.once('exit', close);
  child.once('error', close);
  const ask = (request: { subtype: string; loginWithClaudeAi?: boolean }) => new Promise<unknown>((resolve, reject) => {
    if (gone || stdin.destroyed) return reject(new Error('the program ended'));
    waiting.set(request.subtype, { resolve, reject });
    stdin.write(`${JSON.stringify({ type: 'control_request', request_id: request.subtype, request })}\n`);
  });
  const up = ask({ subtype: 'initialize' });
  const pages = await soonAfter(up, ask({ subtype: 'claude_authenticate', loginWithClaudeAi: true }));
  const url = page(isRecord(pages) ? pages.automaticUrl : undefined);
  return { url, done: ask({ subtype: 'claude_oauth_wait_for_completion' }).then(() => true, () => false) };
}

async function openCodex(child: ChildLike, version: string): Promise<ReturnSignIn> {
  const client = new RpcClient(child);
  await client.request('initialize', { clientInfo: { name: 'workforce', title: 'Autark', version } }, RETURN_ASK_MS);
  client.notify('initialized', {});
  let ended: (ok: boolean) => void = () => {};
  const done = new Promise<boolean>((resolve) => { ended = resolve; });
  let id: string | undefined;
  client.onNotification(({ method, params }) => { if (method === 'account/login/completed' && (!id || !str(params.loginId) || params.loginId === id)) ended(params.success === true); });
  client.onClose(() => ended(false));
  const started = await client.request<{ loginId?: unknown; authUrl?: unknown }>('account/login/start', { type: 'chatgpt' }, RETURN_PAGE_MS);
  id = str(started?.loginId);
  return { url: page(started?.authUrl), done };
}

/** A CLI that prints its page itself and ends with the sign-in: exit 0 once it is saved. */
function openPrinted(child: ChildLike): Promise<ReturnSignIn> {
  const done = new Promise<boolean>((resolve) => {
    child.once('exit', (code) => resolve(code === 0));
    child.once('error', () => resolve(false));
  });
  const up = new Promise<void>((resolve) => { for (const out of [child.stdout, child.stderr]) out?.once('data', () => resolve()); });
  return soonAfter(up, new Promise((resolve, reject) => {
    watchSignInUrl([child.stdout, child.stderr], (url) => resolve({ url, done }));
    void done.then(() => reject(new Error('the program ended')));
  }));
}

/**
 * Kimi Code and Antigravity find the Windows program that opens the PC's browser on the PATH (powershell.exe, rundll32.exe) and go
 * on without it: away from the PC they get the PATH without Windows' own folders. (Copilot CLI and Grok Build open a tab here anyway.)
 */
export function noWindowsPrograms(base: NodeJS.ProcessEnv): Record<string, string> {
  const key = Object.keys(base).find((name) => name.toUpperCase() === 'PATH');
  if (process.platform !== 'win32' || !key) return {};
  const windows = `${path.win32.resolve(base.SystemRoot ?? 'C:\\Windows')}\\`.toLowerCase();
  const own = (dir: string) => `${path.win32.resolve(dir.replaceAll('"', ''))}\\`.toLowerCase().startsWith(windows);
  return { [key]: (base[key] ?? '').split(';').filter((dir) => dir && !own(dir)).join(';') };
}
/** On a Linux PC without a display Antigravity would ask for a code instead of listening. */
const aDisplay = (base: NodeJS.ProcessEnv): Record<string, string> => (process.platform === 'linux' && !base.DISPLAY && !base.WAYLAND_DISPLAY ? { DISPLAY: ':0' } : {});

export const RETURN_FLOWS: Partial<Record<ProviderId, ReturnFlow>> = {
  claude: { args: PROBE_ARGS, env: () => NO_CLI_CRON, open: openClaude },
  codex: { args: ['app-server', '--listen', 'stdio://'], open: openCodex },
  copilot: { args: ['login', '--web-flow'], open: openPrinted },
  antigravity: { args: ['login'], env: (base) => ({ ...aDisplay(base), ...noWindowsPrograms(base) }), open: openPrinted },
};

/** More hops than any CLI's listener takes (Codex: one, to its /success). */
const MAX_HOPS = 3;

/** This PC's two loopback addresses. A CLI that listens on `localhost` gets ::1 alone where the system names it first (macOS, some Linux). */
const LOOPBACK = ['127.0.0.1', '::1'] as const;

/** One GET at the CLI's listener; resolves with where it sends the browser next (none: this was the last page). */
function get(point: ReturnPoint, address: string, target: string, signal: AbortSignal): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const request = http.get({ host: address, port: point.port, path: target, signal, agent: false, headers: { host: `${point.host}:${point.port}`, accept: 'text/html' } }, (response) => {
      response.resume();
      response.once('error', reject);
      response.once('end', () => resolve((response.statusCode ?? 0) >= 300 && (response.statusCode ?? 0) < 400 ? response.headers.location : undefined));
    });
    request.once('error', reject);
  });
}

/** The browser's answer, given to the CLI's listener on this PC; its own later pages too, never one anywhere else. Rejects without the address. */
export async function replay(point: ReturnPoint, query: string, timeoutMs: number): Promise<void> {
  const signal = AbortSignal.timeout(timeoutMs);
  const here = `http://${point.host}:${point.port}`;
  let target: string | undefined = `${point.path}?${query}`;
  let address: string = LOOPBACK[0];
  try {
    for (let hop = 0; target !== undefined && hop < MAX_HOPS; hop += 1) {
      const next: string | undefined = await get(point, address, target, signal).catch((error: NodeJS.ErrnoException) => {
        if (hop > 0 || error.code !== 'ECONNREFUSED' || point.host !== 'localhost') throw error; // refused: nobody there heard the answer, so it is still handed on once
        address = LOOPBACK[1];
        return get(point, address, target!, signal);
      });
      if (!next) return;
      const to = new URL(next, `${here}${point.path}`);
      const same = to.protocol === 'http:' && (to.hostname === 'localhost' || to.hostname === '127.0.0.1') && Number(to.port) === point.port;
      target = same ? `${to.pathname}${to.search}` : undefined;
    }
  } catch { throw new Error('the program did not take the browser\'s answer'); } // the cause may hold the address
}
