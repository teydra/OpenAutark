// A Codex or Claude Code sign-in the person only confirms in their phone's browser (task 2.1.110, Stanislaus 22.12.2026:
// "ich will aber keinen Code eingeben, ich will, dass es einfach, wenn ich im Browser bestätige, dass der Token da ist"). The
// CLI is asked for the sign-in page that returns to its own listener on this PC (shared/model/sign-in-return.ts), the way
// its own apps ask: Claude Code over its control protocol (`claude_authenticate`, seen with 2.1.354; its printed page is
// another one, which ends in a code to copy), Codex over its app server (`account/login/start`, seen with 0.177.4). Neither
// opens a browser itself. The phone app takes the page's answer on the phone's loopback and it is replayed here to that listener.
// Owns: asking each CLI for that page and hearing how it ended, and the replay (GET on this PC's loopback only, redirects followed only
// at the same listener – Codex ends its sign-in with its own /success page). Never: reads a token; logs, stores or
// throws a page, a query or a CLI's answer. A CLI that does not know the way makes the caller take the old one (sign-in.ts).

import * as http from 'node:http';
import type { ProviderId } from '../../shared/model/providers.ts';
import type { ReturnPoint } from '../../shared/model/sign-in-return.ts';
import type { ChildLike } from '../system/supervisor.ts';
import { NO_CLI_CRON, PROBE_ARGS } from '../engines/claude/status.ts';
import { RpcClient } from '../engines/codex/rpc.ts';
import { isRecord, readJsonLines, str } from '../engines/shared.ts';
import { isSignInHost } from './sign-in-url.ts';

/** The page to open, and `done`: whether the CLI says the sign-in is in its home (false also when it ended without one). */
export interface ReturnSignIn { url: string; done: Promise<boolean> }
/** `env`: added to the account's; `open` asks the started CLI, rejecting when it does not know the way or does not answer. */
export interface ReturnFlow { args: string[]; env?: Readonly<Record<string, string>>; open(child: ChildLike, version: string): Promise<ReturnSignIn> }

/** A cold CLI start on a loaded PC takes up to 30 s (engines/claude/status.ts CHECK_TIMEOUT_MS). */
export const RETURN_ASK_MS = 45_000;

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
  const pages = await ask({ subtype: 'claude_authenticate', loginWithClaudeAi: true });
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
  const started = await client.request<{ loginId?: unknown; authUrl?: unknown }>('account/login/start', { type: 'chatgpt' }, RETURN_ASK_MS);
  id = str(started?.loginId);
  return { url: page(started?.authUrl), done };
}

export const RETURN_FLOWS: Partial<Record<ProviderId, ReturnFlow>> = {
  claude: { args: PROBE_ARGS, env: NO_CLI_CRON, open: openClaude },
  codex: { args: ['app-server', '--listen', 'stdio://'], open: openCodex },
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
        if (hop > 0 || error.code !== 'ECONNREFUSED') throw error; // refused: nobody there heard the answer, so it is still handed on once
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
