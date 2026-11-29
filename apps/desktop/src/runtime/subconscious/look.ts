// What the subconscious reads and does before a turn besides the effort (Unterbewusstsein v2, owner 15.11.2026: "dass es sich
// die Suchergebnisse bekommt … Dann kann es dieses Suchergebnisse auswählen, die es glaubt, was wichtig ist. Es kann kompakten der
// Kontext und Teile davon"; 13:27: the rule of three hits goes, the model condenses with a good explanation, leanText stays the net).
// Hits: the word search the main AI's own knowledge.find runs (find/service.ts – notes, skills, references, documents, with the
// agent's own reach) on the text that wakes the turn; the call chooses freely among them. Each hit shows how it begins – a note's or
// reference's first words, read without opening it (opening counts as use). Runde „Halb“ 21.11.2026: a chosen hit reaches the turn
// as the call's own line of what it changes there (hintsOf → hints.ts, the live block's "## From my memory"), not as an opened
// entry in the trace – that stood whole in the context and was read again on every later model call. Measured 15.11. on 39
// hand-labelled live messages: with how each begins and the call's sentence it chose 2.4 entries a message (9/13 helping, 2/26
// wrong; v2/RESULTS-V2.md). An entry hinted to an agent in this runtime is not offered again in the same version.
// Owns: which hits the call reads, how they read and the chosen hits' lines. Never: chooses itself or shows an entry the agent cannot open.

import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { findService, type FindCaller } from '../find/service.ts';
import type { Found } from '../find/candidates.ts';
import { HINT_CHARS, HINTS, type MemoryHint } from './hints.ts';

/** Hits the call reads at most (find's own cap is 20). */
export const HITS = 10;
const DESCRIPTION_CHARS = 200;
/** How much of a hit's text the call reads (a note's or reference's first words). */
const HIT_HEAD_CHARS = 200;

/** A hit with how it begins (a note's or reference's first words; a skill shows its description). */
export type Hit = Found & { head?: string };

export interface Looked {
  agent: Agent;
  conversationId?: string;
  mode?: string;
  thread: string;
}

const shown = new WeakMap<object, Map<string, string>>();
const shownTo = (services: RuntimeServices): Map<string, string> => {
  let seen = shown.get(services);
  if (!seen) { seen = new Map(); shown.set(services, seen); }
  return seen;
};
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

/** The word search's hits for `text` this agent can open and was not shown in this version, best first, with how each begins; none when the search fails. */
export async function searchHits(services: RuntimeServices, input: Looked & { text: string; signal?: AbortSignal }): Promise<Hit[]> {
  const text = input.text.trim();
  if (!text) return [];
  try {
    const found = await findService(services).find(callerOf(input), { query: text, limit: HITS, ...(input.signal ? { signal: input.signal } : {}) });
    const seen = shownTo(services);
    return found.filter((hit) => seen.get(`${input.agent.id}|${hit.id}`) !== hit.version).map((hit) => {
      const head = headOf(services, hit);
      return head ? { ...hit, head } : hit;
    });
  } catch {
    return [];
  }
}

/** The hits as the call reads them: id · kind · title – description (why it was found) – how it begins. */
export function hitLines(hits: readonly Hit[]): string {
  if (!hits.length) return '';
  const lines = hits.map((hit) => `- ${hit.id} · ${hit.kind} · ${flat(hit.title, 120)}${hit.description ? ` – ${flat(hit.description, DESCRIPTION_CHARS)}` : ''} (${hit.why})${hit.head ? ` – begins: ${hit.head}` : ''}`);
  return ['What the word search found in the agent\'s knowledge for this (id · kind · title – description · why – how it begins):', ...lines].join('\n');
}

/**
 * The call's picks as hints (hints.ts), in the order picked: `chosen` holds its entries ({id, line} – the line is its own sentence
 * of what the entry changes in this turn). An id not among `hits` or without a line shows nothing. A secret opens by its handles
 * (find/secrets.ts: names and handles, never a value), every other entry by knowledge.open with its id; lines and handles are
 * redacted. Each hinted entry counts as shown to the agent in its version.
 */
export function hintsOf(services: RuntimeServices, agentId: string, chosen: readonly unknown[], hits: readonly Found[]): MemoryHint[] {
  const offered = new Map(hits.map((hit) => [hit.id, hit]));
  const seen = shownTo(services);
  const out = new Map<string, MemoryHint>();
  for (const entry of chosen) {
    if (out.size >= HINTS) break;
    const id = String((entry as { id?: unknown } | null)?.id ?? '');
    const hit = offered.get(id);
    const line = flat(redact(services, String((entry as { line?: unknown } | null)?.line ?? '')), HINT_CHARS - 2); // flat adds " …" to a cut line
    if (!hit || !line || out.has(id)) continue;
    const open = hit.kind === 'secret' ? redact(services, hit.handles ?? `secret://${id.slice('secret:'.length)}`) : `knowledge.open "${id}"`;
    out.set(id, { id, line, open });
    seen.set(`${agentId}|${id}`, hit.version);
  }
  return [...out.values()];
}
