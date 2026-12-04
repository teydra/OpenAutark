// The word search before a turn (Unterbewusstsein v2, owner 15.11.2026: "dass es sich die Suchergebnisse bekommt … Dann kann es
// dieses Suchergebnisse auswählen, die es glaubt, was wichtig ist"): the search the main AI's own knowledge.find runs
// (find/service.ts – notes, skills, references, documents, with the agent's own reach) on the text that wakes the turn. Each hit
// shows how it begins – a note's or reference's first words, read without opening it (opening counts as use). Measured 15.11. on
// 39 hand-labelled live messages: with how each begins the call chose 2.4 entries a message (9/13 helping, 2/26 wrong;
// v2/RESULTS-V2.md). 03.12.2026: the mind (mind.ts) reads the hits in its line – an entry it lists already by its number, any
// other as a fresh numbered line – and points at them by number; a pointer it gave stays in its conversation.
// Owns: which hits the mind reads and how each begins. Never: chooses itself or shows an entry the agent cannot open.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { findService, type FindCaller } from '../find/service.ts';
import type { Found } from '../find/candidates.ts';

/** Hits the mind reads at most (find's own cap is 20). */
export const HITS = 10;
/** How much of a hit's text the mind reads (a note's or reference's first words). */
const HIT_HEAD_CHARS = 200;

/** A hit with how it begins (a note's or reference's first words; a skill shows its description). */
export type Hit = Found & { head?: string };

export interface Looked {
  agent: Agent;
  conversationId?: string;
  mode?: string;
  thread: string;
}

const redact = (services: RuntimeServices, text: string): string => {
  try { return services.secrets.redact(text); } catch { return text; }
};
const callerOf = (input: Looked): FindCaller => ({ agent: input.agent, ...(input.conversationId ? { conversationId: input.conversationId } : {}), thread: input.thread, ...(input.mode ? { mode: input.mode } : {}), via: 'agent' });
const flat = (text: string, max: number) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > max ? `${line.slice(0, max)} …` : line;
};

/** A note's or reference's first words, redacted, read from the store (not opened: knowledge.open counts as use); none for other kinds. */
function headOf(services: RuntimeServices, hit: Found): string | undefined {
  if (!/^(note|ref):/.test(hit.id)) return undefined;
  try {
    const body = services.knowledge.get(hit.id.replace(/^(note|ref):/, ''))?.body;
    return body ? redact(services, flat(body, HIT_HEAD_CHARS)) : undefined;
  } catch { return undefined; }
}

/** The word search's hits for `text` this agent can open, best first (HITS, or `limit` up to find's own cap), with how each begins; none when the search fails. */
export async function searchHits(services: RuntimeServices, input: Looked & { text: string; limit?: number; signal?: AbortSignal }): Promise<Hit[]> {
  const text = input.text.trim();
  if (!text) return [];
  try {
    const found = await findService(services).find(callerOf(input), { query: text, limit: input.limit ?? HITS, ...(input.signal ? { signal: input.signal } : {}) });
    return found.map((hit) => {
      const head = headOf(services, hit);
      return head ? { ...hit, head } : hit;
    });
  } catch {
    return [];
  }
}
