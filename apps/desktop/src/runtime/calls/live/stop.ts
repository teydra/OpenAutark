// The stop in a live call. The voice's own word or the small model (spoken-stop.ts) and the Stop button (calls.stop) are one
// trigger: the voices fall silent, and each `in` agent that works is stopped exactly like the chat's Stop button does it
// (agents/stop-in-chat.ts, in each chat its turn or a part of it works for – parts end for good); a hand-over of this call that
// has not started is taken back. With nothing running that is all: they only wanted quiet. A caller who is not the owner stops
// only what runs in chats they read.
// Nothing is on hold afterwards and nobody has to say "continue": the call keeps one line per stopped agent about what was
// running, and the person's next words reach that agent by themselves, with this line before them (bridge.ts `stopped`). The
// rest of the stop's own sentence is none of them: its transcript can come after the voice's "Gestoppt." (hub.ts `ofStop`).
// Owns: who works in a call, the order of the stop and its lines. Never: whether a stop was meant (spoken-stop.ts), the turn's
// abort (dispatcher), when an agent hears of it (bridge.ts).

import { HUMAN_ID } from '../../../shared/ids.ts';
import { SHARED_VOICE } from '../../../shared/model/call-live.ts';
import { SPLIT_TERMINAL } from '../../../shared/model/splits.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { stopInChat } from '../../agents/stop-in-chat.ts';
import { quiet } from '../call-row.ts';
import { handOverKey, type Bridge } from './bridge.ts';
import type { CallLive, LiveEntry } from './hub.ts';

export interface StopDeps {
  services: () => RuntimeServices;
  hub: CallLive;
  bridge: Bridge;
}

/** Who stops: the owner, or another caller, who stops only what runs in a chat `may` lets through. */
export interface Stopper { id: string; may?(conversationId: string): boolean }

/** Whose word it was: the call's voice, the small model of a call without one, or the Stop button. */
export type StopBy = 'voice' | 'judge' | 'button';

type Activity = ReturnType<RuntimeServices['dispatcher']['activity']>[number];

/** One stopped agent, for its line: what was running (`ran`; else only a hand-over waited), where and on what. */
interface Stopped { ran: boolean; doing: string; chats: string[]; parts: string[]; taskId?: string; taskHere?: string }

export class CallStops {
  private readonly deps: StopDeps;

  constructor(deps: StopDeps) {
    this.deps = deps;
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  /** What a stop would end: the turns and parts of the call's `in` agents, and the agents its hand-over still waits for. */
  working(entry: LiveEntry, may: (conversationId: string) => boolean = () => true): { runs: Activity[]; waiting: string[] } {
    const { callId, conversationId, agents } = entry.state;
    const ins = new Set(agents.filter((agent) => agent.role === 'in').map((agent) => agent.agentId));
    return {
      runs: quiet(() => this.s.dispatcher.activity(), []).filter((run) => ins.has(run.agentId) && run.conversationId && may(run.conversationId)),
      waiting: may(conversationId) ? [...ins].filter((agentId) => quiet(() => this.s.wakes.hasKey?.(agentId, handOverKey(callId)), false)) : [],
    };
  }

  /**
   * The stop. `heard`: the last line of the call that belongs to it – the person's words after it are what the agents hear next.
   * Resolves with the stopped agents once their turns ended (≤ 5 s, dispatcher.interrupt); the lines stand before that.
   */
  async stop(entry: LiveEntry, by: StopBy, who: Stopper = { id: HUMAN_ID }, heard = entry.nextSeq - 1): Promise<string[]> {
    const s = this.s;
    const { hub, bridge } = this.deps;
    const { callId, conversationId: callChat } = entry.state;
    hub.mouths.stop(entry); // every mouth closes, nothing that waited for its turn is said
    if (by !== 'voice') quiet(() => entry.voices.get(SHARED_VOICE)?.interrupt(), undefined); // its own "Stopped." is heard to the end
    if (who.id === HUMAN_ID) bridge.stoppedAgain(entry, heard); // "Stopp" said twice wakes nobody the first one stopped
    const { runs, waiting } = this.working(entry, who.may && ((chat) => who.may!(chat)));
    const stopped = new Map<string, Stopped>();
    const turns: Array<Promise<unknown>> = [];
    for (const run of runs) {
      const conversationId = run.conversationId!;
      const item: Stopped = stopped.get(run.agentId)
        ?? { ran: true, doing: entry.state.agents.find((agent) => agent.agentId === run.agentId)?.doing ?? run.step ?? '', chats: [], parts: [] };
      stopped.set(run.agentId, item);
      if (item.chats.includes(conversationId)) continue;
      item.chats.push(conversationId);
      const parts = this.partsOf(run.agentId, conversationId); // read before they end
      item.parts.push(...parts.titles);
      const taskId = run.split ? parts.taskId : run.taskId;
      item.taskId ??= taskId;
      if (conversationId === callChat) item.taskHere ??= taskId;
      turns.push(stopInChat(s, conversationId, run.agentId, who.id).catch((error: unknown) => { s.log.warn('call stop failed', { callId, error: String(error) }); }));
    }
    for (const agentId of waiting) if (!stopped.has(agentId)) stopped.set(agentId, { ran: false, doing: '', chats: [], parts: [] });
    if (!stopped.size) return [];
    const over = Promise.all(turns);
    entry.stops.push(s.clock.now());
    for (const [agentId, item] of stopped) {
      hub.addLine(entry, { at: s.clock.now(), who: 'system', name: hub.nameOf(entry, agentId), agentId, text: this.line(entry, agentId, item, who.id) });
      bridge.stopped(entry, agentId, heard, over, item.taskHere);
    }
    bridge.utterance(entry); // words of theirs that came after the stop go on now
    await over;
    return [...stopped.keys()];
  }

  /** The agent's parts of that chat that have not ended (a stop ends them for good), and the task they were split on. */
  private partsOf(agentId: string, conversationId: string): { titles: string[]; taskId?: string } {
    const groups = quiet(() => this.s.splits?.list({ agentId, conversationId, active: true }), undefined) ?? [];
    const titles = groups.flatMap((group) => group.splits.filter((split) => !SPLIT_TERMINAL.includes(split.status)).map((split) => split.title));
    const taskId = groups.find((group) => group.taskId)?.taskId;
    return { titles, ...(taskId ? { taskId } : {}) };
  }

  /**
   * "Mia stopped Manager's work at 14:03:12 (npm test, chat "Release", task "Ship 0.4" 3.1.7 – paused until it is opened again).
   * What was running may be half done; …" The agent hears the person in the call's chat, so it needs the task's id to go on with it.
   */
  private line(entry: LiveEntry, agentId: string, item: Stopped, by: string): string {
    const s = this.s;
    const view = this.deps.bridge.view(entry, agentId);
    const who = by === HUMAN_ID ? view.person : quiet(() => s.people?.get(by)?.name, undefined) ?? view.person;
    const head = `${who} stopped ${view.selfName}'s work at ${view.time(s.clock.now())}`;
    const next = `what ${view.person} says next decides how it goes on.`;
    if (!item.ran) return `${head}, before it had started on what was handed to it; ${next}`;
    const quoted = (text: string) => `"${text.replace(/"/g, "'").slice(0, 80)}"`;
    const chats = item.chats.filter((id) => id !== entry.state.conversationId).map((id) => quiet(() => s.chats.get(id)?.title, undefined)).filter((title) => title !== undefined);
    const task = item.taskId && quiet(() => s.tasks.get(item.taskId!)?.title, undefined);
    const about = [item.doing.slice(0, 120), ...chats.map((title) => `chat ${quoted(title)}`), ...(task ? [`task ${quoted(task)} ${item.taskId} – paused until it is opened again`] : [])].filter(Boolean).join(', ');
    const parts = item.parts.slice(0, 12).map(quoted).join(', ');
    return `${head}${about ? ` (${about})` : ''}. What was running may be half done; ${next}${parts ? ` Its parts ${parts} ended with it and do not come back by themselves.` : ''}`;
  }
}
