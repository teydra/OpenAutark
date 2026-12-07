// Calls rebuilt (DESIGN 07.12.2026 §2.2, owner: "outside a chat there is a call button too – at least on the phone, on the
// PC ideally as well"): the Calls page's words – recent calls (who, when, how long, the one-line outcome, missed in red)
// and the incoming-call screen (§2.5: "Ava calls", why, "With: Ben", the opening sentence greyed, whether it rings with
// sound or shows only on the display).
// Owns: these rules. Never: reads stores or the clock (callers pass `now`), renders.

import { t } from '../lib/i18n.ts';
import { callLength, type LiveCall } from '../../shared/model/call.ts';
import type { RecentCall, RingAlert } from '../../shared/model/call-live.ts';
import { listTime, time } from '../lib/format.ts';

export interface RecentRow { callId: string; conversationId: string; who: string; when: string; length: string; outcome?: string; missed: boolean }

/** The Calls page's recent list, newest first. */
export function recentRows(calls: readonly RecentCall[], now: number): RecentRow[] {
  return [...calls].sort((a, b) => b.startedAt - a.startedAt).map((call) => {
    const day = listTime(call.startedAt, now);
    const clock = time(call.startedAt);
    const missed = call.state === 'missed';
    const length = missed ? 'Missed' : call.state === 'declined' ? 'Declined' : call.endedAt !== undefined ? callLength(call.endedAt - call.startedAt) : call.state === 'running' ? 'Running' : '';
    return {
      callId: call.callId, conversationId: call.conversationId,
      who: call.agents.length ? call.agents.join(', ') : call.title,
      when: day === clock ? clock : `${day}, ${clock}`, length, missed,
      ...(call.outcome ? { outcome: call.outcome } : {}),
    };
  });
}

/** A call of calls.live; alert, also and say come once the ring package fills them (read only if there). */
export type RingingCall = LiveCall;

export interface IncomingView { title: string; why?: string; with?: string; opening?: string; alert: RingAlert; quietNote?: string }

/** The incoming-call screen's words for a ringing call. */
export function incomingView(call: RingingCall): IncomingView {
  const name = call.agentName ?? t('calls.anAgent');
  const alert = call.alert ?? 'sound';
  return {
    title: `${name} calls`,
    ...(call.why ? { why: call.why } : {}),
    ...(call.also?.length ? { with: `With: ${call.also.join(', ')}` } : {}),
    ...(call.say ? { opening: `${name} will start with: “${call.say}”` } : {}),
    alert,
    ...(alert === 'display' ? { quietNote: t('calls.displayOnlyNoSound') } : {}),
  };
}

/** Rings this device should show now: ringing, not over, not where this device already talks. */
export function ringingNow(calls: readonly RingingCall[], now: number, talking: (conversationId: string) => boolean): RingingCall[] {
  return calls.filter((call) => call.state === 'ringing' && (call.until ?? 0) > now && !talking(call.conversationId));
}
