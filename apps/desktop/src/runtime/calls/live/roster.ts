// Who is in a call over its course. While it runs the roster follows the call's chat: an agent added to the chat takes the
// seat a member had at the start (start-scope.ts lateSeat), one that left goes out – and is no longer the agent the voice
// speaks as (voiceAgent) –, and when the lead left the next one leads (leadAfter). A room's voice adds its lead just after
// the call opened, and that agent must hear the call like any member. At the end the call's summary on its row: who was
// in, who only listened, the stops, the voice engine and its cost.
// Owns: reading the chat's agents against the call's last view of them, the voices' brief after such a change, and that
// summary. Never: the roles' state (the hub's applyRole), which seat an agent gets (start-scope.ts) or the call row's
// other fields (call-log.ts).

import { SHARED_VOICE, type CallSummary } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { callRowId, quiet, writeCallRow } from '../call-row.ts';
import { chatAgents } from './calls-chat.ts';
import { writePresent } from './call-people.ts';
import type { CallLive, LiveEntry } from './hub.ts';
import { lateSeat, leadAfter } from './start-scope.ts';

/** Every change of a chat's members announces the chat (conversation.upserted): a running call of it follows them. Returns the listener's removal. */
export function followChats(hub: CallLive): () => void {
  return hub.services().bus.on('conversation.upserted', ({ id }) => {
    for (const entry of hub.all()) if (entry.state.conversationId === id) followMembers(hub, entry);
  });
}

/**
 * The call's chat changed while it runs: an agent that joined it takes the seat a member had at the start (lateSeat), one
 * that left it goes out (an archived agent at the chat's next change: agent.upserted is not followed). Only members count
 * – the Calls chat's listeners that are none stay as they are.
 */
export function followMembers(hub: CallLive, entry: LiveEntry): void {
  const s = hub.services();
  const agents = quiet(() => chatAgents(s, entry.state.conversationId), undefined);
  if (!agents || entry.closing) return;
  const ids = agents.map((agent) => agent.id);
  let changed = false;
  // who left first: when the lead went, the next one leads before a newcomer is seated
  const gone = [...entry.members].filter((id) => !ids.includes(id));
  for (const id of gone) changed = hub.applyRole(entry, id, 'out', 'chat', 'left the chat') || changed;
  if (gone.includes(entry.state.lead)) {
    const next = leadAfter(s, entry.state, ids);
    entry.state = { ...entry.state, lead: next.lead };
    if (next.comesIn) hub.applyRole(entry, next.lead, 'in', 'chat', 'the lead left the chat');
  }
  for (const agent of agents) {
    if (entry.members.has(agent.id)) continue;
    const seated = entry.state.agents.find((one) => one.agentId === agent.id);
    if (seated && seated.role !== 'out') continue; // already brought in, or listening
    const seat = lateSeat(s, entry.state);
    if (seat.lead) entry.state = { ...entry.state, lead: agent.id };
    changed = hub.applyRole(entry, agent.id, seat.role, 'chat', 'joined the chat during the call') || changed;
  }
  entry.members = new Set(ids);
  if (!changed) return;
  writePresent(s, entry.state);
  hub.floor?.sync(entry);
  hub.touch(entry, true);
  briefSoon(hub, entry); // the voices hear who is there now
}

/**
 * The agent the call's shared voice is (a device's own realtime session, voice.agentId) – unless it left the call's chat:
 * then it is out and no member, and the voice speaks for the call's lead or nobody (hub.speaker, voice-context.ts), so a
 * hand-over never brings it back in. A member the person set out stays the voice's agent.
 */
export function voiceAgent(entry: LiveEntry): string | undefined {
  const own = entry.voices.has(SHARED_VOICE) ? entry.state.voice?.agentId : undefined;
  if (!own) return undefined;
  const left = !entry.members.has(own) && entry.state.agents.some((agent) => agent.agentId === own && agent.role === 'out');
  return left ? undefined : own;
}

/** How often each call's voices got their whole brief again (live-wiring.ts roles calls briefed). */
const briefs = new WeakMap<LiveEntry, number>();

/** Every voice of the call got its whole brief again, built from the call as it is now. */
export function briefed(entry: LiveEntry): void {
  briefs.set(entry, (briefs.get(entry) ?? 0) + 1);
}

/**
 * The voices get their brief again once this tick is through, and only when nobody re-briefed them meanwhile: an agent
 * brought in from outside the chat joins it in mayJoin (calls-chat.ts) and its caller sets it in right after – one full
 * brief, not two. Never over a stop's rule (its resume briefs them, stop.ts) nor in a call that is ending.
 */
function briefSoon(hub: CallLive, entry: LiveEntry): void {
  const before = briefs.get(entry) ?? 0;
  queueMicrotask(() => {
    if ((briefs.get(entry) ?? 0) !== before || entry.state.stop || entry.closing || hub.entry(entry.state.callId) !== entry) return;
    hub.parts?.roles(entry);
  });
}

/** A call's summary on its call row: who was in, who only listened, the stops, the voice engine and its cost – written once, at the end. */
export function writeCallSummary(s: RuntimeServices, entry: LiveEntry, nameOf: (agentId: string) => string): void {
  const names = (ids: Iterable<string>) => [...ids].map(nameOf);
  const summary: CallSummary = {
    in: names(entry.inEver), listened: names([...entry.listened].filter((id) => !entry.inEver.has(id))), stops: [...entry.stops],
    ...(entry.state.voice ? { engine: entry.state.voice.engine } : {}), ...(entry.state.voice?.costUsd !== undefined ? { costUsd: entry.state.voice.costUsd } : {}),
  };
  try {
    const rowId = callRowId(s, entry.state.conversationId, entry.state.callId);
    if (rowId) writeCallRow(s, rowId, (record) => ({ ...record, summary: { ...record.summary, ...summary } })); // the end's text and verdicts may be there first
  } catch (error) {
    s.log.warn('call summary not written', { callId: entry.state.callId, error: String(error) });
  }
}
