// The agent's context as a list of items (CEO 14.12.2026): the chat lines it has read or written (for a part that stays in a
// chat, splits/stays.ts, those of that chat) and the tool calls of its runs, oldest first. Built from what the runtime stores
// anyway – messages and the run journal (a long output whole in a blob) – so an original is never lost (an older copy of a repeated call shows only its id); a fold (agents/compact.ts) only decides what a fresh session shows.
// Owns: the list, an item's text and its original. Never: writes anything, another agent's items.

import { readFileSync } from 'node:fs';
import type { RuntimeServices } from '../contracts.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { Run, RunItem } from '../../shared/model/runs.ts';
import { MAIN_THREAD, threadKey } from '../../shared/model/origin.ts';
import { splitThread } from '../../shared/model/splits.ts';
import { scopeRuns } from './recent-actions.ts';
import { renderContext } from './delta.ts';
import { renderMessages } from './render.ts';
import { cutText, deviceOf, outputPath } from '../tools/outputs.ts';
import { byItem, readFold } from '../agents/compact.ts';
import { stayOf } from '../splits/stays.ts';
import { messageRef } from './message-ref.ts';

export interface ContextItem {
  /** The store's id: a message's, or a tool call's own, pending or finished; `result`: its result's, which names it too (agents/compact.ts). */
  id: string;
  result?: string;
  at: number;
  message?: Message;
  call?: { name: string; args: string; status: string; output: string; data: Record<string, unknown> };
}

/** How the agent names an item: a message by its chat and number, a call by its id. */
export const itemRef = (item: ContextItem): string => (item.message ? messageRef(item.message) : item.id);

const CHATS = 20;
const LINES_PER_CHAT = 60;
/** So many of its newest runs a thread's context is built from, however old they are (privacy/traces.ts keeps them for it). */
export const CONTEXT_RUNS = 60;
const MAX_ITEMS = 300;
const ORIGINAL_CHARS = 24_000;
/** The tools about the context itself are no part of it. */
const OWN_TOOLS = new Set(['compact', 'context.restore']);

const asText = (value: unknown): string => (typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value));

/** A tool result's text: ours is a ToolOutput, an engine-native one a string. */
export function outputText(data: Record<string, unknown>): string {
  const output = data.output as { content?: Array<{ type?: string; text?: string }> } | string | undefined;
  if (typeof output === 'string') return output;
  if (output?.content) return output.content.map((part) => part.text ?? '').join('\n');
  return asText(data.preview ?? data.summary);
}

/** How a call ended, ahead of its output: ok or failed (a result without a status says neither), and the engine's own
 *  status word ("exit 1") unless the output starts with it. */
export function outcome({ ok, summary }: Record<string, unknown>, output: string): string {
  const word = typeof summary === 'string' && !output.startsWith(summary) ? summary : '';
  const said = [ok === true ? 'ok' : ok === false ? 'failed' : '', word].filter(Boolean).join(': ');
  return said && `[${said}] `;
}

function callItems(rows: RunItem[]): ContextItem[] {
  const results = new Map(rows.filter((row) => row.kind === 'tool_result').map((row) => [asText(row.data.callId), row]));
  return rows.filter((row) => row.kind === 'tool_call' && !OWN_TOOLS.has(row.name ?? '')).map((row) => {
    const result = results.get(asText(row.data.callId));
    const data = result?.data ?? {};
    const output = result ? outputText(data) : '';
    return {
      // A finished call is news from when its result came: one that arrived after a handover is not behind it.
      id: row.id, result: result?.id, at: result?.createdAt ?? row.createdAt,
      call: { name: row.name ?? 'tool', args: asText(row.data.args), status: outcome(data, output), output, data },
    };
  });
}

function runItems(services: RuntimeServices, agentId: string, thread: string): ContextItem[] {
  const own = (run: Run) => threadKey(run.splitId ? { split: run.splitId } : {}) === thread;
  // The newest CONTEXT_RUNS of this thread alone (research 47): other threads' runs never push its results out.
  const splitId = thread === MAIN_THREAD ? undefined : thread.slice(splitThread('').length);
  return scopeRuns(services, { agentId, splitId }, CONTEXT_RUNS).filter(own).flatMap((run) => callItems(services.runs.items(run.id)));
}

/** The newest `perChat` lines of a chat: those up to `read` and the agent's own. */
function linesOf(services: RuntimeServices, agentId: string, chatId: string, read: number, perChat = LINES_PER_CHAT): Message[] {
  return services.chats.messages(chatId, { limit: perChat })
    .filter((message) => message.state !== 'streaming' && (message.seq <= read || message.authorId === agentId));
}

/** The lines the agent has read (and its own) in its newest chats, the newest `perChat` of each. */
export function readLines(services: RuntimeServices, agentId: string, perChat = LINES_PER_CHAT): Message[] {
  const chats = services.chats.list({ forMember: agentId, includeHidden: true, threads: true }).slice(0, CHATS);
  return chats.flatMap((chat) => {
    const read = services.chats.members(chat.id).find((member) => member.memberId === agentId)?.readSeq ?? 0;
    return linesOf(services, agentId, chat.id, read, perChat);
  });
}

/** A split's part has no lines of its own, unless it stays in a chat: then those of that chat, as far as it has read them. */
function placeLines(services: RuntimeServices, agentId: string, splitId: string): Message[] {
  const stay = stayOf(services.db, splitId);
  if (stay?.agentId !== agentId || !services.chats.members(stay.conversationId).some((member) => member.memberId === agentId)) return [];
  return linesOf(services, agentId, stay.conversationId, stay.seen);
}

function messageItems(services: RuntimeServices, agentId: string, thread: string): ContextItem[] {
  const lines = thread === MAIN_THREAD ? readLines(services, agentId) : placeLines(services, agentId, thread.slice(splitThread('').length));
  return lines.map((message) => ({ id: message.id, at: message.createdAt, message }));
}

export function contextItems(services: RuntimeServices, agentId: string, thread: string): ContextItem[] {
  const read = (part: () => ContextItem[]): ContextItem[] => {
    try { return part(); } catch (error) {
      services.log.warn('context items could not be read', { agentId, error: String(error) });
      return [];
    }
  };
  const newest = [...read(() => messageItems(services, agentId, thread)), ...read(() => runItems(services, agentId, thread))]
    .sort((a, b) => a.at - b.at).slice(-MAX_ITEMS);
  // What the agent asked to keep stays, however much came after it.
  const fold = readFold(services.db, agentId, thread);
  const have = new Set(newest.flatMap((item) => [item.id, item.result]));
  const older = read(() => (fold?.keep ?? []).filter((id) => !have.has(id)).flatMap((id) => itemById(services, agentId, id) ?? []));
  const items = [...new Map([...older, ...newest].map((item) => [item.id, item])).values()].sort((a, b) => a.at - b.at);
  const named = byItem(fold, items);
  const keep = new Set(named?.keep);
  // Research 16.12.2026 (Cline): a call made again with the same arguments keeps only its newest output; an older copy names its original.
  const seen = new Set<string>();
  for (let i = items.length - 1; i >= 0; i--) {
    const { id, call } = items[i];
    if (!call) continue;
    const output = `[same call again below – restore: ${id}]`;
    if (!keep.has(id) && seen.has(`${call.name} ${call.args}`) && call.output.length > output.length) items[i] = { ...items[i], call: { ...call, output } };
    // Only an output that will be read there counts: not one still to come, hidden or rewritten.
    if (call.output && !named?.hidden.includes(id) && named?.rewritten[id] === undefined) seen.add(`${call.name} ${call.args}`);
  }
  return items;
}

export function itemText(services: RuntimeServices, agentId: string, item: ContextItem, whole = false): string {
  if (item.message) return renderMessages(renderContext(services, agentId), [item.message], { images: false, whole }).lines.join('\n');
  const { name, args, status, output } = item.call!;
  const short = !whole && args.length > 300 ? `${args.slice(0, 299)}…` : args;
  return `${name} ${short}${status || output ? ` → ${status}${output}` : ''}`;
}

/** An item of this agent by its id, however old its run: a message of a chat it is in, or one of its own tool calls. */
function itemById(services: RuntimeServices, agentId: string, id: string): ContextItem | undefined {
  const message = services.chats.message(id);
  if (message) {
    const mine = services.chats.members(message.conversationId).some((member) => member.memberId === agentId);
    return mine ? { id, at: message.createdAt, message } : undefined;
  }
  const run = services.db.get<{ run_id: string }>('SELECT run_id FROM run_items WHERE id = ?', [id])?.run_id;
  if (!run || services.runs.get(run)?.agentId !== agentId) return undefined;
  return callItems(services.runs.items(run)).find((item) => item.id === id || item.result === id);
}

/** What a call gave back, whole: every part the runtime stored (tools/outputs.ts finalizeOutput), in order, each at most its share
 *  of `most` and naming its own file to read on in; without a stored copy what the journal kept. */
export function wholeOutput(services: Pick<RuntimeServices, 'files' | 'numbers'>, data: Record<string, unknown>, most = ORIGINAL_CHARS): string {
  const blobs = typeof data.outputBlob === 'string' ? [data.outputBlob] : ((data.blobIds as string[] | undefined) ?? []);
  const here = deviceOf(services.numbers);
  try {
    if (!blobs.length || !services.files) throw new Error('no stored copy');
    const cap = Math.floor(most / blobs.length);
    return blobs.map((blob) => {
      const stored = services.files!.path(blob);
      const text = readFileSync(stored, 'utf8');
      return text.length > cap ? cutText(text, outputPath(services.files!, blob), here, cap) : text;
    }).join('\n');
  } catch {
    const output = `${outputText(data)}${blobs.length ? '\n(the full output is no longer stored)' : ''}`;
    return output.length > most ? cutText(output, undefined, here, most) : output;
  }
}

/** The exact original of an item of this agent (itemById). An output past ORIGINAL_CHARS shows its head and names the
 *  stored file files.read reads on in. */
export function originalItem(services: RuntimeServices, agentId: string, id: string): string | undefined {
  const item = itemById(services, agentId, id);
  if (item?.message) return itemText(services, agentId, item, true);
  const call = item?.call;
  if (!call) return undefined;
  // What a search found in other chats is not replayed: the rights may have changed since (chat.read with a query; chat.search
  // in runs before 19.12.2026). Over-withholding is safe: any call whose arguments carry a query field.
  if (call.name === 'chat.search' || (call.name === 'chat.read' && /[{,]"query":/.test(call.args))) return `${call.name} ${call.args} → (search results are not replayed: search again)`;
  return services.secrets.redact(`${call.name} ${call.args} → ${call.status}${wholeOutput(services, call.data)}`);
}
