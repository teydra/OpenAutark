// Volatile deltas (B-049 F6). The live context (<live> in front of a turn's input: now, environment, my chats,
// tasks …) stays in a native session's history with every turn, so a resumed session gets only the sections that changed
// since the last turn it finished (each keeps its own "## " header), plus one line naming the sections no longer current.
// A new, renewed or rebuilt session – and a stateless engine – gets every section.
// State: kv 'volatile-sent', key `<agentId>|<conversationId or ''>|<engine>`, value { ref, sections: { name: { hash,
// title } }, orders?: [revision], told? } – what session `ref` held after its last finished ('done') turn, and the person's open
// lines (context/orders.ts) it was given, marked from its first answer on (agents/turn-attempt.ts) and, at a done finish,
// with those that reached it while the turn ran (agents/turn-finish.ts); another ref counts
// as nothing sent, a row without `orders` as none of those lines given. `told`: the standing text it last heard news of
// (agents/stable-delta.ts).
// Forgotten (forgetSent) when the engine compacted the session by itself (the 'compacted' event, EngineTurnResult.compacted).
// Whether a turn's live block carries a section (carries) lets a reminder's note bring its quest only when the live block
// leaves the "## Current quest" out (agents/turn-prepare.ts – one copy).
// A section told once (`once`, "## Read by" – context/read-receipts.ts) is news, not state: gone, it gets no "No longer current".
// Owns: the deltas, their "No longer current" lines and that state. Never: leaves out a changed section, or records a turn that did not finish (its sections count as unsent, so the next turn sends them again – more, never less).

import { createHash } from 'node:crypto';
import type { Db } from '../db/database.ts';
import type { EngineId } from '../../shared/model/providers.ts';
import { KvRepo } from '../store/kv.ts';
import type { VolatileSection } from '../context/prompt-volatile.ts';

export const VOLATILE_SENT_NS = 'volatile-sent';

interface SentSection { hash: string; title: string; once?: true }
export type SentSections = Record<string, SentSection>;
export interface SentKey { agentId: string; conversationId: string; engine: EngineId }
/** What a session holds: the volatile sections it was sent, the person's lines it was given (id or id@editedAt), and the hash of the standing text it was told of. */
export interface Held { sections: SentSections; orders?: string[]; told?: string }

interface Stored extends Held { ref: string }

const keyOf = (key: SentKey) => `${key.agentId}|${key.conversationId}|${key.engine}`;
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24);

/** "# My notes" → "My notes"; the section name when it has no header. */
export function sectionTitle(section: VolatileSection): string {
  const first = section.text.split('\n', 1)[0] ?? '';
  return first.replace(/^#+\s*/, '').replace(/\s*\(.*$/, '').trim().slice(0, 60) || section.name;
}

/** What session `ref` held after its last finished turn; undefined for another ref, nothing recorded or an unreadable row. */
export function sentTo(db: Db, key: SentKey, ref: string): Held | undefined {
  try {
    const stored = new KvRepo(db).get<Stored>(VOLATILE_SENT_NS, keyOf(key));
    if (!stored || stored.ref !== ref || !stored.sections || typeof stored.sections !== 'object') return undefined;
    const sections = { ...stored.sections };
    delete sections.orders; // a row from before the ids: its mark is no section
    const orders = Array.isArray(stored.orders) ? stored.orders.filter((key) => typeof key === 'string') : undefined;
    return { sections, ...(orders ? { orders } : {}), ...(typeof stored.told === 'string' ? { told: stored.told } : {}) };
  } catch { return undefined; }
}

/** After a finished turn of session `ref`: what it holds now. Never throws (without it the next turn sends all). */
export function recordSent(db: Db, key: SentKey, ref: string, held: Held, at: number): void {
  try { new KvRepo(db).set(VOLATILE_SENT_NS, keyOf(key), { ref, ...held }, at); } catch { /* bookkeeping only */ }
}

/**
 * Forgets what the session of `key` was sent: the engine compacted it, so its history no longer holds it all. The next turn on it sends every section. Never throws.
 */
export function forgetSent(db: Db, key: SentKey): void {
  try { new KvRepo(db).delete(VOLATILE_SENT_NS, keyOf(key)); } catch { /* bookkeeping only */ }
}

/**
 * The volatile text for this turn and what the session holds once it finishes. `sent` undefined (new, renewed or
 * rebuilt session, another ref, a stateless engine): every section. Else the changed sections in order, then
 * "No longer current: …" for sections the session holds that are gone now.
 */
export function volatileDelta(all: readonly VolatileSection[], sent: SentSections | undefined): { text: string; sections: SentSections } {
  const held: SentSections = {};
  // A section whose builder threw this turn keeps what the session last got of it – never "no longer current".
  for (const section of all) {
    const last = section.failed ? sent?.[section.name] : undefined;
    if (last) held[section.name] = last;
  }
  const sections = all.filter((section) => !section.failed);
  for (const section of sections) held[section.name] = { hash: hashOf(section.text), title: sectionTitle(section), ...(section.once ? { once: true as const } : {}) };
  if (!sent) return { text: sections.map((section) => section.text).join('\n\n'), sections: held };
  const changed = sections.filter((section) => sent[section.name]?.hash !== held[section.name]?.hash);
  const gone = Object.entries(sent).filter(([name, entry]) => !Object.hasOwn(held, name) && !entry?.once).map(([, entry]) => entry.title);
  const line = gone.length ? `No longer current: ${gone.join(', ')}.` : '';
  return { text: [...changed.map((section) => section.text), line].filter(Boolean).join('\n\n'), sections: held };
}

/** Whether this turn's live block (`shown`, volatileDelta's) carries section `name` – so nothing else repeats it (FIXREAL). */
export function carries(all: readonly VolatileSection[] | undefined, shown: { text: string } | undefined, name: string): boolean {
  const section = all?.find((item) => item.name === name && !item.failed && item.text);
  return Boolean(section && shown?.text.includes(section.text));
}

/** The non-blank lines of `before` and `after` that differ, in order: each run of removed lines (was) before the lines that
 *  replace it (now). Lines are compared without their trailing whitespace, which reads the same. */
export function changedLines(before: string, after: string): string[] {
  const a = before.split('\n').filter((line) => line.trim());
  const b = after.split('\n').filter((line) => line.trim());
  const ka = a.map((line) => line.trimEnd());
  const kb = b.map((line) => line.trimEnd());
  // Longest common subsequence of lines, filled from the end.
  const width = b.length + 1;
  const common = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i * width + j] = ka[i] === kb[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  const out: string[] = [];
  let was: string[] = [];
  let now: string[] = [];
  const flush = () => { out.push(...was.map((line) => `was: ${line}`), ...now.map((line) => `now: ${line}`)); was = []; now = []; };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && ka[i] === kb[j]) { flush(); i++; j++; }
    else if (j >= b.length || (i < a.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) was.push(a[i++]);
    else now.push(b[j++]);
  }
  flush();
  return out;
}
