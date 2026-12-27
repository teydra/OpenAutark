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
// On compaction only possible titles and standing changes survive: no confirmed hashes or orders.
// Whether a turn's live block carries a section (carries) lets a reminder's note bring its quest only when the live block
// leaves the "## Current quest" out (agents/turn-prepare.ts – one copy).
// LiveParts (engines/types.ts): `own` is Autark's instructions and structured values (including the skill catalogue,
// where descriptions are quoted data, knowledge/catalogue.ts). Engines that can send it as system or developer.
// `quoted` holds chats, tasks, skill bodies, notes and other free text. Never move a mixed section by its heading.
// A section told once (`once`, "## Read by" – context/read-receipts.ts) is news, not state: gone, it gets no "No longer current".
// Owns: the deltas, retractions and session state. A missed or stopped attempt never confirms delivery.

import { createHash } from 'node:crypto';
import type { Db } from '../db/database.ts';
import type { EngineId } from '../../shared/model/providers.ts';
import { KvRepo } from '../store/kv.ts';
import type { VolatileSection } from '../context/prompt-volatile.ts';
import type { EngineTurnResult, LiveParts } from '../engines/types.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { RoutedTurn, TurnPlan } from './turn-types.ts';

export const VOLATILE_SENT_NS = 'volatile-sent';

interface SentSection { hash: string; title: string; once?: true }
export type SentSections = Record<string, SentSection>;
export interface SentKey { agentId: string; conversationId: string; engine: EngineId }
/** What a session holds: the volatile sections it was sent, the person's lines it was given (id or id@editedAt), and the hash of the standing text it was told of. */
export interface Held { sections: SentSections; orders?: string[]; told?: string; fallback?: { sections: SentSections; standing?: true } }

interface Stored extends Held { ref: string }

/** Only fixed sections with app wording and formatted fields. Unknown sections default to quoted. */
export const OWN_SECTIONS: ReadonlySet<string> = new Set(['skills', 'around', 'models', 'now']);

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
    const fallback = stored.fallback?.sections && typeof stored.fallback.sections === 'object' ? stored.fallback : undefined;
    return { sections, ...(orders ? { orders } : {}), ...(typeof stored.told === 'string' ? { told: stored.told } : {}), ...(fallback ? { fallback } : {}) };
  } catch { return undefined; }
}

/** What the user fallback carried instead of a system or developer message. Until a capable turn, normal deltas still apply.
 *  Then compare against invalid hashes once, including removed sections (an empty catalogue, for example).
 *  Store only their titles, never their text. A no-change turn must not discard this mark. */
function viaInput(before: Held | undefined, held: Held, news: boolean): Held {
  const sections = { ...before?.fallback?.sections };
  for (const name of OWN_SECTIONS) {
    const old = before?.sections[name], current = held.sections[name], entry = current ?? old;
    if (entry && old?.hash !== current?.hash) sections[name] = { title: entry.title, hash: '' };
  }
  const standing = news || before?.fallback?.standing;
  return { ...held, fallback: { sections, ...(standing ? { standing: true } : {}) } };
}

/** After a finished turn of session `ref`: what it holds now. Never throws (without it the next turn sends all). */
export function recordSent(db: Db, key: SentKey, ref: string, held: Held, at: number): void {
  try { new KvRepo(db).set(VOLATILE_SENT_NS, keyOf(key), { ref, ...held }, at); } catch { /* bookkeeping only */ }
}

/** Remove the entire mark for this key. In-place compaction instead retains possible retractions. */
export function forgetSent(db: Db, key: SentKey): void {
  try { new KvRepo(db).delete(VOLATILE_SENT_NS, keyOf(key)); } catch { /* bookkeeping only */ }
}

/**
 * The volatile text for this turn and what the session holds once it finishes. `sent` undefined (new, renewed or
 * rebuilt session, another ref, a stateless engine): every section. Else the changed sections in order, then
 * "No longer current: …" for sections the session holds that are gone now. `own` and `quoted`: that same text in its two
 * parts, each with the line for its own sections.
 */
export function volatileDelta(all: readonly VolatileSection[], sent: SentSections | undefined): { text: string; sections: SentSections } & LiveParts {
  const held: SentSections = {};
  // A section whose builder threw this turn keeps what the session last got of it – never "no longer current".
  for (const section of all) {
    const last = section.failed ? sent?.[section.name] : undefined;
    if (last) held[section.name] = last;
  }
  const sections = all.filter((section) => !section.failed);
  for (const section of sections) held[section.name] = { hash: hashOf(section.text), title: sectionTitle(section), ...(section.once ? { once: true as const } : {}) };
  const changed = sections.filter((section) => sent?.[section.name]?.hash !== held[section.name]?.hash);
  const gone = Object.entries(sent ?? {}).filter(([name, entry]) => !Object.hasOwn(held, name) && !entry?.once);
  const textOf = (takes: (name: string) => boolean): string => {
    const empty = takes('skills') && gone.some(([name]) => name === 'skills')
      ? '# My skills\nThis list replaces the previous one. No skills are available.' : '';
    const titles = gone.filter(([name]) => name !== 'skills' && takes(name)).map(([, entry]) => entry.title);
    const line = titles.length ? `No longer current: ${titles.join(', ')}.` : '';
    return [...changed.filter(({ name }) => takes(name)).map((section) => section.text), empty, line].filter(Boolean).join('\n\n');
  };
  return { text: textOf(() => true), sections: held, own: textOf((name) => OWN_SECTIONS.has(name)), quoted: textOf((name) => !OWN_SECTIONS.has(name)) };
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

/** A fork or a resume without a mark can have an old list even when the new list is empty. A failed
 *  read keeps this placeholder until a successful read can replace it (volatileDelta). */
export function inheritedContext(): Held {
  return { sections: { skills: { title: 'My skills', hash: '' } }, told: 'uncertain' };
}

function prior(db: Db, key: SentKey, ref: string, turn: RoutedTurn): Held | undefined {
  return sentTo(db, key, ref) ?? (turn.session?.ref === ref ? inheritedContext() : undefined);
}

/** Keep possible titles but no hashes. A non-hash makes standingNews repeat either the update or the
 *  return to the start. Only compaction loses even the person's lines marked on the first answer. */
function uncertain(before: Held | undefined, turn: RoutedTurn, compacted?: Held): Held {
  const possible = { ...before?.fallback?.sections, ...before?.sections, ...turn.volatileSent?.sections, ...compacted?.sections };
  const sections = Object.fromEntries(Object.entries(possible).map(([name, entry]) => [name, { ...entry, hash: '' }]));
  const told = turn.prompt.standing || before?.fallback?.standing || compacted?.told || (compacted && before?.told) ? 'uncertain' : before?.told;
  return { sections, told, orders: compacted ? undefined : before?.orders };
}

/** One attempt, including early session events and the note written after compaction. Its session can
 *  still be bound when the engine throws, is cut or declines without returning a ref. Bookkeeping on
 *  that ref must never put it back in the result (which would bind it as an accepted session). */
export function attemptContext(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn) {
  const key = { agentId: plan.agent.id, conversationId: plan.thread, engine: turn.engine.id };
  const before = (ref: string) => prior(services.db, key, ref, turn);
  const save = (ref: string, held: Held) => recordSent(services.db, key, ref, held, services.clock.now());
  let marked = !turn.volatileSent?.orders;
  let after: Held | undefined;
  const compact = (ref: string | undefined, note?: Held) => {
    const possible = { sections: { ...after?.sections, ...note?.sections }, told: note?.told || after?.told };
    after = uncertain(ref ? before(ref) : undefined, turn, possible);
    if (ref) save(ref, after); // even if the app stops before the turn ends
    return after;
  };
  return {
    compact,
    get after() { return after; },
    answered(ref: string | undefined) {
      if (marked || after || !ref || (turn.session && turn.session.ref !== ref)) return;
      marked = true;
      save(ref, { ...(before(ref) ?? { sections: {} }), orders: turn.volatileSent!.orders });
    },
    end(ref: string | undefined, result: EngineTurnResult): EngineTurnResult {
      if (!turn.engine.caps.sessions) return result;
      if (after || result.compacted) {
        compact(result.session?.ref ?? ref); // the ref or the compaction may only be known at the end
        return { ...result, compacted: true };
      }
      if (!result.session && ref && (result.liveMissed || turn.prompt.standing || turn.prompt.live?.own)) save(ref, uncertain(before(ref), turn));
      return result;
    },
  };
}

/** A hook can miss some pieces, and Stop can follow delivery (even before turn/start). The next attempt needs
 *  the current text even if it reverted in the meantime. Only a finished turn confirms its whole input. */
export function recordAttemptContext(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, result: EngineTurnResult, held?: Held): void {
  if (!result.session || !turn.engine.caps.sessions) return;
  const key = { agentId: plan.agent.id, conversationId: plan.thread, engine: turn.engine.id };
  const ref = result.session.ref;
  if (result.compacted) return; // attemptContext already kept the possible contents, including the fresh note
  if (!result.liveMissed && (result.stop === 'done' || !(turn.prompt.standing || turn.prompt.live?.own))) {
    if (held) {
      const confirmed = result.liveFallback ? viaInput(prior(services.db, key, ref, turn), held, !!turn.prompt.standing) : held;
      recordSent(services.db, key, ref, confirmed, services.clock.now());
    }
    return;
  }
  const possible = uncertain(prior(services.db, key, ref, turn), turn);
  recordSent(services.db, key, ref, { ...possible, orders: held?.orders ?? possible.orders }, services.clock.now());
}
