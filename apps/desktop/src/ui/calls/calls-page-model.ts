// Calls rebuilt (DESIGN 07.12.2026 §2.5): the incoming-call screen's words – "Ava calls", why, "With: Ben", the opening
// sentence greyed, whether it rings with sound or shows only on the display. (The Calls page's list:
// calls-list-model.ts.)
// Owns: these rules. Never: reads stores or the clock (callers pass `now`), renders.

import type { LiveCall } from '../../shared/model/call.ts';
import type { RingAlert } from '../../shared/model/call-live.ts';

export interface IncomingView { title: string; why?: string; with?: string; opening?: string; alert: RingAlert; quietNote?: string }

/** The incoming-call screen's words for a ringing call. */
export function incomingView(call: LiveCall): IncomingView {
  const name = call.agentName ?? 'An agent';
  const alert = call.alert ?? 'sound';
  return {
    title: `${name} calls`,
    ...(call.why ? { why: call.why } : {}),
    ...(call.also?.length ? { with: `With: ${call.also.join(', ')}` } : {}),
    ...(call.say ? { opening: `${name} will start with: “${call.say}”` } : {}),
    alert,
    ...(alert === 'display' ? { quietNote: 'Display only – no sound' } : {}),
  };
}
