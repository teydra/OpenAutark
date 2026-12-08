// Stop, hold and resume in a live call (DESIGN calls §5.5). The spoken stop word (stop-detector.ts), the Stop button
// (calls.stop) and the voice's pass_on stop are one trigger, in this order, in the same tick: the voice's audio is cut;
// with nothing of an `in` agent running or about to start that is all; else each of them is held first (dispatcher.hold
// 'call-stop:<callId>' – no turn of it starts, its wakes wait) and stopped exactly like the chat's Stop button
// (agents/stop-in-chat.ts, in each chat its turn or a part of it works for – parts end for good, the resume note names
// them); an agent whose hand-over from this call still waits to start is held the same way. The voice is told to say only
// "Stopped" and listen; the call's state carries the stop (the red banner). A caller who is not the owner stops only what
// runs in chats they read. Resume – a resume word, the Continue button, the voice's resume or a hand-over after the person
// explained, a line typed in the call's chat, or the call's end after they explained – lifts the holds and wakes each
// stopped agent ('manual', on the stopped run's task, so the paused task goes on as with messages.retry) with what it was
// doing and what was said since. A hold ends by itself after CALL_HOLD_MS with a line in the chat; a call that ends with
// nothing explained leaves the work stopped, says so, and drops this call's waiting hand-over.
// Owns: the order of the stop and the resume, the hold keys, their timer and the notes. Never: the word rules
// (stop-detector.ts), the turn's abort (dispatcher), the delta's text (bridge.ts).

import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { CALL_HOLD_MS, SHARED_VOICE, type CallStopState } from '../../../shared/model/call-live.ts';
import { SPLIT_TERMINAL } from '../../../shared/model/splits.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { stopInChat } from '../../agents/stop-in-chat.ts';
import { quiet } from '../call-row.ts';
import { handOverKey, type Bridge } from './bridge.ts';
import { voicesOf, type CallLive, type LiveEntry } from './hub.ts';
import { personSource } from './stop-detector.ts';

/** What the voice is told after a stop (§5.4 rule 7). */
export const STOPPED_RULE = 'My work is stopped. My whole answer is one word, "Stopped." ("Gestoppt." in German) – nothing else – and I listen until they have explained.';
export const HOLD_ENDED = 'Hold ended after 10 min – the stopped work stays paused until someone continues it.';
export const STAYS_STOPPED = 'The call ended: the work stays stopped – Continue in the chat.';
/** The dispatcher's own release comes a little after ours (a safety net if this PC's timer never runs). */
const HOLD_SAFETY_MS = 60_000;

export interface StopDeps {
  services: () => RuntimeServices;
  hub: CallLive;
  bridge: Bridge;
  timers: Timers;
  holdMs?: number;
  /** A voice's standing instructions again after a resume (voice-context.ts): the shared voice's (key SHARED_VOICE) or an agent's own mouth's. */
  rules?(entry: LiveEntry, key: string): string | undefined;
}

/** Who stops: the owner, or another caller, who stops only what runs in a chat `may` lets through. */
export interface Stopper { id: string; may?(conversationId: string): boolean }

/** One held agent: where it goes on, what it was doing (`ran`: a turn or part of it ran) and the parts that ended with the stop. */
interface Stopped { agentId: string; conversationId: string; taskId?: string; ran: boolean; doing: string; parts: string[] }

export const holdKey = (callId: string): string => `call-stop:${callId}`;

export class CallStops {
  private readonly deps: StopDeps;
  private readonly timers = new Map<string, unknown>();
  private readonly stopped = new Map<string, Stopped[]>();

  constructor(deps: StopDeps) {
    this.deps = deps;
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  /**
   * The stop. Resolves with the agents it holds once their turns ended (≤ 5 s, dispatcher.interrupt) – the state
   * shows the stop before that, in this tick.
   */
  async stop(entry: LiveEntry, by: CallStopState['by'], who: Stopper = { id: HUMAN_ID }): Promise<string[]> {
    const s = this.s;
    const callId = entry.state.callId;
    const callChat = entry.state.conversationId;
    this.deps.hub.mouths.stop(entry); // 1. the voices' audio: every mouth closes, nothing that waited for its turn is said (F3)
    quiet(() => entry.voices.get(SHARED_VOICE)?.interrupt(), undefined); // and the shared voice is cut
    const may = (conversationId: string) => who.may?.(conversationId) ?? true;
    const ins = new Set(entry.state.agents.filter((agent) => agent.role === 'in').map((agent) => agent.agentId));
    // Turns and parts (a part's row names the chat it works for).
    const runs = quiet(() => s.dispatcher.activity(), []).filter((run) => ins.has(run.agentId) && run.conversationId && may(run.conversationId));
    // A hand-over of this call that has not started yet would start right after the "Stop".
    const waiting = may(callChat) ? [...ins].filter((agentId) => quiet(() => s.wakes.hasKey?.(agentId, handOverKey(callId)), false)) : [];
    if (!runs.length && !waiting.length) return []; // 2. nobody works: the person only wanted the voice quiet
    const held = new Map((this.stopped.get(callId) ?? []).map((item) => [item.agentId, { ...item }]));
    const hold = (agentId: string) => s.dispatcher.hold?.(agentId, holdKey(callId), (this.deps.holdMs ?? CALL_HOLD_MS) + HOLD_SAFETY_MS);
    const turns: Array<Promise<string[]>> = [];
    const chats = new Set<string>();
    for (const run of runs) {
      const conversationId = run.conversationId!;
      if (chats.has(`${run.agentId} ${conversationId}`)) continue;
      chats.add(`${run.agentId} ${conversationId}`);
      const parts = this.partsOf(run.agentId, conversationId); // read before they end
      const taskId = run.split ? parts.taskId : run.taskId;
      const known = held.get(run.agentId);
      const item = known ?? { agentId: run.agentId, conversationId, ...(taskId ? { taskId } : {}), ran: true, parts: [],
        doing: entry.state.agents.find((agent) => agent.agentId === run.agentId)?.doing ?? run.step ?? '' };
      item.ran = true;
      item.parts = [...new Set([...item.parts, ...parts.titles])];
      held.set(run.agentId, item);
      // 4 before 3: the hold stands before the turn ends, so its end starts no next wake.
      hold(run.agentId);
      turns.push(stopInChat(s, conversationId, run.agentId, who.id).catch((error: unknown) => { s.log.warn('call stop failed', { callId, error: String(error) }); return []; }));
    }
    for (const agentId of waiting) {
      hold(agentId);
      if (!held.has(agentId)) held.set(agentId, { agentId, conversationId: callChat, ran: false, doing: '', parts: [] });
    }
    const list = [...held.values()];
    this.stopped.set(callId, list);
    for (const session of voicesOf(entry)) quiet(() => session.redirect(STOPPED_RULE), undefined); // 5.
    const agents = list.map((item) => item.agentId);
    entry.afterStop = 0;
    entry.stops.push(s.clock.now());
    entry.state = {
      ...entry.state,
      stop: { at: s.clock.now(), by, agents, doing: Object.fromEntries(list.map((item) => [item.agentId, item.doing])) },
      agents: entry.state.agents.map((agent) => (agents.includes(agent.agentId) ? { ...agent, held: true } : agent)),
    };
    this.deps.hub.touch(entry, true);
    this.deps.timers.clear(this.timers.get(callId));
    this.timers.set(callId, this.deps.timers.set(() => this.expire(entry), this.deps.holdMs ?? CALL_HOLD_MS));
    await Promise.all(turns);
    return agents;
  }

  /** Resume: the holds go, each stopped agent is woken on its task with what was said since. Returns them. */
  resume(entry: LiveEntry, how: string, note?: string): string[] {
    const stop = entry.state.stop;
    if (!stop) return [];
    const s = this.s;
    const held = this.lift(entry);
    for (const item of held) {
      const text = this.note(entry, item, stop, how, note);
      try {
        s.wakes.wake({ agentId: item.agentId, reason: 'manual', conversationId: item.conversationId, ...(item.taskId ? { taskId: item.taskId } : {}), note: text, coalesceKey: `call-resume:${entry.state.callId}:${item.agentId}` });
      } catch (error) { s.log.warn('call resume wake failed', { agentId: item.agentId, error: String(error) }); }
    }
    for (const [key, session] of entry.voices) {
      const rules = this.deps.rules?.(entry, key);
      if (rules) quiet(() => session.redirect(rules), undefined);
    }
    return held.map((item) => item.agentId);
  }

  /**
   * The call ended. After an explanation (words of theirs since the stop) the stopped agents go on with it; with none the
   * work stays stopped and the chat says so. A call that only left this PC (`handOver` false) just lets go of its holds.
   * Returns the agents whose stop this decided – the end's own verdict wakes none of them a second time.
   */
  ended(entry: LiveEntry, handOver = true): string[] {
    if (!entry.state.stop || !handOver) { this.lift(entry); return []; }
    if (entry.afterStop > 0) {
      const said = entry.lines.filter((line) => line.who === 'person' && line.source && personSource(line.source)).slice(-entry.afterStop);
      return this.resume(entry, 'call ended', said.map((line) => line.text).join(' '));
    }
    const held = this.lift(entry);
    this.drop(entry, held);
    this.say(entry, STAYS_STOPPED);
    return held.map((item) => item.agentId);
  }

  /** CALL_HOLD_MS passed: the holds go, the chat hears it; the stopped tasks stay paused. */
  private expire(entry: LiveEntry): void {
    this.timers.delete(entry.state.callId);
    if (!entry.state.stop) return;
    const held = this.stopped.get(entry.state.callId) ?? [];
    this.drop(entry, held); // before the release: it would start at once
    this.lift(entry);
    this.say(entry, HOLD_ENDED);
  }

  /** What stays stopped: this call's hand-over that still waits goes (the call's lines reach the agent at its end). */
  private drop(entry: LiveEntry, held: readonly Stopped[]): void {
    for (const item of held) quiet(() => this.s.wakes.cancelKey?.(item.agentId, handOverKey(entry.state.callId)), false);
  }

  private say(entry: LiveEntry, body: string): void {
    try {
      this.s.chats.send({ conversationId: entry.state.conversationId, body, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], deliver: false });
    } catch (error) { this.s.log.warn('call stop line not posted', { error: String(error) }); }
  }

  /** The agent's parts of that chat that have not ended (a stop ends them for good), and the task they were split on. */
  private partsOf(agentId: string, conversationId: string): { titles: string[]; taskId?: string } {
    const groups = quiet(() => this.s.splits?.list({ agentId, conversationId, active: true }), undefined) ?? [];
    const titles = groups.flatMap((group) => group.splits.filter((split) => !SPLIT_TERMINAL.includes(split.status)).map((split) => split.title));
    const taskId = groups.find((group) => group.taskId)?.taskId;
    return { titles, ...(taskId ? { taskId } : {}) };
  }

  private lift(entry: LiveEntry): Stopped[] {
    const callId = entry.state.callId;
    this.deps.timers.clear(this.timers.get(callId));
    this.timers.delete(callId);
    const held = this.stopped.get(callId) ?? [];
    this.stopped.delete(callId);
    // The release pumps the agent in a microtask: what the caller drops or wakes in this tick is there before that.
    for (const item of held) quiet(() => this.s.dispatcher.release?.(item.agentId, holdKey(callId)), false);
    if (entry.state.stop) {
      const next = { ...entry.state, agents: entry.state.agents.map((agent) => { if (!agent.held) return agent; const free = { ...agent }; delete free.held; return free; }) };
      delete next.stop;
      entry.state = next;
      entry.afterStop = 0;
      if (this.deps.hub.entry(callId) === entry) this.deps.hub.touch(entry, true);
    }
    return held;
  }

  /** "My voice stopped me at 14:03:12 (I was running: npm test – check what it left half done). Then …" + the delta. */
  private note(entry: LiveEntry, item: Stopped, stop: CallStopState, how: string, said?: string): string {
    const view = this.deps.bridge.view(entry, item.agentId);
    const doing = item.doing ? `I was running: ${item.doing.slice(0, 200)} – check what it left half done` : 'check what my stopped turn left half done';
    const lines = [item.ran ? `My voice stopped me at ${view.time(stop.at)} (${doing}).` : `My voice stopped me at ${view.time(stop.at)}, before I had started on what was handed to me.`];
    if (item.parts.length) lines.push(`My parts ${item.parts.slice(0, 12).map((title) => `"${title.replace(/"/g, "'")}"`).join(', ')} were stopped too – I start them again if the work goes on.`);
    const quoted = said?.slice(0, 600).replace(/"/g, "'");
    if (how === 'typed' && quoted) lines.push(`Then ${view.person} wrote in the call's chat: "${quoted}"`);
    else if (how === 'voice' && quoted) lines.push(`My voice judged their explanation complete and passes on: "${quoted}"`);
    else if (how === 'call ended') lines.push(`Then ${view.person} explained and ended the call${quoted ? `: "${quoted}"` : '.'}`);
    else lines.push(`Then ${view.person} let me go on (${how === 'button' ? 'the Continue button' : how === 'word' ? 'a resume word' : how}).`);
    const delta = this.deps.bridge.wakeText(entry, item.agentId);
    if (delta) lines.push(delta);
    return lines.join('\n');
  }
}
