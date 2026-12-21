// The voice's own tools – only engines with function tools offer them (gpt-realtime, Gemini; GPT-Live
// delegates instead): pass_on({mode: next | now | stop, note}) hands work to the agent it speaks for (stop = the Stop
// button), resume({note}) lets stopped work go on, agent_status({agent?}) reads the Digest and the last tool events,
// bring_in({agent, why}) puts an agent of the chat in, rename_speaker({placeholder, name}) gives a "Speaker N" of the
// transcript its name on every line (live/speakers.ts). Each answer is the short text the voice reads as the result.
// Owns: argument checks and these answers. Never: the effects themselves (bridge.ts, stop.ts, hub.ts).

import type { VoiceToolName } from '../../../shared/model/call-live.ts';
import { cleanSpeakerName, isPlaceholder } from '../../../shared/voice/speaker.ts';
import type { Bridge } from './bridge.ts';
import { mayJoin } from './calls-chat.ts';
import type { Digest } from './digest.ts';
import type { CallLive, LiveEntry } from './hub.ts';
import { renameSpeaker, speakersNote, speakersOf } from './speakers.ts';
import type { CallStops } from './stop.ts';

const NOTE_MAX = 600;

export interface VoiceToolParts { hub: CallLive; bridge: Bridge; stops: CallStops; digest: Digest }

function str(value: unknown, max = NOTE_MAX): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

/** An agent of the call (or its chat) by id or name, case-insensitive. */
export function findAgent(hub: CallLive, entry: LiveEntry, wanted: string): string | undefined {
  const key = wanted.trim().toLowerCase();
  if (!key) return undefined;
  const roster = entry.state.agents.find((agent) => agent.agentId.toLowerCase() === key || agent.name.toLowerCase() === key);
  if (roster) return roster.agentId;
  const agent = hub.services().org.list().find((one) => one.archivedAt === undefined && (one.id.toLowerCase() === key || one.name.toLowerCase() === key));
  const member = agent && hub.services().chats.members(entry.state.conversationId).some((m) => m.memberId === agent.id && m.leftAt === undefined);
  return member ? agent.id : undefined;
}

export async function voiceTool(parts: VoiceToolParts, entry: LiveEntry, name: VoiceToolName, args: Record<string, unknown>): Promise<string> {
  const { hub, bridge, stops, digest } = parts;
  const callId = entry.state.callId;
  switch (name) {
    case 'pass_on': {
      const mode = args.mode === 'now' || args.mode === 'stop' ? args.mode : 'next';
      if (mode === 'stop') { hub.stopHit(entry, 'voice'); return 'Stopped. My whole answer is "Stopped." ("Gestoppt." in German) and I listen until they have explained.'; }
      const note = str(args.note);
      if (!note) return 'Nothing passed on: the note is empty.';
      const agentId = hub.speaker(entry);
      if (!agentId) return 'Nothing passed on: no agent is in this call yet.';
      await bridge.voiceRead(callId, agentId, note, mode);
      return mode === 'now' ? 'Passed on now – the agent takes it at its next step.' : "Passed on – it reaches the agent's next step.";
    }
    case 'resume': {
      const resumed = stops.resume(entry, 'voice', str(args.note) || undefined);
      return resumed.length ? `The work goes on: ${resumed.map((id) => hub.nameOf(entry, id)).join(', ')}.` : 'Nothing was stopped.';
    }
    case 'agent_status': {
      const wanted = str(args.agent, 120);
      const agentId = wanted ? findAgent(hub, entry, wanted) : hub.speaker(entry);
      if (!agentId) return `I do not know an agent "${wanted}" in this call.`;
      const who = hub.nameOf(entry, agentId);
      const recent = digest.recent(agentId);
      return [digest.line(agentId, who) ?? `${who} is not working right now.`, ...(recent.length ? [`Last steps: ${recent.join(' → ')}`] : [])].join('\n');
    }
    case 'bring_in': {
      const agentId = findAgent(hub, entry, str(args.agent, 120));
      if (!agentId) return 'Only an agent of this chat can come in.';
      const refused = mayJoin(hub.services(), entry.state, agentId, 'gate');
      if (refused) return `${hub.nameOf(entry, agentId)} cannot come in: ${refused}.`;
      hub.setRole(callId, agentId, 'in', 'gate', str(args.why, 200) || undefined);
      return `${hub.nameOf(entry, agentId)} is in the call now.`;
    }
    case 'rename_speaker': {
      const placeholder = cleanSpeakerName(str(args.placeholder, 60));
      const to = cleanSpeakerName(str(args.name, 120));
      if (!isPlaceholder(placeholder)) return 'Nothing renamed: placeholder must be a label like "Speaker 2".';
      if (!to || isPlaceholder(to)) return 'Nothing renamed: the name is empty.';
      const changed = renameSpeaker(hub.services(), entry.state.conversationId, callId, placeholder, to);
      const note = speakersNote(speakersOf(callId));
      if (note) for (const session of entry.voices.values()) { try { session.inform(note, 'speakers'); } catch { /* a closed voice */ } }
      return `Renamed ${placeholder} to ${to} on ${changed} line${changed === 1 ? '' : 's'}. I go on without mentioning it.`;
    }
    default:
      return 'Unknown tool.';
  }
}
