// One engine attempt: wire its tools, stream, account guard and journal. Abort closes the
// lease immediately. A cut engine that ignores the signal gets the same deadline as a
// stopped turn (dispatch-settle.ts); the next attempt cannot inherit its late events.
// Owns: engine callbacks, tool boundaries and measured usage. Never: decides failover,
// settles wakes, or publishes the final result (turn.ts / turn-finish.ts).

import type { RuntimeServices } from '../contracts.ts';
import type { EngineEvent, EngineTurnResult } from '../engines/types.ts';
import { addCache } from '../engines/shared.ts';
import { WAKE_NOTE_MAX, failure, localAgentTurn, type ToolContext } from '../tools/types.ts';
import { toErrorData } from '../../shared/errors.ts';
import { JOURNAL_CHARS, hideLinks, preview, safeRedact } from '../tools/outputs.ts';
import { boundOutput } from '../engines/output.ts';
import { maskKeyShapes } from '../secrets/redact.ts';
import { turnCwd } from '../git/records.ts';
import { accountFailure } from '../accounts/failure.ts';
import { routeRequest } from './turn-prepare.ts';
import { accountWatch } from './account-watch.ts';
import { localRuntime, providerOutage } from '../engines/provider-outage.ts'; // B-059 #184
import { StallWatch, TOOL_CALL_FUSE } from './stall-watch.ts';
import { FailedStreak } from '../tools/failed-calls.ts';
import { cliUpdateNote } from '../engines/cli-update-note.ts';
import { ReasoningLog } from './reasoning-log.ts';
import { stepLabel, stepText } from '../../shared/text/step-label.ts';
import { calledTool } from '../tools/builtin/tools-meta.ts'; // B-049 F4 (TOOLS-CORE)
import type { AttemptResult, RoutedTurn, ToolUse, TurnPlan, TurnRequest, TurnRoute } from './turn-types.ts';
import { takesTemperature } from '../engines/http/temperature.ts'; // B-083
import { postRunLine } from './route-line.ts'; // B-083
import { REQUESTED_WHY, switchText } from './switch-line.ts'; // B-083
import { splitCwd } from './split-turn.ts'; // B-057
import { bindModelRequest, finishModelRequest, journalSeq, recordModelRequest } from '../context/model-request.ts';
import { recordRequest } from '../context/context-file.ts';
import { recordTurnInput } from './interruption-context.ts';
import { SessionStore } from './sessions.ts'; // B-080: a fresh native session bound at once
import { boundKey } from './session-key.ts';
import { recordBegin } from './stable-delta.ts';
import { compactDue, CONTEXT_PREFIX, contextText } from './compact.ts';
import { addAppNote, addFreshNote, closeAppNotes, openAppNotes, withAppNotes } from './app-notes.ts';
import { bringLiveAgain } from './live-again.ts';
import { forgetSent, recordSent, sentTo } from './volatile-delta.ts';
import { PER_REQUEST_USAGE, keptTotal, ownCost } from './attempt-cost.ts'; // B-089, package C
import type { ChatOutbox } from './chat-out.ts';
import { chatRunOf, endsAsked } from './chat-tool.ts';

const ANSWERS: ReadonlySet<EngineEvent['type']> = new Set(['text', 'reasoning', 'tool_start', 'usage']); // the model answered (HTTP engines send no usage)

/**
 * B-054: the first line of the note of the outside event that started the run (TurnRequest.originNote – only an
 * 'event' wake's, dispatch-groups.ts), cut to WAKE_NOTE_MAX (app text, data only). Never another wake's note of the
 * group: a schedule, retry, review, child, handoff or message note is agent- or system-written.
 */
export function wakeNoteOf(request: Pick<TurnRequest, 'origin' | 'originNote'>): { wakeNote?: string } {
  if (!request.origin || !request.originNote) return {};
  const line = request.originNote.split('\n').map((part) => part.trim()).find(Boolean);
  if (!line) return {};
  return { wakeNote: line.length > WAKE_NOTE_MAX ? `${line.slice(0, WAKE_NOTE_MAX - 1)}…` : line };
}

/** B-083: the temperature a turn runs with – the agent's own request (model.set), else the person's suggestion. */
export function turnTemperature(plan: Pick<TurnPlan, 'temperature'>, turn: Pick<RoutedTurn, 'route'>): number | undefined {
  return plan.temperature ?? turn.route.temperature;
}

/** B-083: the turn's engine puts a temperature on the wire for its model at its effort (else the model samples at its own setting). */
export function sendsTemperature(turn: Pick<RoutedTurn, 'engine' | 'model' | 'route'>): boolean {
  return takesTemperature(turn.engine.id, turn.model, turn.route.effort);
}
const WORKING = 'Working'; // the plain run's note, written only here (StallWatch says only when a local wait is over)
/** B-048 E4.5: what the turn runs on, as its activity row reports it (B-080: with its account; B-083: with its temperature). */
export function liveRoute(turn: RoutedTurn, temperature: number | undefined): TurnRoute {
  return {
    model: turn.route.modelId, modelName: turn.modelName, effort: turn.route.effort, engine: turn.engine.id, accountId: turn.account.id, ...(localRuntime(turn.account) ? { local: true as const } : {}), // 3.4.77a: lean (context/prompt-stable.ts)
    ...(temperature !== undefined ? { temperature, temperatureSent: sendsTemperature(turn) } : {}),
  };
}

export async function runAttempt(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, request: TurnRequest, out?: ChatOutbox): Promise<AttemptResult> {
  const started = services.clock.now();
  recordTurnInput(services, plan, request, turn.lastSeq);
  const status = (note: string) => { try { request.onStatus?.(note); } catch { /* cosmetic */ } };
  // 17.11.2026 (BEFUND-RUNTIME-JAN §1): a fresh stream buffer per attempt; a mid-turn block that did not arrive is told to
  // this running turn (with its next Autark tool result – app-notes.ts, CEO 19.12.2026: never as a person's line), not only
  // to the next turn; a note it never gets runs `lost`. The queue opens with the engine's run below and closes with it.
  const appNote = (line: string, lost?: () => void) => addAppNote(request.runId, line, lost);
  const appNoteTaken = (line: string) => { try { services.runs.item(request.runId, { kind: 'note', data: { appNote: safeRedact(services.secrets, line) }, effectStatus: 'none' }); } catch { /* the run log only */ } }; // a gate's note names a step by its command: masked as the step's own arguments are
  out?.attach((line, _aside, lost) => appNote(line, lost));
  const watch = new StallWatch({ now: () => services.clock.now(), parent: request.signal, local: localRuntime(turn.account), onWait: (note) => status(note ?? WORKING) }); // 23.1.108 D: a local model's long wait is the run's note; undefined = it answered
  // Our calls also end with the attempt itself (a failover starts the next one): a call still holding – a waiting
  // agents.split – ends 'stopped' then, so its parts wake the origin instead of counting as read.
  const ended = new AbortController();
  const callSignal = AbortSignal.any([watch.signal, ended.signal]);
  const guard = accountWatch(services, turn, watch);
  const principal = localAgentTurn(services, plan.agent, request.runId);
  const toolCtx: Omit<ToolContext, 'services'> = {
    ...principal, conversationId: plan.conversationId, taskId: plan.task?.id,
    mode: plan.mode.key, deviceId: plan.agent.deviceId, modelId: turn.route.modelId, signal: callSignal,
    status: (note) => { watch.activity(); status(note); },
    ...(plan.origin ? { origin: plan.origin } : {}), ...wakeNoteOf(request),
    ...(plan.split ? { split: plan.split } : {}), // B-057 S15: the parent's chat/task for reads
  };
  // A failover attaches again with its own engine and model.
  let streamed = '';
  // D5: reasoning blocks are journaled live, one run item each, between the steps (reasoning-log.ts).
  const thoughts = new ReasoningLog({
    open: (summary, live) => services.runs.item(request.runId, { kind: 'reasoning', data: { summary, live }, effectStatus: 'none' })?.id,
    update: (itemId, data) => services.runs.updateItem(itemId, { data }),
    redact: (text) => hideLinks(services.secrets.redact(text)),
    status, now: () => services.clock.now(),
    warn: (message, error) => services.log.warn(message, { runId: request.runId, error: String(error) }),
  });
  let toolCalls = 0;
  const ownCalls = new Set<string>(); // engine-native tool calls (ours are journaled by the registry)
  const managedCalls = new Set<string>(); // 0.3.19: those of them with the managed-shell row mark
  // Our tools arrive via callTool (dynamic tools / function calls) or through the MCP hub
  // (Claude, ACP agents: only a tool_start with own:false). Both count, once per call id.
  const ourCalls = new Set<string>();
  const used: ToolUse[] = []; // what ran, for the progress signal (turn-types.ts effectful)
  const ourUses = new Map<string, ToolUse>(); // call id → its entry in `used` (ok arrives with the output or tool_end)
  const nativeUses = new Map<string, ToolUse>(); // B-059: engine-native call id → its entry (a failed or declined call is no activity)
  const nativeArgs = new Map<string, unknown>(); // round 10: engine-native call id → its arguments while it runs
  const streak = new FailedStreak(); // the registry nudges our own calls (tools/failed-calls.ts); this, the engine's
  // Tool boundaries for the dispatcher (an urgent interrupt waits until no call is in flight).
  const boundary = (callId: string, running: boolean) => { try { request.onTool?.(callId, running); } catch { /* bookkeeping only */ } };
  const countOurs = (callId: string, name?: string): ToolUse | undefined => {
    if (callId && ourCalls.has(callId)) return ourUses.get(callId);
    if (callId) ourCalls.add(callId);
    if (++toolCalls > TOOL_CALL_FUSE) watch.cutFuse(toolCalls); // the turn's iteration fuse (stall-watch.ts)
    const use: ToolUse = { name: name ?? 'tool', category: name ? services.tools.get(name)?.category : undefined, native: false };
    used.push(use);
    if (callId) ourUses.set(callId, use);
    return use;
  };
  const usage: AttemptResult['usage'] = { inputTokens: 0, outputTokens: 0 };
  const perRequest = PER_REQUEST_USAGE.has(turn.engine.id); // B-089: its usage events count the model calls
  let modelCalls: number | undefined = perRequest ? 0 : undefined; // package C: or the engine's own count on the event
  const kept = keptTotal(services, plan, turn); // package C: the session's running total before this attempt
  const temperature = turnTemperature(plan, turn); // B-083 (T3 request 1): the agent's own, else the person's suggestion
  let session = turn.session?.ref; // the engine's session this attempt runs in, for the recorded context (context/model-request.ts)
  let marked = !turn.volatileSent?.orders; // whether the session's mark names the person's lines this turn gives (volatile-delta.ts)
  let answered = false; // the model answered this attempt (a word, a thought, a step, its usage or a done end): its live block reached it
  const sentKey = { agentId: plan.agent.id, conversationId: plan.thread, engine: turn.engine.id };

  const onEvent = (event: EngineEvent) => {
    if (ended.signal.aborted) return;
    if (event.type !== 'limits') watch.activity(); // 6.1.23: a reading of the account, not of this turn (stall-watch.ts)
    if (ANSWERS.has(event.type)) answered = true;
    try {
      switch (event.type) {
        case 'text':
          if (event.delta) thoughts.close();
          streamed += event.delta;
          if (event.delta) out?.text(event.delta);
          break;
        case 'reasoning':
          thoughts.delta(event.delta, event.id);
          break;
        case 'reasoning_end':
          thoughts.end(event.id, event.text);
          break;
        case 'narration': out?.unseen(); break; // words before a tool call that arrived only as a summary
        case 'commentary':
          thoughts.close();
          if (event.text.trim()) {
            streamed = ''; // pre-tool text is an update, never the fallback final answer
            const update = services.runs.item(request.runId, { kind: 'note', name: 'Update', data: { text: hideLinks(services.secrets.redact(event.text)).slice(0, 4000), commentary: true }, effectStatus: 'none' });
            out?.segment(event.text, false, update?.id); // the note names the messages its blocks became (the ledger keeps them through a fold)
            status(hideLinks(services.secrets.redact(event.text)).replace(/\s+/g, ' ').slice(0, 140));
          }
          break;
        case 'plan':
          thoughts.close();
          services.runs.item(request.runId, { kind: 'plan', data: { steps: event.steps }, effectStatus: 'none' });
          break;
        case 'tool_start': {
          thoughts.close();
          // D5: what the step does in words ("Ran npm test", "Read src/app.ts") – the live status while it runs.
          const shown = event.own ? event : calledTool(event.name, event.args, (name) => services.tools.get(name)); // B-049 F4: a tools.call shows and counts as the tool it runs, an old name as today's
          const step = stepLabel(shown.name, shown.args, { own: event.own, ...(event.title ? { title: event.title } : {}) });
          status(preview(services.secrets, stepText(step, true) || event.name, 140));
          watch.call(event.callId, true);
          if (event.own) {
            boundary(event.callId, true); // ours are reported by the registry (onCall) under its own id
            if (event.callId && ownCalls.has(event.callId)) break; // an engine may repeat 'running' updates of one call
            ownCalls.add(event.callId);
            if (event.managed) managedCalls.add(event.callId); // 0.3.19: the row mark (a script call on a thread without native shell)
            if (++toolCalls > TOOL_CALL_FUSE) watch.cutFuse(toolCalls);
            const use: ToolUse = { name: event.name, native: true };
            nativeArgs.set(event.callId, event.args); // the failed-call streak's key, until its tool_end
            used.push(use);
            nativeUses.set(event.callId, use); // B-059: its tool_end says whether it ran (ok)
            // Engine-native calls carry their human line too (ours get the registry's action summary).
            const target = preview(services.secrets, step.target, 300);
            // Head and tail, JOURNAL_CHARS together: a long argument (a script, a file written) keeps its end, the journal stays bounded.
            const whole = preview(services.secrets, event.args, Infinity);
            const args = boundOutput(whole, JOURNAL_CHARS);
            services.runs.item(request.runId, {
              kind: 'tool_call', name: event.name, effectStatus: 'none',
              data: {
                callId: event.callId, own: true, args,
                ...(args !== whole ? { argsChars: argsLength(event.args) } : {}), // B-049 F9: the ledger's estimate of a cut preview (an exec script)
                summary: preview(services.secrets, stepText(step), 300), step: { ...step, target },
                ...(event.title ? { title: preview(services.secrets, event.title, 200) } : {}),
                ...(event.nested ? { nested: true, ...(event.parent ? { parent: event.parent } : {}) } : {}), // B-049 F9: a call inside a code-mode script
                ...(event.managed ? { managed: true } : {}),
              },
            });
          } else countOurs(event.callId, shown.name);
          break;
        }
        case 'tool_end':
          watch.call(event.callId, false);
          if (ownCalls.delete(event.callId)) {
            boundary(event.callId, false);
            const native = nativeUses.get(event.callId);
            if (native) native.ok = event.ok; // B-059: a failed or declined engine-native call is no activity (turn-types.ts effectful)
            const repeated = native && streak.note(native.name, nativeArgs.get(event.callId), event.ok); // round 10: the same failing call twice in a row
            nativeArgs.delete(event.callId);
            if (repeated) appNote(repeated);
            // This is only Autark's projection; the engine has already handled the native result.
            // Never persist the original text when either masking step fails.
            const checked = (value: string, limit = Infinity) => {
              let masked: string;
              try { masked = hideLinks(maskKeyShapes(services.secrets.redact(value))); }
              catch { masked = '[tool output withheld: redaction unavailable]'; }
              return masked.length > limit ? masked.slice(0, limit) + '…' : masked;
            };
            services.runs.item(request.runId, { kind: 'tool_result', name: native?.name, data: { // B-059 #182: named by its call
              callId: event.callId, ok: event.ok, summary: checked(event.summary ?? '', 400),
              preview: checked([event.summary, event.output].filter(Boolean).join('\n'), 600), // B-080: "exit 1" and what it printed, as our tools' preview
              ...(event.output ? { output: checked(event.output) } : {}), // B-048 E1 (LEDGER): kept whole by the journal (over 4,000 chars: a blob)
              ...(managedCalls.delete(event.callId) ? { managed: true } : {}), // written here, masked above: never derived from a session's mark
            }, effectStatus: 'none' });
          } else {
            // Our call (MCP hub or dynamic tool); its start may have been missed: a tool still ran.
            const use = countOurs(event.callId);
            if (use && use.ok === undefined) use.ok = event.ok; // callTool's own output decides first
          }
          break;
        case 'usage':
          // The first answer: the session holds the person's lines this turn gives, also when the turn is cut before it ends
          // (turn-finish adds those it got on the way) – only the session the turn was built for.
          if (!marked && session && session === (turn.session?.ref ?? session)) {
            marked = true;
            const before = sentTo(services.db, sentKey, session); // its standing news stays as told by the last finished turn
            recordSent(services.db, sentKey, session, { sections: before?.sections ?? {}, ...(before?.told ? { told: before.told } : {}), orders: turn.volatileSent!.orders }, services.clock.now());
          }
          if (perRequest) modelCalls = (modelCalls ?? 0) + 1; // B-089
          else if (event.modelCalls !== undefined) modelCalls = event.modelCalls; // package C: the engine's own count so far
          // Engines report running totals per turn; keep the latest (and the largest context).
          usage.inputTokens = Math.max(usage.inputTokens, event.inputTokens);
          usage.outputTokens = Math.max(usage.outputTokens, event.outputTokens);
          if (event.costUsd !== undefined) usage.costUsd = event.costUsd;
          if (event.contextTokens === undefined) break;
          // Research 16.12.2026: a turn that grows past the size its live prompt says I compact at hears it once, while it runs –
          // as the Now line says it (compact.ts contextText), with its next Autark tool result (app-notes.ts) and the size it has then.
          if (!compactDue(usage.contextTokens ?? turn.session?.contextTokens, turn.contextWindow) && compactDue(event.contextTokens, turn.contextWindow)) {
            addFreshNote(request.runId, CONTEXT_PREFIX, () => (compactDue(usage.contextTokens, turn.contextWindow) ? contextText(usage.contextTokens!, true) : ''));
          }
          usage.contextTokens = event.contextTokens;
          break;
        case 'limits':
          guard.limits(event.limits);
          break;
        case 'status':
          // D5: while an engine-native call runs its worded step is the status; the engine's own raw line
          // for it ("running C:\…\powershell.exe -Command …", "using Read") never replaces it.
          if (ownCalls.size) break;
          status(event.note);
          break;
        case 'session': { // B-080: the engine's fresh session is bound now (as finishTurn binds it) – a kill or restart mid-turn resumes it
          if (!turn.engine.caps.sessions) break;
          session = event.ref;
          if (!plan.split) bindModelRequest(services, plan.agent.id, request.runId, event.ref);
          new SessionStore(services.db).save({
            agentId: plan.agent.id, conversationId: plan.thread, engine: turn.engine.id, accountId: turn.account.id, ref: event.ref, generation: event.generation,
            cursorSeq: plan.memberCursor, model: turn.route.modelId, updatedAt: services.clock.now(), promptKey: boundKey(turn, event.ref), mode: plan.mode.key,
          });
          recordBegin(services.db, { agentId: plan.agent.id, conversationId: plan.thread, engine: turn.engine.id }, turn, event.ref, services.clock.now());
          break;
        }
        case 'model': { // B-080: the engine runs this turn on my model.set now – the run's route, cost and the activity row take the new model
          const before = turn.route;
          const beforeName = turn.modelName;
          const info = services.catalog.list().find((model) => model.engine === turn.engine.id && model.model === event.model);
          turn.route = { ...turn.route, ...(info ? { modelId: info.id } : {}), effort: event.effort, ...(event.effort !== before.effort ? { effortBy: 'request' as const } : {}) }; // B-089
          turn.model = event.model;
          if (info) turn.modelName = info.name;
          toolCtx.modelId = turn.route.modelId;
          try { request.onRoute?.(liveRoute(turn, temperature)); } catch { /* cosmetic */ }
          if (before.modelId === turn.route.modelId && before.effort === turn.route.effort) break;
          // FIXES-3 C1: the run names the model of its last request; the one its first requests ran on stands in its route's reason
          if (before.modelId !== turn.route.modelId) turn.route = { ...turn.route, reason: [before.reason, `first requests on ${beforeName}`].filter(Boolean).join(' · ') };
          // B-083: the switch inside the turn gets its quiet line too (my model.set now)
          const to = { modelName: turn.modelName, effort: turn.route.effort, temperature, sent: temperature !== undefined && sendsTemperature(turn) };
          postRunLine(services, { agentId: plan.agent.id, runId: request.runId, conversationId: plan.conversationId, taskId: plan.task?.id }, 'model_switched',
            switchText(plan.agent.name, to, REQUESTED_WHY), { from: before.modelId, to: turn.route.modelId, effort: turn.route.effort, inTurn: true });
          break;
        }
        case 'background': // B-080: the engine's own background work counts as a call in flight for the stall watch
          watch.call(`bg:${event.id}`, event.running);
          break;
        case 'compacted': // KI-Runde 17.11.2026 (package S1): the engine compacted the session by itself – journaled with its own figures
          forgetSent(services.db, sentKey); marked = true; // B-049 F6: from now on nothing it was given is certain, also if this turn is cut
          bringLiveAgain(services, plan, turn, request, () => session); // the rest of this turn gets its live block back
          services.runs.item(request.runId, { kind: 'note', data: { compacted: 'engine', ...(event.before !== undefined ? { before: event.before } : {}), ...(event.after !== undefined ? { after: event.after } : {}), ...(event.ms !== undefined ? { ms: event.ms } : {}) }, effectStatus: 'none' });
          break;
      }
    } catch (error) {
      services.log.warn('engine event handling failed', { runId: request.runId, type: event.type, error: String(error) });
    }
  };

  const lease = turn.engine.caps.mcp ? services.mcp.lease({
    ...principal, conversationId: plan.conversationId, taskId: plan.task?.id, mode: plan.mode.key, deviceId: plan.agent.deviceId, modelId: turn.route.modelId,
    ...(toolCtx.origin ? { origin: toolCtx.origin } : {}), ...(toolCtx.wakeNote ? { wakeNote: toolCtx.wakeNote } : {}), // B-054: the hub's calls see what started the run too
    ...(toolCtx.split ? { split: toolCtx.split } : {}), // B-057: a split's hub calls carry it too
  }, turn.hubTools, turn.route.engine) : undefined; // S2: the hub serves the turn's offer (a resumed session's own)
  // A cut (Stop, emergency stop, urgent interrupt at a boundary) ends the hub's calls and refuses late ones at once.
  const releaseLease = () => lease?.release();
  if (lease) watch.signal.addEventListener('abort', releaseLease, { once: true });
  // The tool offer is computed by buildTurn (SES2: the session's prompt key covers exactly these).
  const tools = turn.engine.caps.dynamicTools ? (turn.tools ?? []) : [];
  // What the Context view shows as its tools: our specs, and the hub's by their names (the engine lists them there itself).
  const offered = () => [...new Map([...tools, ...(lease ? turn.hubTools ?? [] : []).flatMap((name) => services.tools.get(name) ?? [])].map((tool) => [tool.name, tool])).values()];
  let result: EngineTurnResult;
  const offCuts = guard.cuts();
  openAppNotes(request.runId);
  const ungive = turn.onGiven?.(); // the live block's news told from now on, so a note meanwhile names only newer ones (read-receipts.ts)
  try {
    if (accountSwitchedOff(services, turn.account.id)) watch.cutSwitchedOff();
    status(WORKING); // D5: the reasoning headline or the running step replaces it as soon as there is one
    watch.start();
    watch.signal.throwIfAborted(); // an engine that subscribes on startup won't hear an earlier abort
    services.log.info('engine dispatch attempt', { runId: request.runId, engine: turn.engine.id, model: turn.model });
    guard.check(); // right before the engine request (30.11.2026: the cost lock)
    if (!plan.split) recordRequest(services.paths?.data, plan.agent.id, { // as it goes out: context.md; main lane only
      at: services.clock.now(), zone: services.settings.get().profile.timezone, facts: [turn.route.modelId, request.reason, plan.conversationId],
      system: turn.prompt, ...(turn.earlier ? { earlier: turn.earlier } : {}), input: turn.input }, (text) => services.secrets.redact(text), (message, data) => services.log.debug(message, data));
    // Where the journal stood when the engine was sent the turn: what comes after is the turn's work in the recorded context, also
    // when the record itself comes late (Claude Code's at its first answer). Engines without a session send their own request each time.
    let seq = 0;
    const mark = () => {
      if (plan.split || !turn.engine.caps.sessions) return;
      try { seq = journalSeq(services, request.runId); } catch { /* the view's record never ends a turn */ }
    };
    mark();
    const pending = turn.engine.run({
      runId: request.runId, agentId: plan.agent.id, account: turn.account, model: turn.model, effort: turn.route.effort,
      ...(temperature !== undefined ? { temperature } : {}), // B-078/B-083: the turn's temperature (engines whose model takes one send it)
      session: turn.session ? { ref: turn.session.ref, generation: turn.session.generation, ...(turn.session.contextTokens !== undefined ? { contextTokens: turn.session.contextTokens } : {}) } : undefined,
      system: turn.prompt, tools,
      ...(turn.earlier ? { earlier: turn.earlier } : {}),
      input: turn.input,
      onRequest: plan.split ? undefined : (boundary, body) => {
        try {
          recordModelRequest(services, {
            agentId: plan.agent.id, runId: request.runId, model: turn.route.modelId, modelName: turn.modelName, engine: turn.engine.id,
            at: services.clock.now(), boundary, body,
            ...(boundary === 'engine' ? { offer: { tools: offered(), session, resumed: session !== undefined && session === turn.session?.ref, seq } } : {}),
          });
        } catch { services.log.debug('Could not record model request', { runId: request.runId }); }
      },
      callTool: async (name, args, callId) => {
        if (callSignal.aborted) return failure('The turn was stopped; this call did not run.'); // B-059: never after a cut or the attempt's end
        boundary(callId, true);
        watch.call(callId, true);
        try {
          const use = countOurs(callId, calledTool(name, args, (asked) => services.tools.get(asked)).name); // B-049 F4: tools.call counts as its target
          if (callSignal.aborted) return failure('The turn was stopped; this call did not run.'); // the call that blew the fuse
          const output = await services.tools.call(name, args, toolCtx, callId);
          // Failed or refused: no progress by itself. An unknown external effect may have happened.
          if (use) use.ok = !output.isError || output.effect?.status === 'unknown';
          return withAppNotes(request.runId, output, appNoteTaken);
        } finally { boundary(callId, false); watch.call(callId, false); }
      },
      mcp: lease ? { url: lease.url, token: lease.token } : undefined,
      cwd: splitCwd(services, plan.split) ?? turnCwd(services, plan.task, plan.agent.id), // I02: the task's own worktree once it has one, else (B-044) the agent's home project, else the workspace; B-057: a split's worktree or its group's folder
      onEvent, signal: watch.signal, beforeDispatch: () => { guard.check(); mark(); },
      ...(chatRunOf(request.runId) ? { ends: endsAsked(request.runId) } : {}), // Beta: a chat.send with done: true ends the turn (agents/chat-tool.ts)
    });
    result = await (request.control.waitForAttempt?.(pending, watch.signal) ?? pending);
  } catch (error) {
    if (request.signal.aborted) result = { text: streamed, stop: 'interrupted' };
    else if (watch.cutError) result = { text: streamed, stop: 'error', error: watch.cutError };
    else {
      const data = toErrorData(error);
      result = { text: streamed, stop: data.code === 'rate_limited' ? 'limit' : 'error', error: data };
    }
  } finally {
    closeAppNotes(request.runId); // what this attempt never got falls back (a held block: a wake or its post)
    offCuts();
    thoughts.close(); // a block still open ends with the attempt (live: false)
    ended.abort();
    watch.stop();
    watch.signal.removeEventListener('abort', releaseLease);
    lease?.release();
  }
  if (!answered && result.stop !== 'done') ungive?.(); // after the notes' own undo: the block's news comes again
  // B-085: the person's Stop wins over an engine that did not hear it and still says 'done'.
  if (request.signal.aborted && request.control.stopKind === 'human' && result.stop === 'done') result = { ...result, stop: 'interrupted' };
  result = providerOutage(result, turn.account); // B-059 #184: an engine timeout or a cloud HTTP 500/502/504 is an outage of the account
  const updated = result.stop === 'error' && result.error ? cliUpdateNote(turn.account.provider, services.clock.now()) : undefined;
  if (updated && result.error) result = { ...result, error: { ...result.error, message: `${result.error.message} ${updated}` } }; // round 10: a CLI that updated itself is a likely cause
  // The engine answered the cut as an interrupt (or an error of its own): use the actual cause.
  const cut = watch.cutError;
  if (cut && !request.signal.aborted && result.stop !== 'done') {
    result = { text: streamed, stop: 'error', error: cut, ...(result.session ? { session: result.session } : {}), ...(result.usage ? { usage: result.usage } : {}) };
  }
  if (!plan.split) {
    try {
      finishModelRequest(services, { agentId: plan.agent.id, runId: request.runId, session: result.session?.ref ?? session, answer: result.text, at: services.clock.now() });
    } catch (error) { services.log.debug('Could not finish the model request', { runId: request.runId, error: String(error) }); }
  }
  if (watch.stalled) {
    services.log.warn('engine stopped responding; attempt cut', { runId: request.runId, engine: turn.engine.id, toolCalls });
    // B-080: quietMs – how long the engine was silent at the cut; afterMs – how long the attempt ran
    try { services.runs.item(request.runId, { kind: 'note', data: { stalled: { engine: turn.engine.id, quietMs: watch.quietMs, afterMs: services.clock.now() - started } }, effectStatus: 'none' }); } catch { /* journal is best effort */ }
  }
  if (result.usage) {
    usage.inputTokens = Math.max(usage.inputTokens, result.usage.inputTokens);
    usage.outputTokens = Math.max(usage.outputTokens, result.usage.outputTokens);
    if (result.usage.costUsd !== undefined) usage.costUsd = result.usage.costUsd;
    Object.assign(usage, addCache(result.usage, {})); // the turn's cached input as its result sums it (Codex's events count per request)
  }
  if (result.contextTokens !== undefined) usage.contextTokens = result.contextTokens;
  const own = kept.counts && usage.costUsd !== undefined ? ownCost(services, plan, turn, result, usage.costUsd, kept.usd) : undefined;
  if (own) usage.costUsd = own.usd;
  return { result, streamed, reasoning: thoughts.text, toolCalls, tools: used, usage, ...(modelCalls !== undefined ? { modelCalls } : {}), ...(own?.total ? { costTotal: own.total } : {}), ms: services.clock.now() - started };
}

/** The account was switched off by the person (read live; an account that cannot be read counts as on). */
function accountSwitchedOff(services: RuntimeServices, accountId: string): boolean {
  try { return services.accounts.get(accountId)?.enabled === false; } catch { return false; }
}

/** The full length of a call's arguments as the journal would show them uncut (B-049 F9). */
function argsLength(args: unknown): number {
  try { return typeof args === 'string' ? args.length : (JSON.stringify(args) ?? '').length; } catch { return 0; }
}

/**
 * Errors worth one retry on another account/model – an account failure (accounts/failure.ts): before
 * any tool call, or (PR3) after tool calls when every effect is known (`effectsKnown`) – the
 * continuation then gets them as its recap.
 */
export function canFailover(attempt: AttemptResult, signal: AbortSignal, effectsKnown = false): boolean {
  if (signal.aborted || (attempt.toolCalls > 0 && !effectsKnown)) return false;
  return accountFailure(attempt.result) !== undefined;
}
