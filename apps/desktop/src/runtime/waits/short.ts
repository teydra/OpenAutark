// `waitFor` on a step: its argument schema (one constant, added to every tool that declares `waitsOn`), and what it means as a
// source and a condition, the two things every wait here consists of (source.ts, when.ts). {text}, {gone}, {window}, {url},
// {file}, {process}, {reply} and {changed} are short forms: saved scripts, shortcuts and older PCs write them, and an agent
// says them in one word. Each is only translated here; {source, when} says anything else, as in wake.me.
// Owns: these rules, their texts and that translation. Never: looks at a source or keeps time (step.ts).

import path from 'node:path';
import type { JsonSchema, ToolContext, ToolDef, ToolOutput } from '../tools/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { lineTarget } from '../agents/chat-line.ts';
import type { WaitSource } from './record.ts';
import { sourceOf, type SourceInput } from './source.ts';
import { whenError, WHEN_MAX } from './when.ts';
import { sourceLabel } from './words.ts';

export const WAIT_ARG = 'waitFor';
export const WAIT_DEFAULT_MS = 15_000;
export const WAIT_MAX_MS = 120_000;
export const WAIT_KINDS = ['text', 'gone', 'window', 'url', 'file', 'process', 'reply', 'changed'] as const;

/** Where a tool's step shows: text and gone are looked for there ('none': it has no screen). */
export type WaitSurface = 'phone' | 'screen' | 'page';
export type WaitsOn = WaitSurface | 'none';
export type WaitKind = typeof WAIT_KINDS[number];
/** `kind`: a short form; `source`: any other; neither: a pause. */
export interface Condition { kind?: WaitKind; value: string; timeoutMs: number; source?: SourceInput; when?: string }

const STRING = { type: 'string' };

/** The argument as every agent reads it – short, because it stands on every acting tool. */
export const WAIT_FOR_PROPERTY: JsonSchema = Object.freeze({
  type: 'object',
  description: 'After the step, waits in this same call for one thing: {text} or {gone} (it shows on, or leaves, the screen or page), {window} (words of a title), {url}, {file} (it appears or changes), {process} (it ends), {reply: true} (an answer in the chat I wrote to), {changed: true} (the screen or page differs from before), or anything else as {source, when}, both as in wake.me. timeoutMs up to 120000, default 15000; alone it only pauses. The answer says whether it came and after how long; what takes longer is waited for on, and I am woken when it comes.',
  properties: {
    text: STRING, gone: STRING, window: STRING, url: STRING, file: STRING, process: STRING,
    reply: { anyOf: [{ type: 'boolean' }, STRING] },
    changed: { type: 'boolean' },
    source: { type: 'object', properties: { command: STRING, tool: STRING, args: { type: 'object' } }, additionalProperties: false },
    when: { type: 'string', maxLength: WHEN_MAX },
    timeoutMs: { type: 'integer', minimum: 100, maximum: WAIT_MAX_MS },
  },
  additionalProperties: false,
});

const bad = (message: string) => new WorkforceError('bad_request', message);

/** The one thing a `waitFor` names (reply: true → value ''), or why it cannot be waited for on this surface. */
export function conditionOf(wanted: Record<string, unknown>, on: WaitsOn, tool: string): Condition {
  const named = [...WAIT_KINDS, 'source' as const].filter((kind) => wanted[kind] !== undefined && wanted[kind] !== false);
  if (named.length > 1) throw bad(`${WAIT_ARG} takes one condition, not ${named.join(' and ')}.`);
  const timeoutMs = typeof wanted.timeoutMs === 'number' ? wanted.timeoutMs : WAIT_DEFAULT_MS;
  const kind = named[0];
  if (wanted.when !== undefined && kind !== 'source') throw bad(`${WAIT_ARG}.when is a condition over what a source gives: it needs ${WAIT_ARG}.source.`);
  if (!kind) return { value: '', timeoutMs };
  const raw = wanted[kind];
  if (kind === 'source') {
    const when = typeof wanted.when === 'string' && wanted.when.trim() ? wanted.when.trim() : undefined;
    const wrong = when === undefined ? undefined : whenError(when);
    if (wrong) throw bad(`${WAIT_ARG}.when is no JavaScript expression: ${wrong}`);
    return { value: '', timeoutMs, source: raw as SourceInput, ...(when ? { when } : {}) };
  }
  const value = kind === 'changed' || (kind === 'reply' && (raw === true || raw === 'true')) ? '' : String(raw).trim();
  if (!value && kind !== 'changed' && !(kind === 'reply' && raw !== '')) throw bad(`${WAIT_ARG}.${kind} is empty.`);
  if (kind === 'file' && !path.isAbsolute(value)) throw bad(`${WAIT_ARG}.file needs a full path.`);
  if ((kind === 'text' || kind === 'gone' || kind === 'changed') && on === 'none') throw bad(`${tool} has no screen, so ${WAIT_ARG}.${kind} has nothing to look at. window, file, process, reply, source or timeoutMs work here.`);
  if (kind === 'url' && on !== 'page') throw bad(`${WAIT_ARG}.url reads a browser page's address: it works on browser.* steps.`);
  return { kind, value, timeoutMs };
}

// ---- what a surface's tool says to a look ---------------------------------------------------------------------------

/** What chat.answers, files.list and computer.runs answer a look (each imports its own from here). */
export const NO_MESSAGES = 'No messages.';
export const NOT_THERE = '(not there)';

const CAME = 'it came';
export const CAME_WHEN = `value.startsWith(${JSON.stringify(CAME)})`;
/** What the tool of a surface answers a look: that it is there and what it saw, or that it is not (`seen` undefined). */
export const surfaceAnswer = (seen: string | undefined, more = ''): string => (seen === undefined ? `not yet${more}` : `${CAME}${!seen ? '' : seen.startsWith('\n') ? seen : ` – ${seen}`}`);
/** What it saw, without that it came. */
export const seenIn = (value: string): string => value.slice(CAME.length).replace(/^ – /, '');

// ---- a waitFor as a source and a condition --------------------------------------------------------------------------

/** What is looked at, and what it means. */
export interface Reading {
  /** One look: after the step with its answer, before it without; one that itself waits gets `ms`. `last`: what the look before gave. */
  source(ms: number, output?: ToolOutput, last?: string): WaitSource;
  /** Absent: the value changed. */
  when?: string;
  /** The pause between two looks. */
  everyMs: number;
  /** A look itself waits at most this long (the surfaces' own tools, which look at once when something moves). */
  longMs?: number;
  /** The step stands on this source itself and passed its gate. */
  own?: true;
  /** One of the short forms: nothing but its value decides, and it says itself what it saw. */
  short: boolean;
  says?(value: string): string;
  /** Ends with its step: what comes later is no answer to it. */
  ends?: true;
  label: string;
}

const FILE_WHEN = `value !== before && value !== ${JSON.stringify(NOT_THERE)}`;
const ENDED_WHEN = 'value.startsWith("not running")';
const REPLY_WHEN = `value !== ${JSON.stringify(NO_MESSAGES)}`;
/** Every condition a short form stands for. */
export const SHORT_WHENS: ReadonlySet<string> = new Set([FILE_WHEN, ENDED_WHEN, REPLY_WHEN, CAME_WHEN]);

/** The chats a `reply` listens in: the one named, else those the step writes to (chat.send's `to`), else this turn's – each with its last line now. */
function linesNow(value: string, args: Record<string, unknown>, ctx: ToolContext): string[] {
  const to = value || args.to || ctx.conversationId || ctx.split?.parentConversationId;
  const ids = (Array.isArray(to) ? to : [to]).flatMap((item) => (item ? String(item).split(/[\s,]+/) : [])).filter(Boolean);
  const chats = ids.map((id) => {
    const target = lineTarget(ctx.services, ctx.agent.id, id);
    if (!('conversationId' in target)) throw bad(`${WAIT_ARG}.reply: I am no member of a chat ${id}.`);
    return target.conversationId;
  });
  if (!chats.length) throw bad(`${WAIT_ARG}.reply: name the chat – this turn has none.`);
  return [...new Set(chats)].map((id) => `${id} #${ctx.services.chats.messages(id, { limit: 1 }).at(-1)?.seq ?? 0}`);
}

/** Undefined for a pause. Throws why this cannot be waited for. */
export function readingOf(condition: Condition, tool: ToolDef, args: Record<string, unknown>, ctx: ToolContext, watcher: (surface: WaitSurface) => ToolDef | undefined): Reading | undefined {
  const { kind, value } = condition;
  if (condition.source) {
    if (condition.source.listen) throw bad(`${WAIT_ARG}.source is read again and again; to listen to a command, wake.me has listen.`);
    const source = sourceOf(ctx, condition.source);
    if ('error' in source) throw bad(`${WAIT_ARG}.source: ${source.error}`);
    return { source: () => source, when: condition.when, everyMs: 1000, short: false, label: sourceLabel(source) };
  }
  if (!kind) return undefined;
  const label = `${kind}${value ? ` "${value}"` : ''}`;
  const fixed = (name: string, given: Record<string, unknown>) => () => ({ tool: name, args: given });
  if (kind === 'file') return { source: fixed('files.list', { path: value }), when: FILE_WHEN, everyMs: 500, short: true, label };
  if (kind === 'process') return { source: fixed('computer.runs', { program: value }), when: ENDED_WHEN, everyMs: 1000, short: true, label };
  if (kind === 'reply') return { source: fixed('chat.answers', { after: linesNow(value, args, ctx) }), when: REPLY_WHEN, everyMs: 300, short: true, label: value ? label : 'an answer in the chat' };
  const surface = kind === 'window' && tool.waitsOn !== 'phone' ? 'screen' : tool.waitsOn as WaitSurface;
  if (surface === 'page' && args.where === 'chrome') throw new WorkforceError('unavailable', `The person's own Chrome is read on the screen: ${WAIT_ARG}.window, or computer.ui_tree with ${WAIT_ARG}.`);
  const reader = watcher(surface);
  const watch = reader?.watches;
  if (!reader || !watch) throw new WorkforceError('unavailable', `Nothing here reads the ${surface}, so ${WAIT_ARG}.${kind} cannot work.`);
  const own = surface === tool.waitsOn && reader.needs?.gate === tool.needs?.gate;
  const ms = (wanted: number) => Math.ceil(Math.max(watch.minMs, Math.min(watch.maxMs, wanted)));
  return {
    source: (wanted, output, last) => ({ tool: reader.name, args: watch.args({ kind, value }, { args, output, last }, ms(wanted)) }),
    ...(own ? { own } : {}), short: true, label,
    // The next thing done on that surface changes it, so later a change says nothing any more.
    ...(kind === 'changed' ? { everyMs: watch.stateMs, ends: true, says: () => '' } : { when: CAME_WHEN, everyMs: 500, longMs: watch.maxMs, says: seenIn }),
  };
}
