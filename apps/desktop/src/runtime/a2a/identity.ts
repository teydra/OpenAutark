// Who the A2A intake agent is (split out of intake.ts, A2A NO-GO 98936b98): its mark on its synced row, this PC's kv entry,
// and – for a record made before the mark – the foreign agent's request it owns; the start's reconcile of old records. Light
// on purpose: the sync's table rules (devices/sync/tables.ts) read the mark here without the intake agent's tool and gate graph.
// Review #412 (Felix 05.12.2026): a turn keeps the answer it began with (or a stricter one) to its end (beginTurnFence …
// endTurnFence, agents/turn.ts). NO-GO #417 (Felix 05.12.2026): a request moves only between the person and marked intake
// agents (requestMoveRefusal), so its owner is fenced for good from the durable task row, and a turn that began open takes no
// steered text once fenced (heldFromOpenTurn).
// Owns: the mark, the identity answer (fail-closed), marking, a run's kept answer, the move rule. Never: makes the agent (intake.ts ensureIntake) or fences a call.

import type { RuntimeServices } from '../contracts.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';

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
 * successor, and an incoming sync row from a PC on older code); its work reaches a colleague only as the intake agent's
 * hand-over, a part. An unmarked owner is an old record or a request moved before this rule: unclear, fenced, and its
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
  if (!isRequest(task)) return undefined;
  if (task.assigneeKind === 'agent' && !marked(s, task.assigneeId)) return 'This request of a foreign agent (A2A) stays with its owner: it is an old record whose owner is fenced for good, so the request cannot move.';
  return mayHoldRequest(s, to) ? undefined
    : 'A request of a foreign agent (A2A) stays with the A2A intake agent (A2A-Annahme) or the person: its work reaches a colleague only as the intake agent\'s hand-over, so no colleague\'s own context ever holds the stranger\'s request.';
}

/** The person, or an agent whose synced row carries the intake agent's mark. */
export function mayHoldRequest(s: Reader, who: { kind?: string | null; id?: string | null }): boolean {
  return who.kind === 'human' || (who.kind === 'agent' && marked(s, who.id));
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
    return kvIntake(s) === agentId || ownsRequest(s, agentId);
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
    if (marked.length || unclear.length) s.log.warn('A2A intake identity reconciled at start', { marked, fencedUnmarked: unclear });
  } catch (error) {
    s.log.warn('A2A intake identity not reconciled at start; every unclear agent is fenced', { error: String((error as Error)?.message ?? error) });
  }
  return { marked, unclear };
}
