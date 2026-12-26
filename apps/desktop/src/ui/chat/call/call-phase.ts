// Where this device's voice for a chat stands (connecting / listening / speaking …): the one recipe behind the words of the
// call card (CallCard.tsx) and of the in-call screen (calls/InCall.tsx), so the two cannot disagree. Reads the signals it
// needs, so the screen that calls it redraws when they change; `playing` (levels.ts) says that the answer still plays.
// A microphone that gives no sound (call-sound.ts) is never called listening, unless the person muted it anyway.
// Owns: this one recipe. Never: the link being down or the call not yet heard (the screens say 'lost' / 'connecting' first).

import { voicePhase, voiceSessions } from '../../lib/shell-state.ts';
import { phaseOf, type CallPhase } from './call-card-model.ts';
import { microphoneSilent } from './call-sound.ts';
import { callMuted } from './mute.ts';
import { realtimeChat, realtimePhase } from './realtime-call.ts';

export function callPhaseOf(conversationId: string, playing: boolean): CallPhase {
  const sessions = voiceSessions.value;
  const voice = sessions.find((session) => session.conversationId === conversationId);
  const phase = phaseOf(realtimeChat.value === conversationId ? realtimePhase.value : undefined, voice && voicePhase(voice, sessions.length > 1), playing);
  return phase === 'listening' && microphoneSilent.value && !callMuted.value ? 'deaf' : phase;
}
