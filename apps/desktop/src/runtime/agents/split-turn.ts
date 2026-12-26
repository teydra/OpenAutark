// B-057 – the turn pipeline's split parts (S2/S5/S9/S10/S12/S15), called with one line from each phase. A split's turn
// (TurnRequest.split, started on its own dispatcher lane – dispatch-lanes.ts) is its parent agent working on one part:
//   plan   – its own thread `split:<id>`, no task or member cursor (its run carries the chat its work is for – the
//            part's `chat`), in the parent's mode at the split while it still exists; 25.12.2026: one that stays in a chat
//            (splits/stays.ts) has that chat as its own and reads it from its own bookmark on, never from the agent's read mark;
//   route  – the model and effort it names, else its origin's effort on the agent's own model (routing/router.ts: else the
//            model its session, or its origin's, is on); B-083: its temperature goes on the plan, engines that take one send it;
//   session – the first turn without a binding on its thread is seeded from its parent (splits/fork.ts) and that ref is
//            bound under (agent, split thread, engine) – a native fork with its parent session's start record and key, any
//            other seed with this turn's prompt key; the seed's text goes before the input; FIXES-3 B1: a native fork's
//            binding keeps its parent's running cost total as its own start (Claude Code's fork carries it); a part that
//            worked before and is seeded again (another account, its session gone) reads its own work after it (ownWork);
//            the tool offer is its agent's, like its parent's (the agent's learned tools – S8; what a part finds through
//            tools.call is learned for its agent too, tools/registry.ts callThrough);
//   attempt – ToolContext.split, the parent's chat for reach, its folder (its worktree, else the group's), and on a warm
//            Codex app-server no heavy supervisor slot (S12);
//   finish – its <chat> blocks post like the agent's own; its final text goes to its origin – on its own, at once (gather.ts
//            returned); the split service hears how the run ended (B-080: a
//            done run that brought nothing back – no last words, no note to its origin, no files – fails, NOTHING_BACK; one
//            whose words say it did not finish fails with them, one that compacted last goes on, one that ended itself has
//            ended even when its turn failed after that – splits/ended.ts); of one that stays, also how far it read its chat.
// For the agent's own (non-split) turns: the "Split results" block of its parts that came back joins the turn input, and the
// turn's end lets the split service start the groups it created (afterParentTurn) and gather the parts it showed ('done').
// Owns: those split rules of the pipeline. Never: runs or stops a turn, touches the parent's session, ledger or chat
// cursor, or decides a split's lifecycle (runtime/splits/service.ts does).

import { isDeclined } from '../engines/shared.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { SplitRunEnd } from '../contracts/splits.ts';
import type { Engine } from '../engines/types.ts';
import type { ModeInfo } from '../../shared/model/knowledge.ts';
import type { Account, RouteDecision } from '../../shared/model/providers.ts';
import type { Run, RunStatus } from '../../shared/model/runs.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import { splitThread, type SplitTurn } from '../../shared/model/splits.ts';
import { unseenAttachments } from '../context/delta.ts';
import { freshStart, freshText } from '../context/fresh-start.ts';
import { quoteHeaders } from '../context/projection.ts';
import { answersRecap, effectsKnown, recapScope } from '../context/recent-actions.ts';
import { seedSplitSession, type SeedResult } from '../splits/fork.ts';
import { SHUTDOWN_CUT } from '../splits/reconcile.ts';
import { FROM_HANDOVER, NOTHING_BACK, partEnd } from '../splits/ended.ts';
import { endedItself, resultOf } from '../splits/results.ts';
import { stayOf, type Stay } from '../splits/stays.ts';
import { isPaidLock } from '../accounts/paid-lock.ts';
import { readFold } from './compact.ts';
import { newestAsk } from './held-chat.ts';
import { WRITTEN_CALL_LINE } from './net-repeat.ts';
import { SessionStore, type SessionBinding } from './sessions.ts';
import { recordStart, startOf } from './stable-delta.ts';
import { hadTo, type AttemptResult, type RoutedTurn, type TurnPlan, type TurnRequest } from './turn-types.ts';

const FOCUS_CHARS = 4000;

/** The plan of a split's turn (planTurn's split branch); undefined when its agent is gone, archived or paused. */
export function planSplit(services: RuntimeServices, request: TurnRequest, resolveMode: (services: RuntimeServices, keys: Array<string | undefined>) => ModeInfo): TurnPlan | undefined {
  const split = request.split;
  const agent = services.org.get(request.agentId);
  if (!split || !agent || agent.archivedAt || agent.status === 'paused') return undefined;
  const thread = splitThread(split.splitId);
  // The model the origin is on while its splitting run still runs (agents.split with wait: true): a run's row gets its model
  // only when it ends, so its session there says it (measured 18.11.2026: parts of a waiting Terra turn ran on Sonnet).
  let parent: Run | undefined;
  let origin: string | undefined;
  try { parent = services.runs.get(split.parentRunId); origin = new SessionStore(services.db).newest(agent.id, split.parentThread)?.model; } catch (error) {
    services.log.warn('reading the parent run failed; the split routes as usual', { runId: split.parentRunId, error: String(error) });
  }
  const on = new SessionStore(services.db).newest(agent.id, thread)?.model ?? parent?.model ?? origin;
  const effort = split.effort ?? parent?.effort;
  const place = request.conversationId ? placeOf(services, split.splitId, request.conversationId) : undefined;
  const asked = place && newestAsk(services, place.conversationId, place.seen, { came: place.came });
  return {
    agent, mode: resolveMode(services, [split.modeKey, agent.mode]), ...(request.origin ? { origin: request.origin } : {}),
    thread, ...(place ? { conversationId: place.conversationId } : {}), memberCursor: place?.seen ?? 0, ...(place?.came ? { came: place.came } : {}),
    focus: asked?.body ?? request.notes.map((note) => note.text).join('\n').slice(-FOCUS_CHARS),
    ...(on ? { on } : {}), ...(effort ? { effort } : {}), ...(split.temperature !== undefined ? { temperature: split.temperature } : {}), // B-083
    needsVision: place !== undefined && unseenAttachments(services, { agentId: agent.id, conversationId: place.conversationId, sinceSeq: place.seen }).some((file) => file.mime.startsWith('image/')),
    split,
  };
}

/** Its place in the chat its lane was started for; undefined when it left that place, or the chat went, before the turn was planned. */
function placeOf(services: RuntimeServices, splitId: string, conversationId: string): Stay | undefined {
  const stay = stayOf(services.db, splitId);
  return stay?.conversationId === conversationId && services.chats.get(conversationId) ? stay : undefined;
}

/** A split's folder: its own (a worktree) or its group's (the parent's at the split); undefined = the usual folder. */
export function splitCwd(services: Pick<RuntimeServices, 'splits' | 'log'>, split: SplitTurn | undefined): string | undefined {
  if (!split) return undefined;
  if (split.cwd) return split.cwd;
  try { return services.splits?.get(split.splitId)?.group.cwd; } catch (error) {
    services.log.warn('reading the split group failed; the split runs in the usual folder', { splitId: split.splitId, error: String(error) });
    return undefined;
  }
}

/** What seeding needs besides the plan. */
export interface SeedContext { account: Account; model: string }

/**
 * A split's first turn without a session on its thread: seeded from its parent (splits/fork.ts). A seeded ref is bound
 * under (agent, split thread, engine) with the prompt key it really started with – a native fork replays its parent's
 * prompt, so it keeps the parent's key; `prefix` goes before the turn's input. Undefined = the usual path (no split, not
 * its first turn, or seeding failed – the split then starts fresh). One that wrote a handover starts from its own thread: the
 * handover replaced its parent's context. A compaction that only put items away did not, however often: the part keeps both.
 */
export async function seedSplit(services: RuntimeServices, plan: TurnPlan, request: TurnRequest, engine: Engine, route: RouteDecision, promptKey: string, native: SeedContext | undefined): Promise<{ session?: SessionBinding; prefix?: string } | undefined> {
  const split = plan.split;
  if (!split?.firstTurn || !native) return undefined;
  if (readFold(services.db, plan.agent.id, plan.thread)?.handover) return undefined;
  let seed: SeedResult;
  try {
    seed = await seedSplitSession(services, {
      plan, split, route: { route, engine, account: native.account, model: native.model, effort: route.effort },
      cwd: splitCwd(services, split), runId: request.runId,
    });
  } catch (error) {
    services.log.warn('seeding the split session failed; it starts fresh', { splitId: split.splitId, error: String(error) });
    return undefined;
  }
  const prefix = seed.inputPrefix?.trim() ? seed.inputPrefix : undefined;
  if (!seed.ref || !engine.caps.sessions) return prefix ? { prefix } : {};
  const store = new SessionStore(services.db);
  const parent = seed.parentRef ? parentBinding(store, plan.agent.id, split.parentThread, engine.id, seed.parentRef) : undefined;
  const session: SessionBinding = {
    agentId: plan.agent.id, conversationId: plan.thread, engine: engine.id, accountId: native.account.id, ref: seed.ref,
    generation: seed.generation ?? 1, cursorSeq: 0, model: route.modelId, promptKey: parent?.promptKey ?? promptKey, mode: plan.mode.key, updatedAt: services.clock.now(),
  };
  store.save(session);
  const began = parent && startOf(services.db, parent, parent.ref); // the fork's standing text is the one its parent began with
  if (began) recordStart(services.db, session, seed.ref, began, services.clock.now());
  // FIXES-3 B1 (measured 18.11.2026): Claude Code's fork carries its parent's running cost total – the part's own count starts there
  if (parent?.costTotal && parent.costTotal.ref === parent.ref) store.setCostTotal(plan.agent.id, plan.thread, engine.id, { ref: seed.ref, usd: parent.costTotal.usd });
  return { session, ...(prefix ? { prefix } : {}) };
}

/** Over what a part did in its runs before this one. */
const OWN_WORK = 'My own work on this part so far:';

/**
 * A seeded part's own work from its runs before: its parent, which the seed gives, knows nothing of it. Only the part's own
 * thread (its newest calls, what it put away, its last three answers shortened: the bounds of every fresh start), so no line
 * of its parent comes twice; undefined on its very first run.
 */
export function ownWork(services: RuntimeServices, plan: TurnPlan, runId: string, timezone: string | undefined): string | undefined {
  const turns = freshStart(services, { agentId: plan.agent.id, thread: plan.thread, asText: true, answers: answersRecap(services, recapScope(plan), runId, timezone) });
  return turns.length ? quoteHeaders(`${OWN_WORK}\n\n${freshText(turns)}`) : undefined;
}

/** The parent's binding while it still binds the session `ref` a native fork copied. */
function parentBinding(store: SessionStore, agentId: string, thread: string, engine: Engine['id'], ref: string): SessionBinding | undefined {
  try {
    const parent = store.get(agentId, thread, engine);
    return parent?.ref === ref ? parent : undefined;
  } catch { return undefined; }
}

/** S6: the "Split results" block of the agent's own turn on this thread (its parts that ended and did not reach it yet); never a split's. */
export function splitResults(services: RuntimeServices, plan: Pick<TurnPlan, 'agent' | 'thread' | 'split'>): { splitIds: string[]; text: string } | undefined {
  if (plan.split || !services.splits) return undefined;
  try {
    const found = services.splits.pendingResults(plan.agent.id, plan.thread);
    return found && found.splitIds.length && found.text.trim() ? found : undefined;
  } catch (error) {
    services.log.warn('split results unavailable for this turn', { agentId: plan.agent.id, error: String(error) });
    return undefined;
  }
}

/** How far a finished turn had its own chat (input and folded lines), how far chat.read showed it that chat besides, and its answer. */
export interface TurnReach { had: number; readTo: number; answer: string }

/** turn-finish: a split's run end goes to the split service; the agent's own turn starts its new groups and gathers the shown ones. */
export function splitTurnEnded(services: RuntimeServices, plan: TurnPlan, turn: Pick<RoutedTurn, 'splitParts'>, request: TurnRequest, attempt: AttemptResult, status: RunStatus, reach: TurnReach): void {
  const splits = services.splits;
  if (!splits) return;
  try {
    if (plan.split) {
      splits.onSplitRunEnd(plan.split.splitId, splitEnd(services, { agentId: plan.agent.id, splitId: plan.split.splitId, chat: plan.conversationId }, request, attempt, status, reach));
      return;
    }
    if (status === 'done' && turn.splitParts?.length) splits.markGathered(request.runId, turn.splitParts);
    splits.afterParentTurn(request.runId, status === 'done' ? 'done' : request.control.stopKind === 'human' ? 'stopped' : 'failed');
  } catch (error) {
    services.log.warn('split bookkeeping after the turn failed', { runId: request.runId, error: String(error) });
  }
}

export { NOTHING_BACK };

/**
 * How a split's run ended: the person's Stop → stopped; a shutdown cut → retryable; a failure is retryable while no effect
 * of it is unknown (and it is no setup error). B-080: a done run counts as done when it brought something back – its last
 * words or a note to its origin (splits/results.ts resultOf; turn-finish journaled its Answer before this) or files – and
 * when it neither says it did not finish nor goes on from a handover (splits/ended.ts partEnd). A part that ended itself
 * (agents.split_tell {end}) is judged by what it said there, however its turn ended after that call. One that stays has
 * nothing to bring back while it stays: it answers in its chat, or it was only listening. A tool call it merely wrote is no
 * answer, though: it runs again.
 */
function splitEnd(services: RuntimeServices, part: { agentId: string; splitId: string; chat?: string }, request: TurnRequest, attempt: AttemptResult, status: RunStatus, reach: TurnReach): SplitRunEnd {
  const runId = request.runId;
  const kind = request.control.stopKind;
  const stay = stayOf(services.db, part.splitId);
  if (status === 'interrupted' && kind === 'human') return { runId, status: 'stopped', ...readOf(stay, part.chat, request, reach.had) };
  if (status === 'done' || endedItself(services.runs, { id: runId })) {
    if (stay && reach.answer === WRITTEN_CALL_LINE) return { runId, status: 'failed', retryable: true, error: WRITTEN_CALL_LINE };
    const read = readOf(stay, part.chat, request, Math.max(reach.had, reach.readTo));
    const end = partEnd(services, part, runId);
    if (end) return 'goesOn' in end ? { runId, status: 'failed', retryable: true, goesOn: true, error: FROM_HANDOVER, ...read } : { runId, status: 'failed', unfinished: true, error: end.unfinished, ...read };
    return stay || resultOf(services.runs, { id: runId }) || attempt.result.files?.length ? { runId, status: 'done', ...read } : { runId, status: 'failed', retryable: true, error: NOTHING_BACK };
  }
  // S14: a shutdown cut is no failure of the part – it runs again (its next turn resumes its session and sees its earlier
  // actions in the recap), like the main lane's wakes that a shutdown releases.
  if (status === 'interrupted' && kind === 'shutdown') return { runId, status: 'failed', retryable: true, error: SHUTDOWN_CUT }; // its next attempt reads why (RESTART_NOTE)
  const { result } = attempt;
  const known = attempt.toolCalls === 0 || effectsKnown(services, runId, attempt.toolCalls);
  const error = status === 'interrupted'
    ? (kind ? 'The split was cut off.' : 'The engine interrupted the split.')
    : result.error?.message ?? (result.stop === 'limit' ? 'A usage limit was reached.' : 'The turn failed.');
  const retryable = known && result.error?.details?.setup !== true && !isDeclined(result.error);
  // A usage limit (or the provider refusing for one): it waits for an account instead of using its retry at once (splits/holds.ts).
  // 30.11.2026: so does a turn the cost lock cut or refused (accounts/paid-lock.ts).
  const wait = status !== 'interrupted' && retryable && (result.stop === 'limit' || result.error?.code === 'rate_limited' || isPaidLock(result.error));
  return { runId, status: 'failed', retryable, error, ...(wait ? { wait: true } : {}) };
}

/**
 * How far this turn read the chat in which its part stays now. That can be another chat than the turn's own – a part gets or
 * changes its place while it works –, and of that one it has only what was folded in. Nothing said: it counts as unread.
 */
function readOf(stay: Stay | undefined, own: string | undefined, request: TurnRequest, read: number): { read?: number } {
  if (!stay) return {};
  const to = stay.conversationId === own ? read : hadTo(request.control, stay.conversationId, own);
  return to > 0 ? { read: to } : {};
}

/** turn.ts failBeforeEngine: a split's run that never reached its engine (no model or account, a limit …). */
export function splitTurnFailed(services: RuntimeServices, plan: Pick<TurnPlan, 'split'>, runId: string, error: WorkforceErrorData): void {
  if (!plan.split) return; // an agent's own turn that never ran created no group
  const outage = error.code === 'rate_limited' || ((error.code === 'unavailable' || error.code === 'cancelled') && error.details?.setup !== true);
  const wait = error.code === 'rate_limited' || (error.code === 'unavailable' && error.details?.setup !== true); // no account can run it now: it waits for one
  try { services.splits?.onSplitRunEnd(plan.split.splitId, { runId, status: 'failed', retryable: outage, error: error.message, ...(wait ? { wait: true } : {}) }); } catch (failure) {
    services.log.warn('split bookkeeping after a failed start failed', { runId, error: String(failure) });
  }
}

/**
 * How a split's turn that never reached its finish ended (turnEndedEarly). `requeue`: its work never started (the
 * runtime stopped first) – back to queued without using an attempt; failed and retryable as well, so a split service
 * without `requeue` still runs it once more.
 */
const EARLY: Record<'skipped' | 'stopped' | 'cut' | 'crashed', Omit<SplitRunEnd, 'runId'>> = {
  skipped: { status: 'stopped', error: 'The agent is paused or archived.' },
  stopped: { status: 'stopped' },
  cut: { status: 'failed', retryable: true, requeue: true, error: 'The runtime stopped before the split ran.' },
  crashed: { status: 'failed', error: 'The turn failed unexpectedly.' },
};

/**
 * dispatch-runs.ts: a turn that ended without its finish – a split's turn planned no run (its agent is paused or archived
 * now), was stopped before it started (by the person, or cut by a
 * shutdown: re-queued) or crashed. A crashed agent's own run tells its parts in dispatch-settle.ts settleCrash.
 */
export function turnEndedEarly(services: RuntimeServices, runId: string, split: SplitTurn, how: keyof typeof EARLY): void {
  try {
    const end = how === 'crashed' && endedItself(services.runs, { id: runId }) ? { status: 'done' as const } : EARLY[how]; // it had ended itself before the crash
    services.splits?.onSplitRunEnd(split.splitId, { runId, ...end });
  } catch (error) {
    services.log.warn('split bookkeeping after an early end failed', { runId, error: String(error) });
  }
}
