// How the call voice passes work on (split out of talker.ts, 12.12.2026, file limit): decision 8.1 – 'now' into the
// agent's running turn wherever it runs, 'next' to that turn's next model request. Where it is not steered – an idle
// agent, an engine that cannot steer – the hand-over is the note of the agent's wake in the call's chat, and 'now' cuts a
// running turn.
// Owns: that delivery. Never: what the hand-over says (call-hand-over.ts) or decides to pass on (talker.ts).

import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { chatWakeKey } from '../chat/delivery-route.ts';
import { handOver } from './call-hand-over.ts';
import { liveOf } from './live/live-wiring.ts';
import type { VoiceAnswer } from './voice-text.ts';

export async function passOn(
  s: RuntimeServices, call: { conversationId: string; callId: string; team?: unknown }, lines: Message[], answer: VoiceAnswer, agentId: string,
  deliver: (line: Message, to?: string) => void,
): Promise<void> {
  const mode = answer.now ? 'now' : answer.next ? 'next' : undefined;
  const pass = answer.now ?? answer.next;
  if (!mode || !pass) return;
  const last = lines.at(-1);
  const to = call.team ? agentId : undefined; // with a team the line goes to the one who spoke
  const bridge = call.callId ? liveOf(s)?.bridge : undefined; // calls rebuilt (P2): the Bridge hands it over with the call's lines since the agent's cursor
  if (bridge && await bridge.voiceRead(call.callId, agentId, pass, mode)) return;
  const text = handOver(mode, call.conversationId, lines, answer.say, pass);
  const steered = await Promise.resolve(s.dispatcher.relay?.(agentId, call.conversationId, text, mode)).catch(() => false);
  if (steered) return;
  if (last) deliver(last, to);
  try { s.wakes.wake({ agentId, reason: 'message', conversationId: call.conversationId, note: text, coalesceKey: chatWakeKey(call.conversationId) }); } catch (error) {
    s.log.warn('call voice: hand-over wake failed', { conversationId: call.conversationId, error: String(error) });
  }
  if (mode === 'now') await s.dispatcher.urgent(agentId, call.conversationId).catch((error: unknown) => s.log.warn('call voice: urgent failed', { conversationId: call.conversationId, error: String(error) }));
}
