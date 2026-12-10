// 3.1.161 (PHONE-ANSWER-DESIGN.md "Provider seam"): what a provider adapter hands the phone core – one already
// authenticated incoming call: an opaque key, the caller number the network reported (metadata, never authentication),
// raw μ-law 8 kHz both ways, playback clear and the end. Twilio is the shipped adapter (twilio-route.ts, twilio-stream.ts);
// Telnyx, Vonage, Plivo or a SIP trunk can present the same seam later without touching hours, agent choice or the note.
// Outbound calls ("call the doctor for me") will come as the same PhoneSession from the adapter, on the same line; no DTMF here.
// Owns: that seam. Never: a provider's authentication or framing.

/** One authenticated incoming call, as the core sees it. */
export interface PhoneSession {
  /** Opaque, internal (never the provider's call id): the note's dedup key. */
  readonly key: string;
  /** E.164 as the network reported it; undefined when absent, withheld or malformed. Never proof of who calls. */
  readonly callerNumber?: string;
  /** Caller audio, μ-law 8 kHz mono, in arrival order. */
  onAudio(listener: (ulaw: Uint8Array) => void): void;
  /** The call ended on the provider's side (hang-up, stop, error, a bound); once. */
  onEnd(listener: (reason: string) => void): void;
  /** Voice audio to the caller, μ-law 8 kHz mono, any length. */
  send(ulaw: Uint8Array): void;
  /** Drop what the provider still buffers for playback (barge-in). */
  clear(): void;
  /** End the call from this side; idempotent. */
  end(reason: string): void;
}

/** Called once per admitted call when its media is live. */
export type PhoneCallHandler = (session: PhoneSession, agentId: string) => void;

/** Why an attempt ended without a call, or how a call ended – counted for the status, no number or content. */
export interface PhoneStats {
  answered: number;
  refused: Record<string, number>;
  lastRefusal?: { at: number; reason: string };
  lastCall?: { at: number; endedAt?: number; reason?: string; note?: 'posted' | 'none' | 'failed' };
}

export const emptyStats = (): PhoneStats => ({ answered: 0, refused: {} });

/** Counts one refusal (bounded set of reason words). */
export function countRefusal(stats: PhoneStats, reason: string, at: number): void {
  stats.refused[reason] = (stats.refused[reason] ?? 0) + 1;
  stats.lastRefusal = { at, reason };
}
