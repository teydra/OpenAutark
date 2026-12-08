// Who the A2A intake agent is (split out of intake.ts, A2A NO-GO 98936b98): its mark on its synced row, this PC's kv entry,
// and – for a record made before the mark – the foreign agent's request it owns; the start's reconcile of old records. Light
// on purpose: the sync's table rules (devices/sync/tables.ts) read the mark here without the intake agent's tool and gate graph.
// Review #412 (Felix 05.12.2026): a turn keeps the answer it began with (or a stricter one) to its end (beginTurnFence …
// endTurnFence, agents/turn.ts). NO-GO #417 (Felix 05.12.2026): a request moves only between the person and marked intake
// agents (requestMoveRefusal), so its owner is fenced for good from the durable task row, and a turn that began open takes no
// steered text once fenced (heldFromOpenTurn). Review #419 (Felix 05.12.2026): the rule sits at the one write boundary of
// task rows (settleRequestOwner, called by tasks/repo.ts insert/save – the give, the undo, the archive, every sync write,
// first or later), and an agent that ever held a request stays fenced when it owns none any more (the row's synced ledger
// `a2aHolders` and this PC's kv `held:<agent>`). Felix #420: a colleague reads a request only as withheld (requestWithheld).
// Felix #433 (05.12.2026): three protections apart – a task whose lineage is unclear (its parent not here) is held back from
// every colleague (withheldFrom: context, lists, searches, rooms, wakes); a part an older write left with a colleague is held
// back by the same read, with no write first; a former holder is classified on its own synced row (marks.ts HELD_FLAG).
// Felix #456 / #460 (05.12.2026): a task below a row that carries A2A gets the request's key in its own row at the write boundary
// (`ledger.a2aOf`, apart from its origin, which stays what its writer set – the chat, the mail scope), so a part is A2A data by
// itself – also on a PC its request has not reached yet (db/a2a-schema.ts marker, a2a/floor.ts floor).
// Owns: the mark, the identity answer (fail-closed), marking, the move rule and its write boundary, who a
// task is held back from. Never: makes the agent (intake.ts ensureIntake) or fences a call; the kv records and the lineage query are marks.ts.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';
import { a2aKeyAbove, a2aOriginAt, a2aPartMarkSql, heldHere, heldKey, HELD_FLAG, KV_NS, lineageOf, OBJECT_JSON, partMarkOf, PART_KEY } from './marks.ts'; // Felix #433: kv namespace, lineage, the former holder's flag; #456/#460 the part's mark and the key above

export { KV_NS };

/**
 * Delta review a5c0fd07 (Felix 05.12.2026, identity): who the intake agent is travels with its record. The kv entry
 * lives on the PC that made the agent only (kv is no synced table, devices/sync/tables.ts), while the agent and its tasks
 * go to every linked CEO PC – where a moved agent (agents.update device or homes, a takeover, a removed PC) would run its
 * turns unfenced. So the agent's row carries this mark in its `template` column: synced with the row, set by no hire (no
 * template file has this key, hire.ts refuses an unknown one) and by no edit (agents.update never patches `template`,
 * org/patch.ts). Its id may be re-stamped by a merge (numbers/restamp.ts) – the mark stays on the row. NO-GO 98936b98: it is
 * in the row from the first save (Org.create `mark`), and the sync never takes it off (tables.ts agents write).
 */
export const INTAKE_MARK = 'a2a-intake';
const KV_KEY = 'intake';

export const kvIntake = (s: Pick<RuntimeServices, 'db'>): string | undefined => s.db.get<{ value: string }>('SELECT value FROM kv WHERE ns = ? AND key = ?', [KV_NS, KV_KEY])?.value;

/** Names `id` as this PC's intake agent in its kv. */
export function setKvIntake(s: Pick<RuntimeServices, 'db' | 'clock'>, id: string): void {
  if (kvIntake(s) !== id) s.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (ns, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at', [KV_NS, KV_KEY, id, s.clock.now()]);
}

/** The intake agent's id when this PC's kv names it, else undefined (the core's reading; the fence asks isIntakeAgent). */
export function intakeAgentId(s: Pick<RuntimeServices, 'db'>): string | undefined {
  try { return kvIntake(s); } catch { return undefined; }
}

/**
 * NO-GO 98936b98 (Felix 05.12.2026, old records): a foreign agent's request – the top-level task the A2A core makes for it
 * (core.ts make: created by the system, origin `a2a:<key>`; the task and its origin are synced) – owned by `agentId`, in any
 * state. An intake agent made before the mark existed carries none, and a PC it moved to has no kv entry; but every intake
 * agent owns at least the request it was made for. So an unmarked owner of a request counts as one: its identity is unclear
 * and its turns are fenced. A hand-over is no request (it has a parent and the intake agent made it), so the colleague who
 * works one stays unfenced.
 *
 * Felix #412 asked that a colleague who took a request over be free again once it ends; Felix #417 (05.12.2026) found the
 * release rested on a 24-hour change log and would hand a later normal turn a context that held the stranger's request. Both
 * are answered by one rule (below): no colleague takes a request over – it moves only between the person and marked intake
 * agents (tasks/give.ts, tasks/owners.ts handOver, the sync's tasks write) –, so whoever owns one, in any state, is fenced for
 * good, and the colleague's normal work is never fenced at all. A row that cannot be read throws, and isIntakeAgent answers yes.
 */
const REQUESTS = `t.assignee_kind = 'agent' AND t.parent_id IS NULL AND t.created_by = ? AND t.source LIKE 'a2a:%'`;
/**
 * Felix #417 (05.12.2026, provenance that lasts): #412's release once a request ended leaned on the change log, which keeps
 * its entries 24 hours – after that an old record that got its request back by an undo could no longer be told from a
 * colleague, and was freed. So nobody is freed by a request's state any more: the owner of a request, in any state, is
 * fenced, read from the request's own synced row, which is kept for good. That fences nobody who should work freely, because
 * a request moves only between the person and agents that carry the mark (requestMoveRefusal below – the give, the archive's
 * successor, and an incoming sync row from a PC on older code); its parts follow the same rule (Felix #426: no hand-over to
 * a colleague). An unmarked owner is an old record or a request moved before this rule: unclear, fenced, and its
 * request stays with it (it can be finished, not moved – moving it would free the agent whose context held it).
 */
const ownsRequest = (s: Pick<RuntimeServices, 'db'>, agentId: string): boolean => Boolean(s.db.get(`SELECT 1 FROM tasks t WHERE t.assignee_id = ? AND ${REQUESTS} LIMIT 1`, [agentId, SYSTEM_ID]));

/** The fields of a task (its view or its synced row, read alike) that say whether it is a foreign agent's request. */
export type RequestShape = { parentId?: string | null; createdBy?: string | null; source?: string | null; ledger?: { a2aOf?: unknown } | null };

/**
 * Felix #464: a task that carries a part's mark in its own ledger (`ledger.a2aOf`, marks.ts partMarkOf – the in-memory half of the one
 * rule) is a part of a foreign agent's request by its own row, whether its parent row is here or not.
 */
const carriesPartMark = (task: RequestShape): boolean => Boolean(task.ledger) && partMarkOf({ ledger: task.ledger! }) !== undefined;

/** A foreign agent's request: the top-level task the A2A core makes (created by the system, origin `a2a:<key>`). */
export function isRequest(task: RequestShape): boolean {
  return !task.parentId && task.createdBy === SYSTEM_ID && typeof task.source === 'string' && task.source.startsWith('a2a:');
}

type Reader = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org' | 'bus'>>;

/** Whether `agentId`'s synced row carries the intake agent's mark (the org's view of it, else the row) – one that cannot be read does not (fail-closed for a move). */
function marked(s: Reader, agentId: string | undefined | null): boolean {
  if (!agentId) return false;
  try {
    if (s.org) return s.org.get(agentId)?.template === INTAKE_MARK;
    return s.db.get<{ template: string | null }>('SELECT template FROM agents WHERE id = ?', [agentId])?.template === INTAKE_MARK;
  } catch { return false; }
}

/**
 * Felix #417: why request `task` may not move from its owner to `to` (undefined: it may). A request goes only to the person
 * or to an agent that carries the intake agent's mark, and only from the person or such an agent: a colleague never owns one
 * (so the fence never has to be lifted from a context that held a stranger's request), and an unmarked owner keeps its
 * request (an old record: moving it would free it). The person reads this text when the give is refused.
 */
export function requestMoveRefusal(s: Reader, task: RequestShape & { assigneeKind?: string | null; assigneeId?: string | null }, to: { kind: string; id?: string }): string | undefined {
  if (!isRequest(task)) return (carriesPartMark(task) || (task.parentId && partOfRequest(s, task.parentId))) && !mayHoldRequest(s, to) ? PART_REFUSAL : undefined; // #464: a marked part too, with no parent row
  if (task.assigneeKind === 'agent' && !marked(s, task.assigneeId)) return 'This request of a foreign agent (A2A) stays with its owner: it is an old record whose owner is fenced for good, so the request cannot move.';
  return mayHoldRequest(s, to) ? undefined
    : 'A request of a foreign agent (A2A) stays with the A2A intake agent (A2A-Annahme) or the person, so no colleague\'s own context ever holds the stranger\'s request (a hand-over to colleagues is switched off, Felix #426).';
}

/**
 * Felix #426 (05.12.2026): no unchecked hand-over reaches a colleague. A colleague's work order would need a release by
 * someone independent of the intake agent, whose context held the stranger's words; this build has none (the text check of
 * bdc732d9 is no release – a restated instruction passes it). So the hand-over is off, fail-closed: a part of a request – a
 * task anywhere below one, made by the intake agent, the person, a direct write or a PC on older code – is owned only by the
 * person or a marked intake agent, like the request itself. The person who wants a colleague on it writes that colleague a
 * task of their own, outside the request.
 */
const PART_REFUSAL = 'A part of a foreign agent\'s request (A2A) stays with the A2A intake agent (A2A-Annahme) or the person: a hand-over to a colleague is switched off until it can be released independently of the intake agent. To put a colleague on it, write them a task of your own outside the request.';

/**
 * Whether the task `parentId` is a foreign agent's request or lies below one – so a task under it is a part of the request
 * (the write boundary's question). Fail-closed: a chain deeper than PART_DEPTH (or a loop) and a store that cannot be read
 * count as a part. An unclear lineage (Felix #433: a parent not here) is no known part here – the write boundary leaves its
 * owner until the lineage is clear (tables.ts adopts the task then); until that moment the read side holds it back from
 * every colleague (withheldFrom), so "no part" never means "visible".
 */
export function partOfRequest(s: Pick<RuntimeServices, 'db'>, parentId: string): boolean {
  return lineageOf(s, parentId) === 'request';
}

/**
 * Felix #426: the write boundary's rule for a part (settleRequestOwner hands every other row here). A part stays below its
 * request (a write that takes it out keeps the old parent), and an owner that may not hold a request does not get it: the
 * previous owner stays when it may, else the person. True when `next` differs from what was asked.
 */
function settlePart(s: Reader, before: OwnedTask | undefined, next: OwnedTask): boolean {
  let changed = false;
  const wasPart = Boolean(before?.parentId) && partOfRequest(s, before!.parentId!);
  if (wasPart && next.parentId !== before!.parentId) { next.parentId = before!.parentId; changed = true; }
  // Felix #456 / #460: a task below a row that carries A2A carries the request's key in its own row (`ledger.a2aOf`, one write with
  // the task) – so on a PC its request has not reached yet the row alone marks the data file (db/a2a-schema.ts tasks) and raises the
  // floor (a2a/floor.ts). The mark sits apart from the origin: `next.origin` (the chat it started from, the mail) is never touched.
  // A mark the stored row has is never taken off by a row that comes without it (a PC before this rule sends its own ledger).
  const mark = (next.parentId ? a2aKeyAbove(s.db, next.parentId) : undefined) ?? (before ? partMarkOf(before) : undefined);
  if (mark && partMarkOf(next) !== mark) { next.ledger = { ...next.ledger, [PART_KEY]: mark }; changed = true; }
  // Felix #464: a row that carries the mark is a part by its own row – also with no parent row here (stored top-level until its
  // request comes) – so its owner is settled in this very write, like a part with a resolvable chain. An unmarked task whose parent
  // is not here stays as it is (it may be an ordinary subtask that came first, #433).
  const partByMark = partMarkOf(next) !== undefined;
  if (!partByMark && (!next.parentId || !(wasPart || partOfRequest(s, next.parentId)))) return changed;
  // Felix #433 (requirement 3): an agent that owned a part here (an older write left it with it, below its request) may hold
  // the stranger's words in its context – it is a former holder for good, like a request's. Konrad #2273 / Felix #436: a task
  // that only now turns out to be a part (`before` was top-level – its lineage was unclear, so it was neither shown to nor woke
  // anyone here) names an owner by assignment alone: that is a refused assignment, not a takeover, and classifies nobody.
  // #464: a stored row that already carried the mark was a part before this write – its owner (an older write left it) is a holder.
  // Felix #468: ...but only when that agent really took the part over (tookOver: a run of its own on it) – a stored row that merely names it as the
  // assignee proves where the task came from, not that its context ever held the stranger's words, and the flag costs it its rights for good.
  if ((wasPart || (before && partMarkOf(before) !== undefined)) && before?.assigneeKind === 'agent' && before.assigneeId && !marked(s, before.assigneeId) && tookOver(s, before.assigneeId, before.id)) noteHeld(s, [before.assigneeId], next.updatedAt);
  if (mayHoldRequest(s, { kind: next.assigneeKind, id: next.assigneeId })) return changed;
  if (before && mayHoldRequest(s, { kind: before.assigneeKind, id: before.assigneeId })) {
    next.assigneeKind = before.assigneeKind;
    if (before.assigneeId) next.assigneeId = before.assigneeId; else delete next.assigneeId;
    if (before.assignedBy) next.assignedBy = before.assignedBy; else delete next.assignedBy;
  } else {
    next.assigneeKind = 'human';
    delete next.assigneeId;
    next.assignedBy = SYSTEM_ID;
  }
  return true;
}

/**
 * Felix #468 (05.12.2026, review of 5644f714): whether agent `agentId` really took the part `taskId` over – it ran on it. The run is the one record
 * that its context held the stranger's words (the flag's reason: an agent whose context held them is fenced for good); the A2A mark and the
 * assignee column only say where the task came from and whom a write named. The proof is a `runs` row of this PC (the agent's) with the task as
 * its `task_id` or as its conversation (a task's room has the task's id; a run copied from a linked PC by the ledger sync carries the conversation).
 * A PC that never ran the agent on it does not know – that PC learns the classification from the agent's own synced row (marks.ts HELD_FLAG),
 * which the PC that ran it wrote. No new table, no new column. A store that cannot be read counts as a takeover (fail-closed, as before).
 * Felix #471 (review of 625f486f): the run must also have started at or after the task's A2A origin (marks.ts a2aOriginAt: the latest `created_at`
 * in the chain from the task up – a request is made with its origin, a part cannot hold the stranger's words before the rows above it exist). A run
 * older than that was linked to the id but never saw the stranger's words, so it proves nothing; a run with no start time cannot be placed and does
 * not count either. Kept for the doubtful case: the task itself stays closed to the colleague (lineageOf), only the permanent flag waits for proof.
 */
function tookOver(s: Pick<RuntimeServices, 'db'>, agentId: string, taskId: string): boolean {
  try {
    const since = a2aOriginAt(s.db, taskId); // #471: no run counts that started before the task could hold the stranger's words
    if (since === undefined) return false;
    return Boolean(s.db.get('SELECT 1 FROM runs WHERE agent_id = ? AND (task_id = ? OR conversation_id = ?) AND started_at >= ? LIMIT 1', [agentId, taskId, taskId, since]));
  } catch { return true; }
}

/** The person, or an agent whose synced row carries the intake agent's mark. */

export function mayHoldRequest(s: Reader, who: { kind?: string | null; id?: string | null }): boolean {
  return who.kind === 'human' || (who.kind === 'agent' && marked(s, who.id));
}

/**
 * Felix #419 (05.12.2026): the agents whose context ever held request rows of this company – kept for good, in two places.
 * The request's own ledger (`a2aHolders`, a column of the synced row, so every PC learns it with the row; the shared write
 * boundary below only ever adds to it) and this PC's kv (`held:<agent>`, never removed, so a ledger an older PC wrote
 * without the list takes nothing away here). An agent named in either stays fenced when it no longer owns any request –
 * the unclear old intake agent's fence hangs on no current owner.
 */
// Felix #427 (05.12.2026): the ledger kept the last 200 holders, so a PC that joined later lost the older ones without a
// word. Now it keeps every holder – the list only grows, by agent ids, and an id is kept only when it is one (a string of at
// most HOLDER_ID_MAX characters); its size is bounded by the agents that ever owned the request on some PC.
const HOLDER_ID_MAX = 200;
const HELD_IN_LEDGER = `SELECT 1 FROM tasks t, json_each(CASE WHEN json_valid(t.ledger) THEN t.ledger ELSE '{}' END, '$.a2aHolders') h
  WHERE t.parent_id IS NULL AND t.created_by = ? AND t.source LIKE 'a2a:%' AND h.value = ? LIMIT 1`;

/** Whether `agentId` ever held a request or a part of one (its row's flag, the ledger of a request row, or this PC's kv). Throws when the store cannot be read. */
function heldRequest(s: Pick<RuntimeServices, 'db'>, agentId: string): boolean {
  if (heldHere(s.db, agentId)) return true;
  if (s.db.get(`SELECT 1 FROM agents WHERE id = ? AND json_extract(${OBJECT_JSON('permissions')}, '$.${HELD_FLAG}') = 1`, [agentId])) return true;
  return Boolean(s.db.get(HELD_IN_LEDGER, [SYSTEM_ID, agentId]));
}

/**
 * Notes former holders for good: this PC's kv and the flag on each one's synced row (an agent not here yet gets it when its
 * row arrives – tables.ts reads the kv). A row it flagged is announced after the write (agent.upserted), so the sync carries
 * the flag at once; the intake agent itself needs none (its mark fences it).
 */
function noteHeld(s: Reader, ids: readonly string[], now: number): void {
  const flagged: string[] = [];
  for (const id of ids) {
    s.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (ns, key) DO NOTHING', [KV_NS, heldKey(id), String(now), now]);
    const changes = s.db.run(`UPDATE agents SET permissions = json_set(${OBJECT_JSON('permissions')}, '$.${HELD_FLAG}', 1), updated_at = ?
      WHERE id = ? AND template IS NOT ? AND json_extract(${OBJECT_JSON('permissions')}, '$.${HELD_FLAG}') IS NOT 1`, [now, id, INTAKE_MARK]).changes;
    if (changes) flagged.push(id);
  }
  const { bus, org } = s;
  if (flagged.length && bus && org) queueMicrotask(() => { for (const id of flagged) { const agent = org.get(id); if (agent) bus.emit('agent.upserted', agent); } });
}

/** The task fields the write boundary reads and corrects (a Task; loose so the repo and the sync pass theirs). */
export type OwnedTask = {
  id: string; parentId?: string; createdBy: string; origin?: { source?: string; label?: string };
  assigneeKind: string; assigneeId?: string; assignedBy?: string; updatedAt: number; ledger: { a2aHolders?: string[]; a2aOf?: string };
};
const shapeOf = (task: OwnedTask): RequestShape => ({ parentId: task.parentId, createdBy: task.createdBy, source: task.origin?.source, ledger: task.ledger });

/**
 * Felix #419 (05.12.2026, the shared write boundary): every write of a task row – a give, an undo, the archive's successor,
 * a quick edit, an incoming sync row (first or later), a test's repo call – goes through tasks/repo.ts insert or save, and
 * each of them puts `next` through this first. For a foreign agent's request (`before` or `next`, isRequest):
 *  - the owner moves only as requestMoveRefusal allows (the same rule give.ts names to the person): a refused move keeps
 *    `before`'s owner – also an unmarked old owner's, which keeps its request;
 *  - a new row (no `before`: made here, or a PC's first sync of it) whose owner may not hold one goes to the person – a
 *    colleague never owns a request, not even for the first write;
 *  - it stays top-level (a parent would make it no request, and the next write free to move it);
 *  - its ledger's `a2aHolders` only grows: every agent that owned it before this write and every one the incoming row's own
 *    ledger names, each noted in this PC's kv too. An owner that was only asked for and refused is no holder (Konrad #2273).
 * Mutates `next`; true when it differs from what was asked (the sync sends the kept row back, devices/sync/tables.ts).
 * A store that cannot be read refuses the move (marked() answers no), so a request then stays where it was or with the person.
 */
export function settleRequestOwner(s: Reader, before: OwnedTask | undefined, next: OwnedTask): boolean {
  const was = before ? isRequest(shapeOf(before)) : false;
  if (!was && !isRequest(shapeOf(next))) return settlePart(s, before, next);
  let changed = false;
  if (was && next.parentId) { delete next.parentId; changed = true; }
  const asked = { kind: next.assigneeKind, id: next.assigneeId ?? undefined };
  const same = before && before.assigneeKind === asked.kind && (before.assigneeId ?? undefined) === asked.id;
  if (!same) {
    const refusal = before
      ? requestMoveRefusal(s, { ...shapeOf(before), assigneeKind: before.assigneeKind, assigneeId: before.assigneeId }, asked)
      : mayHoldRequest(s, asked) ? undefined : 'a new request goes to the intake agent or the person';
    if (refusal) {
      if (before) {
        next.assigneeKind = before.assigneeKind;
        if (before.assigneeId) next.assigneeId = before.assigneeId; else delete next.assigneeId;
        if (before.assignedBy) next.assignedBy = before.assignedBy; else delete next.assignedBy;
      } else {
        next.assigneeKind = 'human';
        delete next.assigneeId;
        next.assignedBy = SYSTEM_ID;
      }
      changed = true;
    }
  }
  const incoming = Array.isArray(next.ledger?.a2aHolders) ? next.ledger.a2aHolders.filter((id): id is string => typeof id === 'string') : [];
  // Konrad #2273 / Felix #436: a refused assignment is no takeover – the colleague it named never held the request, so it is
  // not classified (it keeps its rights, and its ordinary tasks wake it as before). Only those that held it count: the owner
  // before this write, the ledger that came with the row, and the owner the rule leaves (a marked intake agent or the person).
  // The one exception is the agent this PC's kv names as the intake agent (an old record made before the mark): it is no
  // colleague that was asked for – it is the intake agent itself, whose context made and held the request.
  const intakeHere = asked.kind === 'agent' && asked.id && intakeAgentId(s) === asked.id ? asked.id : undefined;
  // Felix #471: ...and an unmarked owner (an old record's colleague, kept by the move rule) is a holder only when he really ran on the request after it
  // was made (tookOver) – the stored assignee alone is no takeover; a marked intake agent, the kv's intake agent and the ledger's own names are as before.
  const holderOf = (kind: string | undefined, id: string | undefined): string | undefined => {
    if (kind !== 'agent' || !id) return undefined;
    return marked(s, id) || id === intakeHere || tookOver(s, id, (before ?? next).id) ? id : undefined;
  };
  const owners = [holderOf(before?.assigneeKind, before?.assigneeId), holderOf(next.assigneeKind, next.assigneeId), intakeHere];
  const kept = Array.isArray(before?.ledger?.a2aHolders) ? before.ledger.a2aHolders : [];
  const all = [...kept, ...incoming, ...owners].filter((id): id is string => typeof id === 'string' && id !== '' && id.length <= HOLDER_ID_MAX);
  // Felix #427: every holder stays – no cap that would drop the oldest (a PC that joins later, without this PC's kv, reads them here only).
  const seen = new Set<string>();
  const holders = all.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
  if (holders.length !== incoming.length || holders.some((id, index) => incoming[index] !== id)) {
    next.ledger = { ...next.ledger, a2aHolders: holders };
    if (holders.some((id) => !incoming.includes(id))) changed = true;
  }
  noteHeld(s, holders, next.updatedAt);
  return changed;
}

/**
 * Konrad #2238 / Felix #420 (05.12.2026): whether a foreign agent's request is shown to `readerId` only as its title – its
 * notes (the sender's original text), facts, result, checklist and room are for the person and marked intake agents. A
 * colleague sees the request and its parts only as withheld (Felix #426: no hand-over reaches a colleague), never the stranger's words.
 */
export function requestWithheld(s: Partial<Pick<RuntimeServices, 'db' | 'org'>>, task: RequestShape, readerId: string): boolean {
  // Felix #426: a part of a request too – a colleague never owns one now, and one an older write left with it shows only as withheld.
  // Felix #464: and a task that carries the part mark in its own row, whether its parent row is here or not.
  if (!isRequest(task) && !carriesPartMark(task) && !(task.parentId && s.db && partOfRequest(s as Pick<RuntimeServices, 'db'>, task.parentId))) return false;
  if (readerId === HUMAN_ID || isPersonId(readerId)) return false;
  if (!s.db && !s.org) return true; // nothing to read who it is: withheld
  return !mayHoldRequest(s as Reader, { kind: 'agent', id: readerId });
}

/** What a colleague reads in place of a foreign agent's request (context/quest-text.ts, context/task-text.ts). */
export const WITHHELD = 'Held back: an A2A request of a foreign agent, a part of one, or a task whose origin is not clear yet – its text, room and work are for the A2A intake agent and the person only; a hand-over to colleagues is switched off.';

/** requestWithheld for a task view or row (its origin carries the source); with its id, also its whole lineage (withheldFrom). */
export function taskWithheld(s: Partial<Pick<RuntimeServices, 'db' | 'org'>>, task: { id?: string; parentId?: string | null; createdBy?: string | null; origin?: { source?: string }; ledger?: { a2aOf?: unknown } | null }, readerId: string): boolean {
  if (requestWithheld(s, { parentId: task.parentId, createdBy: task.createdBy, source: task.origin?.source, ledger: task.ledger }, readerId)) return true;
  return Boolean(task.id && s.db) && withheldFrom(s as Reader, task.id!, readerId);
}

/** Whether the reader may see every task (the person, a person of the organisation, a marked intake agent). */
function readsAll(s: Reader, readerId: string): boolean {
  return readerId === HUMAN_ID || isPersonId(readerId) || mayHoldRequest(s, { kind: 'agent', id: readerId });
}

/**
 * Felix #433 (05.12.2026, requirements 1 and 2 – the read side, whatever the rows say about their owner): task `taskId` is
 * held back from `readerId` – not shown in its context, its lists or a search, not woken on – when the reader is an agent
 * without the intake agent's mark and the task's lineage is not clear: it is a request or lies below one (also a part an
 * older write left with a colleague, which no write has corrected yet), or a parent in its chain is not here (unclear). Read
 * from the store at the moment it is asked – no write has to come first. A store that cannot be read holds it back.
 */
export function withheldFrom(s: Reader, taskId: string, readerId: string): boolean {
  if (readsAll(s, readerId)) return false;
  return lineageOf(s, taskId) !== 'clear';
}

/** withheldFrom for many tasks of one reader (a list, a search, a quest's to-dos): the answer per id, read once. */
export function withheldFor(s: Partial<Pick<RuntimeServices, 'db' | 'org'>>, readerId: string): (taskId: string) => boolean {
  if (!s.db) return () => false; // a runtime without a store has no A2A request (a test's partial services)
  const reader = s as Reader;
  if (readsAll(reader, readerId)) return () => false;
  const seen = new Map<string, boolean>();
  return (taskId: string) => {
    let held = seen.get(taskId);
    if (held === undefined) { held = lineageOf(reader, taskId) !== 'clear'; seen.set(taskId, held); }
    return held;
  };
}

/**
 * Felix #435 (requirement 2): why a wake on `conversationId` (a task id, or its room's, which is the same) must not run for
 * `readerId` now. 'request' – the task is a foreign agent's request or a part of one: the wake is void for good (an ordinary
 * colleague is never woken on it). 'unclear' – its lineage is not settled yet (a parent not here): the wake waits, unrun,
 * and runs once when the lineage is settled (devices/sync/adopt.ts reawake). undefined – nothing holds it (also: not a task here).
 */
export function wakeHeldKind(s: Partial<Pick<RuntimeServices, 'db' | 'org'>>, conversationId: string | undefined, readerId: string): 'request' | 'unclear' | undefined {
  if (!conversationId || !s.db) return undefined;
  const reader = s as Reader;
  let room = false;
  try { room = Boolean(s.db.get('SELECT 1 FROM tasks WHERE id = ?', [conversationId])); } catch { return 'request'; }
  if (!room || readsAll(reader, readerId)) return undefined;
  const lineage = lineageOf(reader, conversationId);
  return lineage === 'clear' ? undefined : lineage;
}

/** Whether `conversationId` names a task here – a task id, or a task's room, whose id is its task's – held back from `readerId`. */
export function roomWithheld(s: Partial<Pick<RuntimeServices, 'db' | 'org'>>, conversationId: string | undefined, readerId: string): boolean {
  if (!conversationId || !s.db) return false;
  let room = false;
  try { room = Boolean(s.db.get('SELECT 1 FROM tasks WHERE id = ?', [conversationId])); } catch { room = true; }
  return room && withheldFrom(s as Reader, conversationId, readerId);
}

/** The live intake agent other than `except` (an archived one's successor for its requests), or undefined. */
export function liveIntakeAgent(s: Pick<RuntimeServices, 'db'>, except?: string): string | undefined {
  try { return s.db.get<{ id: string }>('SELECT id FROM agents WHERE template = ? AND archived_at IS NULL AND id IS NOT ? ORDER BY created_at, id LIMIT 1', [INTAKE_MARK, except ?? null])?.id; } catch { return undefined; }
}

/**
 * Is `agentId` the company's intake agent? Its record's mark (synced, so on every PC it may run on), this PC's kv (the PC
 * that made it), or – an old record without the mark – a foreign agent's request it owns (ownsRequest). Fail-closed: when
 * any of them cannot be read, the answer is yes – the caller fences the turn or refuses the call, since who it is is unclear.
 * Every gate, the executor, the router, the outbox and the turn's end ask this, for every agent.
 */
export function isIntakeAgent(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string): boolean {
  if (!s.db) return false; // a runtime without a store has no A2A server, no intake agent and no tasks (a test's partial services)
  try {
    if (s.org && s.org.get(agentId)?.template === INTAKE_MARK) return true;
    return kvIntake(s) === agentId || ownsRequest(s, agentId) || heldRequest(s, agentId); // #419: held once, fenced for good; #433: also by its own synced row
  } catch {
    return true;
  }
}

/** Puts INTAKE_MARK on the agent's row (once) and announces the row, so the sync carries it to the other PCs. True: it marked. */
export function markIntake(s: Pick<RuntimeServices, 'db' | 'org' | 'clock'> & Partial<Pick<RuntimeServices, 'bus'>>, id: string): boolean {
  if (s.org.get(id)?.template === INTAKE_MARK) return false;
  s.db.run('UPDATE agents SET template = ?, updated_at = ? WHERE id = ?', [INTAKE_MARK, s.clock.now(), id]);
  const agent = s.org.get(id);
  if (agent) s.bus?.emit('agent.upserted', agent);
  return Boolean(agent);
}

/**
 * NO-GO 98936b98 (Felix 05.12.2026, resume): at every start, before a wake is recovered or the scheduler runs (main.ts), the
 * old records are put in order. The agent this PC's kv names is the intake agent for sure: an unmarked one (made before the
 * mark) is marked now, and the sync's listeners – already on – carry the mark to the other PCs. An unmarked agent that owns a
 * foreign agent's request is not marked here (it may be a colleague the person gave one to, and the mark is for good); it is
 * fenced on every turn by isIntakeAgent instead, and named in the log. Never throws: a store that cannot be read leaves every
 * agent to isIntakeAgent, which then says yes.
 */
export function reconcileIntake(s: Pick<RuntimeServices, 'db' | 'org' | 'clock' | 'log'> & Partial<Pick<RuntimeServices, 'bus'>>): { marked: string[]; unclear: string[] } {
  const marked: string[] = [];
  const unclear: string[] = [];
  try {
    const known = kvIntake(s);
    if (known && markIntake(s, known)) marked.push(known);
    // Felix #471: an unmarked owner of a request (an old record: it may be the old intake agent, so owning it fences him – ownsRequest) is written
    // for good only when he really ran on that request after it was made (tookOver); the assignee column alone names him, it does not classify him.
    const rows = s.db.all<{ id: string; task: string }>(`SELECT DISTINCT a.id AS id, t.id AS task FROM agents a JOIN tasks t ON t.assignee_id = a.id AND ${REQUESTS} WHERE a.template IS NOT ? ORDER BY a.id, t.id`, [SYSTEM_ID, INTAKE_MARK]);
    for (const { id, task } of rows) if (!unclear.includes(id) && tookOver(s, id, task)) unclear.push(id);
    // #419: every agent a request row names as a past holder, and every unmarked owner, is noted in this PC's kv for good.
    const holders = s.db.all<{ id: string }>(`SELECT DISTINCT h.value AS id FROM tasks t, json_each(CASE WHEN json_valid(t.ledger) THEN t.ledger ELSE '{}' END, '$.a2aHolders') h
      WHERE t.parent_id IS NULL AND t.created_by = ? AND t.source LIKE 'a2a:%' AND typeof(h.value) = 'text' ORDER BY 1`, [SYSTEM_ID]);
    for (const { id } of holders) if (!unclear.includes(id) && !marked.includes(id) && s.org.get(id)?.template !== INTAKE_MARK) unclear.push(id);
    // Felix #433: an agent that owns a part of a request (any depth – an older write), and every agent this PC's kv names,
    // is a former holder on its own synced row too (noteHeld), so a PC linked later knows it after the request is gone.
    const partOwners = s.db.all<{ id: string; task: string }>(`WITH RECURSIVE down(id) AS (
        SELECT id FROM tasks WHERE (parent_id IS NULL AND created_by = ? AND source LIKE 'a2a:%') OR ${a2aPartMarkSql('')} IS NOT NULL
        UNION SELECT t.id FROM tasks t JOIN down ON t.parent_id = down.id)
      SELECT DISTINCT t.assignee_id AS id, t.id AS task FROM tasks t JOIN down ON t.id = down.id
      WHERE (t.parent_id IS NOT NULL OR ${a2aPartMarkSql('t.')} IS NOT NULL) AND t.assignee_kind = 'agent' AND t.assignee_id IS NOT NULL ORDER BY 1`, [SYSTEM_ID]);
    // Felix #468: only an owner that ran on its part (tookOver) – a row that merely names a colleague as the assignee classifies nobody.
    for (const { id, task } of partOwners) if (!unclear.includes(id) && !marked.includes(id) && s.org.get(id)?.template !== INTAKE_MARK && tookOver(s, id, task)) unclear.push(id);
    const noted = s.db.all<{ key: string }>(`SELECT key FROM kv WHERE ns = ? AND key LIKE 'held:%' ORDER BY key`, [KV_NS]).map((row) => row.key.slice('held:'.length));
    noteHeld(s, [...new Set([...unclear, ...noted])], s.clock.now());
    if (marked.length || unclear.length) s.log.warn('A2A intake identity reconciled at start', { marked, fencedUnmarked: unclear });
  } catch (error) {
    s.log.warn('A2A intake identity not reconciled at start; every unclear agent is fenced', { error: String((error as Error)?.message ?? error) });
  }
  return { marked, unclear };
}
