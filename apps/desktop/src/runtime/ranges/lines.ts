// What the synthetic tagger reads: source chat lines and structural run event labels, with journal pointers.
// Provider provenance on a result is not transitive; its text could reappear in a later unmarked answer or call.
// No run-item body, argument, summary or preview is prompt input, even when its origin is absent.
// Owns: rows → lines. Never: reads or writes anything (streams.ts), stores a line (they are thrown away after the call).

import type { Message } from '../../shared/model/chat.ts';
import type { Run, RunItem } from '../../shared/model/runs.ts';
import { googleOrigin, restrictedOrigins, sourceOrigins } from '../../shared/model/source-origins.ts';

export interface Line {
  text: string;
  /** The first and last item this line stands for (message ids, or run_items ids). */
  first: string;
  last: string;
  time: number;
}

const two = (value: number): string => String(value).padStart(2, '0');

/** Render a timestamp in local time for the history reader. */
export function stamp(at: number): string {
  const date = new Date(at);
  return `${two(date.getDate())}.${two(date.getMonth() + 1)} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

export function cut(text: unknown, max: number): string {
  const one = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/**
 * Restricted source handling: the model that tags is a second AI provider, so
 * the text of a row brought in from Google never goes to it – only a stub naming where it came from. The runtime, not the
 * model, puts origins and expiry on the range (store/ranges.ts).
 */
function withheld(meta: object | undefined): string | undefined {
  const origins = sourceOrigins(meta);
  if (!restrictedOrigins(origins)) return undefined;
  const google = origins.find(googleOrigin);
  return `[${google?.startsWith('google-calendar:') ? 'google-calendar' : google ? 'Google source' : 'unverified origin'} line – withheld]`;
}

/**
 * A chat message that says something: typed words or a turn's answer, finished – never a status or task row.
 */
export function saysSomething(message: Message): boolean {
  return (message.kind === 'text' || message.kind === 'answer') && message.state !== 'streaming'
    && Boolean(message.body.trim() || message.attachments?.length);
}

export function chatLines(messages: readonly Message[]): Line[] {
  return messages.filter(saysSomething).map((message) => {
    const stub = withheld(message.meta);
    if (stub) return { text: stub, first: message.id, last: message.id, time: message.createdAt };
    const files = message.attachments?.length ?? 0;
    return {
      text: `${stamp(message.createdAt)} ${message.authorKind}: ${cut(message.body, 700)}${files ? ` [${files} attached]` : ''}`,
      first: message.id, last: message.id, time: message.createdAt,
    };
  });
}

/** Calls that only look after the agent's own context or wait: no part of any piece of work. */
const SILENT = new Set(['context.fold', 'context.list', 'context.restore', 'model.set', 'tools.find', 'wait', 'agents.split_results']);

// Structural labels only: human titles, role names, arguments, file paths and outputs are not source metadata.
const OWN_LINE = new Set(['chat.send', 'tasks.add', 'tasks.update', 'tasks.remind', 'memory.write', 'skills.save',
  'agents.split', 'agents.split_tell', 'agents.create']);
const NOTE_LABEL = new Map([
  ['Answer', 'answered'], ['Update', 'gave an update'], ['To my origin', 'reported to the split origin'], ['Hand-over', 'handed work over'],
]);

function noteLabel(item: RunItem): string | undefined {
  if (item.kind === 'note') return NOTE_LABEL.get(item.name ?? '');
  if (item.kind === 'tool_result' && item.data.ok === false) return 'a tool failed';
  return undefined;
}

/** One turn's lines. `about` says where it came from (its task or chat); it leads the turn so a reader can tell turns apart. */
export function runLines(run: Run, items: readonly RunItem[], about: string): Line[] {
  const lines: Line[] = [];
  let did: { texts: string[]; time: number; first: string; last: string } | undefined;
  let head: string | undefined; // silent items before the first line are its start
  const push = (text: string, first: string, last: string, time: number): void => {
    lines.push({ text, first: head ?? first, last, time });
    head = undefined;
  };
  const flush = (): void => {
    if (did) push(`did: ${did.texts.join('; ')}`, did.first, did.last, did.time);
    did = undefined;
  };
  const silent = (id: string): void => {
    if (did) did.last = id;
    else if (lines.length) lines.at(-1)!.last = id;
    else head ??= id;
  };
  for (const item of items) {
    const stub = withheld(item.data);
    if (stub) {
      flush();
      push(stub, item.id, item.id, item.createdAt);
      continue;
    }
    if (item.kind === 'tool_call') {
      const raw = item.name ?? '';
      if (SILENT.has(raw)) { silent(item.id); continue; }
      // Use a finite set of journal event labels, not arbitrary connector or custom tool names.
      const label = OWN_LINE.has(raw) ? raw : 'called a tool';
      if (OWN_LINE.has(raw)) {
        flush();
        push(label, item.id, item.id, item.createdAt);
      } else {
        if (did && did.texts.length >= 4) flush();
        if (did) { did.texts.push(label); did.last = item.id; }
        else did = { texts: [label], time: item.createdAt, first: item.id, last: item.id };
      }
      continue;
    }
    const label = noteLabel(item);
    if (!label) { silent(item.id); continue; }
    flush();
    push(label, item.id, item.id, item.createdAt);
  }
  flush();
  const lead = lines[0];
  if (lead) lines[0] = { ...lead, text: `— turn ${stamp(run.startedAt ?? lead.time)}${about ? ` (${about})` : ''} —\n${lead.text}` };
  return lines;
}
