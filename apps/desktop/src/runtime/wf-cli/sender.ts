// Automatic senders of the wf terminal client (wf sender, 01.12.2026, task_mwk9c2vm): a scheduled script posts into a chat
// as its own member, never as the person. `wf sender create <chat> --name <name> [--out <file>]` makes the member through
// chats.connectExternal with `sendOnly` (bridges/external-agents.ts: 'ext:api:auto-<key>:<label>', tagged automatic in
// every renderer; its token reaches messages.send of that chat only – bridges/external-rpc.ts) and writes the token into a
// new file only this OS user reads (default <data>/senders/<label>-<key>.json); `wf send --sender <file> <chat id> …` puts
// that token – not the owner token of runtime.json – into the Hello (run.ts, discover.ts Endpoint.asSender).
// `wf sender revoke <file> | <chat> <member id>` removes the member, which revokes its token (an automatic sender only).
// checkPersonSend is the other half: without an agent's shell, a sender and a terminal (stdin and stdout a TTY, wf.ts)
// nothing posts as the person unless --as-me says so – a script's line must never read as the person's.
// Owns: the sender file, the two subcommands, the person-send rule. Never: prints, logs or returns a token; overwrites a file.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { externalAgentName, isAutomaticSender } from '../../shared/model/external-agents.ts';
import { isStamp } from '../../shared/stamp.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { flag, text, type Parsed } from './args.ts';
import type { Command, Ctx } from './commands.ts';
import { CliError } from './errors.ts';
import { resolveChat } from './resolve.ts';

const FILE_KIND = 'autark-sender';
/** A chat's old id (`ch_…`) as wf send --sender needs it (a sender cannot list chats to find one by name); a new chat's
 * id is a stamp `u.d.c` (identity-sync, shared/stamp.ts) – both are ids (Mika's gate 8b, 02.12.2026). */
const OLD_CHAT_ID = /^[a-z]{2,8}_[A-Za-z0-9_-]{4,64}$/;
const isChatId = (value: string): boolean => OLD_CHAT_ID.test(value) || isStamp(value);

export interface SenderFile { memberId: string; conversationId: string; token: string }

/** The sender file of `wf send --sender`; a bad request when it is missing or not one (checked before anything connects). */
export function readSenderFile(file: string): SenderFile {
  const full = path.resolve(file);
  let raw: string;
  try { raw = readFileSync(full, 'utf8'); } catch { throw new CliError('bad_request', `No sender file at ${full}. Make one with wf sender create <chat> --name "<name>".`); }
  let value: Partial<Record<keyof SenderFile | 'kind', unknown>> | undefined;
  try { value = JSON.parse(raw) as typeof value; } catch { value = undefined; }
  const { kind, memberId, conversationId, token } = value ?? {};
  if (kind !== FILE_KIND || typeof memberId !== 'string' || !isAutomaticSender(memberId) || typeof conversationId !== 'string'
    || typeof token !== 'string' || token.length < 20 || token.length > 200) {
    throw new CliError('bad_request', `${full} is not a sender file of wf sender create.`);
  }
  return { memberId, conversationId, token };
}

/** wf send --sender: what the person's own sends carry is refused before anything connects; the chat is an id. */
export function checkSenderSend(parsed: Parsed): void {
  if (text(parsed, 'sender') === undefined) return;
  for (const option of ['file', 'wait', 'as-me']) {
    if (parsed.options.has(option)) throw new CliError('bad_request', `wf send --sender sends text only (--silent, or --important when the sender was made with --important); it does not take --${option}.`);
  }
  if (!isChatId(parsed.args[0] ?? '')) throw new CliError('bad_request', `wf send --sender needs the chat's id (like 1.1.9 or ch_…), not "${parsed.args[0]}".`);
}

/**
 * Throws (forbidden) when this wf would post as the person without the person at the keyboard: no agent's shell, no
 * sender, no terminal and no --as-me – a script or a scheduled task. `what` names the step in the message.
 */
export function checkPersonSend(ctx: Pick<Ctx, 'parsed' | 'agent' | 'sender' | 'interactive'>, what: string): void {
  if (ctx.agent || ctx.sender || ctx.interactive || flag(ctx.parsed, 'as-me')) return;
  throw new CliError('forbidden', `${what} from a script would post as the person who owns this PC, so nothing was sent. `
    + 'A script or scheduled task sends with its own sender: once wf sender create <chat> --name "<name>", then '
    + 'wf send --sender <file> <chat id> -. Only the person themselves adds --as-me.');
}

function writeNew(file: string, content: string): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, content, { flag: 'wx', mode: 0o600 }); // never over an existing file; this OS user only
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    throw new CliError(code === 'EEXIST' ? 'bad_request' : 'failed', code === 'EEXIST' ? `${file} already exists; choose another --out.` : `${file} cannot be written (${code ?? 'error'}).`);
  }
}

function existsAlready(file: string): boolean {
  try { readFileSync(file); return true; } catch { return false; }
}

async function create(ctx: Ctx): Promise<void> {
  const name = text(ctx.parsed, 'name')?.trim();
  if (!name) throw new CliError('bad_request', 'wf sender create needs --name "<name>" – what the chat shows, e.g. "HostUp alarm".');
  const given = text(ctx.parsed, 'out');
  if (given && existsAlready(path.resolve(given))) throw new CliError('bad_request', `${path.resolve(given)} already exists; choose another --out.`);
  const { chat } = await resolveChat(ctx.rpc, ctx.parsed.args[1]);
  const important = flag(ctx.parsed, 'important'); // the connector's `trusted`: it may post important lines (an alarm)
  const made = await ctx.rpc.call('chats.connectExternal', { conversationId: chat.id, name, sendOnly: true, ...(important ? { trusted: true } : {}) }) as { memberId: string; token: string };
  const key = made.memberId.split(':')[2] ?? 'sender';
  const file = path.resolve(given ?? path.join(ctx.dataDir, 'senders', `${externalAgentName(made.memberId)}-${key}.json`));
  try {
    writeNew(file, `${JSON.stringify({ kind: FILE_KIND, memberId: made.memberId, conversationId: chat.id, token: made.token })}\n`);
  } catch (error) {
    await ctx.rpc.call('chats.members', { id: chat.id, remove: [made.memberId] }).catch(() => undefined); // no member without its file
    throw error;
  }
  if (ctx.json) { ctx.out.json({ memberId: made.memberId, conversationId: chat.id, file }); return; }
  ctx.out.lines([
    `Sender ${externalAgentName(made.memberId)} (automatic, ${made.memberId}) may now post into ${chat.title || chat.id} (${chat.id})${important ? ', important lines too' : ''}.`,
    `Its token is in ${file} – keep that file private; wf never prints it.`,
    `Send: wf send --sender "${file}" ${chat.id} -   ·   Revoke: wf sender revoke "${file}"`,
  ]);
}

async function revoke(ctx: Ctx): Promise<void> {
  const [, first, second] = ctx.parsed.args;
  let conversationId: string;
  let memberId: string;
  let title: string;
  if (second === undefined) {
    ({ conversationId, memberId } = readSenderFile(first));
    title = conversationId;
  } else {
    if (!isAutomaticSender(second)) throw new CliError('bad_request', `"${second}" is no automatic sender (ext:api:auto-…); wf sender revoke removes nothing else.`);
    const { chat } = await resolveChat(ctx.rpc, first);
    ({ id: conversationId } = chat);
    memberId = second;
    title = (chat as ConversationSummary).title || chat.id;
  }
  await ctx.rpc.call('chats.members', { id: conversationId, remove: [memberId] });
  if (ctx.json) ctx.out.json({ revoked: memberId, conversationId });
  else ctx.out.line(`Revoked ${externalAgentName(memberId)} in ${title}: its token no longer works.`);
}

export const senderCommand: Command = {
  usage: 'sender create <chat> --name <name> [--important] [--out <file>] | sender revoke <file> | sender revoke <chat> <member id>',
  summary: 'An automatic sender for a script or scheduled task: create makes a member of the chat that may only send there (shown as automatic, never as you; --important: it may post important lines, e.g. an alarm) and writes its token into a new private file (default <data>/senders/); wf send --sender <file> <chat id> - then posts as it. revoke removes it, which ends its token.',
  options: ['name', 'out', 'important'],
  arity: [2, 3],
  check: (parsed) => {
    const sub = parsed.args[0];
    if (sub === 'create' && parsed.args.length === 2) return;
    if (sub === 'revoke' && !['name', 'out', 'important'].some((option) => parsed.options.has(option))) return;
    throw new CliError('bad_request', `Usage: wf ${senderCommand.usage}`);
  },
  run: (ctx) => (ctx.parsed.args[0] === 'create' ? create(ctx) : revoke(ctx)),
};
