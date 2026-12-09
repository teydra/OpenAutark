// Turn phase 3 – integrate the result: save the native session (with its prompt key and mode, SES2; F6: after a finished turn
// the volatile sections it then holds – none after an engine compaction –, volatile-delta.ts), post what has to be posted at
// the end, advance the agent's read cursors (the wake's chat – B-050 round 4: also over what the turn's chat.read showed of it,
// chat/turn-reads.ts –, and every chat whose lines were folded into the turn: one context saw them), record the cost, run the
// ownership loop and close
// the run. Cost (PR9, agents/turn-cost.ts): only a paid account's real charge is the run's costUsd and the agent's spend; a
// plan turn keeps its notional list-price cost as notionalUsd, a paid turn without a price is 'unpriced'.
// 13.11.2026 (owner: output only where addressed): the turn's <chat> blocks were posted by its outbox as they came
// (agents/chat-out.ts; turn.ts hands it the final text before this phase). What posts here: a call turn's answer – the blocks
// to the call's chat (the outbox held them, mid-turn ones too), else the final text unless the call's voice answered the person
// already (net-repeat.ts) – spoken and posted in the call's chat (a call that ended during the
// turn, or a turn that did not end done: those blocks as a normal line there); engine files (generated
// images) beside it or into the wake's chat; and one safety net – a person's line woke the turn (its input or a line folded
// in) and no block of the turn was for the chat of that person's newest line (chat-out.ts addressedChat): its final text
// outside blocks goes there as a normal message, counted by log.info('unaddressed answer posted') (08.12.2026, Sara's S3
// run: a block to another chat had left the asking chat empty) – only a line delivery gave this agent as its own
// (chat/addressed.ts; 15.11.2026 privacy fix: a colleague given a task in the person's chat had posted its closing text
// there). Every final text (and a failed or stopped turn's partial text) is journaled as the run item 'Answer' (visibility
// 'internal' when nothing of it reached a chat).
// 09.12.2026 (task 3.4.32): a final text that is a written call (rebuild-text.ts writtenCall: "[ran …]", "<files.delete>…", its JSON)
// is no answer – never posted; the person who waits gets one failed line with Retry (WRITTEN_CALL_LINE), the next turn MIMICKED_NOTE.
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
// (split-turn.ts). Unterbewusstsein v1 (14.11.2026): nothing of the subconscious runs after a turn.
// B-083: the run names what the turn really ended on – its route after an in-turn switch – and its temperature; B-089: its
// cached input, model calls and where the effort came from.
// 04.12.2026 (idle mark, DESIGN B1): the outcome carries `idle` (the final text held the mark <idle/> – chatBlocks reads it,
// so it never reaches a chat, a spoken answer or the journaled Answer), `worked` (an effectful call ran), `unanswered` (the
// chat of the person's line the `silent` rule found unanswered – a text of only <idle/> counts as none) and `call`; the
// dispatcher hands them to runtime/idle/turn-end.ts.
// Owns: those end-of-turn posts, repair notes, run status and outcome mapping.
// Never: advances the cursor for failed/stopped turns (their input is delivered again), counts account limits,
// sign-in/connection problems or user interrupts as model failures, lets a block that cannot become a to-do fail the turn
// (logged), books a plan's notional cost as spend, or blocks the turn on the subconscious or a compaction.

import type { RuntimeServices } from '../contracts.ts';
import type { EngineTurnResult } from '../engines/types.ts';
import type { WorkforceErrorData } from '../../shared/errors.ts';
import type { AnswerVisibility, Message } from '../../shared/model/chat.ts';
import { shownTemperature, type RunStatus } from '../../shared/model/runs.ts';
import { repairNotesOf } from '../../shared/blocks/parse.ts';
import { takeTurnRead } from '../chat/turn-reads.ts';
import { awaitsAnswer, journalAnswer } from './publishing.ts';
import { addressedSeqs } from '../chat/addressed.ts';
import { roomOf } from '../tasks/thread.ts';
import { isHumanActor } from '../../shared/model/people.ts';
import { requestOf } from '../../shared/model/kept-line.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { chatBlocks, stripIdle, todos, type ChatOutbox } from './chat-out.ts';
import { answeredAlready, MIMICKED_NOTE, saidThisRun, silentNote, WRITTEN_CALL_LINE } from './net-repeat.ts';
import { writtenCall } from '../engines/rebuild-text.ts';
import { healsItself, isOutage } from './outages.ts';
import { DETAILED, accountName, causeOf, restartNote } from './restart-note.ts';
import { sameFailure, stallLine } from './stall-watch.ts';
import { effectsKnown } from '../context/recent-actions.ts';
import { clockText, profileZone } from '../context/time.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { SessionStore } from './sessions.ts';
import { recordTurn } from './native-turns.ts';
import { recordStart } from './session-key.ts'; // S2
import { callRunning } from '../calls/call-log.ts'; // KI-Runde 17.11.2026: a call turn's answer is spoken only while its call runs
import { forgetSent, recordSent } from './volatile-delta.ts'; // B-049 F6
import { bookTurnCost, priceTurn, runTokens, saveRunCost } from './turn-cost.ts';
import { effectful, hadTo, type AttemptResult, type RoutedTurn, type StopKind, type TurnOutcome, type TurnPlan, type TurnRequest } from './turn-types.ts';
import { splitTurnEnded } from './split-turn.ts'; // B-057
import { writeLastRun } from '../context/last-run.ts'; // B-076
import { sendsTemperature, turnTemperature } from './turn-attempt.ts'; // B-083

const REPAIR_NS = 'repair_notes';
import { KvRepo } from '../store/kv.ts';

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

function runStatus(stop: string): RunStatus {
  if (stop === 'done') return 'done';
  if (stop === 'interrupted') return 'interrupted';
  return 'failed';
}

/** Sign-in/connection problems and stops: conditions of the account or engine, not of the model. */
const OUTAGE: ReadonlySet<string> = new Set(['unavailable', 'cancelled']);

type TaskOutcome = Parameters<RuntimeServices['ownership']['afterTurn']>[0]['outcome'];

/** What an error of a task turn (in the engine or before it) means for the ownership loop. */
export function errorOutcome(error: Pick<WorkforceErrorData, 'code' | 'details'> | undefined): 'limit' | 'unavailable' | 'failed' {
  if (error?.code === 'rate_limited') return 'limit';
  // A setup the person must change (capability, tier, suitability, model policy) is a real
  // failure: the ladder escalates it to the manager or the human instead of retrying quietly.
  if (error?.details?.setup === true) return 'failed';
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
  let idle = false; // 04.12.2026: the final text held <idle/> (chatBlocks) – runtime/idle/turn-end.ts reads it
  let unanswered: string | undefined; // 04.12.2026: the person's line this turn left unanswered – an open loop
  // How far this turn's own chat reached the model (hadTo: a line only offered is read again); turn.lastSeq: the input that ran.
  const had = Math.max(turn.lastSeq, hadTo(request.control, conversationId, conversationId));
  // B-050 round 4: how far chat.read showed this turn its own chat completely – seen, like its input, once it ends done.
  const readTo = takeTurnRead(services, request.runId, conversationId);

  // Native session: keep it even for failed turns (the next turn resumes it with the same input).
  if (result.session && turn.engine.caps.sessions) {
    // S2: a session that was there before its start record (accepted from an older version) takes this turn's prompt as its
    // start only once a turn ran through on it, as its sent lines count; until then it keeps the key it was bound with. A session
    // rebuilt in this turn is bound with this turn's key already: it has its start whatever the turn's end.
    const unproven = turn.sessionStart !== undefined && stop !== 'done' && result.session.ref === turn.session?.ref && turn.session.promptKey !== turn.sessionStart.key;
    new SessionStore(services.db).save({
      agentId, conversationId: thread, engine: turn.engine.id, accountId: turn.account.id,
      ref: result.session.ref, generation: result.session.generation,
      cursorSeq: stop === 'done' ? Math.max(had, readTo) : plan.memberCursor,
      contextTokens: attempt.usage.contextTokens, model: turn.route.modelId, updatedAt: services.clock.now(),
      promptKey: unproven ? turn.session?.promptKey ?? turn.promptKey : turn.promptKey, mode: plan.mode.key, // SES2: the prompt and tools this session runs with
    });
    // Package C: the engine's running total of this session, kept with its binding – a session bound only now had no row to keep it in.
    if (attempt.costTotal?.ref === result.session.ref) new SessionStore(services.db).setCostTotal(agentId, thread, turn.engine.id, attempt.costTotal);
    // S2: what this session holds from its start – written here, where its binding is saved, so a turn that ended without a
    // session leaves the record of the session that still stands (agents/session-key.ts).
    if (turn.sessionStart && !unproven) recordStart(services.db, { agentId, thread, engine: turn.engine.id }, turn.sessionStart, services.clock.now());
    // The run's native turn on that session (a later rebuild that only sheds work can cut before it, agents/rebuild-revert.ts).
    if (result.session.turn) recordTurn(services.db, { agentId, conversationId: thread, engine: turn.engine.id }, result.session.ref, request.runId, result.session.turn, services.clock.now());
    if (result.compacted) forgetSent(services.db, { agentId, conversationId: thread, engine: turn.engine.id }); // B-049 F6: compacted by the engine – nothing certain
    else if (stop === 'done' && turn.volatileSent) recordSent(services.db, { agentId, conversationId: thread, engine: turn.engine.id }, result.session.ref, turn.volatileSent, services.clock.now());
  }

  // What the turn said (summary, approach line): its text outside blocks, else its first block.
  const ended = chatBlocks(result.text || attempt.streamed, { final: true });
  const said = ended.rest || ended.blocks[0]?.body || '';
  const member = conversationId !== undefined && isMember(services, conversationId, agentId);
  let answer = '';
  if (stop === 'done') {
    answer = result.text || attempt.streamed;
    const { blocks, rest: written, idle: marked } = chatBlocks(answer, { final: true });
    idle = marked;
    const mimicked = writtenCall(written, (name) => services.tools.get(name) !== undefined); // BEFUND §3 + 3.4.32: see the header
    const rest = mimicked ? '' : written;
    if (mimicked) { answer = WRITTEN_CALL_LINE; try { services.runs.item(request.runId, { kind: 'note', data: { writtenCall: mimicked, text: written.slice(0, 2000) }, effectStatus: 'none' }); } catch { /* journal is best effort */ } }
    const cursor = had;
    const files = result.files ?? []; // engine outputs (e.g. generated images) reach a chat as attachments
    let awaited: string | undefined; // the chat of the person's line this turn owed an answer, when no block was for it
    services.db.tx(() => {
      // A call's answer is spoken: the blocks to the call's chat (its outbox left those out); without one, the text outside
      // blocks – unless the call's voice answered the person already (net-repeat.ts): then it stays in the run log and is not sent to the voice.
      // KI-Runde 17.11.2026 (decision 8.3): only while that call still runs – a call that ended during the turn hears nothing more.
      const call = plan.callId && member && conversationId && callRunning(services, conversationId, plan.callId) ? conversationId : undefined;
      const waiting = call ? undefined : personChat(services, plan, request, cursor);
      const person = waiting && !out?.addressedChat(waiting) ? waiting : undefined;
      awaited = person;
      // 17.11.2026 (agents/net-repeat.ts): not into a chat this run already answered (wf send), never a rest of replayed-call records
      const net = person && !answeredAlready(services, { runId: request.runId, agentId, chatId: person, body: mimicked ? WRITTEN_CALL_LINE : rest }) ? person : undefined;
      if (person && !net) services.log.info('unaddressed answer kept in the run log', { agentId, runId: request.runId, conversationId: person, mimicked: !!mimicked });
      const closing = (chatId: string) => (answeredAlready(services, { runId: request.runId, agentId, chatId, body: rest, call: { id: plan.callId!, upTo: turn.lastSeq } }) ? '' : rest);
      const toRead = call ? toCallChat(blocks, call, out, 'quiet') : '';
      const body = call ? toCallChat(blocks, call, out, 'aloud') || (toRead ? '' : closing(call)) : net ? rest : ''; // a quiet block is for reading: it stands in the chat, unsaid
      const where = call ?? net ?? (files.length && member ? conversationId : undefined);
      // Seen before the post, so the agent's own line moves its cursor along (ChatService advanceReadIfCaughtUp).
      const seen = Math.max(cursor, readTo);
      if (conversationId && member && seen > plan.memberCursor) services.chats.markRead(conversationId, agentId, seen);
      for (const chatId of request.control.others?.keys() ?? []) { // one context: lines folded in are seen
        const seq = hadTo(request.control, chatId, conversationId);
        if (chatId !== conversationId && seq > 0) services.chats.markRead(chatId, agentId, seq);
      }
      const callMeta = call ? { call: { id: plan.callId!, participant: `agent:${agentId}`, name: plan.agent.name } } : {};
      if (toRead) { finalMessage = services.chats.postAgentMessage(call!, agentId, request.runId, { body: toRead, meta: { ...meta, ...callMeta }, silent: true }); todos(services, finalMessage); }
      if (mimicked && net) finalMessage = services.chats.postAgentMessage(net, agentId, request.runId, { body: '', state: 'failed', meta: { ...meta, error: WRITTEN_CALL_LINE } });
      if (where && (body || files.length)) {
        finalMessage = services.chats.postAgentMessage(where, agentId, request.runId, {
          body, meta: { ...meta, ...callMeta },
          ...(!body ? { silent: true } : {}), ...(files.length ? { files } : {}),
        });
        todos(services, finalMessage);
        if (net) services.log.info('unaddressed answer posted', { agentId, runId: request.runId, conversationId: net });
      }
      // A call turn whose call ended meanwhile: what it addressed to the call's chat (its outbox left that out) is a normal line there.
      const late = plan.callId && !call && member && conversationId ? toCallChat(blocks, conversationId, out) : '';
      if (late) { const line = services.chats.postAgentMessage(conversationId!, agentId, request.runId, { body: late, meta }); todos(services, line); finalMessage ??= line; }
    });
    // 30.11.2026 (feedback 80A52336): a turn without any text while a person's line awaited it sends nothing – the next one is told.
    // 04.12.2026: a text that held only <idle/> sent nothing either.
    const silent = awaited && !stripIdle(answer).text.trim() && !files.length && !saidThisRun(services, { runId: request.runId, agentId, chatId: awaited }) ? awaited : undefined;
    unanswered = silent;
    saveRepairNotes(services, agentId, thread, [...repairNotesOf(answer), ...(out?.notes ?? []), ...(out?.untold ?? []), ...(mimicked ? [MIMICKED_NOTE] : []), ...(silent ? [silentNote(silent)] : [])]);
  } else {
    // 30.11.2026: what did not arrive in this turn is told on the next one here too, a block cut off mid-way included.
    out?.cut();
    saveRepairNotes(services, agentId, thread, [...(out?.notes ?? []), ...(out?.untold ?? [])]);
    const partial = chatBlocks(attempt.streamed, { final: true }).rest;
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
    const goes = !files.length && (stop === 'interrupted' ? !stoppedByPerson || !partial : paused);
    if (goes) {
      // nothing goes to the chat
    } else if (shown) {
      finalMessage = services.chats.postAgentMessage(conversationId!, agentId, request.runId, {
        ...(files.length ? { files } : {}),
        body: partial, state: stop === 'interrupted' ? 'stopped' : 'failed',
        meta: { ...meta, error: stop === 'interrupted' ? undefined : failure,
          ...(stop === 'error' && required !== undefined ? { modelContextRequired: required, modelContextRejected: turn.route.modelId } : {}) },
      });
    }
    // A call turn that did not end done: the finished blocks it addressed to the call's chat (its outbox left those out) are a normal line there.
    const late = plan.callId && member && conversationId ? toCallChat(chatBlocks(attempt.streamed, { final: true }).blocks, conversationId, out) : '';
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

  // B-076: what the agent did on this turn, readable beside last-prompt.md (context/last-run.ts) – the main lane only, so the
  // two files describe the same turn (a split's parts run beside it; they stay in the run log).
  if (!plan.split) try {
    writeLastRun(services.paths?.data, agentId, {
      runId: request.runId, trigger: request.reason, model: turn.route.modelId, effort: turn.route.effort, temperature, status, endedAt: services.clock.now(),
      input: turn.input.map((part) => (part.type === 'text' ? part.text : `[image: ${part.mime}]`)).join('\n\n'),
      items: services.runs.items(request.runId), finalText: finalMessage?.body ?? said,
    }, (text) => services.secrets.redact(text), (message, data) => services.log?.debug(message, data));
  } catch (error) { services.log?.debug('last run not written', { agentId, error: String(error) }); }

  bookTurnCost(services, agentId, request.runId, cost.run);

  if (plan.task) {
    const task = services.tasks.get(plan.task.id);
    const outcome = taskOutcome(result, task?.status, request.control.stopKind);
    // Progress: the task moved (status or result) or a call did something (turn-types.ts effectful).
    const used = attempt.tools ?? [];
    const moved = task !== undefined && (task.status !== plan.task.status || JSON.stringify(task.result ?? null) !== JSON.stringify(plan.task.result ?? null));
    const names = [...new Set(used.filter(effectful).map((use) => use.name))];
    const approach = [summaryOf(finalMessage?.body ?? said)?.trim(), names.length ? `used ${names.join(', ')}` : ''].filter(Boolean).join(' · ') || undefined;
    try {
      services.ownership.afterTurn({
        agentId, taskId: plan.task.id, runId: request.runId, outcome,
        progressed: moved || used.some(effectful), note: result.error?.message, approach, plan: attempt.plan,
      });
    } catch (error) {
      services.log.warn('ownership.afterTurn failed', { taskId: plan.task.id, error: String(error) });
    }
  }

  splitTurnEnded(services, plan, turn, request, attempt, status); // B-057: a split's end → the split service; the agent's own turn starts / gathers its groups
  const worked = (attempt.tools ?? []).some(effectful); // 04.12.2026: a check-in turn that worked starts its count over
  return {
    runId: request.runId, status, messageId: finalMessage?.id, error: status === 'failed' || paused ? result.error?.message : undefined, ...(wait ? { wait } : {}),
    ...(idle ? { idle: true } : {}), ...(worked ? { worked: true } : {}), ...(unanswered ? { unanswered } : {}), ...(plan.callId ? { call: true } : {}),
  };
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
  const on = plan.task ? { on: excerpt(plan.task.title, 60) } : {};
  if (!known) return { note: restartNote({ cause: 'cut', at, ...on, detail: [engine, message].filter(Boolean).join(': ') || 'no account could go on' }) };
  const cause = causeOf(error);
  return {
    note: restartNote({
      cause, at, ...(engine ? { engine } : {}), ...on,
      ...(typeof error.details?.quietMs === 'number' ? { quietMs: error.details.quietMs } : {}), ...(DETAILED.has(cause) && message ? { detail: message } : {}),
    }),
  };
}

function isMember(services: RuntimeServices, conversationId: string, agentId: string): boolean {
  try { return services.chats.members(conversationId).some((item) => item.memberId === agentId && !item.leftAt); } catch { return false; }
}

/**
 * The safety net's chat: where the newest person's line this turn received stands – a new line of its wake's chat
 * (memberCursor, cursor] – every unseen one when the input moved no cursor – or one folded in from another chat – when the
 * agent is a member there; undefined: none. Only a line delivery gave this agent as its own counts (chat/addressed.ts), or
 * the person's request in a task's room for that task's current agent owner (taskRequest): one it merely read – to the
 * manager before it joined, to another responder, to a colleague – never makes its text public.
 * 08.12.2026 (task 3.4.25, Secure mode: after "Allow once" the answer stayed in the run log): an answer to this agent's
 * own request – a wake with reason 'answer': the person's approval (security/service.ts wake), or the person's or a
 * colleague's answer to a to-do without a chat (tasks/answer-receipt.ts) – awaits its reply like a typed line, in the chat
 * (or task room) the wake names; it carries no line of its own.
 */
export function personChat(services: RuntimeServices, plan: Pick<TurnPlan, 'agent' | 'conversationId' | 'memberCursor'>, request: Pick<TurnRequest, 'control' | 'notes'>, cursor: number): string | undefined {
  const line = personLine(services, plan, request, cursor)?.conversationId;
  if (line || !plan.conversationId || !request.notes.some((note) => note.reason === 'answer')) return line;
  return isMember(services, plan.conversationId, plan.agent.id) ? plan.conversationId : undefined;
}

/** That line itself (personChat). */
function personLine(services: RuntimeServices, plan: Pick<TurnPlan, 'agent' | 'conversationId' | 'memberCursor'>, request: Pick<TurnRequest, 'control'>, cursor: number): Message | undefined {
  const agentId = plan.agent.id;
  const ranges: Array<[string, number, number]> = plan.conversationId ? [[plan.conversationId, plan.memberCursor, cursor > plan.memberCursor ? cursor : Infinity]] : [];
  for (const [chatId, folded] of request.control.others ?? []) {
    if (chatId === plan.conversationId || folded.seq <= 0) continue;
    const from = services.chats.members(chatId).find((member) => member.memberId === agentId && !member.leftAt)?.readSeq ?? 0;
    ranges.push([chatId, from, hadTo(request.control, chatId, plan.conversationId)]);
  }
  let newest: Message | undefined;
  for (const [chatId, from, to] of ranges) {
    if (to <= from || !isMember(services, chatId, agentId)) continue;
    const own = addressedSeqs(services, agentId, chatId);
    const asked = taskRequest(services, agentId);
    const line = services.chats.messages(chatId, { afterSeq: from, limit: 200 }).filter((message) => message.seq <= to && (own.has(message.seq) || asked(message)) && (awaitsAnswer(message, agentId) || (message.kind === 'status' && asked(message)))).at(-1);
    if (line && (!newest || line.createdAt >= newest.createdAt)) newest = line; // a tie: the line folded in later
  }
  return newest;
}

/**
 * 07.12.2026 (Sara's first-task test on 0.3.35: a task typed on the Tasks page ended "Done" with its answer only in the run
 * log): the person's request in a task's room is its current agent owner's own. Their words stand there without a delivery
 * (tasks/quick.ts firstLine – the owner hears of the task once), so no addressed mark names them. Read here, from what every
 * PC holds (the task row and the line – a stored mark is local and would not follow an owner change or a turn on another
 * PC): a text line carrying task T (Message.taskId) in T's room, by the person who made or gave T, is the line of T's agent
 * owner now – after a hand-over too: that owner owes the answer there. Other people's lines stay out (15.11.2026). A task
 * made from a chat message has no such text line: its quote there is that request (shared/model/kept-line.ts requestOf).
 */
function taskRequest(services: Pick<RuntimeServices, 'tasks'>, agentId: string): (message: Message) => boolean {
  const tasks = new Map<string, Task | undefined>();
  const taskOf = (id: string) => {
    if (!tasks.has(id)) { try { tasks.set(id, services.tasks?.get(id)); } catch { tasks.set(id, undefined); } }
    return tasks.get(id);
  };
  return (message) => {
    const task = message.taskId ? taskOf(message.taskId) : undefined;
    if (!task) return false;
    const by = message.kind === 'text' ? message.authorId : requestOf(task, message);
    return isHumanActor(by) && roomOf(task) === message.conversationId && task.assigneeKind === 'agent' && task.assigneeId === agentId
      && (by === task.createdBy || by === task.assignedBy);
  };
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
  const bodies = [...(out?.held ?? []), ...blocks].filter((block) => block.to.includes(chat) && (!only || (block.level === 'quiet') === (only === 'quiet'))).map((block) => block.body).filter(Boolean);
  return [...new Set(bodies)].join('\n\n');
}
