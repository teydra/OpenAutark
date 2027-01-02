// What the dispatcher does with a line for an agent whose main-lane turn runs – urgent(), steer(), hear() and relay() of
// dispatcher.ts, on its running turns, fold retries and urgent picks (the same objects, handed over at its construction):
// Important messages steer a running turn in that chat when the engine can, otherwise the
// running turn is interrupted (its wakes are kept) and that chat runs next. Such an interrupt waits
// for the turn's next tool boundary (dispatch-boundary.ts: no call doing work; one quiet line says so) – a call in flight, maybe an outside effect, is never cut mid-way;
// only the person's own Stop aborts at once. A normal message of the person in the chat of a running turn is folded into it
// when the engine can steer (steer(); else its queued wake runs the next turn). 07.11.2026: a line in ANOTHER chat while
// the agent's turn runs elsewhere (or chat-free) is folded the same way, framed as another chat's (dispatch-steer.ts
// steerOther; the waiting chat's read cursor stays), that chat runs first after this turn (an urgent pick, no cut).
// B-080: a fold the engine refused
// (its turn had not started yet) is tried again while that turn runs (dispatch-fold.ts); hear() folds a person's line
// in a group chat into every member's running turn (no pick); an important line from another chat
// is folded too before anything is cut. Picks run in the order named
// (dispatch-groups.ts nextGroup) – B-080 wave 3: a chat where a person waits before those of agents only (addPick).
// D15: relay() hands a call's live-voice text to the agent's running turn (dispatch-steer.ts steerRelay) – KI-Runde
// 17.11.2026: wherever that turn runs; the call's chat then runs next. Decision 10: a person's line, an important line or
// a 'now' relay first ends that turn's waiting agents.split call (endWait), so the turn reaches its next step and reads it.
// 25.12.2026: a line in a chat where a part of the agent stays (held-chat.ts) goes into that part's turn when one runs, else its
// wake rings for the part. The main turn hears nothing of it: no fold, no pick, no cut, no word of a call there – and the part is
// never cut for a line.
// Owns: a line into a running turn (folded, or that turn cut for its chat) and the pick that chat gets.
// Never: starts a turn (the dispatcher's pump does), cuts a tool call in flight, or polls.

import type { RuntimeServices } from '../contracts.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { addPick, settleWithin, type UrgentPick } from './dispatch-groups.ts';
import { hasPerson, steerOther, steerRelay, steerTurn, type SteerResult } from './dispatch-steer.ts';
import type { FoldRetries } from './dispatch-fold.ts';
import { stayIn, type Stay } from '../splits/stays.ts';
import { relayedLines } from './held-chat.ts';
import { laneKey } from './dispatch-lanes.ts';
import { noteDeferred } from './dispatch-boundary.ts';
import { abortTurn, type RunEntry, type RunningTurns, type TurnDeps } from './dispatch-runs.ts';
import { letGo } from '../waits/let-go.ts';
import { chatWakeKey } from '../chat/delivery-route.ts'; // Einfach-Runde 2 point 25: the chat's one wake key, never built by hand

export const SETTLE_MS = 5000;
/** How many unseen lines of a chat are read to see whether one of them is the person's. */
const UNSEEN_LINES = 50;

/** The dispatcher's lines for a running turn (dispatcher.ts hands its calls here). */
export class IncomingLines {
  private readonly deps: TurnDeps;
  private readonly runs: RunningTurns;
  private readonly folds: FoldRetries;
  private readonly urgentPick: Map<string, UrgentPick[]>;

  constructor(deps: TurnDeps, runs: RunningTurns, folds: FoldRetries, urgentPick: Map<string, UrgentPick[]>) {
    this.deps = deps;
    this.runs = runs;
    this.folds = folds;
    this.urgentPick = urgentPick;
  }

  /** Important message: that chat runs next. */
  async urgent(agentId: string, conversationId: string): Promise<void> {
    const stay = this.stayIn(agentId, conversationId);
    if (stay) {
      if (!(await this.toPart(stay, true))) this.wake(agentId, conversationId);
      return;
    }
    const entry = this.runs.get(agentId);
    const live = entry && !entry.controller.signal.aborted ? entry : undefined;
    if (live) this.endWait(live);
    // B-080: an important line goes into the running turn like a normal one ("mittendrin", not cut) – also from another chat
    // (that chat still runs next) and while the turn's engine is not ready yet (the fold is tried again); only a line the
    // turn cannot take (a live-call line, a recording, an engine that never steers) is cut for.
    if (live && (await this.fold(live, conversationId, undefined, true)) !== 'held') {
      if (live.conversationId !== conversationId) this.runNext(agentId, conversationId);
      return;
    }
    // No steer: this chat runs next, after the ones named before; an interrupted turn keeps its wakes for later.
    this.runNext(agentId, conversationId);
    const current = this.runs.get(agentId);
    // Interrupt other work: a turn that started in this chat while we tried to steer already reads the new message.
    const overtaken = current === entry || current?.conversationId !== conversationId;
    if (current && overtaken && !current.controller.signal.aborted) {
      // At the turn's next tool boundary: a call in flight is never cut mid-way (dispatch-boundary.ts).
      const before = current.boundary.deferred;
      // Never after the person's Stop or a shutdown (abortTurn also drops it): that turn's work must not come back.
      if (current.boundary.at(() => { if (!current.controller.signal.aborted) abortTurn(current, 'Interrupted by an important message.', 'urgent'); })) await settleWithin([current.finished], SETTLE_MS);
      else if (!before) noteDeferred(this.deps.services(), agentId, conversationId);
    }
  }

  /**
   * A normal line for the agent while its main turn runs: steered in when its engine can (read at its next step); false =
   * the queued wake runs next turn. 07.11.2026: from another chat too – framed as that chat's (steerOther), that chat runs
   * first after this turn. No turn running: the wake starts one now.
   */
  async steer(agentId: string, conversationId: string): Promise<boolean> {
    const entry = this.runs.get(agentId);
    if (entry && !entry.controller.signal.aborted && entry.conversationId !== conversationId && !this.stayIn(agentId, conversationId)) this.pick(agentId, conversationId); // right after, before other work
    return this.hear(agentId, conversationId);
  }

  /**
   * B-080: a person's line in a group chat for an agent the pick may not choose – folded into its running main turn here or
   * in another chat, with no pick of that chat; nothing when no turn runs.
   */
  async hear(agentId: string, conversationId: string): Promise<boolean> {
    const stay = this.stayIn(agentId, conversationId);
    if (stay) return this.toPart(stay);
    const entry = this.runs.get(agentId);
    if (!entry || entry.controller.signal.aborted) return false;
    return (await this.fold(entry, conversationId)) === 'all';
  }

  private stayIn(agentId: string, conversationId: string): Stay | undefined { return stayIn(this.deps.services().db, agentId, conversationId); }

  /** The unread lines of a held chat into the running turn of the part that stays there; false: it rests, or its next turn brings them. */
  private async toPart(stay: Stay, urgent = false): Promise<boolean> {
    const entry = this.runs.lane(laneKey(stay.agentId, stay.splitId));
    if (!entry || entry.controller.signal.aborted) return false;
    if (urgent) this.endWait(entry);
    return (await this.fold(entry, stay.conversationId, stay, urgent)) === 'all';
  }

  /** That chat goes first after the running turn – behind the ones named before. */
  private pick(agentId: string, conversationId: string): void {
    this.urgentPick.set(agentId, addPick(this.urgentPick.get(agentId), { conversationId, person: hasPerson(this.deps.services(), conversationId) }));
  }

  /** A pick together with the chat's wake, which it needs to run. */
  private runNext(agentId: string, conversationId: string): void {
    this.pick(agentId, conversationId);
    this.wake(agentId, conversationId);
  }

  private wake(agentId: string, conversationId: string): void {
    this.deps.services().wakes.wake({ agentId, reason: 'message', conversationId, coalesceKey: chatWakeKey(conversationId) });
  }

  /**
   * Decision 10: a person's line, an important line or a call voice's 'now' for the running main turn ends its waiting
   * agents.split call – it answers with what is there, the parts go on, and the turn reads the line at its next step.
   */
  private endWait(entry: RunEntry): void {
    try { this.deps.services().splits?.endWait?.(entry.runId); } catch (error) {
      this.deps.services().log.warn('the waiting split call did not end; it ends at its bound', { runId: entry.runId, error: String(error) });
    }
  }

  /** B-080: the unseen lines of `conversationId` into `entry`'s running turn – its own chat or another – one fold at a time per chat, a refused one tried again (dispatch-fold.ts). A person's line, or an important one (`urgent`), does not wait for a running call: once the turn has it, that call answers and goes on by itself (waits/late.ts). `stay`: the turn is the part's that stays there. */
  private fold(entry: RunEntry, conversationId: string, stay?: Stay, urgent = false): Promise<SteerResult> {
    const services = this.deps.services();
    // Only a person's line after what this turn already took (its input, its steered lines, its folds of another chat):
    // the line that started the turn never ends its wait again.
    const taken = entry.conversationId === conversationId
      ? Math.max(entry.control.lastSeq, entry.control.steeredSeq)
      : entry.control.others?.get(conversationId)?.seq ?? 0;
    const person = this.personLine(entry.agentId, conversationId, taken, stay?.seen);
    if (person) this.endWait(entry);
    const stillRunning = () => this.runs.lane(entry.lane) === entry && !entry.controller.signal.aborted;
    const attempt = async () => {
      const how = await (entry.conversationId === conversationId
        ? steerTurn(services, entry, conversationId, stillRunning)
        : steerOther(services, entry, conversationId, stillRunning));
      if (how === 'all' && (person || urgent)) letGo(entry.runId); // here, so that a line taken at a later try counts too
      return how;
    };
    return this.folds.fold(stay ? `${entry.agentId}:part:${stay.splitId}` : `${entry.agentId}:${conversationId}`, attempt, stillRunning);
  }

  /** Whether a line of a person waits unseen for the agent in that chat after `taken` (a colleague's line does not count). `read`: how far a part that stays there has read. */
  private personLine(agentId: string, conversationId: string, taken: number, read?: number): boolean {
    try {
      const chats = this.deps.services().chats;
      const seen = read ?? chats.members(conversationId).find((item) => item.memberId === agentId && !item.leftAt)?.readSeq ?? 0;
      return chats.messages(conversationId, { afterSeq: Math.max(seen, taken), limit: UNSEEN_LINES })
        .some((message) => message.authorKind === 'human' && message.kind !== 'status' && message.state !== 'streaming');
    } catch { return true; }
  }

  /**
   * D15: a live voice's relay text into the agent's running turn (calls/talker.ts, dispatch-steer.ts steerRelay); false =
   * not steered. KI-Runde 17.11.2026 (decision 8.1): it reaches the agent wherever its turn runs, not only in the call's
   * chat – one agent has one context, so its turn elsewhere is the same work; the chat the call runs in then runs next.
   * In a held chat the words are the part's: into its running turn, where their lines of the chat then count as read
   * (held-chat.ts relayedLines), else false – the call wakes the agent, and that rings for it.
   * `pick: false`: a delivery that is no hand-over (a call's running lines) wakes nothing and picks no chat.
   */
  async relay(agentId: string, conversationId: string, text: string, mode: 'now' | 'next', options: { pick?: boolean } = {}): Promise<boolean> {
    const stay = this.stayIn(agentId, conversationId);
    const entry = stay ? this.runs.lane(laneKey(agentId, stay.splitId)) : this.runs.get(agentId);
    if (!entry || entry.controller.signal.aborted) return false;
    const services = this.deps.services();
    if (mode === 'now') this.endWait(entry);
    const lines = stay && relayedLines(services, stay, entry, text);
    const steered = await steerRelay(services, entry, text, mode, () => this.runs.lane(entry.lane) === entry && !entry.controller.signal.aborted, lines);
    if (steered && options.pick !== false && !stay && entry.conversationId !== conversationId) this.runNext(agentId, conversationId);
    return steered;
  }
}

/** The task a group works on, for its priority, due state and – stale hand-overs – status (a failed read counts as normal work). */
export function taskOf(services: RuntimeServices, id: string): Pick<Task, 'priority' | 'at' | 'status'> | undefined {
  try { return services.tasks.get(id); } catch { return undefined; }
}
