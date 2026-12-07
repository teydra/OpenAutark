// What the hub hears of a call (DESIGN calls §5.1, §5.3): two doors, one per call and never both –
//  - voiceSink: the events of the call's voice session (LiveVoiceEvents, handed to VoiceCalls by hub.attachVoice – P4):
//    partial and final transcripts, what the voice said and how much the person heard, hand-overs, voice tools, usage;
//  - tapMessages: the call's chat rows while no session is attached – today's voice paths (the talker, the realtime
//    session) store every line there: the person's live lines (meta.call, a device participant), the voice's rows
//    (meta.call.voice, taken when final) and the agents' own posts in the call's chat. A line the person types in the
//    call's chat (no meta.call) is no call line; after a stop it is a resume (§5.5).
// Owns: turning those into hub lines. Never: what follows from a line (hub.ts parts), chat rows' storage.

import type { CallLineMeta } from '../../../shared/model/call.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { LiveVoiceEvents } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CallLive, LiveEntry } from './hub.ts';

/** The voice's words: what the person heard of a line cut by barge-in ('all', or the last words before the cut). */
export function heardOf(text: string, heardChars: number | undefined): 'all' | string {
  if (heardChars === undefined || heardChars >= text.length) return 'all';
  const heard = text.slice(0, Math.max(0, heardChars)).trim();
  return heard.length > 60 ? heard.slice(-60).replace(/^\S*\s/, '') : heard;
}

export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** The sink a voice session reports to (hub.attachVoice). Events after the call left the hub change nothing. */
export function voiceSink(hub: CallLive, entry: LiveEntry): LiveVoiceEvents {
  const live = () => hub.entry(entry.state.callId) === entry;
  const speaking = (on: boolean) => {
    const id = hub.speaker(entry);
    entry.state = { ...entry.state, agents: entry.state.agents.map((agent) => {
      if (agent.agentId !== id) return agent;
      const next = { ...agent };
      delete next.speaking;
      return on ? { ...next, speaking: true as const } : next;
    }) };
    hub.touch(entry);
  };
  return {
    heardPartial: (text, source) => { if (live() && text.trim()) hub.heardPartial(entry, text.trim(), source); },
    heard: (text, source) => { if (live() && text.trim()) hub.heard(entry, text.trim(), source); },
    said: (text, heard) => {
      if (!live() || !text.trim()) return;
      const agentId = hub.speaker(entry);
      hub.addLine(entry, { at: hub.nowMs(), who: 'voice', name: hub.nameOf(entry, agentId), agentId, text: text.trim(), words: heard.words || wordCount(text), heard: heardOf(text, heard.heardChars) });
      hub.parts?.answered(entry);
    },
    speechStarted: () => { /* barge-in: the engine cuts its own audio; the person's words follow as transcripts */ },
    answerStarted: () => { if (live()) speaking(true); },
    answerDone: () => { if (!live()) return; speaking(false); hub.parts?.answered(entry); },
    delegated: (request, mode) => { if (live() && request.trim()) hub.parts?.delegated(entry, hub.speaker(entry), request.trim(), mode); },
    toolCall: async (name, args) => (live() && hub.parts ? hub.parts.toolCall(entry, name, args) : 'The call has ended.'),
    usage: (usage) => {
      if (!live() || !entry.state.voice) return;
      const voice = entry.state.voice;
      // costUsd: one response's money (added up); planStatus: the newest the provider reported.
      entry.state = { ...entry.state, voice: { ...voice, ...(usage.costUsd !== undefined ? { costUsd: (voice.costUsd ?? 0) + usage.costUsd } : {}), ...(usage.planStatus ? { planStatus: usage.planStatus } : {}) } };
      hub.touch(entry);
    },
    error: (message) => { hub.services().log.warn('call voice error', { callId: entry.state.callId, error: message.slice(0, 300) }); },
    closed: () => {
      if (!live()) return;
      entry.session = undefined;
      hub.touch(entry, true);
    },
  };
}

/** Today's voice paths: the call's chat rows become hub lines while no session is attached. Returns its end. */
export function tapMessages(hub: CallLive, services: () => RuntimeServices): () => void {
  const take = (message: Message) => {
    try { takeRow(hub, message); } catch (error) { services().log.warn('call live: a chat row was not taken in', { error: String(error) }); }
  };
  const bus = services().bus;
  const offs = [bus.on('message.created', take), bus.on('message.updated', take)];
  return () => { for (const off of offs) off(); };
}

function takeRow(hub: CallLive, message: Message): void {
  const entry = hub.entryOf(message.conversationId);
  if (!entry || entry.seen.has(message.id) || message.kind !== 'text' || message.state !== 'final' || !message.body.trim()) return;
  const call = message.meta.call as CallLineMeta | undefined;
  const mine = call?.id === entry.state.callId;
  if (message.authorKind === 'human') {
    if (mine) {
      if (entry.session) return; // the session's transcripts are the source
      entry.seen.add(message.id);
      hub.heard(entry, message.body.trim(), 'person-mic');
      return;
    }
    if (call) return; // another call's line
    entry.seen.add(message.id);
    if (entry.state.stop) hub.parts?.resume(entry, 'typed', message.body.trim()); // §5.5: a typed line after a stop goes on
    return;
  }
  if (message.authorKind !== 'agent') return;
  if (call?.voice) {
    if (entry.session || !mine) return;
    entry.seen.add(message.id);
    hub.addLine(entry, { at: hub.nowMs(), who: 'voice', name: hub.nameOf(entry, message.authorId), agentId: message.authorId, text: message.body.trim(), words: wordCount(message.body), heard: 'all' });
    hub.parts?.answered(entry);
    return;
  }
  entry.seen.add(message.id);
  hub.addLine(entry, { at: hub.nowMs(), who: 'agent', name: hub.nameOf(entry, message.authorId), agentId: message.authorId, text: message.body.trim() });
  // §5.4: a post of an in-call agent is said by the one voice (the talker reads its own lines itself).
  if (entry.session && entry.state.agents.some((agent) => agent.agentId === message.authorId && agent.role === 'in')) {
    try { entry.session.tell(message.body.trim()); } catch { /* the session went */ }
  }
}
