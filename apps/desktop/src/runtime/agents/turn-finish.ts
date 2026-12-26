// Turn phase 3 – integrate the result: save the native session (with its prompt key and mode, SES2; F6: after a finished turn
// the volatile sections and the person's lines it then holds – none after an engine compaction –, volatile-delta.ts), post what has to be posted at
// the end, advance the agent's read cursors (the wake's chat – B-050 round 4: also over what the turn's chat.read showed of it,
// chat/turn-reads.ts –, and every chat whose lines were folded into the turn: one context saw them), record the cost, take
// the wakes a done turn has read already (agents/read-wakes.ts), run the ownership loop and close
// the run. Cost (PR9, agents/turn-cost.ts): only a paid account's real charge is the run's costUsd and the agent's spend; a
// plan turn keeps its notional list-price cost as notionalUsd, a paid turn without a price is 'unpriced'.
// 13.11.2026 (owner: output only where addressed): the turn's <chat> blocks were posted by its outbox as they came
// (agents/chat-out.ts; turn.ts hands it the final text before this phase). What posts here: a call turn's answer – the blocks
// to the call's chat (the outbox held them, mid-turn ones too), else the final text unless the call's voice answered the person
// already (net-repeat.ts) – spoken and posted in the call's chat (a call that ended during the
// turn: that answer as a normal line there; a turn that did not end done: those blocks); and engine files (generated
// images) beside it or into the wake's chat. CEO 19.12.2026: nothing else – a turn's text outside blocks is never posted
// for it (the safety net that sent it to the person who woke the turn is gone): a turn may end without a post, and a line
// reaches someone only as a block. Every final text (and a failed or stopped turn's partial text) is journaled as the run
// item 'Answer' (visibility 'internal' when nothing of it reached a chat) – a split part's last words reach its origin from there.
// 09.12.2026 (task 3.4.32): a final text that is a written call (engines/call-rules.ts writtenCall: "[ran …]", "<files.delete>…", its JSON)
// ran nothing; the person who waits on this agent (personChat: a line delivery gave it as its own, chat/addressed.ts) gets one
// failed line with Retry (WRITTEN_CALL_LINE) unless the run answered there already or the outbox held or refused a block
// there; the next turn reads MIMICKED_NOTE.
// A turn the person stopped posts what it had written as a 'stopped' message (nothing when it wrote nothing); B-080: every
// other interrupt (an important line, a shutdown) posts nothing, also with partial text – it stays in the run journal.
// Ownership outcome of a task turn: a human Stop → 'stopped' (the task pauses, no retry); an important message or shutdown
// → 'interrupted' (not a stall); any other interrupt → 'failed'; an account limit → 'limit'; an engine error that is no model
// failure (code 'unavailable': signed out, connection lost, a CLI that could not start; 'cancelled') → 'unavailable' (not a
// stall either; errorOutcome is shared with turns that fail before the engine, agents/turn.ts).
// Einfach-Runde 2 point 3 (owner 30.11.2026: "it never really aborts"): a turn that met an account outage – a usage limit,
// nothing reachable – is no failure: its run ends 'interrupted', nothing goes to the chat (no failed bubble, no Paused line;
// its partial text stays in the run journal) and its wake goes back (TurnOutcome.wait, waitAfter) to run the moment an
// account can. A timeout or internal error goes back too but keeps its bubble; every failure nothing retries by itself
// keeps its bubble and Retry – in a chat, and (08.12.2026) in a task's room while the person's request there awaits this
// agent (personLine): said once per request, not again per retry with the same error. Other task turns' failures stay in the run journal.
// The native session, its turn record, the volatile-delta record and the repair notes (invalid ```ui blocks, blocks to a chat
// I am no member of) are keyed by the turn's thread. An interrupted run keeps why it was cut (its abort reason) as its error.
// B-057 S9: a split's turn (plan.split) has no cursor, outage lines or ownership, no compaction pass; kept: its session under
// `split:<id>`, the journal with its 'Answer', the cost on its parent agent; then the split service hears how it ended
// (split-turn.ts).
// B-083: the run names what the turn really ended on – its route after an in-turn switch – and its temperature; B-089: its
// cached input, model calls and where the effort came from.
// The mark <idle/> never reaches a chat, a spoken answer or the journaled Answer (chatBlocks).
// Beta, the chat as a tool call (agents/chat-tool.ts, CEO 20.12.2026): no <chat> block is read – the turn reached chats only by
// chat.send, so its text (final or partial) is posted nowhere, spoken in no call, and leaves no repair notes about blocks.
// Owns: those end-of-turn posts, repair notes, run status and outcome mapping.
// Never: advances the cursor for failed/stopped turns (their input is delivered again), counts account limits,
// sign-in/connection problems or user interrupts as model failures, lets a block that cannot become a to-do fail the turn
// (logged), books a plan's notional cost as spend, or blocks the turn on a compaction.

import { isDeclined } from '../engines/shared.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { EngineTurnResult } from '../engines/types.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import type { AnswerVisibility, Message } from '../../shared/model/chat.ts';
import { shownTemperature, type RunStatus } from '../../shared/model/runs.ts';
import { repairNotesOf } from './repair-notes.ts';
import { takeTurnRead, takeWholeReads } from '../chat/turn-reads.ts';
import { journalAnswer } from './publishing.ts';
import { awaitedLine } from './awaited-line.ts';
import { chatBlocks, type ChatOutbox } from './chat-out.ts';
import { chatRunOf, plainText } from './chat-tool.ts';
import { todos, withoutWord } from './chat-line.ts';
import { stripIdle } from './idle-mark.ts';
import { answeredAlready, MIMICKED_NOTE, WRITTEN_CALL_LINE } from './net-repeat.ts';
import { writtenCall } from '../engines/call-rules.ts';
import { healsItself, isOutage } from './outages.ts';
import { DETAILED, accountName, causeOf, onTask, restartNote } from './restart-note.ts';
import { sameFailure, stallLine } from './stall-watch.ts';
import { effectsKnown } from '../context/recent-actions.ts';
import { clockText, profileZone } from '../context/time.ts';
import { SessionStore } from './sessions.ts';
import { boundKey } from './session-key.ts';
import { recordTurn } from './native-turns.ts';
import { callRunning } from '../calls/call-log.ts'; // KI-Runde 17.11.2026: a call turn's answer is spoken only while its call runs
import { forgetSent, recordSent, type Held } from './volatile-delta.ts'; // B-049 F6
import { recordBegin } from './stable-delta.ts';
import { personLines } from '../context/orders.ts';
import { markApplied } from './compact.ts';
import { bookTurnCost, priceTurn, runTokens, saveRunCost } from './turn-cost.ts';
import { effectful, hadTo, type AttemptResult, type RoutedTurn, type StopKind, type TurnOutcome, type TurnPlan, type TurnRequest } from './turn-types.ts';
import { splitTurnEnded } from './split-turn.ts'; // B-057
import { mainUpTo, markSeen } from './held-chat.ts';
import { goOn } from './go-on.ts'; // 19.12.2026: Full Autark
import { settleRead } from './read-wakes.ts'; // 6.1.39
import { inFullAutark } from '../security/full-autark.ts';
import { threadEvent } from '../tasks/thread.ts';
import { madeAny } from '../tasks/made-in-run.ts';
import { writeLastRun } from '../context/last-run.ts'; // B-076
import { appendContext } from '../context/context-file.ts'; // CEO 15.12.2026
import { sendsTemperature, turnTemperature } from './live-route.ts'; // B-083
import { KvRepo } from '../store/kv.ts';

const REPAIR_NS = 'repair_notes';

/** Repair notes (invalid ```ui blocks, blocks that were not posted) are handed to the agent's next turn on that thread (no extra turn). */
export function takeRepairNotes(services: RuntimeServices, agentId: string, thread: string | undefined): string[] {
  const key = `${agentId}:${thread ?? ''}`;
  const kv = new KvRepo(services.db);
  const notes = kv.get<string[]>(REPAIR_NS, key);
  if (notes === undefined) return [];
  kv.delete(REPAIR_NS, key);
  return Array.isArray(notes) ? notes : [];
}

/** Adds to the notes already waiting (the posted messages' file notes, media/outputs.ts saveOutputNotes, use the same row); the newest six stay. */
export function saveRepairNotes(services: RuntimeServices, agentId: string, thread: string | undefined, notes: string[]): void {
  if (!notes.length) return;
  const key = `${agentId}:${thread ?? ''}`;
  const kv = new KvRepo(services.db);
  const held = kv.get<string[]>(REPAIR_NS, key);
  const waiting = Array.isArray(held) ? held : [];
  kv.set(REPAIR_NS, key, [...new Set([...waiting.filter((note) => !notes.includes(note)), ...notes])].slice(-6), services.clock.now());
}

/** The mark a done turn leaves: what prepare gave, and the person's lines that reached the session while it ran (steered, read – a page or one line whole –, folded in from other chats). */
function gotLines(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, request: TurnRequest, ref: string, had: number, readTo: number, wholes: string[]): Held {
  const { orders: first, ...kept } = turn.volatileSent!; // kept: the sections and the standing text the session was told of
  if (!first || (turn.session && turn.session.ref !== ref)) return kept; // a new session under a resumed turn: none certain
  const own = plan.conversationId;
  const cursor = (chatId: string) => services.chats.members(chatId).find((m) => m.memberId === plan.agent.id && !m.leftAt)?.readSeq ?? 0;
  const orders = [...first, ...wholes, ...(own ? [...personLines(services, own, turn.lastSeq, had), ...personLines(services, own, plan.memberCursor, readTo, true)] : [])]; // read: as chat.read showed them
  for (const chatId of request.control.others?.keys() ?? []) if (chatId !== own) orders.push(...personLines(services, chatId, cursor(chatId), hadTo(request.control, chatId, own)));
  return { ...kept, orders: [...new Set(orders)] };
}

const runStatus = (stop: string): RunStatus => (stop === 'done' ? 'done' : stop === 'interrupted' ? 'interrupted' : 'failed');

/** Sign-in/connection problems and stops: conditions of the account or engine, not of the model. */
const OUTAGE: ReadonlySet<string> = new Set(['unavailable', 'cancelled']);

type TaskOutcome = Parameters<RuntimeServices['ownership']['afterTurn']>[0]['outcome'];

/** What an error of a task turn (in the engine or before it) means for the ownership loop. */
export function errorOutcome(error: Pick<WorkforceErrorData, 'code' | 'details'> | undefined): 'limit' | 'unavailable' | 'failed' {
  if (error?.code === 'rate_limited') return 'limit';
  // A setup the person must change (capability, tier, suitability, model policy) is a real
  // failure: the ladder escalates it to the manager or the human instead of retrying quietly.
  if (error?.details?.setup === true || isDeclined(error)) return 'failed'; // a declined request is the person's to see, no outage
  return error && OUTAGE.has(error.code) ? 'unavailable' : 'failed';
}

/** What a task turn means for the ownership loop (see the header). */
export function taskOutcome(result: Pick<EngineTurnResult, 'stop' | 'error'>, status: string | undefined, stopKind: StopKind | undefined): TaskOutcome {
  if (result.stop === 'done') return status === 'waiting' ? 'waiting' : 'done';
  if (result.stop === 'limit') return 'limit';
  if (result.stop !== 'interrupted') return errorOutcome(result.error);
  if (stopKind === 'human') return 'stopped';
  return stopKind ? 'interrupted' : 'failed';
}

export function finishTurn(services: RuntimeServices, plan: TurnPlan, turn: RoutedTurn, request: TurnRequest, attempt: AttemptResult, out?: ChatOutbox): TurnOutcome {
  const { result } = attempt;
  const stop = result.stop;
  const conversationId = plan.conversationId;
  const agentId = plan.agent.id;
  const thread = plan.thread; // the session's and turn state's key
  // B-059 #74: the step count (or that it only thought); B-083: what the turn ended on, with its temperature.
  const temperature = turnTemperature(plan, turn);
  const sent = temperature !== undefined && sendsTemperature(turn);
  const meta = {
    model: turn.modelName, effort: turn.route.effort, ...(temperature !== undefined ? { temperature: shownTemperature(temperature, sent) } : {}),
    ...(attempt.toolCalls > 0 ? { steps: attempt.toolCalls } : attempt.reasoning?.trim() ? { thought: true } : {}),
  };
  let finalMessage: Message | undefined;
  let wait: TurnOutcome['wait']; // Einfach-Runde 2 point 3: the wake goes back (dispatch-runs.ts)
  let paused = false; // an account outage: no failure, no line – the run is cut and its work goes on
  // How far this turn's own chat reached the model (hadTo: a line only offered is read again); turn.lastSeq: the input that ran.
  const had = Math.max(turn.lastSeq, hadTo(request.control, conversationId, conversationId));
  // B-050 round 4: how far chat.read showed this turn its own chat completely – seen, like its input, once it ends done.
  const readTo = takeTurnRead(services, request.runId, conversationId);
  const wholes = takeWholeReads(services, request.runId); // the person's lines chat.read showed whole one by one: given once it ends done

  // Native session: keep it even for failed turns (the next turn resumes it with the same input).
  if (result.session && turn.engine.caps.sessions) {
    new SessionStore(services.db).save({
      agentId, conversationId: thread, engine: turn.engine.id, accountId: turn.account.id,
      ref: result.session.ref, generation: result.session.generation,
      cursorSeq: stop === 'done' ? Math.max(had, readTo) : plan.memberCursor,
      contextTokens: attempt.usage.contextTokens, model: turn.route.modelId, updatedAt: services.clock.now(),
      promptKey: boundKey(turn, result.session.ref), mode: plan.mode.key,
    });
    recordBegin(services.db, { agentId, conversationId: thread, engine: turn.engine.id }, turn, result.session.ref, services.clock.now());
    // Package C: the engine's running total of this session, kept with its binding – a session bound only now had no row to keep it in.
    if (attempt.costTotal?.ref === result.session.ref) new SessionStore(services.db).setCostTotal(agentId, thread, turn.engine.id, attempt.costTotal);
    // The run's native turn on that session (a split's fork starts after it).
    if (result.session.turn) recordTurn(services.db, { agentId, conversationId: thread, engine: turn.engine.id }, result.session.ref, request.runId, result.session.turn, services.clock.now());
    if (turn.foldAt && stop === 'done') services.db.tx(() => { new SessionStore(services.db).removeOthers(agentId, thread, turn.engine.id); markApplied(services.db, agentId, thread, turn.foldAt!); });
    if (result.compacted) forgetSent(services.db, { agentId, conversationId: thread, engine: turn.engine.id }); // B-049 F6: compacted by the engine – nothing certain
    else if (stop === 'done' && turn.volatileSent) recordSent(services.db, { agentId, conversationId: thread, engine: turn.engine.id }, result.session.ref, gotLines(services, plan, turn, request, result.session.ref, had, readTo, wholes), services.clock.now());
  }

  // What the turn said (summary, approach line): its text outside blocks, else its first block.
  const beta = chatRunOf(request.runId) !== undefined; // Beta: the chat as a tool call (see the header)
  const ended = beta ? plainText(result.text || attempt.streamed) : chatBlocks(result.text || attempt.streamed, { final: true });
  const said = ended.rest || ended.blocks[0]?.body || '';
  const member = conversationId !== undefined && isMember(services, conversationId, agentId);
  const asked = askedByPerson(services, plan, request, had); // before the cursor moves over the line
  let answer = '';
  if (stop === 'done') {
    answer = result.text || attempt.streamed;
    const { blocks, rest: written } = ended;
    const mimicked = writtenCall(written, (name) => services.tools.get(name) !== undefined); // BEFUND §3 + 3.4.32: see the header
    const rest = mimicked || beta ? '' : written;
    if (mimicked) { answer = WRITTEN_CALL_LINE; try { services.runs.item(request.runId, { kind: 'note', data: { writtenCall: mimicked, text: written.slice(0, 2000) }, effectStatus: 'none' }); } catch { /* journal is best effort */ } }
    const files = result.files ?? []; // engine outputs (e.g. generated images) reach a chat as attachments
    services.db.tx(() => {
      // A call's answer is spoken: the blocks to the call's chat (its outbox left those out); without one, the text outside
      // blocks – unless the call's voice answered the person already (net-repeat.ts): then it stays in the run log and is not sent to the voice.
      // KI-Runde 17.11.2026 (decision 8.3): only while that call still runs – a call that ended during the turn hears nothing more.
      const call = plan.callId && member && conversationId && callRunning(services, conversationId, plan.callId) ? conversationId : undefined;
      const closing = (chatId: string) => (answeredAlready(services, { runId: request.runId, agentId, chatId, call: { id: plan.callId!, upTo: turn.lastSeq } }) ? '' : withoutWord(rest));
      // A call turn whose call ended meanwhile: what it addressed to the call's chat (its outbox left that out), else the text
      // it wrote to be spoken (a call turn's answer by design, unless the voice answered already), is a normal line there.
      const late = plan.callId && !call && member && conversationId ? toCallChat(blocks, conversationId, out) || closing(conversationId) : '';
      // CEO 19.12.2026: a turn may end without a post – its text outside blocks stays in the run log. Only a written call the
      // person waits on (no answer of this run there yet, no held or refused block) leaves them a failed line with Retry.
      const waiting = call || !mimicked ? undefined : personChat(services, plan, request, had);
      const person = waiting && !(late && waiting === conversationId) && !out?.blocksClosing(waiting) ? waiting : undefined;
      const failedCall = person && !answeredAlready(services, { runId: request.runId, agentId, chatId: person }) ? person : undefined;
      const toRead = call ? toCallChat(blocks, call, out, 'quiet') : '';
      const body = call ? toCallChat(blocks, call, out, 'aloud') || (toRead ? '' : closing(call)) : ''; // a quiet block is for reading: it stands in the chat, unsaid
      const where = call ?? (files.length && member ? conversationId : undefined);
      // Seen before the post, so the agent's own line moves its cursor along (ChatService advanceReadIfCaughtUp); never a line a staying part reads (held-chat.ts).
      const seen = Math.max(had, readTo);
      if (conversationId && member && !plan.split && seen > plan.memberCursor) markSeen(services, agentId, conversationId, seen);
      for (const chatId of plan.split ? [] : request.control.others?.keys() ?? []) { // one context: lines folded in are seen
        const seq = hadTo(request.control, chatId, conversationId);
        if (chatId !== conversationId && seq > 0) markSeen(services, agentId, chatId, seq);
      }
      const callMeta = call ? { call: { id: plan.callId!, participant: `agent:${agentId}`, name: plan.agent.name } } : {};
      if (toRead) { finalMessage = services.chats.postAgentMessage(call!, agentId, request.runId, { body: toRead, meta: { ...meta, ...callMeta }, silent: true }); todos(services, finalMessage); }
      if (failedCall) finalMessage = services.chats.postAgentMessage(failedCall, agentId, request.runId, { body: '', state: 'failed', meta: { ...meta, error: WRITTEN_CALL_LINE } });
      if (where && (body || files.length)) {
        finalMessage = services.chats.postAgentMessage(where, agentId, request.runId, {
          body, meta: { ...meta, ...callMeta },
          ...(!body ? { silent: true } : {}), ...(files.length ? { files } : {}),
        });
        todos(services, finalMessage);
      }
      if (late) { const line = services.chats.postAgentMessage(conversationId!, agentId, request.runId, { body: late, meta }); todos(services, line); finalMessage ??= line; }
    });
    saveRepairNotes(services, agentId, thread, [...(beta ? [] : repairNotesOf(answer)), ...(out?.notes ?? []), ...(out?.untold ?? []), ...(mimicked ? [MIMICKED_NOTE] : [])]);
  } else {
    // 30.11.2026: what did not arrive in this turn is told on the next one here too, a block cut off mid-way included.
    out?.cut();
    saveRepairNotes(services, agentId, thread, [...(out?.notes ?? []), ...(out?.untold ?? [])]);
    const { blocks, rest: partial } = beta ? { blocks: [], rest: '' } : chatBlocks(attempt.streamed, { final: true });
    answer = attempt.streamed;
    const files = result.files ?? [];
    // Einfach-Runde 2 point 3: a turn that met an account outage, a usage limit or a transient engine error puts its wake back (dispatch-runs.ts) –
    // a chat's, a task's, a chat-free one's; an account outage always (it never really aborts), a transient error unless a tool ran with unknown effect.
    const error = stop === 'limit' ? result.error ?? { code: 'rate_limited' as const, message: 'The usage limit of this account was reached.' } : result.error;
    wait = stop === 'error' || stop === 'limit'
      ? waitAfter(services, plan, error, attempt.toolCalls === 0 || effectsKnown(services, request.runId, attempt.toolCalls), accountName(turn.account)) : undefined;
    // 09.12.2026: a turn cut for silence (stall-watch.ts) is the one outage the person is told, in one plain line (its wake still goes back).
    const stalled = error?.details?.stalled === true;
    paused = wait !== undefined && accountOutage(error) && !stalled; // its wake goes back: no line, no failure
    // The person's stop posts what the turn had written, marked as stopped (nothing when it wrote nothing). Other interrupts and an account outage
    // leave no line (no failed bubble, no Paused line: the work goes on, its partial text stays in the run journal). A task turn's failure stays in the
    // run journal, unless the person's request in its room awaits it (08.12.2026: it stood as "<agent> has it").
    const stoppedByPerson = stop === 'interrupted' && request.control.stopKind === 'human';
    const limit = error?.details?.modelContextRequired; const required = typeof limit === 'number' ? limit : undefined;
    const failure = stalled ? stallLine(typeof error?.details?.quietMs === 'number' ? error.details.quietMs : undefined) : result.error?.message ?? 'The turn failed.';
    const owed = () => {
      // The request of this room alone: a newer line folded in from another chat does not take its failure away.
      const asked = stop === 'error' ? personLine(services, plan, { control: { ...request.control, others: undefined } }, had) : undefined;
      return asked !== undefined && !alreadySaid(services, asked, agentId, failure, required);
    };
    const shown = member && !plan.split && (!plan.task || owed());
    const silent = !files.length && (stop === 'interrupted' ? !stoppedByPerson || !partial : paused);
    if (shown && !silent) {
      finalMessage = services.chats.postAgentMessage(conversationId!, agentId, request.runId, {
        ...(files.length ? { files } : {}),
        body: partial, state: stop === 'interrupted' ? 'stopped' : 'failed',
        meta: { ...meta, error: stop === 'interrupted' ? undefined : failure,
          ...(stop === 'error' && required !== undefined ? { modelContextRequired: required, modelContextRejected: turn.route.modelId, ...(typeof error?.details?.modelMissed === 'string' ? { modelMissed: error.details.modelMissed } : {}) } : {}) },
      });
    }
    // A call turn that did not end done: the finished blocks it addressed to the call's chat (its outbox left those out) are a normal line there.
    const late = plan.callId && member && conversationId ? toCallChat(blocks, conversationId, out) : '';
    if (late) { const line = services.chats.postAgentMessage(conversationId!, agentId, request.runId, { body: late, meta }); todos(services, line); finalMessage ??= line; }
  }
  const visibility: AnswerVisibility = finalMessage || out?.posted.length ? 'notify' : 'internal';
  journalAnswer(services, request.runId, stripIdle(answer).text, visibility, finalMessage?.id); // 04.12.2026: the mark is no answer (a part's result reads this)

  const status: RunStatus = paused ? 'interrupted' : runStatus(stop); // an account outage is no failure: the run was cut, its work goes on
  const cost = priceTurn(services, turn, attempt, request.runId);
  saveRunCost(services, request.runId, cost.run);
  services.runs.finish(request.runId, {
    status, endedAt: services.clock.now(), engine: turn.engine.id, model: turn.route.modelId, effort: turn.route.effort,
    accountId: turn.account.id, route: { reason: turn.route.reason, by: turn.route.by, category: turn.route.category, ...(temperature !== undefined ? { temperature, temperatureSent: sent } : {}),
      ...(turn.route.effortBy ? { effortBy: turn.route.effortBy } : {}), ...(turn.route.standIn ? { standIn: true as const } : {}) }, // B-089; standIn: 17.11.2026
    inputTokens: attempt.usage.inputTokens || undefined, outputTokens: attempt.usage.outputTokens || undefined, ...runTokens(attempt), // B-089
    costUsd: cost.run.costUsd, costBasis: cost.run.basis, notionalUsd: cost.run.notionalUsd,
    // B-080 wave 3: an interrupted run keeps why (its abort reason: a shutdown, an important line, model.set now, the Stop).
    error: status === 'failed' ? (result.error?.message ?? 'The turn failed.') : paused ? result.error?.message ?? 'A usage limit was reached.' : status === 'interrupted' ? (request.signal.reason as Error | undefined)?.message : undefined,
    summary: summaryOf(finalMessage?.body ?? said),
  });

  // B-076: what the agent did on this turn (context/last-run.ts), and its answer appended to context.md (context/context-file.ts) –
  // the main lane only, like its input there (a split's parts run beside it; they stay in the run log).
  const full = result.text || attempt.streamed;
  if (!plan.split && full) appendContext(services.paths?.data, agentId, { kind: 'answer', at: services.clock.now(), zone: profileZone(services),
    text: services.secrets.redact(full) }, (message, data) => services.log?.debug(message, data));
  if (!plan.split) try {
    writeLastRun(services.paths?.data, agentId, {
      runId: request.runId, trigger: request.reason, model: turn.route.modelId, effort: turn.route.effort, temperature, status, endedAt: services.clock.now(),
      items: services.runs.items(request.runId), finalText: finalMessage?.body ?? said,
    }, (text) => services.secrets.redact(text), (message, data) => services.log?.debug(message, data));
  } catch (error) { services.log?.debug('last run not written', { agentId, error: String(error) }); }

  bookTurnCost(services, agentId, request.runId, cost.run);
  const costTask = plan.task?.id ?? plan.split?.parentTaskId; // 16.12.2026: what the task used so far, and its spend limit
  if (costTask && (cost.run.costUsd || cost.run.notionalUsd)) try { services.ownership.spentCheck?.(costTask); } catch (error) { services.log.warn('task spend check failed', { taskId: costTask, error: String(error) }); }
  if (!plan.split && status === 'done') settleRead(services, agentId, request.control); // before what looks at its waiting wakes
  if (plan.task) {
    const task = services.tasks.get(plan.task.id);
    const outcome = taskOutcome(result, task?.status, request.control.stopKind);
    // Progress: the task moved (status or result) or a call did something (turn-types.ts effectful).
    const used = attempt.tools ?? [];
    const moved = task !== undefined && (task.status !== plan.task.status || JSON.stringify(task.result ?? null) !== JSON.stringify(plan.task.result ?? null));
    // 16.12.2026: a time or watch run that posted nothing and moved nothing leaves one quiet line in the task's history, no more
    if (request.reason === 'schedule' && stop === 'done' && !plan.split && task && !moved && !used.some((use) => use.name.endsWith('tasks.add')) && !madeAny(services, agentId, request.runId)
      && !services.db.get("SELECT 1 FROM messages WHERE run_id = ? AND kind = 'text'", [request.runId])) threadEvent(services, task.id, 'Ran · nothing new', agentId);
    const names = [...new Set(used.filter(effectful).map((use) => use.name))];
    const approach = [summaryOf(finalMessage?.body ?? said)?.trim(), names.length ? `used ${names.join(', ')}` : ''].filter(Boolean).join(' · ') || undefined;
    try {
      services.ownership.afterTurn({
        agentId, taskId: plan.task.id, runId: request.runId, outcome, taken: request.control.taken,
        progressed: moved || used.some(effectful), note: result.error?.message, approach, reason: request.reason,
      });
    } catch (error) {
      services.log.warn('ownership.afterTurn failed', { taskId: plan.task.id, error: String(error) });
    }
  }

  splitTurnEnded(services, plan, turn, request, attempt, status, { had, readTo, answer }); // B-057: a split's end → the split service; the agent's own turn starts / gathers its groups
  try { // Full Autark: a manager's next turn begins by itself (go-on.ts)
    goOn(services, {
      agentId, conversationId, stop, stopped: request.control.stopKind === 'human', idle: ended.idle, aside: !!plan.split || !!plan.callId,
      effect: (attempt.tools ?? []).some(effectful), asked,
    });
  } catch (error) { services.log.warn('full autark: next turn not sent', { agentId, error: String(error) }); }
  // A busy or lost session can recover once. Other known errors without a wait need a person.
  const blocked = result.error && (result.error.code !== 'conflict' || result.error.details?.setup === true);
  return {
    runId: request.runId, status, messageId: finalMessage?.id, error: status === 'failed' || paused ? result.error?.message : undefined, ...(wait ? { wait } : {}),
    ...(!wait && stop !== 'done' && (blocked || attempt.toolCalls || out?.posted.length || result.files?.length) ? { manual: true } : {}),
  };
}

/** Full Autark: whether a person asked for this turn – their line, answer or resume (looked up only where the mode runs). */
function askedByPerson(services: RuntimeServices, plan: TurnPlan, request: TurnRequest, cursor: number): boolean {
  try {
    if (plan.split || !inFullAutark(services, plan.agent.id)) return false;
    return request.reason === 'manual' || request.reason === 'answer' || personLine(services, plan, request, cursor) !== undefined;
  } catch { return false; }
}

/** Einfach-Runde 2 point 3: an account outage – a usage limit, nothing reachable, no setup to change (errorOutcome) – is no failure of the work. */
export function accountOutage(error: Pick<WorkforceErrorData, 'code' | 'details'> | undefined): boolean {
  return isOutage(errorOutcome(error));
}

/**
 * Einfach-Runde 2 point 3: whether a failed main-lane turn's wake goes back, with the restart line it then carries
 * (restart-note.ts: what went wrong, when). An account outage always goes back (owner 30.11.2026: it never really
 * aborts) – after a tool whose effect is unknown its line says the turn was cut and the agent checks what it already
 * did, so nothing is repeated blindly; another failure that heals itself (outages.ts healsItself: a timeout, an internal
 * error) only when nothing ran whose effect is unknown (`known`). A split's part is the split service's (splits/holds.ts).
 * `engine`: the account that failed, by name.
 */
export function waitAfter(services: RuntimeServices, plan: Pick<TurnPlan, 'split' | 'task'>, error: WorkforceErrorData | undefined, known = true, engine?: string): TurnOutcome['wait'] {
  if (plan.split || !error || !healsItself(error)) return undefined;
  const outage = accountOutage(error);
  if (!known && !outage) return undefined;
  let zone: string | undefined;
  try { zone = profileZone(services); } catch { zone = undefined; }
  let message = '';
  try { message = error.message ? services.secrets.redact(error.message) : ''; } catch { message = ''; }
  const at = clockText(services.clock.now(), zone);
  const on = plan.task ? { on: onTask(plan.task) } : {};
  if (!known) return { note: restartNote({ cause: 'cut', at, ...on, detail: [engine, message].filter(Boolean).join(': ') || 'no account could go on' }) };
  const cause = causeOf(error);
  return {
    note: restartNote({
      cause, at, ...(engine ? { engine } : {}), ...on,
      ...(typeof error.details?.quietMs === 'number' ? { quietMs: error.details.quietMs } : {}), ...(DETAILED.has(cause) && message ? { detail: message } : {}),
    }),
  };
}

/** True when the agent is a current member of the chat. */
export function isMember(services: RuntimeServices, conversationId: string, agentId: string): boolean {
  try { return services.chats.members(conversationId).some((item) => item.memberId === agentId && !item.leftAt); } catch { return false; }
}

/** What personChat needs of the turn's plan. */
export type ClosingPlan = { agent: Pick<TurnPlan['agent'], 'id'> } & Pick<TurnPlan, 'conversationId' | 'memberCursor' | 'split'>;

/**
 * The chat of the person who waits on this turn (a written call's failed line goes there): where the newest person's line this turn received stands – a new line of its wake's chat
 * (memberCursor, cursor] – every unseen one when the input moved no cursor – or one folded in from another chat – when the
 * agent is a member there; undefined: none. Only a line delivery gave this agent as its own counts (chat/addressed.ts), or
 * the person's request in a task's room for that task's current agent owner (awaited-line.ts): one it merely read – to the
 * manager before it joined, to another responder, to a colleague – never makes its text public.
 * 08.12.2026 (task 3.4.25, Secure mode: after "Allow once" the answer stayed in the run log): an answer to this agent's
 * own request – a wake with reason 'answer': the person's approval (security/service.ts wake), or the person's or a
 * colleague's answer to a to-do without a chat (tasks/answer-receipt.ts) – awaits its reply like a typed line, in the chat
 * (or task room) the wake names; it carries no line of its own.
 */
export function personChat(services: RuntimeServices, plan: ClosingPlan, request: Pick<TurnRequest, 'control' | 'notes'>, cursor: number): string | undefined {
  const line = personLine(services, plan, request, cursor)?.conversationId;
  if (line || plan.split || !plan.conversationId || !request.notes.some((note) => note.reason === 'answer')) return line;
  return isMember(services, plan.conversationId, plan.agent.id) ? plan.conversationId : undefined;
}

/** That line itself (personChat); a part's turn owes nobody one: what it leaves its next turn takes up, or mine (splits/service.ts). */
export function personLine(services: RuntimeServices, plan: ClosingPlan, request: Pick<TurnRequest, 'control'>, cursor: number): Message | undefined {
  const agentId = plan.agent.id;
  const ranges: Array<[string, number, number]> = plan.conversationId && !plan.split ? [[plan.conversationId, plan.memberCursor, cursor > plan.memberCursor ? cursor : Infinity]] : [];
  for (const [chatId, folded] of request.control.others ?? []) {
    if (plan.split || chatId === plan.conversationId || folded.seq <= 0) continue;
    ranges.push([chatId, services.chats.members(chatId).find((member) => member.memberId === agentId && !member.leftAt)?.readSeq ?? 0, hadTo(request.control, chatId, plan.conversationId)]);
  }
  let newest: Message | undefined;
  for (const [chatId, from, upTo] of ranges) {
    const to = mainUpTo(services, agentId, chatId, upTo);
    const line = to > from && isMember(services, chatId, agentId) ? awaitedLine(services, agentId, chatId, from, to) : undefined;
    if (line && (!newest || line.createdAt >= newest.createdAt)) newest = line; // a tie: the line folded in later
  }
  return newest;
}

/** This agent's failed line with this error already stands after `asked`: a retry that fails the same way adds nothing, whatever was posted in between. */
function alreadySaid(services: RuntimeServices, asked: Message, agentId: string, error: string, required?: number): boolean {
  return services.chats.messages(asked.conversationId, { afterSeq: asked.seq, limit: 200 })
    .some((message) => message.authorId === agentId && message.state === 'failed' && sameFailure(message.meta.error, error) && message.meta.modelContextRequired === required);
}

function summaryOf(text: string | undefined): string | undefined {
  const line = (text ?? '').split('\n').map((item) => item.trim()).find((item) => item && !item.startsWith('```'));
  return line ? (line.length > 140 ? `${line.slice(0, 140)}…` : line) : undefined;
}

/** The blocks a turn addressed to `chat` – those its outbox held (mid-turn ones too) and those of `blocks` –, each once, as one line ('' when none); `only` takes the said or the quiet ones. */
function toCallChat(blocks: Array<{ to: string[]; body: string; level?: string }>, chat: string, out?: ChatOutbox, only?: 'aloud' | 'quiet'): string {
  const bodies = [...(out?.held ?? []), ...blocks].filter((block) => block.to.includes(chat) && (!only || (block.level === 'quiet') === (only === 'quiet'))).map((block) => withoutWord(block.body)).filter(Boolean);
  return [...new Set(bodies)].join('\n\n');
}
