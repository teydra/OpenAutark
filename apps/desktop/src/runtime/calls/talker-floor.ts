// The free voice (talker.ts) in a call with a floor (calls/floor): who an answer speaks as, and what the floor hears of
// it. The floor says who speaks – its `next` (a named or a granted agent), else whoever these lines were already being
// answered as, else the lead – and the voice writes that agent's part only. It has no answer events of its own
// (voice/talker-voice.ts), so it reports its turns here: taken, said, over.
// Owns: that choice and those reports. Never: the floor's rules (calls/floor) or an ask.

import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { liveOf } from './live/live-wiring.ts';
import { voiceSpeaksNow } from './talker-prompt.ts';

/** What of the voice's call the choice reads. */
export interface FloorCall { callId: string; team?: unknown; cutOff?: boolean; again?: boolean; speaker?: string }

export interface FloorTurn {
  /** Who this answer speaks as, whatever its own tag says; undefined without a floor. */
  speaker?: string;
  /** A turn the floor gave, with no line of the person waiting. */
  granted: boolean;
  /** What the ask's input says about whose turn it is. */
  note: string[];
  /** Takes the floor. */
  claim: () => void;
}

/** The turn of the answer that starts now, for `lines` waiting lines of the person; the voice writes for `limitMs` at the most. */
export function floorTurn(s: RuntimeServices, call: FloorCall, lines: number, limitMs: number, nameOf: (agentId: string) => string): FloorTurn {
  const state = call.team ? liveOf(s)?.hub.state(call.callId) : undefined;
  if (!state?.floor) return { granted: false, note: [], claim: () => undefined };
  const next = state.floor.next;
  const speaker = next?.agentId ?? (call.cutOff || call.again ? call.speaker : undefined) ?? state.lead;
  const granted = lines === 0 && next !== undefined;
  return {
    speaker, granted,
    note: lines || granted ? [voiceSpeaksNow(nameOf(speaker), next, lines > 0)] : [],
    claim: () => liveOf(s)?.hub.floor?.voiceStarts(call.callId, speaker, limitMs),
  };
}

/** How that answer ended: words out (`line`, the voice's row) are read aloud until the device says so, none ends the turn. */
export function floorDone(s: RuntimeServices, callId: string, speaker: string | undefined, line?: Message): void {
  const floor = speaker ? liveOf(s)?.hub.floor : undefined;
  if (!floor) return;
  if (line) floor.voiceSaid(callId, line.authorId, line.id, line.body.split(/\s+/).length);
  else floor.voiceEnds(callId, speaker!);
}

/** On relay the gate can name the speaker after the voice has already taken this sentence. */
export function floorAbsorbed(s: RuntimeServices, callId: string, speaker: string, since: number): void {
  const floor = liveOf(s)?.hub.floor;
  const next = floor?.state(callId)?.next;
  if (next?.agentId === speaker && next.why === 'named' && next.at >= since) floor?.tap(callId, 'dismiss', speaker);
}

/** Whether the floor gave a turn that no answer has taken yet. */
export const floorOwes = (s: RuntimeServices, call: FloorCall): boolean => Boolean(call.team && liveOf(s)?.hub.state(call.callId)?.floor?.next);
