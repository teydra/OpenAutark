// Stop, hold and resume in a live call (DESIGN calls §5.5). The spoken stop word (stop-detector.ts), the Stop button
// (calls.stop) and the voice's pass_on stop are one trigger, in this order, in the same tick: the voice's audio is cut;
// with no `in` agent running that is all; else each running `in` agent is held first (dispatcher.hold
// 'call-stop:<callId>' – no turn of it starts, its wakes wait) and stopped exactly like the chat's Stop button
// (agents/stop-in-chat.ts, in the chat its turn runs in); the voice is told to say only "Stopped" and listen; the call's
// state carries the stop (the red banner). Resume – a resume word, the Continue button, the voice's resume or a hand-over
// after the person explained, a line typed in the call's chat – lifts the holds and wakes each stopped agent ('manual',
// on the stopped run's task, so the paused task goes on as with messages.retry) with what it was doing and what was said
// since. A hold ends by itself after CALL_HOLD_MS with a line in the chat; the call's end lifts it without a wake.
// Owns: the order of the stop and the resume, the hold keys, their timer and the notes. Never: the word rules
// (stop-detector.ts), the turn's abort (dispatcher), the delta's text (bridge.ts).

import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import { CALL_HOLD_MS, type CallStopState } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { Timers } from '../../flow/timers.ts';
import { stopInChat } from '../../agents/stop-in-chat.ts';
import { quiet } from '../call-row.ts';
import type { Bridge } from './bridge.ts';
import type { CallLive, LiveEntry } from './hub.ts';

/** What the voice is told after a stop (§5.4 rule 7). */
export const STOPPED_RULE = 'My work is stopped. I say only "Stopped." ("Gestoppt." in German) and listen until they have explained.';
export const HOLD_ENDED = 'Hold ended after 10 min – the stopped work stays paused until someone continues it.';
/** The dispatcher's own release comes a little after ours (a safety net if this PC's timer never runs). */
const HOLD_SAFETY_MS = 60_000;

export interface StopDeps {
  services: () => RuntimeServices;
  hub: CallLive;
  bridge: Bridge;
  timers: Timers;
  holdMs?: number;
  /** The voice's standing instructions again after a resume (voice-context.ts). */
  rules?(entry: LiveEntry): string | undefined;
}

interface Stopped { agentId: string; conversationId: string; taskId?: string; runId: string; doing: string }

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
   * The stop. Resolves with the agents it stopped once their turns ended (≤ 5 s, dispatcher.interrupt) – the state
   * shows the stop before that, in this tick.
   */
  async stop(entry: LiveEntry, by: CallStopState['by']): Promise<string[]> {
    const s = this.s;
    const callId = entry.state.callId;
    quiet(() => entry.session?.interrupt(), undefined); // 1. the voice's audio
    const ins = new Set(entry.state.agents.filter((agent) => agent.role === 'in').map((agent) => agent.agentId));
    const runs = quiet(() => s.dispatcher.activity(), []).filter((run) => !run.split && ins.has(run.agentId) && run.conversationId);
    if (!runs.length) return []; // 2. nobody works: the person only wanted the voice quiet
    const held: Stopped[] = [...(this.stopped.get(callId) ?? [])];
    const turns: Array<Promise<string[]>> = [];
    for (const run of runs) {
      const doing = entry.state.agents.find((agent) => agent.agentId === run.agentId)?.doing ?? run.step ?? '';
      // 4 before 3: the hold stands before the turn ends, so its end starts no next wake.
      s.dispatcher.hold?.(run.agentId, holdKey(callId), (this.deps.holdMs ?? CALL_HOLD_MS) + HOLD_SAFETY_MS);
      turns.push(stopInChat(s, run.conversationId!, run.agentId, HUMAN_ID).catch((error: unknown) => { s.log.warn('call stop failed', { callId, error: String(error) }); return []; }));
      if (!held.some((item) => item.agentId === run.agentId)) held.push({ agentId: run.agentId, conversationId: run.conversationId!, ...(run.taskId ? { taskId: run.taskId } : {}), runId: run.runId, doing });
    }
    this.stopped.set(callId, held);
    quiet(() => entry.session?.redirect(STOPPED_RULE), undefined); // 5.
    const agents = held.map((item) => item.agentId);
    entry.afterStop = 0;
    entry.stops.push(s.clock.now());
    entry.state = {
      ...entry.state,
      stop: { at: s.clock.now(), by, agents, doing: Object.fromEntries(held.map((item) => [item.agentId, item.doing])) },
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
    const rules = this.deps.rules?.(entry);
    if (rules) quiet(() => entry.session?.redirect(rules), undefined);
    return held.map((item) => item.agentId);
  }

  /** The call ended: holds go without a wake (the stopped tasks stay paused, as after the button). */
  ended(entry: LiveEntry): void {
    this.lift(entry);
  }

  /** CALL_HOLD_MS passed: the holds go, the chat hears it; the stopped tasks stay paused. */
  private expire(entry: LiveEntry): void {
    this.timers.delete(entry.state.callId);
    if (!entry.state.stop) return;
    this.lift(entry);
    try {
      this.s.chats.send({ conversationId: entry.state.conversationId, body: HOLD_ENDED, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], deliver: false });
    } catch (error) { this.s.log.warn('hold end line not posted', { error: String(error) }); }
  }

  private lift(entry: LiveEntry): Stopped[] {
    const callId = entry.state.callId;
    this.deps.timers.clear(this.timers.get(callId));
    this.timers.delete(callId);
    const held = this.stopped.get(callId) ?? [];
    this.stopped.delete(callId);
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
    const lines = [`My voice stopped me at ${view.time(stop.at)} (${doing}).`];
    if (how === 'typed' && said) lines.push(`Then ${view.person} wrote in the call's chat: "${said.slice(0, 600).replace(/"/g, "'")}"`);
    else if (how === 'voice' && said) lines.push(`My voice judged their explanation complete and passes on: "${said.slice(0, 600).replace(/"/g, "'")}"`);
    else lines.push(`Then ${view.person} let me go on (${how === 'button' ? 'the Continue button' : how === 'word' ? 'a resume word' : how}).`);
    const delta = this.deps.bridge.wakeText(entry, item.agentId);
    if (delta) lines.push(delta);
    return lines.join('\n');
  }
}
