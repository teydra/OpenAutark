// Turn phase 1 – plan and route: who runs, in which mode, on which model/account, with which session, prompt and input.
// Owns: mode resolution (the agent's own mode), what the turn is asked, the route's request (routing/router.ts), the
// session choice (session-choice.ts: resume or fresh, agents/compact.ts) and the input: notes, the new lines, a fresh
// session's look back (context/fresh-start.ts), a split's results. The tool offer, attachment extraction
// before the delta, and one note for cut-off work (interruption-context.ts).
// The prompt: the stable part is the system prompt; the live part separates own updates from quotes (engines/types.ts),
// all of it on a fresh session or a stateless engine, only what changed since my last finished turn on a
// resumed one (volatile-delta.ts). What a fresh session knows from before goes ahead of both, as real user and assistant turns
// (RoutedTurn.earlier); an engine without them (caps.history) gets it as text at the front of the input.
// Whose turn (tasks/owners.ts): a follow-up (retry/review) for a task another agent owns now plans
// no turn (its owner's manager's review does). Only a wake the human caused
// (answer, approval, or a manual run – messages.retry wakes 'manual' with the stopped run's task)
// resumes a task the human paused, for its owner or lead; a chat or mini-app 'message' wake runs
// without the task (it stays paused); every other wake (retry, review, schedule, task, handoff,
// child – agents and timers, or a message that is a plugin's alone) plans no turn for it. An archived chat runs like any other (C2); notes
// before the delta are quoted (quoteHeaders), a 'review' wake's as the app's, never the agent's own.
// 13.11.2026 (owner: one context per agent): the plan's thread is the agent's main thread (shared/model/origin.ts) – one
// native session, volatile-delta record and ledger for every wake, whatever chat, task or source it comes from; the wake's
// chat only decides which lines the input carries. Rebuild tasks P2 (30.11.2026): a wake on a task without a chat of its own
// runs in the task's room (tasks/thread.ts roomFor – made, or joined by me, now): I read its new lines there, my work view
// shows there; a chat's wake stays in that chat, a mail's run in none.
// B-057 (agents/split-turn.ts): a split's turn plans, routes, seeds its session and gets its parent's tool offer there (); the
// agent's own turn gets its settled splits' "Split results" block in its input (RoutedTurn.splitParts).
// CEO 19.12.2026: the input names no receiver of the turn's closing words any more – nothing posts them; a line reaches
// someone only as a <chat> block.
// Never: starts the engine, posts chat messages (only TaskService.resume's quiet line) or
// advances cursors (turn-finish does that).

import type { PromptParts, RuntimeServices, RouteRequest } from '../contracts.ts';
import type { ModeInfo, RecallPiece } from '../../shared/model/knowledge.ts';
import type { WakeReason } from '../../shared/model/runs.ts';
import type { TaskView } from '../../shared/model/tasks.ts';
import { restsNow } from '../../shared/model/org.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import { MAIN_THREAD } from '../../shared/model/origin.ts';
import type { Engine } from '../engines/types.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { owedHumanLines, unseenAttachments, unseenLines, type DeltaInput, type DeltaResult } from '../context/delta.ts';
import { PROJECTION, quoteHeaders } from '../context/projection.ts';
import { answersRecap, needsRecap, recapScope, recapText, recentActions } from '../context/recent-actions.ts';
import { isRestartNote } from './restart-note.ts';
import { mainSees, newestAsk } from './held-chat.ts';
import { SessionStore, type SessionBinding } from './sessions.ts';
import { pendingRoute } from './next-route.ts';
import { offeredTools, promptKey } from './session-key.ts';
import { carries, inheritedContext, sentTo, volatileDelta } from './volatile-delta.ts'; // B-049 F6
import { standingHash, standingNews, standingOf, startOf } from './stable-delta.ts';
import { foldPending, readFold, withoutContextLine } from './compact.ts';
import { freshStart, freshText, handoverAgain, readOrders } from '../context/fresh-start.ts';
import { ordersText, revisionsOf } from '../context/orders.ts';
import { isPaused, roomOf } from '../../shared/model/tasks.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import { beginsAnew, chooseSession } from './session-choice.ts';
import '../contracts/texts.ts'; // RuntimeServices.texts
import { callStartedAt } from '../calls/call-log.ts'; // KI-Runde 17.11.2026: a call turn only while that call runs
import type { RoutedTurn, TurnPlan, TurnRequest } from './turn-types.ts';
import { planSplit, splitResults } from './split-turn.ts'; // B-057
import { videoInputs } from '../context/video-input.ts';
import { visionInputs } from '../media/vision-image.ts'; // B-058 G10 (T4): image inputs normalized for every engine
import { voiceInputs } from '../context/voice-input.ts'; // owner 20.12.2026: a voice message as audio for a model that hears
import { hearsInTurn } from '../decision/listener.ts';
import { interruptionNote } from './interruption-context.ts';
import { reminderSnapshot } from '../context/quest-text.ts'; // FIXREAL 5: a reminder's note carries its quest as it stands
import { displayZone } from '../context/time.ts';
import { noteLabel, taskSubject } from './note-label.ts';
import { roomFor } from '../tasks/thread.ts';
import { mailMarker } from '../tools/mail-scope.ts';
import { askPlugins } from '../plugins/turn-lines.ts';
import { isPrivatePhoneCall } from '../../shared/text/chat-names.ts';

/** Wakes the human caused (a retry of a stopped answer is 'manual'): the only ones that end the human's pause of a task. */
const BY_HUMAN: ReadonlySet<WakeReason> = new Set(['answer', 'manual']);
/** Task states in which a bare 'task' wake has nothing to continue (the owner set the work aside, or it is over). */
const SET_ASIDE: ReadonlySet<string> = new Set(['waiting', 'done', 'dropped']);

/** Unknown mode keys already logged (once per key while the runtime runs). */
const unknownModes = new Set<string>();

/** The turn's mode: the first of `keys` the mode library has (the agent's own; a split part's first), else general. The
 *  library answers an unknown (deleted, never defined) key with general, so only its own key counts; a miss is logged
 *  once. Experience notes use it too (experience.ts). */
export function resolveMode(services: RuntimeServices, keys: Array<string | undefined>): ModeInfo {
  for (const key of keys) {
    if (!key) continue;
    let mode: ModeInfo | undefined;
    try { mode = services.modes.get(key); } catch { /* unknown */ }
    if (mode?.key === key) return mode;
    if (!unknownModes.has(key)) {
      unknownModes.add(key);
      services.log?.warn('unknown mode key – skipped', { mode: key });
    }
  }
  return services.modes.get('general');
}

/** Whether a message wake brings nothing but lines of plugins: none of a person or a colleague, no event with a note. */
function onlyPlugins(services: RuntimeServices, request: TurnRequest, agentId: string): boolean {
  if (!request.conversationId || request.notes.length) return false;
  const seen = services.chats.members(request.conversationId).find((item) => item.memberId === agentId && !item.leftAt)?.readSeq ?? 0;
  const lines = unseenLines(services, request.conversationId, seen).filter((line) => line.authorId !== agentId && line.kind !== 'status');
  return lines.length > 0 && lines.every((line) => isPluginAuthor(line.authorId))
    && !owedHumanLines(services, agentId, request.conversationId, seen, mainSees(services, agentId, request.conversationId)).length;
}

/** Loads agent, task, chat and mode, and reads the effort and temperature asked for this turn (turn.ts takes what the turn used up). */
export async function planTurn(services: RuntimeServices, request: TurnRequest): Promise<TurnPlan | undefined> {
  if (request.split) { // B-057: a split's own plan (agents/split-turn.ts); one that stays in a chat gets the pointers for a line there like my own turn
    const plan = planSplit(services, request, resolveMode);
    const line = plan?.conversationId ? newestAsk(services, plan.conversationId, plan.memberCursor, { came: plan.came }) : undefined;
    const hint = plan && line && !line.meta.call ? await hintFor(services, request, plan.agent.id, line.conversationId, line.body) : undefined;
    return plan && hint ? { ...plan, hint } : plan;
  }
  const agent = services.org.get(request.agentId);
  if (!agent || agent.archivedAt || restsNow(agent)) return undefined;
  let task = request.taskId ? services.tasks.get(request.taskId) : undefined;
  if (task) {
    const owner = task.assigneeKind === 'agent' && task.assigneeId === agent.id;
    if ((request.reason === 'retry' || request.reason === 'review') && !owner) return undefined; // a look back at work I no longer own
    // B-047: a bare 'task' wake (no note: nothing new) for work its owner already set aside is stale – it was queued while
    // that work ran (e.g. at the task's creation) and would restart what the owner just paused, maybe on the person's
    // "stop". Wakes with news (an answer, a finished step, a reopening) carry a note.
    if (request.reason === 'task' && !request.notes.length && SET_ASIDE.has(task.status)) return undefined;
    if (isPaused(task)) {
      if (BY_HUMAN.has(request.reason)) {
        if (owner) task = resumed(services, task, agent.id);
      } else if (request.reason === 'message') {
        if (onlyPlugins(services, request, agent.id)) return undefined; // a program's line starts nothing in work that is paused; it stands there for the next turn
        task = undefined; // a chat or mini-app event is answered; the work stays paused
      } else {
        return undefined; // only the human resumes paused work
      }
    }
  }
  // My own work brings me back into its room when somebody took me out of it (tasks/thread.ts settle).
  if (task && request.conversationId === roomOf(task) && task.assigneeKind === 'agent' && task.assigneeId === agent.id) roomFor(services, task, agent.id);
  const conversationId = request.conversationId ?? (task && !mailMarker(request.origin) ? roomFor(services, task, agent.id) : undefined);
  const conversation = conversationId ? services.chats.get(conversationId) : undefined;
  if (conversationId && !conversation) return undefined;
  const mode = resolveMode(services, [agent.mode]); // the mode is the agent's own (13.11.2026)

  const room = conversationId ? services.chats.members(conversationId) : [];
  const member = room.find((item) => item.memberId === agent.id && !item.leftAt);
  if (!member && isPrivatePhoneCall(conversation?.settings)) return undefined; // a wake left over from before the call was taken back
  const memberCursor = member?.readSeq ?? 0;
  const until = conversationId ? mainSees(services, agent.id, conversationId) : undefined; // a part of mine stays in this chat: what came after that is for it
  const lastInput = conversationId ? newestAsk(services, conversationId, memberCursor, { until }) : undefined;
  // KI-Runde 17.11.2026 (decision 8.3): a turn is a call turn only while that call still runs; the lines of an ended call
  // read as said in a call that has ended (context/render.ts) and the turn posts only what it addresses.
  // FIXES-3 D2 (review R2): a call turn also when it resumes my task (onCall); its answer is spoken only from a turn without a task (callId).
  const lineCall = request.reason === 'message' ? lastInput?.meta.call?.id : undefined;
  const callStarted = lineCall && conversationId ? callStartedAt(services, conversationId, lineCall) : undefined;
  const onCall = callStarted !== undefined ? lineCall : undefined;
  const callId = task ? undefined : onCall;
  // What I am asked now (the fresh session's look back, the failover's record): the person's newest line, else my task
  // (the card of my own task reads as the whole task).
  const asked = lastInput && !(lastInput.kind === 'task' && lastInput.taskId === task?.id) ? lastInput.body : undefined;
  const focus = asked ?? (task ? `${task.title}\n${task.notes}` : undefined);
  const needsVision = conversationId !== undefined && unseenAttachments(services, { agentId: agent.id, conversationId, sinceSeq: memberCursor, until }).some((file) => file.mime.startsWith('image/')); // the delta's own lines
  const hint = request.reason === 'message' && asked && conversationId && !lineCall ? await hintFor(services, request, agent.id, conversationId, asked) : undefined;

  const thread = MAIN_THREAD; // one context per agent
  const origin = request.origin;
  // The effort and temperature asked for this turn (model.set, the task's giver) – taken by turn.ts as the engine starts;
  // and the model the live session is on, which the router keeps while nothing names another (not on a call).
  const requested = pendingRoute(services.db, agent.id, task?.id, (taskId) => finished(services, taskId));
  const live = new SessionStore(services.db).newest(agent.id, thread);
  // Asked last and not awaited: they answer while the turn is routed; a person on the phone never waits for a plugin.
  const pluginLines = onCall ? undefined : askPlugins(services, { agent, conversationId, reason: request.reason, unseen: conversationId ? unseenLines(services, conversationId, memberCursor, until) : [], notes: request.notes });
  return {
    agent, mode, task, conversationId, ...(origin ? { origin } : {}), thread,
    memberCursor, callId, focus, ...(hint ? { hint } : {}), ...(pluginLines ? { pluginLines } : {}), ...(live?.model && !onCall ? { on: live.model } : {}), ...(requested?.effort ? { effort: requested.effort } : {}),
    ...(requested?.temperature !== undefined ? { temperature: requested.temperature } : {}), ...(requested?.stepAt !== undefined ? { nextStepAt: requested.stepAt } : {}), needsVision,
  };
}

/** WS7 C: a new human line (not said in a call, running or ended, nor delivered again) gets up to two local pointers, found once for this plan. */
async function hintFor(services: RuntimeServices, request: TurnRequest, agentId: string, conversationId: string, asked: string): Promise<string | undefined> {
  if (request.redelivered || request.interruption || request.notes.some((wake) => isRestartNote(wake.text))) return undefined;
  try { return await services.knowledge.hint?.(asked, { agentId, conversationId }); } catch { return undefined; } // no pointers, the turn goes on
}

/** RT2: a task's model.set request ends with the task (done, cancelled or gone). */
function finished(services: RuntimeServices, taskId: string): boolean {
  const status = services.tasks.get(taskId)?.status;
  return !status || status === 'done' || status === 'dropped';
}

/** Ends the human's pause for this turn of the owner; the task as it is now. */
function resumed(services: RuntimeServices, task: TaskView, agentId: string): TaskView {
  try { return services.tasks.resume?.(task.id, agentId) ?? task; } catch (error) {
    services.log.warn('resuming a paused task failed', { taskId: task.id, error: String(error) });
    return task;
  }
}

/** True when routing failed only because no connected model can read images. */
export function visionUnavailable(error: unknown): boolean {
  return error instanceof WorkforceError && error.code === 'unavailable' && error.details?.need === 'vision';
}

/** The same turn without image input; buildTurn then tells the agent it cannot see them. */
export function withoutImages(plan: TurnPlan): TurnPlan {
  return { ...plan, needsVision: false, imagesHidden: true };
}

/** Told to the agent instead of the images (they stay listed by name and stored path). */
export const IMAGES_HIDDEN_NOTE = 'I cannot see the images in this chat right now: no connected model can read images. They are listed by name and stored path. I use a saved description (media.search) when there is one, and say so when I would need to see an image.';

export function routeRequest(plan: TurnPlan, exclude?: string[]): RouteRequest {
  const named = plan.split?.model?.includes(':') ? plan.split.model : undefined; // B-057 S10: the part's own model (a catalog id)
  return {
    agent: plan.agent, conversationId: plan.conversationId, taskId: plan.task?.id, mode: plan.mode, exclude,
    ...(named ? { model: named } : {}), ...(plan.effort ? { effort: plan.effort } : {}), ...(plan.on ? { on: plan.on } : {}),
    ...(plan.needsVision ? { needs: { vision: true } } : {}),
  };
}
/**
 * Each note under the one label (note-label.ts) with its own subject: the turn's task (a reminder about a quest or to-do
 * names it). `snapshot` – the task's quest as it stands now – follows the last
 * note of a time or a watch, in the note's own text – buildTurn gives it when this turn's live block leaves the
 * quest's "## Current quest" out (a resumed session whose section did not change; FIXREAL 5), so it comes once.
 */
export function noteLines(request: Pick<TurnRequest, 'reason' | 'notes' | 'origin'>, timezone: string | undefined, task?: Pick<TaskView, 'id' | 'title' | 'createdBy'>, snapshot?: string): string[] {
  const reminder = task && snapshot ? request.notes.findLastIndex((note) => (note.reason ?? request.reason) === 'schedule') : -1;
  return request.notes.map((note, index) => {
    const subject = task ? taskSubject(task) : undefined;
    return `${noteLabel(note.at, timezone, subject)} ${note.text}${index === reminder ? `\n${snapshot}` : ''}`;
  });
}

/**
 * PR3: the tool calls of unfinished attempts (also this run's, after a failover) when the engine
 * that runs now cannot know them – a new session, another engine or account, or no sessions at all.
 */
function previousAttempt(services: RuntimeServices, plan: TurnPlan, request: TurnRequest, now: Parameters<typeof needsRecap>[1], timezone: string | undefined): string | undefined {
  try {
    const actions = recentActions(services, recapScope(plan), request.runId);
    if (!needsRecap(actions, now)) return undefined;
    services.runs.item(request.runId, { kind: 'note', data: { previousAttempt: actions.length }, effectStatus: 'none' });
    return recapText(actions, timezone);
  } catch (error) {
    services.log.warn('previous attempt recap failed', { agentId: plan.agent.id, error: String(error) });
    return undefined;
  }
}

/** How long a turn waits for recall at most: one queued behind a first read of all notes or other agents' searches must not hold
 *  the turn back – the plain search stands in, and the read it waited for serves the next turn. */
export const RECALL_WAIT = 3000;

/** What a turn without a session starts with from before beside its history: recall's pieces for its focus (knowledge/recall.ts);
 *  undefined when there is no recall here, it failed or took too long – then a plain search of my chats stands in (context/fresh-start.ts). */
export async function recallFor(services: RuntimeServices, plan: Pick<TurnPlan, 'focus' | 'agent' | 'conversationId'>): Promise<RecallPiece[] | undefined> {
  const focus = plan.focus?.trim();
  const knowledge = services.knowledge as RuntimeServices['knowledge'] | undefined; // a bare runtime (tests, a call bridge) has none
  if (!focus || !knowledge?.recall) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), RECALL_WAIT); });
  try {
    const pieces = await Promise.race([knowledge.recall(focus, { agentId: plan.agent.id, ...(plan.conversationId ? { conversationId: plan.conversationId } : {}) }), late]);
    if (pieces !== 'late') return pieces;
    services.log.warn('recall took too long; the turn starts with a plain search', { agentId: plan.agent.id, waitedMs: RECALL_WAIT });
    return undefined;
  } catch (error) {
    services.log.warn('recall failed; the turn starts with a plain search', { agentId: plan.agent.id, error: String(error) });
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** The prompt for a turn on a new session: its live sections without the old session's context size, `volatile` joined again. */
function freshPrompt(prompt: PromptParts): PromptParts {
  const sections = withoutContextLine(prompt.sections ?? []);
  return { ...prompt, sections, volatile: sections.filter((section) => !section.failed).map((section) => section.text).join('\n\n') };
}

/** Resolves engine/account/model for a route, then prompt, tool offer, session and turn input. */
export async function buildTurn(services: RuntimeServices, plan: TurnPlan, request: TurnRequest, route: RouteDecision, repairNotes: string[]): Promise<RoutedTurn> {
  const engine = services.engines.get(route.engine);
  const account = services.accounts.get(route.accountId);
  if (!account) throw new WorkforceError('unavailable', 'The chosen account is not available.');
  const info = services.catalog.get(route.modelId);
  const model = info?.model ?? route.modelId.slice(route.modelId.indexOf(':') + 1);
  const promptInput = { agent: plan.agent, conversationId: plan.conversationId, taskId: plan.task?.id, thread: plan.thread, mode: plan.mode, route };
  // A session that begins reads the newest texts: GitHub is asked first (at most every 10 minutes, for at most 5 s – on a call without waiting).
  if (services.texts && beginsAnew(services, plan, engine, account.id, route, info?.caps.contextTokens)) {
    const look = services.texts.beforeSession();
    if (!plan.callId) await look;
  }
  const built = services.context.prompt(promptInput);
  const offer = offeredTools(services, plan, engine.caps, route.engine);
  const key = promptKey(built);
  const { session, contextWindow, seeded, prefix } = await chooseSession(services, plan, request, engine, account.id, route, info?.caps.contextTokens, key, { account, model });
  // The Now section's context size is my stored session's (context/prompt-volatile.ts): a turn on a new session drops it, or a
  // renewed session would read the old size – and that it compacts – again. Only live sections change; promptKey stays.
  const prompt = !session && built.sections ? freshPrompt(built) : built;
  let delta: DeltaResult = { text: '', images: [], lastSeq: 0 };
  if (plan.conversationId) {
    // Read again: the stay can have begun since this turn was planned. The part's own turn has all from its bookmark on.
    const until = plan.split ? undefined : mainSees(services, plan.agent.id, plan.conversationId);
    // Freshly attached PDFs/text files are extracted first, so the delta carries their text (a model that cannot hear: a recording's tagged one; not on a call).
    try { await services.context.prepare?.({ agentId: plan.agent.id, conversationId: plan.conversationId, sinceSeq: plan.memberCursor, until, came: plan.came, ...(info && !plan.callId ? { model: info } : {}) }); } catch (error) {
      services.log.warn('attachment extraction failed; the delta only names the files', { agentId: plan.agent.id, error: String(error) });
    }
    // 2.1.84: a model that hears reads a recording's first and last words and gets the sound (voiceInputs below)
    const query: DeltaInput = { agent: plan.agent, conversationId: plan.conversationId, sinceSeq: plan.memberCursor, until, came: plan.came, ...(info && hearsInTurn(info) ? { hears: true } : {}) };
    delta = services.context.delta(query);
  }
  const timezone = services.settings.get().profile.timezone;
  // A forked split session holds its parent's context, but none of the part's own runs.
  const recap = previousAttempt(services, plan, request, { engine: engine.id, accountId: account.id, sessionNew: !session || seeded === true, stateless: !engine.caps.sessions }, timezone);
  // Einfach-Runde 29.11.2026: the restart line a wake carried (redelivery, recovery, a task's retry – restart-note.ts) is the cut-off
  // note's line; it says what the wake's note says: one note, not two.
  const carried = request.notes.find((wake) => isRestartNote(wake.text))?.text;
  const cut = interruptionNote(services, plan, request, delta.lastSeq, timezone, recap, carried);
  const wakeNotes = cut ? request.notes.filter((wake) => !isRestartNote(wake.text)) : request.notes;
  const results = splitResults(services, plan); // B-057 S6: the agent's own turn gets its settled splits' results once
  // A resumed native session gets only the volatile sections changed since its last finished turn.
  const held = { agentId: plan.agent.id, conversationId: plan.thread, engine: engine.id };
  const sent = session ? (seeded ? undefined : sentTo(services.db, held, session.ref)) ?? inheritedContext() : undefined;
  // After hook discovery or a refused developer item, retry just what went via user until accepted.
  const promote = engine.canPromoteLive?.(account) ? sent?.fallback : undefined;
  const previous = promote ? { ...sent?.sections, ...promote.sections } : sent?.sections;
  const shown = prompt.sections ? volatileDelta(prompt.sections, previous) : undefined;
  // And the lines of its standing text that changed since it began.
  const began = session ? startOf(services.db, held, session.ref) : undefined;
  const standing = standingOf(prompt.stableSections ?? []);
  const news = standingNews(standing, began, promote?.standing ? 'uncertain' : sent?.told);
  // Absence means the original (standingNews). Keep a mark only for a change that could need retracting.
  const current = began && standingHash(standing);
  const told = began && current !== standingHash(began) ? current : undefined;
  // The person's open lines, read once: a resumed session of my main lane gets those it was not given (its mark), a fresh
  // one has them among its turns. Given then: all of them (none when unreadable), and those the new lines show. A part that
  // stays in a chat has the open lines there, any other part none.
  const lane = plan.split ? plan.conversationId !== undefined : plan.thread === MAIN_THREAD;
  const open = lane ? readOrders(services, { agentId: plan.agent.id, given: delta.shown, ...(plan.split ? { forPart: plan.split.splitId } : {}) }, session ? sent?.orders : undefined) : undefined;
  const block = session && !seeded && open ? ordersText(open) : '';
  const given = lane && engine.caps.sessions
    ? [...new Set([...revisionsOf(services, delta.shown ?? []), ...(open ? open.all ?? [] : session ? sent?.orders ?? [] : [])])] : undefined;
  // FIXREAL: a reminder's quest as it stands comes once – under its note when this turn's live block leaves its section out.
  const snapshot = plan.task && wakeNotes.some((wake) => (wake.reason ?? request.reason) === 'schedule') && !carries(prompt.sections, shown, 'task')
    ? reminderSnapshot(services, plan.task.id, plan.agent.id, displayZone(timezone)) : undefined;
  const notes = [cut, ...noteLines({ reason: request.reason, notes: wakeNotes, origin: request.origin }, timezone, plan.task, snapshot), results?.text, ...repairNotes].map((line) => line && quoteHeaders(line)); // only the header lines below are headers
  const lines = [...notes, !request.interruption && plan.hint && quoteHeaders(plan.hint), delta.text].filter((line): line is string => Boolean(line && line.trim()));
  // Nothing new arrived: said as a note, so it never reads as a person's instruction (B-047 eval: "resumed on the person's instruction").
  const now = services.clock.now();
  if (!lines.length && plan.task) lines.push(`${noteLabel(now, timezone, taskSubject(plan.task))} Nothing new arrived since my last turn; this task is ${plan.task.status}.`);
  if (!lines.length) lines.push(`${noteLabel(now, timezone)} Nothing new arrived since my last turn.`);
  if (plan.imagesHidden) lines.push(IMAGES_HIDDEN_NOTE);
  if (plan.pluginLines) lines.unshift(...await plan.pluginLines); // marked line by line there; a retry reads the same answer
  // A turn without a session of its own looks back first: the handover, the messages so far, my other work, a few older hits.
  const fold = session && !seeded ? undefined : readFold(services.db, plan.agent.id, plan.thread);
  // After a compaction not yet taken up the record opens with the handover's own header (after-compaction.md), else with the
  // history one (projection.ts), also when a compaction only put items away: their lines say how to get them back.
  // Neither says how the session began.
  const head = fold?.handover && foldPending(fold) ? services.prompts?.text('after-compaction') || PROJECTION.compacted : PROJECTION.history;
  const recalled = session || prefix ? undefined : await recallFor(services, plan);
  // 6.1.55: the parent's seed holds none of the part's own turns. Read those by the same rules as on any fresh start,
  // including the open lines of a chat it stays in. Put them after the seed as text, never also as engine history.
  const fromParent = Boolean(seeded || prefix);
  const before = session && !seeded ? [] : freshStart(services, {
    ...(recalled ? { recalled } : {}),
    agentId: plan.agent.id, thread: plan.thread, given: delta.shown, ...(lane ? { orders: open ?? null } : {}),
    ...(fromParent ? { fromParent: true, asText: true } : { head, focus: plan.focus, asText: !engine.caps.history }),
    ...(plan.conversationId ? { unseen: { conversationId: plan.conversationId, after: plan.memberCursor } } : {}),
    // Beside a handover only the answers written after it (a fold without handoverAt: after its cut-off, never older).
    answers: answersRecap(services, recapScope(plan), request.runId, timezone, fold?.handover ? fold.handoverAt ?? fold.before : undefined),
  });
  const earlier = !fromParent && engine.caps.history && before.length ? before : undefined;
  const own = fromParent && before.length ? quoteHeaders(`My own work on this part so far:\n\n${freshText(before)}`) : undefined;
  if (prefix || own) lines.unshift(...[head, prefix, own].filter((text): text is string => text !== undefined), PROJECTION.fresh);
  else if (before.length) lines.unshift(...(earlier ? [] : [freshText(before)]), PROJECTION.fresh);
  const input: RoutedTurn['input'] = [{ type: 'text', text: lines.join('\n\n') }];
  if (engine.caps.images && !plan.imagesHidden) {
    input.push(...await visionInputs(services, delta.images));
    if (info?.caps.vision && !plan.callId && delta.videos) input.push(...await videoInputs(services, delta.videos, delta.images.length));
  }
  input.push(...await voiceInputs(services, delta.voice, info)); // a model that hears gets the recording beside its stored words, never heard twice
  // A cut-off first turn may have only titles for retractions, no confirmed input. As after an engine compaction,
  // send my handover again before the live sections.
  const unconfirmed = !sent || (!sent.orders && (!sent.told || sent.told === 'uncertain') && Object.values(sent.sections).every((entry) => !entry.hash));
  const handover = session && !seeded && unconfirmed ? handoverAgain(services, plan.agent.id, plan.thread) : '';
  const around = (text: string): string => [handover, text, block, delta.setupBrief].filter(Boolean).join('\n\n');
  const volatile = around(shown ? shown.text : prompt.volatile);
  const live = shown ? { own: shown.own, quoted: around(shown.quoted) } : undefined;
  // News told once: the session holds it whether the delta sends it now or it came unchanged before.
  const gives = (prompt.sections ?? []).flatMap((section) => (section.given && !section.failed ? [section.given] : []));
  const fallback = !promote && sent?.fallback;
  // The standing news goes apart from the live block: the engine sends it as the system's own message (owner 20.12.2026: never as a person's words).
  return {
    route, engine, account, model, modelName: info?.name ?? model, contextWindow, session, prompt: { ...prompt, volatile, ...(live ? { live } : {}), ...(news ? { standing: news } : {}) }, tools: offer.native, hubTools: offer.hub, promptKey: key,
    ...(foldPending(fold) ? { foldAt: fold!.at } : {}),
    ...(earlier ? { earlier } : {}), input, lastSeq: Math.max(delta.lastSeq, plan.memberCursor),
    ...(shown || given || began ? { volatileSent: { sections: shown?.sections ?? {}, ...(fallback ? { fallback } : {}), ...(given ? { orders: given } : {}), ...(told ? { told } : {}) } } : {}),
    ...(results ? { splitParts: results.splitIds } : {}), // B-057: these parts are gathered when this turn ends done
    ...(gives.length ? { onGiven: () => { const undo = gives.map((give) => give()).reverse(); return () => { for (const back of undo) back(); }; } } : {}),
  };
}
