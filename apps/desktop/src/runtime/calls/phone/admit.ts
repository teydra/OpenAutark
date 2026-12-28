// Whether a phone call may be answered now: off by default; one chosen agent; allowed hours on this PC's clock (start inclusive,
// end exclusive, overnight wraps; a half-set or invalid window fails closed); a ready voice and provider. Every failed gate gives
// the same fixed answer – the reason stays on this PC. Caller data never chooses the agent.
// Owns: these gates. Never: reads settings, a clock or a device itself (all injected).

export interface AdmitInput {
  /** This PC was removed from the company: it answers for nobody there. */
  removed?: boolean;
  answer: unknown;
  hours: unknown;
  /** Minutes since local midnight on the answering PC (0..1439). */
  localMinute: number;
  /** The configured agent, as the org knows it now; undefined: gone. */
  agent?: { id: string; archived?: boolean };
  /** A WebRTC voice can open now (codex-live or gpt-live; never a socket engine that treats a caller as the owner). */
  voiceReady: boolean;
  /** The provider's config is complete and its secret resolves. */
  providerReady: boolean;
}

export type Admission = { ok: true; agentId: string } | { ok: false; reason: AdmitReason };
export type AdmitReason = 'removed' | 'off' | 'closed-hours' | 'bad-hours' | 'no-agent' | 'no-voice' | 'provider';

const minuteOf = (text: unknown): number => (typeof text === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? Number(text.slice(0, 2)) * 60 + Number(text.slice(3)) : NaN);

/** Whether `hours` ({from,to} or absent) allows `minute`; 'bad' for a window that can't be read. */
export function hoursAllow(hours: unknown, minute: number): boolean | 'bad' {
  if (!Number.isInteger(minute) || minute < 0 || minute >= 1440) return 'bad';
  if (hours === undefined || hours === null) return true;
  if (typeof hours !== 'object' || Array.isArray(hours)) return 'bad';
  const { from, to } = hours as Record<string, unknown>;
  const start = minuteOf(from);
  const end = minuteOf(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return 'bad';
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function admit(input: AdmitInput): Admission {
  if (input.removed) return { ok: false, reason: 'removed' };
  if (input.answer !== true) return { ok: false, reason: 'off' };
  const open = hoursAllow(input.hours, input.localMinute);
  if (open === 'bad') return { ok: false, reason: 'bad-hours' };
  if (!open) return { ok: false, reason: 'closed-hours' };
  const agent = input.agent;
  if (!agent || typeof agent.id !== 'string' || !agent.id.trim() || agent.archived) return { ok: false, reason: 'no-agent' };
  if (input.providerReady !== true) return { ok: false, reason: 'provider' };
  if (input.voiceReady !== true) return { ok: false, reason: 'no-voice' };
  return { ok: true, agentId: agent.id };
}

/** What each reason means, for the agent's status (never the caller). */
export const ADMIT_REASON: Record<AdmitReason, string> = {
  removed: 'this PC was removed from the company',
  off: 'answering is off',
  'closed-hours': 'outside the answering hours',
  'bad-hours': 'the answering hours cannot be read – set both from and to (HH:MM), not equal',
  'no-agent': 'choose an active agent on this PC who reports directly to the owner',
  'no-voice': 'no live voice can open now (a ChatGPT plan with Live voice on, or GPT-Live on an OpenAI key)',
  provider: 'the provider setup is incomplete or its Auth Token handle does not resolve',
};
