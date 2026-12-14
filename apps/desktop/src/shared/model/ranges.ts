// Tagged ranges of the history: a stretch of one stream that is one piece of work or one decision
// thread, marked by the small model with a kind, tags, keywords and a short gist. A range holds
// pointers only (item ids and times), never a copy of the text: the journal (runs, run_items, messages) stays the only record.
// Streams: 'chat:<conversationId>' (its messages), 'agent:<agentId>' (the run log of its own turns, one stream across
// turns) and 'part:<splitId>' (one split part's runs). Tags are kept once per scope (derived data keeps its
// source's scope). Owns: these shapes and the stream keys. Never: behaviour (runtime/ranges/**).

import type { Scope } from './scope.ts';

export const RANGE_KINDS = ['decision', 'rule', 'fact', 'attempt', 'result', 'question'] as const;
export type RangeKind = typeof RANGE_KINDS[number];

/** Synthetic label only; not ownership or authorization. */
export type RangeScope = Scope;

export type StreamKind = 'chat' | 'agent' | 'part';

/** Origin retention rule: data whose origin starts so must be gone 29 days after
 *  it was read, and is never shown to the tagging model as an example. */
export const GOOGLE_ORIGIN = 'google-';
export const GOOGLE_KEPT_MS = 29 * 86_400_000;

export interface Range {
  id: string;
  stream: string;
  /** First and last item of the stretch: message ids (a chat) or run_items ids (a run log). */
  fromItem: string;
  toItem: string;
  tFrom: number;
  tTo: number;
  /** Who did it, for a reader: an agent's name, "part of <agent> · <model> · <effort>", or a chat's authors. */
  by: string;
  /** The agent whose run log it is (also of a part's origin); absent on a chat stretch. */
  agentId?: string;
  /** The one task the whole stretch worked on, if it did: once that task is done, its result is the gist. */
  taskId?: string;
  kind: RangeKind;
  /** Canonical tag names of the range's scope. */
  tags: string[];
  keywords: string[];
  gist: string;
  scope: RangeScope;
  /** Where data in the stretch came from: the distinct origins of the rows it covers (a run item's data or a message's
   *  meta). Includes UNKNOWN_ORIGIN for malformed metadata (source-origins.ts). */
  origins: string[];
  /** When the range must be gone (no job reads it yet): its oldest Google row + GOOGLE_KEPT_MS; a re-tag never moves it
   *  later. Absent: it holds no Google data. */
  expiresAt?: number;
  /** Closed: it is never extended again. The open range of a stream is its newest one that is not closed. */
  closed: boolean;
  /** How many lines the small model has seen of it (a size bound, not a count of the rows between the pointers). */
  size: number;
}

export type TagKind = 'entity' | 'topic';

export interface Tag {
  name: string;
  /** Other spellings of the same thing, as they were seen in this scope. */
  aliases: string[];
  /** entity: one specific named thing (only an exact entity tag crosses a manager's branch); topic: a subject. */
  kind: TagKind;
  uses: number;
  scope: RangeScope;
}

export function streamKey(kind: StreamKind, id: string): string {
  return `${kind}:${id}`;
}

export function parseStream(stream: string): { kind: StreamKind; id: string } | undefined {
  const cut = stream.indexOf(':');
  const kind = stream.slice(0, cut) as StreamKind;
  return cut > 0 && (kind === 'chat' || kind === 'agent' || kind === 'part') ? { kind, id: stream.slice(cut + 1) } : undefined;
}
