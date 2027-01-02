// A person calls an agent, and the agent decides like a person (3.1.157). One that works reads "Call from <name>" in the
// turn it runs and answers in its next words (agents/call-mark.ts): accept keeps its seat, reject gives it back with one
// sentence. It is in from the first moment and the live voice talks meanwhile, so nobody waits in silence. An agent
// without a turn is free and picks up at once: asking it would cost a turn of its own for every call.
// Owns: telling the called agent and applying its answer. Never: seats it, rings a person, or wakes an agent.

import { randomUUID } from 'node:crypto';
import type { RuntimeServices } from '../../contracts.ts';
import { addFreshNote } from '../../agents/app-notes.ts';
import { askRun, type CallAnswer } from '../../agents/call-mark.ts';
import { stayIn } from '../../splits/stays.ts';
import { quiet } from '../call-row.ts';
import { leaveChat } from '../leave-rule.ts';
import { justTheTwo } from '../voice/voice-leaves.ts';
import { leaveHere, NOTE_MAX } from './agent-leave.ts';
import type { CallLive, LiveEntry } from './hub.ts';
import { liveOf } from './live-wiring.ts';

/** What the agent reads. It explains itself, so no standing text has to. */
export function callText(from: string, call: { conversationId: string; callId: string }, room: boolean): string {
  return `Call from ${from}${room ? ', into a meeting' : ''}. I answer in my next words, outside any tool call:\n`
    + '<accept/> – I stay in the call and go on with my work until somebody there needs me.\n'
    + '<reject>one short sentence why</reject> – I hang up, and they read my sentence.\n'
    + 'Where a live voice is on, it talks with them meanwhile. Later I can hang up with call.leave.\n'
    + JSON.stringify({ conversationId: call.conversationId, callId: call.callId });
}

const seat = (entry: LiveEntry | undefined, agentId: string) => entry?.state.agents.find((agent) => agent.agentId === agentId);

/** Whether the agent is being asked right now, for the screen. A new role takes it off by itself (hub.ts applyRole). */
function setAsked(hub: CallLive, entry: LiveEntry, agentId: string, on: boolean): void {
  if (Boolean(seat(entry, agentId)?.asked) === on) return;
  entry.state = { ...entry.state, agents: entry.state.agents.map((agent) => {
    if (agent.agentId !== agentId) return agent;
    const { asked: _asked, ...rest } = agent;
    return on ? { ...rest, asked: true as const } : rest;
  }) };
  hub.touch(entry, true);
}

/** Tells an agent that is in the call since a moment ago that a person called it. Resolves once it was told; false: it is free, or gone. */
export async function callAgent(s: RuntimeServices, callId: string, agentId: string): Promise<boolean> {
  const hub = liveOf(s)?.hub, entry = hub?.entry(callId);
  if (!hub || !entry) return false;
  const conversationId = entry.state.conversationId;
  const here = () => hub.entry(callId) === entry && !entry.closing && seat(entry, agentId)?.role === 'in';
  const stay = stayIn(s.db, agentId, conversationId);
  const turn = quiet(() => s.dispatcher.activity(), []).find((one) => one.agentId === agentId && !one.deviceId && one.split?.id === stay?.splitId);
  if (!here() || !turn) return false;

  const answered = ({ accept, why }: CallAnswer) => {
    if (!here()) return;
    setAsked(hub, entry, agentId, false);
    s.log.info('call answered by agent', { callId, agentId, accept });
    if (accept) return;
    const note = (why ?? '').slice(0, NOTE_MAX);
    const alone = justTheTwo(s, entry.state); // read before it leaves: the call can end with it
    if (leaveHere(s, { conversationId, callId, agentId, to: 'out', note: note || 'cannot talk now' }) !== 'out' || !note || !alone) return;
    // Nobody is left to show its sentence to: it stands in the chat, like a message after a missed call.
    try { s.chats.postAgentMessage(conversationId, agentId, turn.runId, { body: note }); } catch (error) { s.log.warn('call: the sentence of a decline was not posted', { callId, error: String(error) }); }
  };
  const forget = askRun(s, turn.runId, answered);
  const off = s.bus.on('agent.activity', () => {
    if (quiet(() => s.dispatcher.activity(), []).some((one) => one.runId === turn.runId)) return;
    off();
    forget();
    if (here()) setAsked(hub, entry, agentId, false); // its turn ended without an answer: it stays in
  });
  setAsked(hub, entry, agentId, true);

  const text = callText(hub.person(), { conversationId, callId }, leaveChat(s, conversationId).room);
  const told = await Promise.resolve(s.dispatcher.relay?.(agentId, conversationId, text, 'now', { pick: false })).catch(() => false);
  if (told) quiet(() => s.mcp.letGo?.(turn.runId), undefined); // it reads the call now, not after a long command
  // An engine that takes no words in the middle of a turn hands it over with its next tool result.
  else if (!addFreshNote(turn.runId, `Call ${randomUUID()}`, () => (here() && seat(entry, agentId)?.asked ? text : ''))) {
    off();
    forget();
    if (here()) setAsked(hub, entry, agentId, false); // its turn ends right now: it is free, so it stays in
    return false;
  }
  return true;
}

/** Tells these agents, without holding up the person; absent: every agent a fresh call starts with. */
export function callAgents(s: RuntimeServices, callId: string, agentIds?: readonly string[]): void {
  const called = agentIds ?? (liveOf(s)?.hub.entry(callId)?.state.agents ?? []).filter((agent) => agent.role === 'in').map((agent) => agent.agentId);
  for (const agentId of called) void callAgent(s, callId, agentId).catch((error: unknown) => s.log.warn('call: an agent was not told', { callId, agentId, error: String(error) }));
}
