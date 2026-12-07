// The commands of the wf terminal client (C7): call, chats, read, send (B-050 K4: --important or
// --silent), todos, tasks, agents here; the streaming ones (watch, events, send --wait) in stream.ts;
// the export of chat folders (B-050 K8) in chat-files.ts; the team's feedback mailbox (B-055:
// feedback setup | receive | status; 16.11.2026: list | show | mark) in feedback.ts. Every command goes through the
// runtime's normal RPC with owner scope – the same methods and checks as the desktop window;
// nothing here skips a runtime rule.
// B-080: `wf call` reads its params as JSON or in the shapes Windows shells deliver (parseParams).
// B-085: run by an agent (discover.ts agentOf), `send` writes as that agent – the runtime's messages.send does that;
// its --wait then skips that agent's own later lines (withoutAuthor). 04.12.2026: `send` prints the repair notes of an ask
// block that became nothing (the runtime's answer carries them).
// wf sender (01.12.2026): without an agent's shell, `send` (and `call messages.send`) posts as the person only from their
// terminal or with --as-me; a script sends with --sender <file> as its own automatic member (sender.ts).
// Owns: what each command calls and prints. Never: marks chats as read, retries a call, or
// prints params (they may hold keys the person typed) – B-080: params that are no JSON in any shape show their first
// 80 characters in the error, so the caller sees what its shell delivered (run.ts redacts the owner token there too).

import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { ConversationSummary, Message } from '../../shared/model/chat.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import type { TaskStatus, TaskView } from '../../shared/model/tasks.ts';
import { flag, integer, text, values, type Parsed } from './args.ts';
import type { Rpc } from './client.ts';
import { exportCommand } from './chat-files.ts';
import { feedbackCommand } from './feedback.ts'; // B-055: wf feedback setup | receive | status | list | show | mark
import { CliError } from './errors.ts';
import { chatTitle, formatAgents, formatChats, formatMessage, formatMessages, formatTasks, formatTodos, namesOf } from './format.ts';
import { loadAgents, resolveChat } from './resolve.ts';
import { checkPersonSend, checkSenderSend, senderCommand } from './sender.ts'; // wf sender (01.12.2026)
import { callPipe, pipeOptions } from './call-pipe.ts'; // Calls rebuilt (P4): wf call pipe
import { events, replyWaiter, watch } from './stream.ts';
import { externalAgentName } from '../../shared/model/external-agents.ts';

/** The running runs – who works, and for which chats (agents.activity); none when they cannot be read. */
function running(rpc: Rpc): Promise<AgentActivity[]> {
  return (rpc.call('agents.activity') as Promise<AgentActivity[]>).then((list) => (Array.isArray(list) ? list : []), () => []);
}

export interface Out {
  line(text: string): void;
  lines(texts: readonly string[]): void;
  /** One JSON document; `pretty` indents it (human mode of `wf call`). */
  json(value: unknown, pretty?: boolean): void;
  /** A hint for people on stderr; nothing with --json. */
  note(text: string): void;
}

export interface Ctx {
  rpc: Rpc;
  out: Out;
  parsed: Parsed;
  json: boolean;
  /** Aborted by Ctrl+C or when --timeout passes. */
  signal: AbortSignal;
  timedOut(): boolean;
  stdin(): Promise<string>;
  now(): number;
  /** The data dir of the runtime reached (its runtime.json lies there): wf feedback show names the inbox's files in it. */
  dataDir: string;
  /** wf sender (01.12.2026): the agent whose shell runs this wf (discover.ts agentOf) – its lines are its own. */
  agent?: string;
  /** wf send --sender: the automatic sender the connection authenticated as (sender.ts). */
  sender?: { memberId: string; conversationId: string };
  /** A person at a terminal (run.ts CliIo.interactive); otherwise nothing posts as the person without --as-me. */
  interactive?: boolean;
}

export interface Command {
  usage: string;
  summary: string;
  options: readonly string[];
  /** Positional arguments after the command: [min, max]. */
  arity: readonly [number, number];
  /** Runs until Ctrl+C, --count or --timeout and ends cleanly then (watch, events). */
  streams?: boolean;
  defaultTimeoutMs?(parsed: Parsed): number | undefined;
  /** What a passed --timeout means for this command (default: no answer in time). */
  timeoutMessage?(parsed: Parsed): string | undefined;
  /** Checks arguments and option values before anything connects (throws a bad request). */
  check?(parsed: Parsed): void;
  run(ctx: Ctx): Promise<void>;
}

const METHOD = /^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/;
const ACTIVE: readonly TaskStatus[] = ['open', 'waiting'];
const SEND_WAIT_MS = 300_000;
const NO_REPLY = 'No reply arrived before the timeout.';

function checkMethod(method: string): void {
  if (method.length > 80 || !METHOD.test(method)) throw new CliError('bad_request', `"${method}" is not a method name (for example chats.list).`);
}

/** --status values, or undefined; refused together with --all. */
function statuses(parsed: Parsed): string[] | undefined {
  const status = text(parsed, 'status')?.split(',').map((part) => part.trim()).filter(Boolean);
  if (status && flag(parsed, 'all')) throw new CliError('bad_request', 'Use either --status or --all.');
  if (status && !status.length) throw new CliError('bad_request', '--status needs at least one status.');
  return status;
}

/** B-085 review: the rpc as the reply waiter sees it, without the sending agent's own later lines (its turn may answer in that chat). */
function withoutAuthor(rpc: Rpc, author: () => string | undefined): Rpc {
  return {
    call: (method, params) => rpc.call(method, params),
    onEvent: (listener) => rpc.onEvent((event, data) => {
      const by = author();
      if (by === undefined || (data as Partial<Message>)?.authorId !== by) listener(event, data);
    }),
    lost: rpc.lost,
    close: () => rpc.close(),
  };
}

/** {mine:true,status:[done],limit:5} → {"mine":true,"status":["done"],"limit":5}: every bare word quoted but true, false, null and numbers. */
function quoteBare(text: string): string {
  return text.replace(/[^{}[\],:\s]+(?:\s+[^{}[\],:\s]+)*/g, (word) => (/^(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)$/.test(word) ? word : JSON.stringify(word)));
}

/**
 * B-080 (live 05.–07.11.2026: 48 "params are not valid JSON" – Windows PowerShell 5.1 drops the inner double quotes of a
 * native argument, cmd keeps the outer single quotes): JSON first, then the shapes those shells deliver – one pair of
 * outer single quotes dropped (cmd), and where no " is left, bare keys and words quoted (PowerShell 5.1:
 * {match:tasks} → {"match":"tasks"}). B-080 review: a ',' or ':' with whitespace beside it may be prose inside a value
 * ("Done, next: tests" would read as one more key and a cut message), so such a shape gets no repair; a ',' or ':'
 * without spaces inside a value (a URL, a time) mostly breaks the JSON as well. Either way the error names the stdin form.
 */
export function parseParams(raw: string, method: string): unknown {
  const shapes = [raw];
  const unquoted = /^\s*'([\s\S]*)'\s*$/.exec(raw)?.[1];
  if (unquoted !== undefined) shapes.push(unquoted);
  for (const shape of [...shapes]) if (!shape.includes('"') && !/\s[,:]|[,:]\s/.test(shape)) shapes.push(quoteBare(shape));
  for (const shape of shapes) {
    try { return JSON.parse(shape); } catch { /* the next shape */ }
  }
  const shown = raw.replace(/\s+/g, ' ').trim().slice(0, 80);
  throw new CliError('bad_request', `The params arrived as ${shown} – no JSON. In Windows PowerShell they go on stdin: '<json>' | wf call ${method} -`);
}

/** wf sender: the methods that write a line as the person for a plain owner session (messages.send, a new chat's first message). */
function personLine(method: string, params: unknown): boolean {
  if (method === 'messages.send') return true;
  const first = method === 'chats.create' && params && typeof params === 'object' ? (params as { firstMessage?: unknown }).firstMessage : undefined;
  return typeof first === 'string' && first.trim() !== '';
}

const call: Command = {
  usage: 'call <method> [<json> | -] [--as-me]  ·  call pipe --chat <id> [--source person|app:<name>]',
  summary: 'Call any runtime method with JSON params; prints the JSON result. wf call rpc.methods lists them with their params (\'{"match":"chat"}\' narrows it). From a script, a call that writes a line as you (messages.send) needs --as-me. wf call pipe: raw PCM16 24 kHz mono on stdin into a call through the Audio Port, the call\'s audio on stdout.',
  options: ['timeout', 'as-me', 'chat', 'call', 'source', 'url', 'token', 'tail'],
  arity: [1, 2],
  check: (parsed) => { if (parsed.args[0] === 'pipe') pipeOptions(parsed); else checkMethod(parsed.args[0]); },
  async run(ctx) {
    const [method, raw] = ctx.parsed.args;
    if (method === 'pipe') { await callPipe(ctx); return; }
    checkMethod(method);
    const params = raw === undefined ? undefined : parseParams(raw === '-' ? await ctx.stdin() : raw, method);
    if (personLine(method, params)) checkPersonSend(ctx, `wf call ${method}`);
    ctx.out.json(await ctx.rpc.call(method, params), !ctx.json);
  },
};

const chats: Command = {
  usage: 'chats [--all]',
  summary: 'List the chats (--all: team rooms and app chats too).',
  options: ['all'],
  arity: [0, 0],
  async run(ctx) {
    const [list, agents, active] = await Promise.all([
      ctx.rpc.call('chats.list', flag(ctx.parsed, 'all') ? { includeHidden: true } : undefined) as Promise<ConversationSummary[]>,
      loadAgents(ctx.rpc),
      running(ctx.rpc),
    ]);
    if (ctx.json) ctx.out.json(list);
    else ctx.out.lines(formatChats(list, namesOf(agents), ctx.now(), active));
  },
};

const read: Command = {
  usage: 'read <chat> [--limit n]',
  summary: 'Print the last messages of a chat (default 20, at most 200). <chat> is an id or a name.',
  options: ['limit'],
  arity: [1, 1],
  check: (parsed) => { integer(parsed, 'limit', 1, 200); },
  async run(ctx) {
    const limit = integer(ctx.parsed, 'limit', 1, 200) ?? 20;
    const { chat, name } = await resolveChat(ctx.rpc, ctx.parsed.args[0]);
    const messages = await ctx.rpc.call('messages.list', { conversationId: chat.id, limit }) as Message[];
    if (ctx.json) { ctx.out.json(messages); return; }
    ctx.out.line(`# ${chatTitle(chat, name)} (${chat.id})`);
    ctx.out.lines(formatMessages(messages, name, ctx.now()));
  },
};

/** wf send --sender: one messages.send as the automatic sender (its token's scope allows nothing else – no chat lookup). */
async function sendAsSender(ctx: Ctx, conversationId: string, body: string, sender: NonNullable<Ctx['sender']>): Promise<void> {
  const message = await ctx.rpc.call('messages.send', {
    conversationId, body, priority: flag(ctx.parsed, 'important') ? 'important' : undefined, silent: flag(ctx.parsed, 'silent') || undefined, clientId: `wf-${randomUUID()}`,
  }) as Message; // important: only a sender made with --important (the runtime checks its token)
  if (ctx.json) ctx.out.json(message);
  else ctx.out.line(`Sent to ${conversationId} as ${externalAgentName(sender.memberId)} (automatic) (#${message.seq}, ${message.id}).`);
}

const send: Command = {
  usage: 'send <chat> <text… | -> [--file <path>]… [--important | --silent] [--wait [--timeout s]] [--sender <file> | --as-me]',
  summary: 'Send a message as the agent running it (from an agent\'s own shell or script), otherwise as the person who owns this PC (@Name in the text mentions an agent) – that only from their own terminal, or with --as-me. A script or scheduled task sends with --sender <file> (wf sender create): as its own automatic member, text only, the chat given by id. --file attaches a file on this PC (repeat it for more; a missing one sends nothing). --silent posts it quietly: it wakes only the members it @mentions. --wait prints the first agent reply (default timeout 300 s). From Python on Windows call wf.cmd.',
  options: ['important', 'silent', 'wait', 'timeout', 'file', 'sender', 'as-me'],
  arity: [2, Number.POSITIVE_INFINITY],
  defaultTimeoutMs: (parsed) => (flag(parsed, 'wait') ? SEND_WAIT_MS : undefined),
  timeoutMessage: (parsed) => (flag(parsed, 'wait') ? NO_REPLY : undefined),
  check: (parsed) => {
    const words = parsed.args.slice(1);
    if (!(words.length === 1 && words[0] === '-') && !words.join(' ').trim()) throw new CliError('bad_request', 'Nothing to send.');
    if (flag(parsed, 'important') && flag(parsed, 'silent')) throw new CliError('bad_request', 'Use either --important or --silent.');
    checkSenderSend(parsed);
  },
  async run(ctx) {
    const [ref, ...words] = ctx.parsed.args;
    checkPersonSend(ctx, 'wf send'); // before stdin is read: a refused script sends nothing at all
    const body = words.length === 1 && words[0] === '-' ? await ctx.stdin() : words.join(' ');
    if (!body.trim()) throw new CliError('bad_request', 'Nothing to send.');
    if (ctx.sender) { await sendAsSender(ctx, ref, body, ctx.sender); return; }
    const { chat, name } = await resolveChat(ctx.rpc, ref);
    const title = chatTitle(chat, name);
    // 17.11.2026 (BEFUND-RUNTIME-JAN §4): --file – every file is checked first and stored (files.uploadPath), then the one
    // message carries them; a missing file sends nothing, so there is never a half message.
    const paths = values(ctx.parsed, 'file').map((file) => path.resolve(file));
    for (const file of paths) {
      let ok = false;
      try { ok = (await stat(file)).isFile(); } catch { /* missing */ }
      if (!ok) throw new CliError('bad_request', `No file at ${file}; nothing was sent.`);
    }
    const attachments: Array<{ fileId: string; name: string }> = [];
    for (const file of paths) {
      const stored = await ctx.rpc.call('files.uploadPath', { path: file }) as { id: string };
      attachments.push({ fileId: stored.id, name: path.basename(file) });
    }
    // Subscribe before sending, so a fast reply is not missed. Sent by an agent, its own later lines are no reply.
    let sender: string | undefined;
    const waiter = flag(ctx.parsed, 'wait') ? await replyWaiter({ ...ctx, rpc: withoutAuthor(ctx.rpc, () => sender) }, chat.id) : undefined;
    const message = await ctx.rpc.call('messages.send', {
      conversationId: chat.id, body, priority: flag(ctx.parsed, 'important') ? 'important' : undefined, silent: flag(ctx.parsed, 'silent') || undefined, clientId: `wf-${randomUUID()}`,
      ...(attachments.length ? { attachments } : {}),
    }) as Message;
    if (message.authorKind === 'agent') sender = message.authorId;
    const sent = `Sent to ${title} (#${message.seq}, ${message.id}${attachments.length ? `, ${attachments.length} file${attachments.length === 1 ? '' : 's'}` : ''})`;
    // 04.12.2026: an ask block that became nothing comes back as repair notes (rpc/handlers/messages.ts) – printed under the line
    const repair = (message as Message & { repair?: string[] }).repair ?? [];
    if (!waiter) {
      if (ctx.json) ctx.out.json(message);
      else ctx.out.lines([`${sent}.`, ...repair]);
      return;
    }
    if (!ctx.json && repair.length) ctx.out.lines(repair);
    ctx.out.note(`${sent}. Waiting for a reply…`);
    const reply = await waiter.after(message.seq);
    if (ctx.json) ctx.out.json({ message, reply });
    else ctx.out.lines(formatMessage(reply, name, ctx.now()));
    if (reply.state !== 'final') throw new CliError('failed', reply.state === 'stopped' ? 'The reply was stopped.' : 'The reply failed.');
  },
};

const todos: Command = {
  usage: 'todos [--limit n]',
  summary: 'List your to-dos ("For you" on the Tasks page): what is due now, then the "Later" ones – a time on a later day, or a timer more than 12 h ahead. --json prints the runtime\'s list unsplit.',
  options: ['limit'],
  arity: [0, 0],
  check: (parsed) => { integer(parsed, 'limit', 1, 200); },
  async run(ctx) {
    const limit = integer(ctx.parsed, 'limit', 1, 200);
    const list = await ctx.rpc.call('todos.list', limit ? { limit } : undefined) as TaskView[];
    if (ctx.json) ctx.out.json(list);
    else ctx.out.lines(formatTodos(list, ctx.now()));
  },
};

const tasks: Command = {
  usage: 'tasks [--status s,…] [--all] [--limit n]',
  summary: `List tasks: unfinished ones by default (${ACTIVE.join(', ')}), --status picks statuses, --all lists every task.`,
  options: ['status', 'all', 'limit'],
  arity: [0, 0],
  check: (parsed) => { statuses(parsed); integer(parsed, 'limit', 1, 1000); },
  async run(ctx) {
    const status = statuses(ctx.parsed);
    const limit = integer(ctx.parsed, 'limit', 1, 1000);
    const filter = { status: status ?? (flag(ctx.parsed, 'all') ? undefined : [...ACTIVE]), limit };
    const [list, agents] = await Promise.all([ctx.rpc.call('tasks.list', filter) as Promise<TaskView[]>, loadAgents(ctx.rpc)]);
    if (ctx.json) ctx.out.json(list);
    else ctx.out.lines(formatTasks(list, namesOf(agents), ctx.now()));
  },
};

const agents: Command = {
  usage: 'agents [--all]',
  summary: 'List the agents (--all: archived ones too).',
  options: ['all'],
  arity: [0, 0],
  async run(ctx) {
    const [all, active] = await Promise.all([loadAgents(ctx.rpc), running(ctx.rpc)]);
    const list: Agent[] = flag(ctx.parsed, 'all') ? all : all.filter((agent) => !agent.archivedAt);
    if (ctx.json) ctx.out.json(list);
    else ctx.out.lines(formatAgents(list, namesOf(all), active));
  },
};

export const COMMANDS: Readonly<Record<string, Command>> = { call, chats, read, send, sender: senderCommand, watch, todos, tasks, agents, events, export: exportCommand, feedback: feedbackCommand };
