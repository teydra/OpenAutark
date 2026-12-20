// Giving work – the one act behind tasks.add/update {for}, the composer, a person's device, a routine, an archived
// agent's successor and the watcher's owner pick:
//  - receiverOf: who a word names – "me", "team", an agent (id or name), the person, or a colleague;
//  - "team" is stored as a 'team' row; the watcher places it (placeTask) by one router decision (pickOwner,
//    resources/prompts/router.md) among active, unpaused agents and allowed colleagues. A sure pick carries its why into
//    the handoff line and ledger.routed; "none" or a second missing answer → the space lead, else the personal manager.
//    No model or under two agents → same rules, no line; no agent → the giver keeps it or the person's list gets it.
//    The person's line from the bubble may also be picked to be kept, as a note or a file (tasks/keep.ts);
//  - giveTask: colleague rules, owner, "given by", the note as "From <name>: …", effort, a quiet line in its room, the
//    receiver told at once (agent: a wake; person: a notification; colleague: a push). The givers chain (ledger.givers)
//    each hear the end; a routed task given on is logged.
// Owns: those steps.
// Never: gives finished work, gives to an archived or unknown agent, or leaves an open task without an owner.

import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { linkWords } from '../../shared/text/clean.ts';
import { noticeButtons } from '../../shared/blocks/answer-text.ts';
import { isHumanActor, isPersonId } from '../../shared/model/people.ts';
import { giverOf, isFinished, isPaused, type Task, type TaskView, ownerOf } from '../../shared/model/tasks.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { Effort } from '../../shared/model/providers.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import type { NotificationInput, RuntimeServices } from '../contracts.ts';
import type { TaskServiceImpl } from './service.ts';
import { responsibleManager, stopRuns } from './owners.ts';
import { checkMayGive } from '../people/task-rules.ts';
import { setTaskRoute, type NextRoute } from '../agents/next-route.ts';
import { addFacts, recordChange } from './changes.ts';
import { endPause } from './depends.ts';
import { agentTarget, personTarget, routeContext, ROUTE_CONTEXT_CHARS, uniqueLabels, type Target } from '../router/context.ts';
import { readCompanyPicture } from '../router/picture.ts';
import { awaitedPc } from '../devices/sync/home.ts';
import '../contracts/people.ts';
import { nameOf } from './names.ts';
import { keepLine, keepTarget, type Keep } from './keep.ts';
import '../contracts/open-fs.ts';

/**
 * Why the router placed work (task router, 07.12.2026): its one-line reason and which model answered; on the unsure path
 * (the router chose "none" – replay 08.12.2026: a confidence number never told right from wrong) the reason says
 * what is unclear and `second` is the closest target with why – the manager who got it decides. `failed`: the router gave
 * no answer at all; `why` then names the causes and the manager places the work.
 */
export interface Routed {
  why: string;
  by: string;
  unsure?: true;
  failed?: true;
  /** Unsure: who decides and by which rule – the lead of the task's space, else the personal manager. */
  rule?: 'space' | 'personal';
  second?: { id: string; why?: string };
  /** 4B1/4A7: the other agents the person's line names – they hear of the task with its owner (placeTask). */
  also?: string[];
}

/** Who receives work: an agent, the owner (no id) or a colleague (per_…), or "team" before the pick; `routed` when the router placed it. */
export type Receiver = { kind: 'agent'; id: string; routed?: Routed } | { kind: 'human'; id?: string; routed?: Routed } | { kind: 'team'; team?: string };

const SELF = new Set(['me', 'self', 'myself']);
/** One routing call: a few seconds; past this it counts as no answer. */
const PICK_TIMEOUT_MS = 30_000;
/** Build list 7-11.2 (a dictated "Antrag schicken, unten Zusatz dazuschreiben, in den Kalender eintragen" came back "Unsure – no clear request"). */
const STEPS_ARE_WORK = 'Steps without a verb of asking – often dictated, like "Antrag schicken, Zusatz dazuschreiben, in den Kalender eintragen" – are a request: each step is work for the target.';
const PICK_QUESTION = `Who gets this work? I pick the target that gets it done best and fastest. ${STEPS_ARE_WORK}`;
const KEEP_QUESTION = `Who gets this line, or is it only to be kept? I pick the target that gets it done best and fastest, and keeping it only when it asks nobody to do anything. ${STEPS_ARE_WORK}`;
/** The router's "none" because it saw no request (router.md: "no clear request"). */
const NO_REQUEST = /\bno (?:clear |real |explicit )?(?:request|ask|task)\b/i;

/** A capitalised name as a whole word ("Paula", "Paula," – not "Paulas" or "paula"). */
const wordOf = (name: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'u');

/**
 * Build list 4B1 + 4A7 ("…Könntest du das irgendwie halten? Paula" went through the router to Lukas; "only Leo got it"):
 * the agents among `targets` a line names – by their full name or first name (capitalised, three letters or more) – in the
 * order the line names them.
 */
export function namedIn(text: string, targets: readonly Target[], nameOf: (id: string) => string | undefined): string[] {
  const hits: Array<{ id: string; at: number }> = [];
  for (const target of targets) {
    if (target.kind !== 'agent') continue;
    const name = nameOf(target.id)?.trim();
    if (!name) continue;
    const first = name.split(/\s+/)[0];
    const at = [name, first].filter((word) => word.length >= 3 && /^\p{Lu}/u.test(word))
      .map((word) => text.match(wordOf(word))?.index).filter((index): index is number => index !== undefined);
    if (at.length) hits.push({ id: target.id, at: Math.min(...at) });
  }
  return hits.sort((a, b) => a.at - b.at).map((hit) => hit.id);
}

/** The steps a line lists – parts between commas, semicolons, line breaks or bullets of at least two words each (7-11.2). */
export function stepsOf(text: string): string[] {
  return text.split(/[,;\n]/).map((part) => part.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((part) => part.split(/\s+/).length >= 2);
}

/** The receiver an id names ("me" is the giver; HUMAN_ID the person; per_… a colleague; else an agent). */
export function receiverOf(id: string, by: string): Receiver {
  const value = SELF.has(id.trim().toLowerCase()) ? by : id.trim();
  if (value === 'team') return { kind: 'team' };
  if (value === HUMAN_ID) return { kind: 'human' };
  if (isPersonId(value)) return { kind: 'human', id: value };
  return { kind: 'agent', id: value };
}

/** The receiver's id as stored (the owner's to-do has none). */
export const receiverId = (to: Receiver): string => to.kind === 'agent' ? to.id : to.kind === 'human' ? to.id ?? HUMAN_ID : 'team';

/** Open (and waiting) work per owner, for the pick ("Ida (QA) · 3 open"). */
function loads(s: Pick<RuntimeServices, 'db'>): Map<string, number> {
  const rows = s.db.all<{ who: string | null; n: number }>(
    `SELECT COALESCE(assignee_id, 'human') AS who, COUNT(*) AS n FROM tasks WHERE status IN ('open', 'waiting') GROUP BY who`);
  return new Map(rows.map((row) => [String(row.who), Number(row.n)]));
}

/** A colleague gives only to agents they work with (people/task-rules.ts); everyone else to any agent. */
function mayGiveTo(t: TaskServiceImpl, by: string, agentId: string): boolean {
  if (!isPersonId(by)) return true;
  try { checkMayGive(t.s, by, { kind: 'agent', id: agentId }); return true; } catch { return false; }
}

/** The agents busy right now, for the pick: those with a running run (the dispatcher's activity – the one working state). */
function busyNow(s: TaskServiceImpl['s']): ReadonlySet<string> {
  try { return new Set((s.dispatcher?.activity() ?? []).map((run) => run.agentId)); } catch { return new Set(); }
}

/**
 * Who decides work the router was unsure about (owner 07.12.2026): with `spaceId` the lead of that space, else (and
 * without a space) the personal manager – who gets work that spans areas or is unclear (owners.ts responsibleManager).
 */
function unsureDecider(t: TaskServiceImpl, by: string, spaceId?: string): Agent | undefined {
  const found = t.s.org ? responsibleManager(t.s.org, spaceId) : undefined;
  return found && mayGiveTo(t, by, found.id) ? found : undefined;
}

/**
 * The targets "team" may land on (router/context.ts cards): the active agents (a team's only, with `team`) and the
 * colleagues the giver may give to – never the giver, never a paused agent (its work would stand).
 */
function candidates(t: TaskServiceImpl, by: string, team?: string, personalId?: string): Target[] {
  const s = t.s;
  const fold = (text: string) => text.trim().toLowerCase();
  const all = s.org?.list() ?? [];
  const agents = all.filter((agent) => agent.archivedAt === undefined && agent.status !== 'paused' && agent.id !== by && (!team || fold(agent.team ?? '') === fold(team)) && mayGiveTo(t, by, agent.id));
  const people = team ? [] : (s.people?.list?.() ?? []).filter((person) => person.id !== by && !person.owner && person.status !== 'revoked' && (() => {
    try { checkMayGive(s, by, { kind: 'human', id: person.id }); return true; } catch { return false; }
  })());
  const load = loads(s);
  const busy = busyNow(s);
  return uniqueLabels([
    ...agents.map((agent: Agent) => agentTarget(s, { agent, all, personalManagerId: personalId, open: load.get(agent.id) ?? 0, busy: busy.has(agent.id), waitsOn: awaitedPc(s as RuntimeServices, agent.id)?.name })),
    ...people.map((person) => personTarget(s, person, load.get(person.id) ?? 0)),
  ]);
}

/** Who hands the work in, for the router's context. */
function fromLine(s: TaskServiceImpl['s'], by: string): string {
  if (by === SYSTEM_ID) return 'Autark (work that had no owner)';
  if (by === HUMAN_ID) { const name = nameOf(s, by); return `${name === 'the person' ? name : `${name}, the person`} – the owner of this company`; }
  if (isPersonId(by)) return `${nameOf(s, by)} (a colleague)`;
  const agent = s.org?.get(by);
  return agent ? `${agent.name}${agent.role ? ` – ${agent.role}` : ''} (an agent)` : nameOf(s, by);
}

/** The router's instructions: the prompt in force (resources/prompts/router.md, a company's own copy above it). */
function routerInstructions(s: TaskServiceImpl['s']): string {
  try { return (s as Partial<RuntimeServices>).prompts?.text('router') ?? ''; } catch { return ''; }
}

/**
 * "team": the one owner the task router picks now (task router, 07.12.2026, owner: "richtige Intelligenz"): one decision
 * with explain over every target's card (router/context.ts – role, job, open work, chats), the similar open work
 * and the company picture, under resources/prompts/router.md. A named target is the pick, with its one-line why (`routed`);
 * the hub's "none" → the manager, with what is unclear and the closest target (`routed.unsure`); no answer twice → the
 * manager too, said as such (`routed.failed`) – never a random agent. The task's own row (row first, owner after) is no "similar work" of itself (`task.id`).
 * `team` (the composer's team label) narrows it to that team's agents. Without a model or with fewer than two targets the
 * rules decide as before. Never undefined: the personal manager, else the giver (an agent), else the person.
 * `keep` (tasks/keep.ts keepTarget) stands beside the owners as one more option; with a single owner only its own pick counts,
 * any other answer leaves the rules.
 */
export async function pickOwner(t: TaskServiceImpl, task: Pick<Task, 'title' | 'notes' | 'spaceId'> & Partial<Pick<Task, 'id' | 'files'>>, by: string, team?: string, keep?: Target): Promise<Receiver | Keep> {
  const s = t.s;
  const manager = unsureDecider(t, by, task.spaceId); // unsure work with a space: its lead; else the personal manager
  const personal = task.spaceId ? unsureDecider(t, by) : manager;
  const targets = candidates(t, by, team, personal?.id);
  const fallback = (routed?: Routed): Receiver => {
    const to = ruleOwner(t, by, manager, targets);
    if (!routed || to.kind === 'team') return to;
    const rule = to.kind === 'agent' && to.id === manager?.id ? (task.spaceId && manager.spaceId === task.spaceId && manager.id !== personal?.id ? 'space' : 'personal') : undefined;
    return { ...to, routed: { ...routed, ...(rule ? { rule } : {}) } };
  };
  if (team && targets.length === 1) return receiverOf(targets[0].id, by);
  // 4B1/4A7: a person's line that names agents is theirs before any routing – the first named owns it, the others hear of it
  if (isHumanActor(by)) {
    const named = namedIn(`${task.title}\n${task.notes ?? ''}`, targets, (id) => s.org?.get(id)?.name);
    if (named.length) {
      const [owner, ...also] = named;
      const others = also.length ? ` (with ${also.map((id) => nameOf(s, id)).join(', ')})` : '';
      s.log?.info('router: the line names its owner', { taskId: task.id, to: owner, also });
      return { ...receiverOf(owner, by), routed: { why: `${nameOf(s, owner)} – named in the line${others}.`, by: 'names', ...(also.length ? { also } : {}) } } as Receiver;
    }
  }
  let ready = false;
  try { ready = Boolean(s.decisions?.available()); } catch { ready = false; }
  const lone = targets.length < 2;
  const offered = keep && targets.length ? [...targets, keep] : targets;
  if (!ready || offered.length < 2) return fallback();
  const picture = await readCompanyPicture(s).catch(() => '');
  const ask = (avoid: readonly string[]) => s.decisions!.decide({
    purpose: 'route', type: 'choice', timeoutMs: PICK_TIMEOUT_MS, explain: true, contextChars: ROUTE_CONTEXT_CHARS,
    question: keep ? KEEP_QUESTION : PICK_QUESTION, instructions: routerInstructions(s),
    options: offered.map((target) => target.label),
    context: routeContext(s, { id: task.id, title: task.title, notes: task.notes, files: task.files, from: fromLine(s, by) }, offered, picture),
    ...(task.files?.length ? { files: task.files.map((file) => file.fileId) } : {}),
    ...(avoid.length ? { avoid } : {}),
  });
  const byLabel = (label?: string) => targets.find((target) => target.label === label?.trim());
  // Build list 4F2 (batch 4: tasks stood "Not placed"): no answer → once more, leaving out the way or model that failed
  // (the hub's `failed`); no answer twice → the deterministic owner (space lead, else personal manager), said as such.
  const started = s.clock.now();
  const causes: string[] = [];
  let avoid: string[] = [];
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let cause = 'error';
    let failure: string | undefined;
    try {
      const result = await ask(avoid);
      if (keep && result.choice?.trim() === keep.label) return { kind: 'keep', why: result.reason?.trim() ?? '' };
      const pick = byLabel(result.choice);
      const second = byLabel(result.second?.choice);
      // A target the router names is its pick, however sure it says it is. Unsure is its own "none" (router.md names when) –
      // never a number under a threshold: the confidence barely tracked right or wrong (replay 08.12.2026).
      if (lone && (pick || result.none)) return fallback();
      if (pick) return { ...receiverOf(pick.id, by), routed: { why: result.reason?.trim() || `${nameOf(s, pick.id)} – the router's pick.`, by: result.by } } as Receiver;
      // 7-11.2: a person's line of steps the router read as "no clear request" is still work – its closest target gets it
      // (a fragment without steps stays unsure: the manager asks)
      if (result.none && second && isHumanActor(by) && NO_REQUEST.test(result.reason ?? '') && stepsOf(`${task.title}\n${task.notes ?? ''}`).length >= 2) {
        s.log?.info('router: a person\'s line read as no request goes to the closest target', { taskId: task.id, to: second.id });
        return { ...receiverOf(second.id, by), routed: { why: result.second?.reason?.trim() || `${nameOf(s, second.id)} – the closest target for these steps.`, by: result.by } } as Receiver;
      }
      if (result.none) return fallback({
        why: result.reason?.trim() ?? '', by: result.by, unsure: true,
        ...(second ? { second: { id: second.id, ...(result.second?.reason ? { why: result.second.reason } : {}) } } : {}),
      });
      cause = result.by === 'timeout' ? 'timeout' : result.by === 'none' ? 'no model answered' : 'unreadable answer';
      avoid = [...new Set([...avoid, ...(result.failed ?? [])])];
    } catch (error) {
      failure = String(error);
    }
    causes.push(cause);
    s.log?.warn('router pick got no answer', { taskId: task.id, cause, attempt: attempt + 1, ms: s.clock.now() - started, ...(avoid.length ? { avoid } : {}), ...(failure ? { error: failure } : {}) });
  }
  const why = [...new Set(causes)].join(', then ');
  return lone ? fallback() : fallback({ why, by: 'none', failed: true });
}

/** The rules' owner when the router does not place it: the personal manager, a colleague's agent, the giver, the person. */
function ruleOwner(t: TaskServiceImpl, by: string, manager: Agent | undefined, targets: readonly Target[]): Receiver {
  if (isPersonId(by) && !manager) { // a colleague: an agent they work with, else they keep it
    const agent = targets.find((target) => target.kind === 'agent');
    return agent ? { kind: 'agent', id: agent.id } : { kind: 'human', id: by };
  }
  if (manager && manager.id !== by) return { kind: 'agent', id: manager.id };
  if (!isHumanActor(by) && by !== SYSTEM_ID && t.s.org?.get(by)) return { kind: 'agent', id: by };
  return manager ? { kind: 'agent', id: manager.id } : { kind: 'human' };
}

/**
 * The router's line for the task's room (with the handoff): a sure pick's why as the router wrote it; unsure, who decides,
 * what is unclear and the closest target ("Unsure – Lukas (personal manager) decides: no clear request. Closest: Konrad
 * (voice input is the app)."); without an answer on two tries, who got it by the rules and why ("Placed by the rules with
 * Lukas (personal manager) – the router did not answer twice (timeout)."). The work is placed either way (4F2).
 */
export function routeLine(s: Partial<Pick<RuntimeServices, 'org' | 'settings' | 'people'>>, receiver: string, routed: Routed): string {
  if (!routed.unsure && !routed.failed) return routed.why;
  const who = `${nameOf(s, receiver)}${routed.rule === 'space' ? ' (lead of this space)' : routed.rule === 'personal' ? ' (personal manager)' : ''}`;
  if (routed.failed) return `Placed by the rules with ${who} – the router did not answer twice (${routed.why}).`;
  const why = routed.why.trim().replace(/[.!]+$/, '');
  const near = routed.second;
  const closest = near ? ` Closest: ${nameOf(s, near.id)}${near.why ? ` (${near.why.replace(/^[^–]*?\s[–-]\s+/, '').replace(/\.$/, '')})` : ''}.` : '';
  return `Unsure – ${who} ${why ? `decides: ${why}.` : 'places it.'}${closest}`;
}

/** Records the router's pick on a task being given or made (`ledger.routed`; the line itself stands in the task's room) – no answer is no pick. */
export function markRouted(draft: Task, receiver: string, routed: Routed, now: number, s: Partial<Pick<RuntimeServices, 'org' | 'settings' | 'people'>>): void {
  if (routed.failed) { const { routed: _old, ...ledger } = draft.ledger; draft.ledger = ledger; return; }
  const why = routeLine(s, receiver, routed);
  draft.ledger = { ...draft.ledger, routed: { to: receiver, at: now, why, ...(routed.unsure ? { unsure: true } : {}) } };
}

/** The handoff line in the task's room – "Autark → Konrad · Konrad – GitHub is Software & Product." when routed. */
export function handoffLine(t: TaskServiceImpl, task: Task, by: string, receiver: string, routed?: Routed): void {
  const why = routed ? routeLine(t.s, receiver, routed) : '';
  t.line(task, {
    type: 'handoff', text: `${nameOf(t.s, by)} → ${nameOf(t.s, receiver)}${why ? ` · ${why}` : ''}`,
    details: { taskId: task.id, from: by, to: receiver },
  }, by);
}

export interface GiveInput {
  note?: string;
  /** The effort the work needs from here on, for an agent receiver. */
  route?: Omit<NextRoute, 'at' | 'reason'>;
  /** A fact for its ledger ("Taken over from Ida (archived)."). */
  fact?: string;
}

/** How many givers a task keeps (the nearest ones). */
export const GIVERS_KEPT = 5;

/**
 * The givers of `task` after `by` hands it on (A4 chains, 04.12.2026): the chain so far – on a task given for the first
 * time, its first giver (who gave it, else who made it – not when that is its owner: work made for oneself was given by
 * nobody) – then `by`, each once, the nearest last, the last GIVERS_KEPT. The runtime (SYSTEM_ID: a successor, the
 * watcher's pick) hands nothing on.
 */
export function giversAfter(task: Pick<Task, 'createdBy' | 'assignedBy' | 'ledger' | 'assigneeKind' | 'assigneeId'>, by: string): string[] {
  const owner = ownerOf(task);
  const first = giverOf(task);
  const known = task.ledger.givers?.length ? task.ledger.givers : first === owner ? [] : [first];
  const chain = [...known, by].filter((id) => id && id !== SYSTEM_ID);
  return chain.filter((id, index) => chain.lastIndexOf(id) === index).slice(-GIVERS_KEPT);
}

/** New hands, no old request: a pause or a wait on someone was the last owner's; what the task comes after stays. */
function endOldWait(repo: TaskServiceImpl['repo'], draft: Task, now: number): void {
  if (draft.waitingOn?.on === 'who' || isPaused(draft)) endPause(repo, draft, now);
}

/** What every give writes on the row: who gave it and the givers chain, the note, the fact; the label of an earlier "team" give has done its work. */
function writeGive(s: TaskServiceImpl['s'], draft: Task, before: Task, by: string, input: GiveInput, now: number): void {
  draft.assignedBy = by;
  const note = input.note?.trim();
  if (note) draft.notes = `${draft.notes.trim() ? `${draft.notes.trimEnd()}\n\n` : ''}From ${nameOf(s, by)}: ${note}`;
  const givers = giversAfter(before, by);
  const { team: _placed, ...ledger } = draft.ledger;
  draft.ledger = { ...ledger, movedAt: now, ...(givers.length ? { givers } : {}) };
  if (input.fact) addFacts(draft, [input.fact]);
}

/** The work left its owner: the request its wait sent is taken back, and an agent that lost it stops (its wakes, its running turn). */
function leaveOwner(t: TaskServiceImpl, before: Task, task: Task, by: string): void {
  withdrawWait(t.s, before, task);
  if (before.assigneeKind !== 'agent' || !before.assigneeId || before.assigneeId === task.assigneeId) return;
  t.s.wakes.cancel(before.assigneeId, { taskId: before.id });
  stopRuns(t, before, by);
}

/** What the work needs from its agent owner's first turn on (`route`), as its giver set it. */
export function setGivenRoute(s: TaskServiceImpl['s'], agentId: string, taskId: string, route: GiveInput['route'], by: string): void {
  if (route) setTaskRoute(s.db, agentId, taskId, { ...route, reason: `given by ${nameOf(s, by)}`, at: s.clock.now() });
}

/**
 * Row first, owner after (owner 07.12.2026): a give to "team" stores the task at once as a 'team' row – nobody owns it
 * until the watcher places it (placeTask), so a crash during the pick loses nothing and everyone sees the task at once.
 * The giver and the note go on the row; the previous agent owner stops; `team` narrows the placing (ledger.team).
 */
function giveToTeam(t: TaskServiceImpl, before: Task, to: { kind: 'team'; team?: string }, by: string, input: GiveInput): TaskView {
  const s = t.s;
  if (before.widget?.type === 'timer') throw new WorkforceError('bad_request', 'A timer stays with the person.', { details: { taskId: before.id } });
  checkMayGive(s, by, to, before);
  const now = s.clock.now();
  const label = to.team?.trim();
  const task = t.mutate(before.id, (draft) => {
    draft.assigneeKind = 'team';
    delete draft.assigneeId;
    endOldWait(t.repo, draft, now);
    if (before.assigneeKind === 'human') { delete draft.widget; delete draft.private; } // whoever gets it decides; the person's "Done" comes back with them
    writeGive(s, draft, before, by, input, now);
    if (label) draft.ledger = { ...draft.ledger, team: label };
    recordChange(draft, before, by, 'give', now);
  });
  leaveOwner(t, before, task, by);
  const view = t.emit(task);
  void t.s.ownership?.place?.(task.id); // the one placing (the watcher dedups with its own listener)
  return view;
}

/**
 * Places a 'team' row (row first, owner after): the router's pick for it (pickOwner, with the row's giver and team label),
 * given in the giver's name – the handoff line carries the why. A row that got an owner or ended meanwhile stays as it is;
 * a pick the rules then refuse leaves the work with its giver (an agent or colleague) or on the person's list, never ownerless.
 * A line picked to be kept is written down and closed (tasks/keep.ts); when that fails it gets an owner like any other.
 */
export async function placeTask(t: TaskServiceImpl, id: string): Promise<TaskView | undefined> {
  const row = t.repo.get(id);
  if (!row || row.assigneeKind !== 'team' || isFinished(row.status)) return undefined;
  const by = giverOf(row);
  let to = await pickOwner(t, row, by, row.ledger.team, keepTarget(t, row));
  if (to.kind === 'keep') {
    const kept = await keepLine(t, row, to.why);
    if (kept) return kept;
    const left = t.repo.get(id);
    if (!left || left.assigneeKind !== 'team' || isFinished(left.status)) return undefined;
    to = await pickOwner(t, left, by, left.ledger.team);
  }
  const fresh = t.repo.get(id);
  if (!fresh || fresh.assigneeKind !== 'team' || isFinished(fresh.status)) return undefined; // placed or ended meanwhile
  if (to.kind === 'team' || to.kind === 'keep') throw new WorkforceError('internal', 'The router returned no owner.');
  try {
    const view = giveTask(t, id, to, by);
    if (to.kind === 'agent') tellNamed(t, id, to.id, to.routed?.also);
    return view;
  } catch (error) {
    t.s.log?.warn('placing a task failed – its giver keeps it', { taskId: id, error: String(error) });
    const back: Receiver = by === SYSTEM_ID || (!isHumanActor(by) && !t.s.org?.get(by)) ? { kind: 'human' } : receiverOf(by, by);
    return giveTask(t, id, back, by);
  }
}

/** 4A7 ("only Leo got it"): every other agent the person's line named hears of the task its owner now has – one wake each, with the task. */
function tellNamed(t: TaskServiceImpl, taskId: string, ownerId: string, also: readonly string[] | undefined): void {
  for (const agentId of also ?? []) {
    if (agentId === ownerId) continue;
    try {
      t.s.wakes.wake({
        agentId, reason: 'task', taskId, coalesceKey: `named:${taskId}`,
        note: `The person named me in this task too; ${nameOf(t.s, ownerId)} owns it. I read it and add or take what is mine there.`,
      });
    } catch (error) {
      t.s.log?.warn('a named agent was not told of its task', { taskId, agentId, error: String(error) });
    }
  }
}

/** Gives task `id` to `to`; "team" stores it as a 'team' row the watcher places (giveToTeam); see the header. */
export function giveTask(t: TaskServiceImpl, id: string, to: Receiver, by: string, input: GiveInput = {}): TaskView {
  const s = t.s;
  const before = t.require(id);
  if (isFinished(before.status)) throw new WorkforceError('conflict', 'This task is already finished.', { details: { taskId: id } });
  if (to.kind === 'team') return giveToTeam(t, before, to, by, input);
  if (to.kind === 'agent') {
    const agent = s.org?.get(to.id);
    if (s.org && (!agent || agent.archivedAt !== undefined)) throw new WorkforceError('not_found', 'Agent not found.', { details: { agentId: to.id } });
  }
  const toAgentFromPerson = to.kind === 'agent' && before.assigneeKind === 'human';
  if (toAgentFromPerson && before.widget?.type === 'timer') throw new WorkforceError('bad_request', 'A timer stays with the person.', { details: { taskId: id } });
  checkMayGive(s, by, to, before);
  const now = s.clock.now();
  const receiver = receiverId(to);
  const task = t.mutate(id, (draft) => {
    draft.assigneeKind = to.kind;
    if (to.kind === 'human' && !to.id) delete draft.assigneeId; else draft.assigneeId = receiver;
    if (isPaused(draft) || draft.waitingOn?.who === receiver || (before.assigneeKind !== 'team' && receiver !== ownerOf(before))) endOldWait(t.repo, draft, now); // placing a new 'team' row hands nothing over, unless its wait names the pick
    if (toAgentFromPerson) { delete draft.widget; delete draft.private; } // an agent's work has no "Done" button of the person's
    if (to.kind === 'human' && before.assigneeKind === 'agent' && !draft.widget) draft.widget = { type: 'confirm', instructions: draft.title }; // the person's "Done"
    writeGive(s, draft, before, by, input, now);
    if (to.routed) markRouted(draft, receiver, to.routed, now, s);
    recordChange(draft, before, by, 'give', now);
  });
  // A misroute, for measuring: work the router placed leaves its pick for someone else (the pick gives it on, or anyone does).
  const pickedBefore = before.ledger.routed;
  if (pickedBefore && !to.routed && (before.assigneeId ?? HUMAN_ID) === pickedBefore.to && receiver !== pickedBefore.to) {
    s.log?.info('routed task given on', { taskId: id, routedTo: pickedBefore.to, unsure: pickedBefore.unsure === true, by, to: receiver });
  }
  leaveOwner(t, before, task, by);
  if (to.kind === 'agent') setGivenRoute(s, to.id, id, input.route, by);
  if (before.assigneeKind !== 'agent' || receiver !== before.assigneeId) handoffLine(t, task, by, receiver, to.routed); // a part's too: its line stands in its task's room (one log, P4)
  const view = t.emit(task);
  if (receiver !== by || to.kind === 'agent') tellGiven(t, task, by);
  return view;
}

/**
 * The receiver of new or given work hears of it at once ("<giver> gave me …"). Work I give myself is no news to me: a bare
 * wake starts a to-do, so a wait I set in the turn that made it stands (FIXES-3b F2.3; agents/turn-prepare.ts B-047), and
 * in its own turn it needs no wake at all; a quest I make myself wakes me never – its to-dos carry the work (FIXREAL 6a,
 * real run 20.11.: two wakes, one with 4 output tokens).
 */
export function tellGiven(t: TaskServiceImpl, task: Task, by: string): void {
  const owner = ownerOf(task);
  if (!owner || task.assigneeKind === 'team' || (task.status === 'waiting' && task.waitingOn?.on === 'task')) return; // after other tasks: they hear it once it is free (tasks/depends.ts)
  const title = excerpt(task.title, 120);
  if (task.assigneeKind === 'agent') {
    if (owner === by && (task.kind === 'quest' || t.isRunning(task.id, owner))) return; // my own quest, or its own turn on it, knows
    if (task.ledger.watch || (task.at !== undefined && task.at > t.s.clock.now())) return; // for later: its time or watch wakes its owner
    tell(t.s, owner, { reason: 'task', taskId: task.id, ...(owner === by ? {} : { note: `${nameOf(t.s, by)} gave me "${title}".` }) });
    return;
  }
  if (owner === by) return; // the person's own to-do
  // 3.4.26: a permission ask already names its agent ("Paula: Ich möchte …") – the app as its giver would only stand in front
  const ask = by === SYSTEM_ID && task.origin?.source === 'security';
  const buttons = noticeButtons(task.widget); // a one-tap ask is answered from the notice itself
  tell(t.s, owner, { kind: 'todo', title: ask ? excerpt(task.title, 120) : `${nameOf(t.s, by)}: ${excerpt(task.title, 80)}`, body: excerpt(linkWords(task.notes), 160), taskId: task.id, ...(buttons ? { buttons } : {}), ...(ask || task.priority > 0 ? { urgent: true } : {}) }); // a Markdown link is its words in a push
}

type Tell = { reason: WakeReason; note?: string; taskId?: string; conversationId?: string; key?: string } | NotificationInput;

/** A wait on a colleague that ended or says something else now takes its unread request back (lifecycle.ts changed sends it). */
export function withdrawWait(s: Pick<RuntimeServices, 'wakes'>, before: Task, after?: Task): void {
  const wait = before.waitingOn, next = after?.waitingOn;
  if (wait?.on === 'who' && wait.who && (next?.who !== wait.who || next.why !== wait.why)) s.wakes.cancelKey?.(wait.who, `waits:${before.id}`);
}

/**
 * Tells `who`: an agent by a wake (under the task's one key, task:<id>, unless another is given), the person by a
 * notification (desktop and phone), a colleague by a push to their devices (pwa/person-push.ts).
 */
export function tell(s: Pick<RuntimeServices, 'wakes' | 'bus'> & Partial<Pick<RuntimeServices, 'org' | 'notifications'>>, who: string, message: Tell): void {
  if ('reason' in message) {
    const agent = s.org?.get(who);
    if (s.org && (!agent || agent.archivedAt !== undefined)) return;
    s.wakes.wake({
      agentId: who, reason: message.reason, note: message.note, coalesceKey: message.key ?? (message.taskId ? `task:${message.taskId}` : undefined),
      ...(message.conversationId ? { conversationId: message.conversationId } : {}), ...(message.taskId ? { taskId: message.taskId } : {}),
    });
    return;
  }
  if (who === HUMAN_ID) s.notifications?.notify(message);
  else if (isPersonId(who)) s.bus.emit('person.notice', { personId: who, ...message });
}

