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
// Owns: the mark, the identity answer (fail-closed), marking, a run's kept answer, the move rule and its write boundary. Never: makes the agent (intake.ts ensureIntake) or fences a call.

import type { RuntimeServices } from '../contracts.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { isPersonId } from '../../shared/model/people.ts';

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
export const KV_NS = 'a2a';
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
export type RequestShape = { parentId?: string | null; createdBy?: string | null; source?: string | null };

/** A foreign agent's request: the top-level task the A2A core makes (created by the system, origin `a2a:<key>`). */
export function isRequest(task: RequestShape): boolean {
  return !task.parentId && task.createdBy === SYSTEM_ID && typeof task.source === 'string' && task.source.startsWith('a2a:');
}

type Reader = Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>;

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
  if (!isRequest(task)) return task.parentId && partOfRequest(s, task.parentId) && !mayHoldRequest(s, to) ? PART_REFUSAL : undefined;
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
const PART_DEPTH = 32;
const UP_TREE = `WITH RECURSIVE up(id, parent_id, created_by, source, depth) AS (
    SELECT id, parent_id, created_by, source, 0 FROM tasks WHERE id = ?
    UNION ALL SELECT t.id, t.parent_id, t.created_by, t.source, up.depth + 1 FROM tasks t JOIN up ON t.id = up.parent_id WHERE up.depth < ${PART_DEPTH})
  SELECT MAX(CASE WHEN parent_id IS NULL AND created_by = ? AND source LIKE 'a2a:%' THEN 1 ELSE 0 END) AS request,
         MAX(CASE WHEN depth = ${PART_DEPTH} AND parent_id IS NOT NULL THEN 1 ELSE 0 END) AS deep FROM up`;

/**
 * Whether the task `parentId` is a foreign agent's request or lies below one – so a task under it is a part of the request.
 * Fail-closed: a chain deeper than PART_DEPTH (or a loop) and a store that cannot be read count as a part. A parent this PC
 * has not got yet is none (the sync writes such a row top-level and again with its parent, devices/sync/tables.ts).
 */
export function partOfRequest(s: Pick<RuntimeServices, 'db'>, parentId: string): boolean {
  try {
    const row = s.db.get<{ request: number | null; deep: number | null }>(UP_TREE, [parentId, SYSTEM_ID]);
    return Boolean(row?.request) || Boolean(row?.deep);
  } catch { return true; }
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
  if (!next.parentId || !(wasPart || partOfRequest(s, next.parentId))) return changed;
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
const heldKey = (agentId: string) => `held:${agentId}`;
const HELD_IN_LEDGER = `SELECT 1 FROM tasks t, json_each(CASE WHEN json_valid(t.ledger) THEN t.ledger ELSE '{}' END, '$.a2aHolders') h
  WHERE t.parent_id IS NULL AND t.created_by = ? AND t.source LIKE 'a2a:%' AND h.value = ? LIMIT 1`;

/** Whether `agentId` ever held a request (the ledger of a request row, or this PC's kv). Throws when the store cannot be read. */
function heldRequest(s: Pick<RuntimeServices, 'db'>, agentId: string): boolean {
  if (s.db.get('SELECT 1 FROM kv WHERE ns = ? AND key = ?', [KV_NS, heldKey(agentId)])) return true;
  return Boolean(s.db.get(HELD_IN_LEDGER, [SYSTEM_ID, agentId]));
}

function noteHeld(s: Pick<RuntimeServices, 'db'>, ids: readonly string[], now: number): void {
  for (const id of ids) s.db.run('INSERT INTO kv (ns, key, value, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (ns, key) DO NOTHING', [KV_NS, heldKey(id), String(now), now]);
}

/** The task fields the write boundary reads and corrects (a Task; loose so the repo and the sync pass theirs). */
export type OwnedTask = {
  id: string; parentId?: string; createdBy: string; origin?: { source?: string; label?: string };
  assigneeKind: string; assigneeId?: string; assignedBy?: string; updatedAt: number; ledger: { a2aHolders?: string[] };
};
const shapeOf = (task: OwnedTask): RequestShape => ({ parentId: task.parentId, createdBy: task.createdBy, source: task.origin?.source });

/**
 * Felix #419 (05.12.2026, the shared write boundary): every write of a task row – a give, an undo, the archive's successor,
 * a quick edit, an incoming sync row (first or later), a test's repo call – goes through tasks/repo.ts insert or save, and
 * each of them puts `next` through this first. For a foreign agent's request (`before` or `next`, isRequest):
 *  - the owner moves only as requestMoveRefusal allows (the same rule give.ts names to the person): a refused move keeps
 *    `before`'s owner – also an unmarked old owner's, which keeps its request;
 *  - a new row (no `before`: made here, or a PC's first sync of it) whose owner may not hold one goes to the person – a
 *    colleague never owns a request, not even for the first write;
 *  - it stays top-level (a parent would make it no request, and the next write free to move it);
 *  - its ledger's `a2aHolders` only grows: every agent that owned it, before or in the incoming row (also one refused here –
 *    its context on the PC that wrote the row may hold the request), each noted in this PC's kv too.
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
  const owners = [before?.assigneeKind === 'agent' ? before.assigneeId : undefined, asked.kind === 'agent' ? asked.id : undefined, next.assigneeKind === 'agent' ? next.assigneeId : undefined];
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
  if (!isRequest(task) && !(task.parentId && s.db && partOfRequest(s as Pick<RuntimeServices, 'db'>, task.parentId))) return false;
  if (readerId === HUMAN_ID || isPersonId(readerId)) return false;
  if (!s.db && !s.org) return true; // nothing to read who it is: withheld
  return !mayHoldRequest(s as Reader, { kind: 'agent', id: readerId });
}

/** What a colleague reads in place of a foreign agent's request (context/quest-text.ts, context/task-text.ts). */
export const WITHHELD = 'A2A request of a foreign agent, or a part of one: its text, room and work are for the A2A intake agent and the person only – a hand-over to colleagues is switched off.';

/** requestWithheld for a task view or row (its origin carries the source). */
export function taskWithheld(s: Partial<Pick<RuntimeServices, 'db' | 'org'>>, task: { parentId?: string | null; createdBy?: string | null; origin?: { source?: string } }, readerId: string): boolean {
  return requestWithheld(s, { parentId: task.parentId, createdBy: task.createdBy, source: task.origin?.source }, readerId);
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
    return kvIntake(s) === agentId || ownsRequest(s, agentId) || heldRequest(s, agentId); // #419: held once, fenced for good
  } catch {
    return true;
  }
}

/**
 * Felix #412 (05.12.2026, turn-stable): the answer holds for a whole turn. The executor asks once, before it routes
 * (agents/turn.ts beginTurnFence), and every later question of that run – the engine's fence, each gated call, the outbox, the
 * turn's end – gets that answer or a stricter one: a run that began fenced stays fenced to its end, also when its request is
 * finished, given away or its owner archived meanwhile; a run that began open and whose agent became the intake agent's
 * equal on the way (a request given to it mid-turn) is fenced from then on, and the gate refuses all its calls, since the
 * engine's own tools were not switched off at its start (turnBeganOpen). Released when the run ends (endTurnFence) – a run
 * the executor did not begin (another caller, a part of the runtime) gets the current answer, as before.
 */
type TurnFence = { agentId: string; fenced: boolean; beganOpen: boolean };
const turns = new Map<string, TurnFence>();

/** The executor's question at the start of run `runId`: fenced or not, kept for the run. True: fenced. */
export function beginTurnFence(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string, runId: string): boolean {
  const fenced = isIntakeAgent(s, agentId);
  const was = turns.get(runId);
  const kept = fenced || (was?.agentId === agentId && was.fenced);
  turns.set(runId, { agentId, fenced: kept, beganOpen: was?.agentId === agentId ? was.beganOpen : !kept });
  return kept;
}

/** The run ended (the executor's finally): its answer goes, the agent's next run asks again. */
export function endTurnFence(runId: string): void {
  turns.delete(runId);
}

/** Is run `runId` of `agentId` fenced? Once yes in a run, yes to its end; without a begun run (no runId), the current answer. */
export function turnFenced(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string, runId?: string): boolean {
  const turn = runId ? turns.get(runId) : undefined;
  const mine = turn?.agentId === agentId ? turn : undefined;
  if (mine?.fenced) return true;
  const now = isIntakeAgent(s, agentId);
  if (now && mine) mine.fenced = true;
  return now;
}

/** True while run `runId` of `agentId` is fenced but began open – its engine kept its own tools, so the gate refuses every call. */
export function turnBeganOpen(agentId: string, runId?: string): boolean {
  const turn = runId ? turns.get(runId) : undefined;
  return Boolean(turn && turn.agentId === agentId && turn.fenced && turn.beganOpen);
}

/**
 * Felix #417 (05.12.2026, the engine's context): a turn that began with its engine's own tools takes no text into its
 * context once its agent is fenced – a request reached it on the way (outside the move rule: a direct write, a record from
 * before it). The gate already refuses its calls; this holds back every steered fold, note and relay too (agents/dispatch-
 * steer.ts), so a stranger's words reach only a turn whose engine started without tools of its own: the next one, which
 * begins fenced. Asks the current answer (turnFenced), so it holds from the first moment the request is there. A store that
 * cannot be read counts as fenced.
 */
export function heldFromOpenTurn(s: Pick<RuntimeServices, 'db'> & Partial<Pick<RuntimeServices, 'org'>>, agentId: string, runId?: string): boolean {
  const turn = runId ? turns.get(runId) : undefined;
  if (!turn || turn.agentId !== agentId || !turn.beganOpen) return false;
  return turnFenced(s, agentId, runId);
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
    const rows = s.db.all<{ id: string }>(`SELECT DISTINCT a.id FROM agents a JOIN tasks t ON t.assignee_id = a.id AND ${REQUESTS} WHERE a.template IS NOT ? ORDER BY a.id`, [SYSTEM_ID, INTAKE_MARK]);
    for (const { id } of rows) unclear.push(id);
    // #419: every agent a request row names as a past holder, and every unmarked owner, is noted in this PC's kv for good.
    const holders = s.db.all<{ id: string }>(`SELECT DISTINCT h.value AS id FROM tasks t, json_each(CASE WHEN json_valid(t.ledger) THEN t.ledger ELSE '{}' END, '$.a2aHolders') h
      WHERE t.parent_id IS NULL AND t.created_by = ? AND t.source LIKE 'a2a:%' AND typeof(h.value) = 'text' ORDER BY 1`, [SYSTEM_ID]);
    for (const { id } of holders) if (!unclear.includes(id) && !marked.includes(id) && s.org.get(id)?.template !== INTAKE_MARK) unclear.push(id);
    noteHeld(s, unclear, s.clock.now());
    if (marked.length || unclear.length) s.log.warn('A2A intake identity reconciled at start', { marked, fencedUnmarked: unclear });
  } catch (error) {
    s.log.warn('A2A intake identity not reconciled at start; every unclear agent is fenced', { error: String((error as Error)?.message ?? error) });
  }
  return { marked, unclear };
}
