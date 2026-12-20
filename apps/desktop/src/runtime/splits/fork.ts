// Seeding a split's session (B-057): a 'fork' part starts as its parent did at the split.
// (a) a native engine fork of the session the parent's splitting turn ran on (recordedParent, SplitGroup.parentSession), when
//     the part runs on that engine and account and that session is within the size a session may carry (agents/compact.ts);
// (b) else as text: the checkpoint of the parent's task (goal, done, open, constraints, artifacts – no "next step": the part
//     is the worker's next step) and the look back a fresh turn of the parent gets (context/fresh-start.ts: handover and context items).
// A 'brief' part starts fresh. The turn pipeline calls this for a split's first turn (agents/split-turn.ts seedSplit), which
// binds `ref` and puts `inputPrefix` in front of the input. The choice is noted on the worker's run and recorded as the
// split's `fork`.
// Owns: that choice, the seeding and the parent session's record at the group's start. Never: touches the parent's session or
// binding, or binds the result itself.

import type { RuntimeServices } from '../contracts.ts';
import type { Db } from '../db/database.ts';
import type { Engine } from '../engines/types.ts';
import type { TurnPlan } from '../agents/turn-types.ts';
import type { Account, Effort, EngineId, RouteDecision } from '../../shared/model/providers.ts';
import type { Handoff } from '../../shared/model/knowledge.ts';
import type { Run } from '../../shared/model/runs.ts';
import { PAST_WINDOW, type SplitFork, type SplitGroup, type SplitParentSession, type SplitTurn } from '../../shared/model/splits.ts';
import { LEGACY_SESSION, resumable } from '../engines/managed-session.ts';
import { SessionStore } from '../agents/sessions.ts';
import { turnsOn } from '../agents/native-turns.ts';
import { tooBig } from '../agents/compact.ts';
import { freshStart, freshText } from '../context/fresh-start.ts';
import { turnCwd } from '../git/records.ts';
import { quoteHeaders } from '../context/projection.ts';

/**
 * FIXES-3 B1, measured 18.11.2026 on a 34–46k-token origin: the engines whose fork of a turn that still runs reads that
 * origin's context from its cache. Claude Code: 46,845 of 48,570 input tokens cached, 1,723 written, per part. Codex
 * (thread/fork through the last finished turn): 16,768 and 0 of 34,980 cached – its parts start from the text seed.
 */
const FORKS_IN_TURN: ReadonlySet<EngineId> = new Set(['claude']);

/** The text seed's checkpoint is at most this long. */
const CHECKPOINT_CHARS = 2_000;
const TEXT_HEAD = "My origin's context at the split, as text:";

/** The worker turn's route as buildTurn resolved it (RoutedTurn's engine, account and provider model, plus the effort it runs with). */
export interface SeedRoute {
  route: RouteDecision;
  engine: Engine;
  account: Account;
  /** Provider model id of the worker's turn. */
  model: string;
  effort: Effort;
}

export interface SeedArgs {
  /** The worker turn's plan (plan.split === split, plan.thread === `split:<id>`). */
  plan: TurnPlan;
  split: SplitTurn;
  route: SeedRoute;
  /** The worker's folder (its worktree, else the parent's). */
  cwd?: string;
  runId: string;
}

export interface SeedResult {
  how: SplitFork['how'];
  /** The new native session (native fork); absent: the turn starts a new one. */
  ref?: string;
  generation?: number;
  /** Text put in front of the turn's input (the text fallback). */
  inputPrefix?: string;
  /** B-057 C: the parent's session a native fork copied (SplitFork.parentRef). */
  parentRef?: string;
  /** B-057 C: why the fork did not seed it. */
  fellBack?: string[];
}

export async function seedSplitSession(s: RuntimeServices, args: SeedArgs): Promise<SeedResult> {
  if (args.split.context === 'brief') {
    mark(s, args, { how: 'fresh' });
    return { how: 'fresh' };
  }
  const cwd = args.cwd ?? args.split.cwd ?? turnCwd(s, args.plan.task, args.plan.agent.id);
  let why: string;
  try {
    const outcome = await nativeFork(s, args, cwd);
    if (typeof outcome !== 'string') return recorded(s, args, outcome);
    why = outcome;
  } catch (error) {
    why = reason(error);
  }
  return recorded(s, args, { ...textSeed(s, args), fellBack: [`native: ${why}`] });
}

function recorded(s: RuntimeServices, args: SeedArgs, result: SeedResult): SeedResult {
  note(s, args.runId, result);
  mark(s, args, result);
  return result;
}

/** (a) The native fork of the parent's session on the worker's engine and account; a string says why not. */
async function nativeFork(s: RuntimeServices, args: SeedArgs, cwd: string): Promise<SeedResult | string> {
  const { engine, account } = args.route;
  if (!engine.caps.fork || !engine.fork) return 'the engine cannot fork';
  const agentId = args.plan.agent.id;
  // S4a: only the session the parent's splitting turn ran on – a binding of this engine from an older turn (the agent
  // switched engine or account since) would lack the parent's recent context, the split itself included.
  const ran = s.runs.get(args.split.parentRunId);
  if (ran?.engine && ran.engine !== engine.id) return "the parent's turn ran on another engine";
  if (ran?.accountId && ran.accountId !== account.id) return "the parent's turn ran on another account";
  // B-080: the session the splitting turn ended with, as recorded when the group started – never the live binding, which
  // the parent's next turn may have renewed or moved on by the time this part starts.
  const parent = args.split.parentSession;
  if (!parent || parent.engine !== engine.id) return "the parent's splitting turn left no session on this engine";
  if (parent.accountId !== account.id) return 'the parent session belongs to another account';
  if (!(await resumable(engine, account, parent.ref))) return LEGACY_SESSION; // 0.3.19: the parent's mark (engines/managed-session.ts)
  if (tooBig(parent.contextTokens, windowOf(s, args))) return PAST_WINDOW;
  const forked = await engine.fork({ runId: args.runId, agentId, account, parentRef: parent.ref, cwd, model: args.route.model,
    ...(parent.turn ? { lastTurn: parent.turn } : {}) });
  if (!forked.ref || forked.ref === parent.ref) throw new Error('the engine gave no new session');
  return { how: 'native', ref: forked.ref, generation: forked.generation ?? 1, parentRef: parent.ref };
}

/**
 * B-080: the session the parent's splitting turn ended with – its binding on (agent, the group's thread, the run's engine),
 * with that run's native turn on it (agents/native-turns.ts; Codex names its turns) – recorded when the group starts
 * (splits/runner.ts startGroup; turn-finish saved the binding before it started the group). FIXES-3 B1: a splitting turn
 * that still runs (agents.split with wait) – `live`, what the dispatcher says it runs on – has the session it runs on: the
 * binding saved before the run started (a session bound during the turn is new in it), on the engines of FORKS_IN_TURN only.
 * Claude Code forks it as its transcript stands, the running turn up to the split's call included; `contextTokens` – what
 * the window and cost checks weigh – is its size before the turn (measured 18.11.2026: 46,464 recorded, 48,570 read).
 * Undefined: no engine named or no such session (its 'fork' parts start from the text seed).
 */
export function recordedParent(db: Db, run: Pick<Run, 'engine' | 'startedAt' | 'status'> | undefined, group: Pick<SplitGroup, 'agentId' | 'thread' | 'parentRunId'>, live?: { engine?: EngineId; model?: string }): SplitParentSession | undefined {
  const running = run?.status === 'running';
  const engine = running ? live?.engine : run?.engine;
  if (!engine || (running && !FORKS_IN_TURN.has(engine))) return undefined;
  try {
    const binding = new SessionStore(db).get(group.agentId, group.thread, engine);
    // B-080 review: only the binding the splitting run left – an older turn's session lacks the split's own context
    const before = run?.startedAt !== undefined && binding !== undefined && binding.updatedAt < run.startedAt;
    if (!binding || before !== running) return undefined;
    const turns = turnsOn(db, { agentId: group.agentId, conversationId: group.thread, engine }, binding.ref);
    const turn = turns.find((entry) => entry.runId === group.parentRunId)?.turn; // a running turn has none yet
    return {
      engine: binding.engine, ...(binding.accountId ? { accountId: binding.accountId } : {}), ref: binding.ref,
      ...(binding.contextTokens !== undefined ? { contextTokens: binding.contextTokens } : {}), ...(turn ? { turn } : {}),
      ...(running && live?.model ? { model: live.model } : {}),
    };
  } catch { return undefined; }
}

/** (b) The parent's checkpoint and its look back as text in front of the worker's input; fresh when there is nothing. */
function textSeed(s: RuntimeServices, args: SeedArgs): SeedResult {
  const agentId = args.plan.agent.id;
  const chat = args.split.parentConversationId;
  const taskId = args.split.parentTaskId;
  let checkpoint = '';
  // A task's checkpoint (goal, steps done and open …); a chat alone has none worth more than its lines.
  if (taskId) {
    try { checkpoint = clip(quoteHeaders(checkpointText(s.context.checkpoint({ agentId, taskId, conversationId: chat }))), CHECKPOINT_CHARS); }
    catch (error) { s.log.warn('no checkpoint for the split', { splitId: args.split.splitId, error: reason(error) }); }
  }
  // What a fresh turn of the parent would read: its handover and context items.
  const back = freshText(freshStart(s, { agentId, thread: args.split.parentThread, asText: true, forPart: true }));
  if (!checkpoint.trim() && !back) return { how: 'fresh' };
  return { how: 'text', inputPrefix: [TEXT_HEAD, checkpoint && `My state:\n${checkpoint}`, back && quoteHeaders(back)].filter(Boolean).join('\n\n') };
}

/** The checkpoint as text, without its "next step" (the worker's part is its next step). */
function checkpointText(handoff: Handoff): string {
  const list = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n');
  return [
    handoff.goal && `Goal: ${handoff.goal}`,
    handoff.verified.length && `Done so far:\n${list(handoff.verified)}`,
    handoff.open.length && `Open:\n${list(handoff.open)}`,
    handoff.constraints?.length && `Known so far:\n${list(handoff.constraints)}`, // B-080: what the checkpoint (context/service.ts) puts there – tried ways, facts found
    handoff.artifacts.length && `Artifacts:\n${list(handoff.artifacts.map((item) => `${item.label}: ${item.ref}`))}`,
  ].filter((part): part is string => typeof part === 'string' && part.length > 0).join('\n');
}

/**
 * The worker model's context window for the fit – B-080: the main path's rule (agents/session-choice.ts chooseSession): the
 * window its engine reported for this model (the one it really runs with), else the catalog's.
 */
function windowOf(s: RuntimeServices, args: SeedArgs): number | undefined {
  const modelId = args.route.route.modelId;
  try {
    const reported = new SessionStore(s.db).reportedWindow(args.route.engine.id, modelId);
    if (reported) return reported;
  } catch { /* the catalog's then */ }
  try { return s.catalog.get(modelId)?.caps.contextTokens; } catch { return undefined; }
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

function reason(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 200);
}

/** The split's `fork` record (Split.fork, shown on its view): how, and for a seeded session its engine, account and parent. */
function mark(s: RuntimeServices, args: SeedArgs, result: SeedResult): void {
  const seeded = result.how === 'native';
  const fork: SplitFork = {
    how: result.how, ...(seeded ? { engine: args.route.engine.id, accountId: args.route.account.id } : {}), ...(result.parentRef ? { parentRef: result.parentRef } : {}),
  };
  try { s.splits?.markFork?.(args.split.splitId, fork); } catch { /* the view only */ }
}

function note(s: RuntimeServices, runId: string, result: SeedResult): void {
  try {
    s.runs.item(runId, { kind: 'note', data: { splitSeed: result.how, ...(result.parentRef ? { parentRef: result.parentRef } : {}), ...(result.fellBack ? { fellBack: result.fellBack } : {}) }, effectStatus: 'none' });
  } catch { /* journal only */ }
}
