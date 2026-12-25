// The turn executor: one agent turn from wake to integrated result.
//   plan → route (without images when no model can read them; a model the person asked for when the engine cannot start –
//   model-ask.ts) → build (session, prompt, input) → bindTurn → the attempt loop → finish (turn-finish.ts) → keep the window.
// The attempt loop: retryWhy (turn-retry.ts) is the one list of reasons to try again – a session that cannot continue (renewed once, before any
// tool), a declined model (one other model), a model gone for the account, a usage limit, an unavailable account, a program Android ended (once). Each retry's
// input carries one restart line (restart-note.ts); every failed account or model stays out of the next route (B-083); the
// account learns what each attempt said about it (accounts/failure.ts); mergeAttempts keeps every attempt's tools, tokens and price.
// A turn that cannot start ends as a failed run (failBeforeEngine); an account outage is no failure – the run is cut, nothing
// goes to the chat and the wake goes back (TurnOutcome.wait, dispatch-runs.ts).
// Owns: the order of a turn's steps and the attempt loop.
// Never: retries after a tool whose effect is unknown, keeps a session that cannot continue, or swallows a failure silently
// (run error; a failed message where the turn streams one or fails before the engine).

import type { RuntimeServices } from '../contracts.ts';
import type { Account, Effort, RouteDecision } from '../../shared/model/providers.ts';
import type { Run } from '../../shared/model/runs.ts';
import { toErrorData, type WorkforceErrorData } from '../../shared/errors.ts';
import type { StatusLine } from '../../shared/model/chat.ts';
import { buildTurn, planTurn, routeRequest, visionUnavailable, withoutImages } from './turn-prepare.ts';
import { renewSession } from './session-choice.ts';
import { liveRoute, runAttempt, sendsTemperature } from './turn-attempt.ts';
import { effectsKnown } from '../context/recent-actions.ts';
import { accountOutage, errorOutcome, finishTurn, isMember, saveRepairNotes, takeRepairNotes, waitAfter } from './turn-finish.ts';
import { ChatOutbox, chatBlocks } from './chat-out.ts';
import { priceAttempt } from './turn-cost.ts';
import { noteSeen } from './pre-send.ts';
import { chatToolOn, noteChatRun } from './chat-tool.ts';
import { SessionStore } from './sessions.ts';
import { accountFailure, failureWhy, recordAccountFailure, recordAccountSuccess } from '../accounts/failure.ts';
import { failoverText, switchText } from './switch-line.ts';
import { declinedLine, guarded, likeModel, refusalText } from './declined.ts';
import { defaultNeeds } from '../security/needs.ts';
import { DETAILED, accountName, causeOf, restartNote } from './restart-note.ts';
import { clockText, profileZone } from '../context/time.ts';
import { postRunLine, routeLine, type SwitchFrom } from './route-line.ts';
import { takeNextRoute } from './next-route.ts';
import { applyAsk, dropAsk } from './model-ask.ts';
import { PERSON_REMEDY, PROGRAM_ENDED } from '../system/phone-programs.ts';
import { MAX_ATTEMPTS, byAndroid, retryWhy, sessionEnded } from './turn-retry.ts';
import { splitTurnFailed } from './split-turn.ts'; // B-057
import { addCache, declinedError, isDeclined } from '../engines/shared.ts';
import { hadTo, type AttemptResult, type RoutedTurn, type TurnOutcome, type TurnPlan, type TurnRequest } from './turn-types.ts';

/** Runs looked at for my last done turn. */
const SWITCH_WINDOW = 50;

/** The account a route names, when the service has it (a name for the restart line; a test's fake may not). */
function accountOf(services: RuntimeServices, id: string): Account | undefined {
  try { return services.accounts.get(id); } catch { return undefined; }
}

/**
 * The switch line's base: what my last done turn ran on, in whichever chat (one context – the line stands once, in the chat
 * of the turn that switched); none: a first turn, no line. B-083: with the temperature that turn ran with; `at`: when it
 * began (a start model set since is new). A part has its own last turn (25.12.2026: beside the main part's model, each turn of a
 * part that stays in a task was a switch, and its line stood there before every answer).
 */
export function switchedFrom(services: Pick<RuntimeServices, 'runs' | 'log'>, plan: Pick<TurnPlan, 'agent' | 'split'>): SwitchFrom | undefined {
  const { split } = plan;
  let last: Run | undefined;
  try {
    const runs = split ? [...services.runs.listBySplit?.([split.splitId]) ?? []].reverse() : services.runs.list(plan.agent.id, SWITCH_WINDOW).filter((run) => !run.splitId); // B-057
    last = runs.find((run) => run.model && run.status === 'done');
  } catch (error) {
    services.log.warn('reading the last turn failed', { agentId: plan.agent.id, error: String(error) });
  }
  if (!last?.model) return undefined;
  return {
    modelId: last.model, effort: last.effort ?? 'medium',
    ...(last.route?.temperature !== undefined ? { temperature: last.route.temperature } : {}), ...(last.startedAt !== undefined ? { at: last.startedAt } : {}),
  };
}

/** B-083: the route a turn runs on, with its temperature – the agent's own request (plan) over the person's suggestion (router). */
export function turnRoute(plan: Pick<TurnPlan, 'temperature'>, route: RouteDecision): RouteDecision {
  return plan.temperature === undefined || plan.temperature === route.temperature ? route : { ...route, temperature: plan.temperature };
}

/**
 * ★2 (agents/declined.ts): an attempt that finished, before any tool, with words that only refuse – outside blocks and in
 * every block alike – is a declined one, as if its engine had said so; its text stays for the run log. Undefined otherwise.
 */
export function refusedInWords(attempt: AttemptResult): AttemptResult | undefined {
  if (attempt.result.stop !== 'done' || attempt.toolCalls > 0) return undefined;
  const { blocks, rest } = chatBlocks(attempt.result.text || attempt.streamed, { final: true });
  const words = [rest, ...blocks.map((block) => block.body)].filter((text) => text.trim());
  if (!words.length || !words.every(refusalText)) return undefined;
  return { ...attempt, result: { ...attempt.result, stop: 'error', error: declinedError() } };
}

/**
 * The turn after a session renewal or a failover: the second attempt's result, text, session, context size and time,
 * plus what both did – their tools (progress, approach line), the latest plan, tokens and cost
 * (the run and the agent's budget book both; each attempt's cost is already its own share, attempt-cost.ts). `lastUsage`
 * keeps the second attempt's own usage, `cost` stays its price (the first attempt's end says nothing about a model) and
 * `earlier` collects the prices of the attempts before it that used something.
 */
export function mergeAttempts(first: AttemptResult, second: AttemptResult): AttemptResult {
  const paid = first.usage.costUsd !== undefined || second.usage.costUsd !== undefined;
  const spent = first.lastUsage ?? first.usage; // `first`'s own final attempt
  const used = spent.inputTokens || spent.outputTokens || spent.costUsd !== undefined;
  return {
    ...second,
    // B-049 F6: a compaction in the first attempt (the guard continues the same session) still counts.
    result: first.result.compacted && !second.result.compacted ? { ...second.result, compacted: true } : second.result,
    lastUsage: second.lastUsage ?? second.usage,
    earlier: [...(first.earlier ?? []), ...(first.cost && used ? [first.cost] : [])],
    toolCalls: first.toolCalls + second.toolCalls,
    tools: [...(first.tools ?? []), ...(second.tools ?? [])],
    usage: {
      inputTokens: first.usage.inputTokens + second.usage.inputTokens, outputTokens: first.usage.outputTokens + second.usage.outputTokens,
      ...addCache(first.usage, second.usage),
      ...(paid ? { costUsd: (first.usage.costUsd ?? 0) + (second.usage.costUsd ?? 0) } : {}),
      ...(second.usage.contextTokens !== undefined ? { contextTokens: second.usage.contextTokens } : {}),
    },
  };
}

/**
 * B-048 E4.5: hands a (re)built turn to the dispatcher's live handles – engine for steering, the
 * input's cursor – and reports what it runs on (AgentActivity's model, modelName, effort, engine;
 * dispatch-runs.ts re-emits the activity). Every path that builds the turn – route time, session
 * renewal or rebuild, failover, a later re-route – goes through here, so the shown model never lags.
 * No `await` may come between this and engine.run() (turn-attempt.ts runAttempt): onRoute queues a microtask that offers the
 * lines refused before the turn had its engine (dispatcher.ts), and by then run() must be collecting them for its first
 * request – else they wait for the 2 s retry and miss it.
 */
export function bindTurn(request: TurnRequest, turn: RoutedTurn): void {
  request.control.engine = turn.engine;
  request.control.lastSeq = turn.lastSeq;
  // 6.1.39: what an earlier attempt was told on the way is in no rebuilt input: without that attempt's session it is unread again.
  if (!turn.session) { for (const untell of request.control.told ?? []) untell(); request.control.told = []; }
  // A rebuilt turn's input holds the lines of its chat an earlier attempt was offered: they count with the input now.
  for (const lines of request.control.unconfirmed ?? []) if (lines.conversationId === request.conversationId && lines.upTo <= turn.lastSeq) request.control.unconfirmed!.delete(lines);
  try { request.onRoute?.(liveRoute(turn, turn.route.temperature)); } catch { /* cosmetic */ } // B-080: the account too; B-083: the temperature (turnRoute)
}

export class TurnExecutor {
  private readonly services: () => RuntimeServices;

  constructor(services: () => RuntimeServices) {
    this.services = services;
  }

  async execute({ initiator, ...request }: TurnRequest): Promise<TurnOutcome> {
    const services = this.services();
    let plan = await planTurn(services, request);
    if (!plan) return { runId: request.runId, status: 'skipped' };

    services.runs.start({
      // 13.11.2026: the chat of the turn's main wake – a part's: the chat its work is for (agents.split part `chat`)
      id: request.runId, agentId: plan.agent.id, conversationId: plan.conversationId ?? plan.split?.chat, taskId: plan.task?.id,
      trigger: request.reason, deviceId: plan.agent.deviceId, ...(plan.origin ? { origin: plan.origin } : {}),
      ...(plan.split ? { splitId: plan.split.splitId } : {}), // B-057: the run of a split (runs.split_id)
    }, plan.split ? undefined : initiator);
    services.usage?.touch(); // 25.11.2026: an agent's turn here is "in use" for the hourly count (runtime/usage)
    const repairNotes = takeRepairNotes(services, plan.agent.id, plan.thread);

    const startedAt = services.clock.now();
    let turn: RoutedTurn;
    for (;;) {
      try {
        let route: RouteDecision;
        try {
          route = await services.router.route(routeRequest(plan));
        } catch (error) {
          // Images are a preference, not a requirement: without a model that can read them the
          // turn runs on the text and the agent is told. Failing instead would block the chat –
          // a failed turn keeps the image message unread, so every later turn would need vision.
          if (!plan.needsVision || !visionUnavailable(error)) throw error;
          plan = withoutImages(plan);
          route = await services.router.route(routeRequest(plan));
          services.runs.item(request.runId, { kind: 'note', data: { imagesHidden: true }, effectStatus: 'none' });
        }
        await request.beforeEngine?.(route.engine);
        turn = await buildTurn(services, plan, request, turnRoute(plan, route), repairNotes);
        break;
      } catch (error) {
        // 16.12.2026: the engine cannot start – a model the person asked for is taken without asking (once: applyAsk drops it)
        const asked: TurnPlan['agent'] | undefined = plan.split ? undefined : applyAsk(services, plan.agent, toErrorData(error).message);
        if (asked) { plan = { ...plan, agent: asked }; continue; }
        // No engine ran, so nothing read these notes (the standard's among them): they wait for my next turn.
        saveRepairNotes(services, plan.agent.id, plan.thread, repairNotes);
        return this.failBeforeEngine(services, plan, request, toErrorData(error));
      }
    }
    bindTurn(request, turn);
    this.announceSwitch(services, plan, request.runId, turn);
    if (!plan.split && plan.nextStepAt !== undefined) takeNextRoute(services.db, plan.agent.id, plan.nextStepAt); // B-080: the step this turn read is used up now

    // 13.11.2026: what the run writes into chats – its <chat> blocks, posted as they arrive (agents/chat-out.ts)
    // 06.12.2026 (pre-send look): what of a chat this turn has seen (turn-types.ts hadTo); none of it: undefined, the read cursor counts.
    const ownChat = plan.conversationId;
    const seenSeq = (chatId: string): number | undefined => hadTo(request.control, chatId, ownChat) || undefined;
    const unseen = noteSeen(request.runId, seenSeq); // chat.send's look reads it (agents/pre-send.ts); a turn that throws is dropped with the oldest
    // Beta, the chat as a tool call (agents/chat-tool.ts, CEO 20.12.2026): no outbox – chat.send is the turn's one way to a chat.
    const call = plan.callId && plan.conversationId ? { call: { chatId: plan.conversationId, id: plan.callId, name: plan.agent.name } } : {};
    const chatRun = chatToolOn(services) ? noteChatRun(request.runId, call) : undefined;
    const out = chatRun ? undefined : new ChatOutbox(services, {
      agentId: plan.agent.id, runId: request.runId, seenSeq, wakeOnHold: !plan.split,
      ...(plan.split ? { splitId: plan.split.splitId } : {}),
      ...(plan.callId && plan.conversationId ? { skip: plan.conversationId } : {}),
    });
    // ★2 (agents/declined.ts): `words` is the attempt as it stood when it only refused in words – it stands when no other model may take the turn.
    let words: AttemptResult | undefined;
    const take = (raw: AttemptResult, before?: AttemptResult): AttemptResult => { // the ended attempt's tokens and price stay the run's
      const priced = { ...raw, cost: priceAttempt(services, turn, raw.usage, request.runId) }; // now: on what `turn` ran it
      const merged = before ? mergeAttempts(before, priced) : priced;
      const refused = refusedInWords(raw);
      words = refused ? merged : undefined;
      return refused ? { ...merged, result: refused.result } : merged;
    };
    const run = async (plan: TurnPlan): Promise<AttemptResult> => { // on what `turn` is now
      const since = services.clock.now();
      return byAndroid(services, turn, request, since, await runAttempt(services, plan, turn, request, out));
    };
    let attempt = take(await run(plan));
    // The one attempt loop: retryWhy names why an attempt is tried again; anything else stands. Every account or model that
    // failed stays out of the next route (B-083); a second decline, a kept refusal, no other route or MAX_ATTEMPTS end it.
    const declinedBy: string[] = [];
    const failedAccounts: string[] = [];
    let kept = false; // a refusal about accounts, money or security: no other model
    let renewed = false;
    let again = false; // Android ended its program once
    for (let tries = 1; ; tries++) {
      const known = attempt.toolCalls > 0 && effectsKnown(services, request.runId, attempt.toolCalls);
      const why = tries < MAX_ATTEMPTS ? retryWhy(attempt, request.signal, known, renewed, again) : undefined;
      if (why !== 'session') this.accountFailed(services, turn, attempt);
      if (!why) break;
      const failed = turn;
      const error = attempt.result.error;
      if (why === 'session') { // compaction + a fresh session on the same route; another folder: no chat line
        renewed = true;
        const folder = error?.details?.folder === true;
        const retry = { ...request, interruption: { at: services.clock.now(), reason: error?.message ?? 'The previous session ended.', note: restartNote({ cause: 'session', at: clockText(services.clock.now(), profileZone(services)) }) } };
        try { request.onStatus?.('starting a fresh session'); } catch { /* cosmetic */ }
        try {
          await renewSession(services, plan, turn.engine.id, request.runId, folder ? 'folder' : 'overflow');
          if (plan.split?.firstTurn) plan = { ...plan, split: { ...plan.split, firstTurn: false } }; // B-057: a renewed split starts fresh with its brief
          turn = await buildTurn(services, plan, retry, turn.route, repairNotes);
          bindTurn(request, turn);
          if (!folder) this.statusLine(services, plan, request.runId, 'note', 'Continued where it stopped', { renewed: true, cause: error?.message });
          attempt = take(await run(plan), attempt);
        } catch (failure) {
          services.log.warn('session renewal retry could not start', { agentId: plan.agent.id, error: toErrorData(failure).message });
        }
        continue;
      }
      if (why === 'ended') { // the same account and session: only its program is gone
        again = true;
        const at = services.clock.now();
        const note = restartNote({ cause: 'ended', engine: accountName(failed.account), at: clockText(at, profileZone(services)) });
        try {
          turn = await buildTurn(services, plan, { ...request, interruption: { at, reason: PROGRAM_ENDED, note } }, failed.route, repairNotes);
          bindTurn(request, turn);
          services.runs.item(request.runId, { kind: 'note', data: { androidEnded: { account: failed.account.id, ...(attempt.toolCalls ? { afterTools: attempt.toolCalls } : {}) } }, effectStatus: 'none' });
          attempt = take(await run(plan), attempt);
        } catch (failure) {
          services.log.warn('the turn could not start its program again', { agentId: plan.agent.id, error: toErrorData(failure).message });
          break;
        }
        continue;
      }
      if (why === 'declined') { // one try on another model; the refused words stay in the run log
        declinedBy.push(failed.modelName);
        kept = declinedBy.length === 1 && this.staysDeclined(services, plan, request.runId, attempt);
        if (kept && words) { attempt = words; break; } // a refusal in words about accounts, money or security stays the model's own answer
        this.logDeclined(services, request.runId, failed.modelName, attempt, out);
        if (kept || declinedBy.length > 1) break;
      }
      // A declined or gone model stays out on every account (the account is fine); any other failure leaves the account out.
      failedAccounts.push(why === 'declined' || why === 'gone' ? failed.route.modelId : failed.account.id);
      const limited = why === 'limit';
      const switchedOff = error?.details?.switchedOff === true; // the person switched the plan off while the turn ran on it
      const reason = failureWhy(error) || (limited ? 'Usage limit reached.' : 'The model was unavailable.'); // with the provider's own words
      // The engine did not come up – a model the person asked for is the one to go on with (agents/model-ask.ts).
      const asked: TurnPlan['agent'] | undefined = why === 'declined' || plan.split ? undefined : applyAsk(services, plan.agent, reason);
      if (asked) plan = { ...plan, agent: asked };
      try {
        const alternative = turnRoute(plan, why === 'declined' ? await this.otherModel(services, plan, failed.model, failedAccounts) : await services.router.route(routeRequest(plan, [...failedAccounts])));
        if (failedAccounts.includes(alternative.accountId)) break; // routing has no other account
        // The retry's input says what went wrong and where it goes on (restart-note.ts, the one wording).
        const cause = why === 'declined' || limited ? why : switchedOff ? 'switched_off' : causeOf(error ?? { code: 'unavailable' });
        const to = accountOf(services, alternative.accountId);
        const note = restartNote({
          cause, engine: accountName(failed.account), at: clockText(services.clock.now(), profileZone(services)), ...(to ? { to: accountName(to) } : {}),
          ...(error?.details?.quietMs !== undefined ? { quietMs: Number(error.details.quietMs) } : {}),
          ...(DETAILED.has(cause) ? { detail: services.secrets.redact(reason) } : {}),
        });
        await request.beforeEngine?.(alternative.engine);
        turn = await buildTurn(services, plan, { ...request, interruption: { at: services.clock.now(), reason, note } }, alternative, repairNotes);
        bindTurn(request, turn);
        // Once in the log, also for a start model the person had set on that plan (pin): nothing is replaced unseen.
        if (switchedOff) services.log.info('plan switched off – the turn goes on another account', { agentId: plan.agent.id, runId: request.runId, from: failed.route.modelId, fromAccount: failed.account.id, to: alternative.modelId, toAccount: alternative.accountId, pinned: plan.agent.modelPolicy?.pin === failed.route.modelId });
        const kind = why === 'gone' ? 'unavailable' : why;
        services.runs.item(request.runId, { kind: 'note', data: { failover: { from: failed.route.modelId, fromAccount: failed.account.id, to: alternative.modelId, toAccount: alternative.accountId, reason: kind, ...(switchedOff ? { switchedOff: true } : {}), ...(attempt.toolCalls ? { afterTools: attempt.toolCalls } : {}) } }, effectStatus: 'none' });
        const text = why === 'declined' ? switchText(plan.agent.name, this.runsOn(turn), `${failed.modelName} declined`)
          : failoverText(plan.agent.name, this.runsOn(turn), { failedName: failed.modelName, sameModel: failed.route.modelId === alternative.modelId, limited, switchedOff });
        this.statusLine(services, plan, request.runId, 'model_switched', text, { from: failed.route.modelId, to: alternative.modelId, effort: alternative.effort, reason: kind });
        attempt = take(await run(plan), attempt);
      } catch (failure) {
        services.log.info('no failover route', { agentId: plan.agent.id, error: toErrorData(failure).message });
        break;
      }
    }
    // A turn that ends declined says who declined, in one plain line instead of the refused words: it is shown like a failure,
    // and nothing retries it.
    if (isDeclined(attempt.result.error)) {
      if (declinedBy.at(-1) !== turn.modelName) { // the loop did not run (tools with unknown effects)
        declinedBy.push(turn.modelName);
        this.logDeclined(services, request.runId, turn.modelName, attempt, out);
      }
      attempt = { ...attempt, streamed: '', result: { ...attempt.result, text: '', error: { ...attempt.result.error!, message: declinedLine(declinedBy, kept) } } };
    }
    // Still unusable (tools ran, stopped, or the retry ended the same way): the next turn starts fresh.
    if (sessionEnded(attempt)) attempt = this.forgetSession(services, plan, turn, request, attempt);
    if (attempt.result.stop === 'done') out?.segment(attempt.result.text || attempt.streamed, true); // the final text's blocks, its last open one closed
    out?.refusals(!isDeclined(attempt.result.error)); // the turn went on: a block that only refused goes out as written
    await out?.done();
    unseen();
    if (services.phonePrograms?.tellPerson()) this.statusLine(services, plan, request.runId, 'note', PERSON_REMEDY, { androidEnds: true });
    const outcome = finishTurn(services, plan, turn, request, attempt, out);
    chatRun?.(); // after finishTurn, which reads it
    if (attempt.result.stop === 'done' && !plan.split) dropAsk(services, plan.agent.id, startedAt); // a turn that read the ask answered it
    // A declined turn stops for good (turn-wakes.ts); with no chat or task to say it in, the person gets a notice.
    if (isDeclined(attempt.result.error)) {
      outcome.declined = true;
      if (!outcome.messageId && !plan.split && !plan.task) services.notifications?.notify({ kind: 'blocker', title: `${plan.agent.name} stopped: a model declined`, body: attempt.result.error!.message });
    }
    // A turn that ended with nothing of mine in it did not read these notes either: they wait for my next turn.
    if (attempt.result.stop !== 'done' && !attempt.toolCalls && !attempt.streamed.trim()) saveRepairNotes(services, plan.agent.id, plan.thread, repairNotes);
    this.rememberWindow(services, plan, turn, attempt);
    return outcome;
  }

  /** ★2: the words a declined attempt wrote – its text and the blocks the outbox held back – go into the run log, never a chat. */
  private logDeclined(services: RuntimeServices, runId: string, model: string, attempt: AttemptResult, out?: ChatOutbox): void {
    const said = [attempt.result.text || attempt.streamed, ...(out?.refusals(false) ?? [])].map((text) => text.trim()).filter(Boolean).join('\n\n');
    try { services.runs.item(runId, { kind: 'note', data: { declined: { model, ...(said ? { said: services.secrets.redact(said).slice(0, 4000) } : {}) } }, effectStatus: 'none' }); } catch { /* the journal is best effort */ }
  }

  /** agents/declined.ts guarded, for this turn: the provider's category, the gate each called tool declares (security/needs.ts), its arguments and what it was asked. */
  private staysDeclined(services: RuntimeServices, plan: TurnPlan, runId: string, attempt: AttemptResult): boolean {
    const calls = services.runs.items(runId).filter((item) => item.kind === 'tool_call');
    const gateOf = (name: string): string | undefined => {
      const tool = services.tools.get(name);
      return tool ? (tool.needs ?? defaultNeeds(tool.category)).gate : undefined;
    };
    return guarded({
      category: attempt.result.error?.details?.category, asked: plan.focus,
      gates: [...(attempt.tools ?? []).map((use) => use.name), ...calls.map((item) => item.name ?? '')].map(gateOf), args: calls.map((item) => item.data.args),
    });
  }

  /** The route after a decline: another model, from another maker when one can run – the best one, not the agent's own. Throws when none can. */
  private async otherModel(services: RuntimeServices, plan: TurnPlan, declined: string, failed: readonly string[]): Promise<RouteDecision> {
    let models: ReturnType<RuntimeServices['catalog']['list']> = [];
    try { models = services.catalog.list(); } catch { /* a catalog that cannot list: the declined id alone stays out */ }
    const like = likeModel(models, declined);
    const out = [...failed, ...like.same];
    const other = (exclude: string[]) => services.router.route({ ...routeRequest(plan, exclude), best: true });
    try { return await other([...out, ...like.maker]); } catch { return other(out); }
  }

  /**
   * Records what a failed attempt says about its account (accounts/failure.ts) – also after tool
   * calls, so ownership retries and later turns do not land on the same used-up or signed-out plan again.
   */
  private accountFailed(services: RuntimeServices, turn: RoutedTurn, attempt: AttemptResult): void {
    try {
      if (attempt.result.stop === 'done') recordAccountSuccess(services, turn.account); // 06.12.2026: a payment hold ends with a turn that worked
      else {
        const failure = recordAccountFailure(services, turn.account, turn.model, attempt.result);
        // 3.4.60: what paused an account stands in the log with the provider's own words (it was nowhere)
        // 11.12.2026 (3.4.24): the same one line carries `said`, the provider's own message of a refused request (engines/http/common.ts: redacted, 200 characters) – also for a refusal that is no account failure (a 400), so no second line
        const said = attempt.result.error?.details?.providerSaid;
        if (failure || typeof said === 'string') services.log.info('a turn failed on this account', { accountId: turn.account.id, model: turn.model, failure, ...(typeof said === 'string' ? { said } : {}), error: services.secrets.redact(attempt.result.error?.message ?? '') });
      }
    } catch (error) {
      services.log.warn('recording the account failure failed', { accountId: turn.account.id, failure: accountFailure(attempt.result), error: String(error) });
    }
  }

  /** Drops the binding and keeps finishTurn from saving the ended session again. */
  private forgetSession(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, request: TurnRequest, attempt: AttemptResult): AttemptResult {
    try {
      new SessionStore(services.db).remove(plan.agent.id, plan.thread, turn.engine.id);
      services.runs.item(request.runId, { kind: 'note', data: { sessionDropped: 'ended' }, effectStatus: 'none' });
    } catch (error) {
      services.log.warn('dropping the ended session failed', { agentId: plan.agent.id, error: String(error) });
    }
    return { ...attempt, result: { ...attempt.result, session: undefined } };
  }

  /** The window the engine reported is kept with the session (renewal uses it when the catalog has none). */
  private rememberWindow(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, attempt: AttemptResult): void {
    const window = attempt.result.contextWindow;
    if (!window || window <= 0 || !attempt.result.session || !turn.engine.caps.sessions) return;
    try { new SessionStore(services.db).setContextWindow(plan.agent.id, plan.thread, turn.engine.id, window); } catch (error) {
      services.log.warn('storing the context window failed', { agentId: plan.agent.id, error: String(error) });
    }
  }

  /**
   * A switch someone asked for (route-line.ts: my own request or temperature, a start model set since) becomes one quiet status line
   * (identity stays the agent) that says why: "Mara → X · high – my model" (RT5, switch-line.ts; the agent reads it too).
   */
  private announceSwitch(services: RuntimeServices, plan: TurnPlan, runId: string, turn: RoutedTurn): void {
    const from = switchedFrom(services, plan);
    // The temperature a part began with is no switch either; the plan holds it on every turn of it.
    const of = { agent: plan.agent.name, sent: this.runsOn(turn).sent, ownTemperature: plan.temperature !== undefined && (!plan.split || from !== undefined) };
    const line = routeLine(turn.route, turn.modelName, from, of);
    if (line) this.statusLine(services, plan, runId, 'model_switched', line.text, line.details);
  }

  /** B-083: what the turn runs on, as a switch line names it (the temperature: sent, or the agent's stance). */
  private runsOn(turn: RoutedTurn): { modelName: string; effort: Effort; temperature?: number; sent: boolean } {
    const { temperature } = turn.route;
    return { modelName: turn.modelName, effort: turn.route.effort, temperature, sent: temperature !== undefined && sendsTemperature(turn) };
  }

  /** A quiet line of this run (meta.fromRun: the UI may fold it into the run's steps). */
  private statusLine(services: RuntimeServices, plan: TurnPlan, runId: string, type: StatusLine['type'], text: string, details: Record<string, unknown>): void {
    postRunLine(services, { agentId: plan.agent.id, runId, conversationId: plan.conversationId, taskId: plan.task?.id }, type, text, details);
  }

  /**
   * Routing/preparation failed: close the run, let ownership know – no model or account to run on ('unavailable') and
   * limits are no stall of the task. Einfach-Runde 2 point 3 (owner 30.11.2026: it never really aborts): such an account
   * outage is no failure – the run is cut ('interrupted'), nothing goes to the chat, and its wake goes back
   * (TurnOutcome.wait, dispatch-runs.ts) to run the moment an account can (agents/dispatch-gate.ts). A setup error or any
   * other failure keeps its bubble.
   */
  private failBeforeEngine(services: RuntimeServices, plan: TurnPlan, request: TurnRequest, error: WorkforceErrorData): TurnOutcome {
    const message = error.message;
    const wait = waitAfter(services, plan, error);
    const paused = wait !== undefined && accountOutage(error);
    services.runs.finish(request.runId, { status: paused ? 'interrupted' : 'failed', endedAt: services.clock.now(), error: message });
    let messageId: string | undefined;
    const member = !plan.split && plan.conversationId !== undefined && isMember(services, plan.conversationId, plan.agent.id); // a part's failed start is tried again by its own service; Retry on a bubble would run the agent's own turn
    if (!paused && plan.conversationId && member) {
      messageId = services.chats.postAgentMessage(plan.conversationId, plan.agent.id, request.runId, { body: '', state: 'failed', meta: { error: message } }).id;
    }
    if (plan.task) {
      try { services.ownership.afterTurn({ agentId: plan.agent.id, taskId: plan.task.id, runId: request.runId, progressed: false, outcome: errorOutcome(error), note: message }); } catch (failure) {
        services.log.warn('ownership.afterTurn failed', { taskId: plan.task.id, error: String(failure) });
      }
    }
    splitTurnFailed(services, plan, request.runId, error); // B-057: a split's run that never reached its engine
    return { runId: request.runId, status: paused ? 'interrupted' : 'failed', messageId, error: message, ...(wait ? { wait } : { manual: true }) };
  }
}
