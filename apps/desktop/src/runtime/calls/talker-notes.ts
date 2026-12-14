// What the call voice (talker.ts) hears of an agent's work: a finished run or a line in the call's chat.
// Owns: which of those reach the voice and which it has heard already. Never: starts an answer or handles a relay.

import type { Message } from '../../shared/model/chat.ts';
import type { Run } from '../../shared/model/runs.ts';
import type { RuntimeServices } from '../contracts.ts';
import { voiceAloudNote, voiceQuietNote, voiceRunNote, type TalkTeam } from './talker-prompt.ts';

export interface WorkCall {
  conversationId: string;
  agentId: string;
  team?: TalkTeam;
  /** What the agents' work said aloud in the call's chat: it comes with the voice's next input and starts no answer itself. */
  aloud: string[];
  /** The runs and lines already told (a run is announced more than once as it settles; a run whose answer was read aloud is told). */
  told: Set<string>;
}

export function workNotes<T extends WorkCall>(
  calls: ReadonlyMap<string, T>, stopped: () => boolean, services: () => RuntimeServices, take: (entry: T, note: string) => void,
) {
  /**
   * A run of the agent that ended while the call runs: one short input for the voice (decision 7.2). A run that ended
   * without words tells it nothing (real run 18.11.2026: the voice filled such a note with an answer the person had heard).
   * A run in this call chat may end with private closing text: it remains in the run log, not an input to the voice.
   */
  function runEnded(run: Run): void {
    if (stopped() || run.endedAt === undefined || run.splitId || !run.summary?.trim()) return;
    for (const entry of [...calls.values()]) {
      if (entry.told.has(run.id) || run.conversationId === entry.conversationId || !speaksFor(entry, run.agentId)) continue;
      entry.told.add(run.id);
      take(entry, voiceRunNote(services(), run.agentId, run.summary));
    }
  }

  /**
   * A finished line of an agent's own work in the call's chat (not the voice's). A quiet one is the voice's next input, said in
   * its own words when it fits (decision 8.2). One the device reads aloud comes with the voice's next input, so the voice
   * knows what the person heard and says nothing twice; the run that wrote it gives no run note. A call turn's answer carries
   * the call in its meta and is such a line; only the voice's own rows (meta.call.voice) are not.
   */
  function ownLine(message: Message): void {
    if (stopped() || message.authorKind !== 'agent' || message.kind !== 'text' || message.state !== 'final' || message.meta.call?.voice !== undefined || !message.body.trim()) return;
    const entry = calls.get(message.conversationId);
    if (!entry || entry.told.has(message.id)) return;
    if (!message.silent) {
      entry.told.add(message.id);
      if (message.runId) entry.told.add(message.runId);
      entry.aloud.push(voiceAloudNote(services(), message.authorId, message.body));
      return;
    }
    if (!speaksFor(entry, message.authorId)) return;
    entry.told.add(message.id);
    if (message.runId) entry.told.add(message.runId);
    take(entry, voiceQuietNote(services(), message.authorId, message.body));
  }

  /** Whether the call's voice speaks for that agent. */
  function speaksFor(entry: WorkCall, agentId: string): boolean {
    return entry.team ? entry.team.inCall.some((agent) => agent.id === agentId) : entry.agentId === agentId;
  }

  return { runEnded, ownLine };
}
